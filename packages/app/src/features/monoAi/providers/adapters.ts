// Fetch-only streaming provider adapters (OpenAI, Anthropic, Gemini, OpenAI-compat).
// Zero vendor SDKs. Handles SSE tool calls split across chunks, thinking replay, usage, retries.

import type {
  ModelSpec,
  NeutralMessage,
  NormalizedProviderError,
  ProviderStreamChunk,
  ProviderStreamRequest,
  ToolDefinition,
} from '../types';
import { estimateCostUsd } from './catalog';
import { parseSseStream, safeJsonParse } from './sse';
import { redactSecrets } from './redact';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function normalizeProviderError(err: unknown, status?: number, headers?: Headers): NormalizedProviderError {
  const retryAfterHeader = headers?.get?.('retry-after');
  let retryAfterMs: number | undefined;
  if (retryAfterHeader) {
    const num = Number(retryAfterHeader);
    if (Number.isFinite(num) && num >= 0) {
      retryAfterMs = num * 1000;
    } else {
      const dt = Date.parse(retryAfterHeader);
      if (Number.isFinite(dt)) retryAfterMs = Math.max(0, dt - Date.now());
    }
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? 'Unknown error');
  const message = redactSecrets(rawMsg.slice(0, 600));
  const lower = message.toLowerCase();

  const authError = status === 401 || status === 403 || /invalid.*api.?key|unauthorized|authentication/.test(lower);
  const quotaExceeded =
    /quota|insufficient_quota|billing|credit.*balance|exhausted/.test(lower) && status !== 429;
  const retryable =
    !authError &&
    !quotaExceeded &&
    (status === 429 ||
      (status !== undefined && status >= 500) ||
      status === 408 ||
      /network|failed to fetch|timeout|econnreset|socket/.test(lower));

  return {
    message,
    status,
    retryable,
    retryAfterMs,
    quotaExceeded,
    authError,
  };
}

function buildOpenAiMessages(systemPrompt: string, messages: NeutralMessage[]): any[] {
  const out: any[] = [];
  if (systemPrompt) {
    out.push({ role: 'system', content: systemPrompt });
  }
  for (const msg of messages) {
    if (msg.role === 'user') {
      const hasImages = msg.parts.some((p) => p.type === 'image');
      if (hasImages) {
        const content: any[] = [];
        for (const p of msg.parts) {
          if (p.type === 'text') content.push({ type: 'text', text: p.text });
          else if (p.type === 'file') content.push({ type: 'text', text: `\n[File: ${p.path}]\n${p.content}\n` });
          else if (p.type === 'image') {
            const url = p.data.startsWith('data:') ? p.data : `data:${p.mimeType};base64,${p.data}`;
            content.push({ type: 'image_url', image_url: { url } });
          }
        }
        out.push({ role: 'user', content });
      } else {
        const text = msg.parts
          .map((p) => (p.type === 'text' ? p.text : p.type === 'file' ? `\n[File: ${p.path}]\n${p.content}\n` : ''))
          .filter(Boolean)
          .join('\n');
        out.push({ role: 'user', content: text });
      }
    } else if (msg.role === 'assistant') {
      const text = msg.parts
        .filter((p) => p.type === 'text')
        .map((p) => (p as any).text)
        .join('');
      const toolCalls = msg.parts
        .filter((p) => p.type === 'toolCall')
        .map((p) => {
          const tc = p as any;
          return {
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args ?? {}),
            },
          };
        });
      const entry: any = { role: 'assistant', content: text || null };
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      out.push(entry);
    } else if (msg.role === 'tool') {
      for (const p of msg.parts) {
        if (p.type === 'toolResult') {
          out.push({
            role: 'tool',
            tool_call_id: p.id,
            content: p.content,
          });
        }
      }
    }
  }
  return out;
}

function buildOpenAiTools(tools?: ToolDefinition[]): any[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.schema,
    },
  }));
}

async function* streamOpenAiCompat(
  req: ProviderStreamRequest,
  fetchFn: FetchLike,
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
  const baseUrl = (req.baseUrl || req.model.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const isReasoningModel = req.model.reasoning || /^o[1-9]|gpt-5/i.test(req.model.id);

  const body: Record<string, any> = {
    model: req.model.id,
    messages: buildOpenAiMessages(req.systemPrompt, req.messages),
    stream: true,
    stream_options: { include_usage: true },
  };
  const tools = buildOpenAiTools(req.tools);
  if (tools) body.tools = tools;
  if (req.maxOutputTokens) {
    if (isReasoningModel && req.model.provider === 'openai') {
      body.max_completion_tokens = req.maxOutputTokens;
    } else {
      body.max_tokens = req.maxOutputTokens;
    }
  }
  if (!isReasoningModel && req.temperature !== undefined) {
    body.temperature = req.temperature;
  }
  if (isReasoningModel && req.reasoningEffort && req.reasoningEffort !== 'auto') {
    body.reasoning_effort = req.reasoningEffort;
  }
  if (req.promptCaching && req.cacheKey && req.model.provider === 'openai') {
    body.prompt_cache_key = req.cacheKey;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(req.headers || {}),
  };
  if (req.apiKey) headers['Authorization'] = `Bearer ${req.apiKey}`;

  const res = await fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw { err: new Error(errText || `HTTP ${res.status}`), status: res.status, headers: res.headers };
  }
  if (!res.body) throw { err: new Error('Empty response body'), status: res.status, headers: res.headers };

  const pendingCalls = new Map<number, { id: string; name: string; rawArgs: string }>();
  let usageEmitted = false;

  for await (const ev of parseSseStream(res.body, req.signal)) {
    if (ev.data === '[DONE]') break;
    const payload = safeJsonParse<any>(ev.data, null);
    if (!payload) continue;
    if (payload.error) {
      throw { err: new Error(payload.error.message || JSON.stringify(payload.error)), status: 500 };
    }

    const choice = payload.choices?.[0];
    const delta = choice?.delta;
    if (delta) {
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        yield { type: 'thinking', text: delta.reasoning_content };
      }
      if (typeof delta.content === 'string' && delta.content) {
        yield { type: 'text', text: delta.content };
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : 0;
          let slot = pendingCalls.get(idx);
          if (!slot) {
            slot = {
              id: tc.id || `call_${idx}_${Date.now()}`,
              name: tc.function?.name || '',
              rawArgs: '',
            };
            pendingCalls.set(idx, slot);
          } else {
            if (tc.id) slot.id = tc.id;
            if (tc.function?.name) slot.name += tc.function.name;
          }
          if (typeof tc.function?.arguments === 'string' && tc.function.arguments) {
            slot.rawArgs += tc.function.arguments;
            yield {
              type: 'tool_call_delta',
              toolCallId: slot.id,
              toolName: slot.name,
              argsDelta: tc.function.arguments,
            };
          }
        }
      }
    }

    if (payload.usage) {
      const inputTokens = Number(payload.usage.prompt_tokens || 0);
      const outputTokens = Number(payload.usage.completion_tokens || 0);
      const cachedTokens = Number(payload.usage.prompt_tokens_details?.cached_tokens || 0);
      usageEmitted = true;
      yield {
        type: 'usage',
        usage: {
          inputTokens,
          outputTokens,
          cachedTokens,
          estimatedCostUsd: estimateCostUsd(req.model, inputTokens, outputTokens, cachedTokens),
        },
      };
    }
  }

  for (const slot of pendingCalls.values()) {
    yield {
      type: 'tool_call_done',
      toolCallId: slot.id,
      toolName: slot.name,
      args: safeJsonParse<Record<string, any>>(slot.rawArgs || '{}', {}),
      argsDelta: slot.rawArgs,
    };
  }
  if (!usageEmitted) {
    yield { type: 'done' };
  }
}

function buildAnthropicMessages(messages: NeutralMessage[]): any[] {
  const out: any[] = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      const blocks: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'text' && p.text) blocks.push({ type: 'text', text: p.text });
        else if (p.type === 'file') blocks.push({ type: 'text', text: `[File: ${p.path}]\n${p.content}` });
        else if (p.type === 'image') {
          const base64 = p.data.includes(',') ? p.data.split(',')[1]! : p.data;
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: p.mimeType, data: base64 },
          });
        }
      }
      if (blocks.length > 0) out.push({ role: 'user', content: blocks });
    } else if (msg.role === 'assistant') {
      const blocks: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'thinking' && p.signature) {
          // Anthropic requires signed thinking blocks to be replayed intact
          blocks.push({ type: 'thinking', thinking: p.text, signature: p.signature });
        } else if (p.type === 'text' && p.text) {
          blocks.push({ type: 'text', text: p.text });
        } else if (p.type === 'toolCall') {
          blocks.push({ type: 'tool_use', id: p.id, name: p.name, input: p.args ?? {} });
        }
      }
      if (blocks.length > 0) out.push({ role: 'assistant', content: blocks });
    } else if (msg.role === 'tool') {
      const blocks: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'toolResult') {
          blocks.push({
            type: 'tool_result',
            tool_use_id: p.id,
            content: p.content,
            is_error: !p.ok,
          });
        }
      }
      if (blocks.length > 0) out.push({ role: 'user', content: blocks });
    }
  }
  return out;
}

async function* streamAnthropic(
  req: ProviderStreamRequest,
  fetchFn: FetchLike,
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
  const baseUrl = (req.baseUrl || req.model.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
  const url = `${baseUrl}/messages`;

  const systemBlocks: any[] = req.systemPrompt
    ? [
        req.promptCaching
          ? { type: 'text', text: req.systemPrompt, cache_control: { type: 'ephemeral' } }
          : { type: 'text', text: req.systemPrompt },
      ]
    : [];

  const body: Record<string, any> = {
    model: req.model.id,
    max_tokens: req.maxOutputTokens || 4096,
    system: systemBlocks,
    messages: buildAnthropicMessages(req.messages),
    stream: true,
  };
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools.map((t, i, arr) => ({
      name: t.name,
      description: t.description,
      input_schema: t.schema,
      ...(req.promptCaching && i === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
    }));
  }
  if (req.temperature !== undefined && req.reasoningEffort === 'auto') {
    body.temperature = req.temperature;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
    ...(req.headers || {}),
  };
  if (req.apiKey) headers['x-api-key'] = req.apiKey;

  const res = await fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw { err: new Error(errText || `HTTP ${res.status}`), status: res.status, headers: res.headers };
  }
  if (!res.body) throw { err: new Error('Empty response body'), status: res.status, headers: res.headers };

  const blocks = new Map<number, { type: string; id?: string; name?: string; rawArgs: string; thinking: string; signature?: string }>();
  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;

  for await (const ev of parseSseStream(res.body, req.signal)) {
    const payload = safeJsonParse<any>(ev.data, null);
    if (!payload) continue;
    if (payload.type === 'error') {
      throw { err: new Error(payload.error?.message || 'Anthropic stream error'), status: 500 };
    }
    if (payload.type === 'message_start') {
      const u = payload.message?.usage;
      if (u) {
        inputTokens = Number(u.input_tokens || 0) + Number(u.cache_read_input_tokens || 0) + Number(u.cache_creation_input_tokens || 0);
        cachedTokens = Number(u.cache_read_input_tokens || 0);
      }
    } else if (payload.type === 'content_block_start') {
      const cb = payload.content_block;
      blocks.set(payload.index, {
        type: cb?.type || 'text',
        id: cb?.id,
        name: cb?.name,
        rawArgs: '',
        thinking: '',
      });
    } else if (payload.type === 'content_block_delta') {
      const d = payload.delta;
      const slot = blocks.get(payload.index);
      if (d?.type === 'text_delta' && d.text) {
        yield { type: 'text', text: d.text };
      } else if (d?.type === 'thinking_delta' && d.thinking) {
        if (slot) slot.thinking += d.thinking;
        yield { type: 'thinking', text: d.thinking };
      } else if (d?.type === 'signature_delta' && d.signature) {
        if (slot) slot.signature = (slot.signature || '') + d.signature;
      } else if (d?.type === 'input_json_delta' && d.partial_json) {
        if (slot) {
          slot.rawArgs += d.partial_json;
          yield {
            type: 'tool_call_delta',
            toolCallId: slot.id,
            toolName: slot.name,
            argsDelta: d.partial_json,
          };
        }
      }
    } else if (payload.type === 'content_block_stop') {
      const slot = blocks.get(payload.index);
      if (slot?.type === 'tool_use' && slot.id && slot.name) {
        yield {
          type: 'tool_call_done',
          toolCallId: slot.id,
          toolName: slot.name,
          args: safeJsonParse<Record<string, any>>(slot.rawArgs || '{}', {}),
          argsDelta: slot.rawArgs,
        };
      } else if (slot?.type === 'thinking' && slot.signature) {
        yield { type: 'thinking', text: '', signature: slot.signature };
      }
    } else if (payload.type === 'message_delta') {
      if (payload.usage?.output_tokens !== undefined) {
        outputTokens = Number(payload.usage.output_tokens || 0);
      }
    }
  }

  yield {
    type: 'usage',
    usage: {
      inputTokens,
      outputTokens,
      cachedTokens,
      estimatedCostUsd: estimateCostUsd(req.model, inputTokens, outputTokens, cachedTokens),
    },
  };
}

function buildGeminiContents(messages: NeutralMessage[]): any[] {
  const out: any[] = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      const parts: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'text' && p.text) parts.push({ text: p.text });
        else if (p.type === 'file') parts.push({ text: `[File: ${p.path}]\n${p.content}` });
        else if (p.type === 'image') {
          const data = p.data.includes(',') ? p.data.split(',')[1]! : p.data;
          parts.push({ inlineData: { mimeType: p.mimeType, data } });
        }
      }
      if (parts.length > 0) out.push({ role: 'user', parts });
    } else if (msg.role === 'assistant') {
      const parts: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'thinking' && p.text) {
          parts.push({ text: p.text, thought: true, ...(p.signature ? { thoughtSignature: p.signature } : {}) });
        } else if (p.type === 'text' && p.text) {
          parts.push({ text: p.text });
        } else if (p.type === 'toolCall') {
          parts.push({ functionCall: { name: p.name, args: p.args ?? {} } });
        }
      }
      if (parts.length > 0) out.push({ role: 'model', parts });
    } else if (msg.role === 'tool') {
      const parts: any[] = [];
      for (const p of msg.parts) {
        if (p.type === 'toolResult') {
          parts.push({
            functionResponse: {
              name: p.name,
              response: { ok: p.ok, content: p.content },
            },
          });
        }
      }
      if (parts.length > 0) out.push({ role: 'user', parts });
    }
  }
  return out;
}

async function* streamGemini(
  req: ProviderStreamRequest,
  fetchFn: FetchLike,
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
  const baseUrl = (req.baseUrl || req.model.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const keyParam = req.apiKey ? `&key=${encodeURIComponent(req.apiKey)}` : '';
  const url = `${baseUrl}/models/${encodeURIComponent(req.model.id)}:streamGenerateContent?alt=sse${keyParam}`;

  const body: Record<string, any> = {
    contents: buildGeminiContents(req.messages),
    generationConfig: {
      ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    },
  };
  if (req.systemPrompt) {
    body.systemInstruction = { parts: [{ text: req.systemPrompt }] };
  }
  if (req.tools && req.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.schema,
        })),
      },
    ];
  }

  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(req.headers || {}) },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw { err: new Error(errText || `HTTP ${res.status}`), status: res.status, headers: res.headers };
  }
  if (!res.body) throw { err: new Error('Empty response body'), status: res.status, headers: res.headers };

  let callCounter = 0;
  let lastUsage: any = null;

  for await (const ev of parseSseStream(res.body, req.signal)) {
    if (ev.data === '[DONE]') break;
    const payload = safeJsonParse<any>(ev.data, null);
    if (!payload) continue;
    if (payload.error) {
      throw { err: new Error(payload.error.message || 'Gemini stream error'), status: payload.error.code || 500 };
    }
    const parts = payload.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part.thought && typeof part.text === 'string') {
        yield {
          type: 'thinking',
          text: part.text,
          ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
        };
      } else if (typeof part.text === 'string' && part.text) {
        yield { type: 'text', text: part.text };
      } else if (part.functionCall) {
        const id = part.functionCall.id || `gem_call_${++callCounter}`;
        yield {
          type: 'tool_call_done',
          toolCallId: id,
          toolName: part.functionCall.name,
          args: part.functionCall.args ?? {},
        };
      }
    }
    if (payload.usageMetadata) {
      lastUsage = payload.usageMetadata;
    }
  }

  if (lastUsage) {
    const inputTokens = Number(lastUsage.promptTokenCount || 0);
    const outputTokens = Number(lastUsage.candidatesTokenCount || 0);
    const cachedTokens = Number(lastUsage.cachedContentTokenCount || 0);
    yield {
      type: 'usage',
      usage: {
        inputTokens,
        outputTokens,
        cachedTokens,
        estimatedCostUsd: estimateCostUsd(req.model, inputTokens, outputTokens, cachedTokens),
      },
    };
  } else {
    yield { type: 'done' };
  }
}

export async function* streamWithProvider(
  req: ProviderStreamRequest,
  options?: {
    fetchImpl?: FetchLike;
    maxRetries?: number;
    backoffMs?: number;
    onRetry?: (attempt: number, delayMs: number, reason: string) => void;
  },
): AsyncGenerator<ProviderStreamChunk, void, unknown> {
  const fetchFn: FetchLike = options?.fetchImpl ?? ((url, init) => fetch(url, init));
  const maxRetries = Math.max(0, options?.maxRetries ?? 2);
  const backoffMs = Math.max(100, options?.backoffMs ?? 750);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      if (req.model.provider === 'anthropic') {
        yield* streamAnthropic(req, fetchFn);
      } else if (req.model.provider === 'gemini') {
        yield* streamGemini(req, fetchFn);
      } else {
        yield* streamOpenAiCompat(req, fetchFn);
      }
      return;
    } catch (raw: any) {
      if (req.signal.aborted) {
        throw new Error('Request aborted');
      }
      const norm = normalizeProviderError(raw?.err ?? raw, raw?.status, raw?.headers);
      if (attempt < maxRetries && norm.retryable) {
        const delay = norm.retryAfterMs ?? backoffMs * Math.pow(2, attempt);
        options?.onRetry?.(attempt + 1, delay, norm.message);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(delay, 15000));
          req.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        continue;
      }
      const err = new Error(norm.message) as Error & { normalized: NormalizedProviderError };
      err.normalized = norm;
      throw err;
    }
  }
}

export async function listLiveModels(
  provider: ModelSpec['provider'],
  apiKey?: string,
  baseUrl?: string,
  fetchImpl?: FetchLike,
): Promise<string[]> {
  const fetchFn: FetchLike = fetchImpl ?? ((url, init) => fetch(url, init));
  try {
    if (provider === 'gemini') {
      const root = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
      const res = await fetchFn(`${root}/models${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.models)
        ? data.models.map((m: any) => String(m.name || '').replace(/^models\//, '')).filter(Boolean)
        : [];
    }
    if (provider === 'anthropic') {
      return ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'];
    }
    const root = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const res = await fetchFn(`${root}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id || '')).filter(Boolean) : [];
  } catch {
    return [];
  }
}
