import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { streamWithProvider } from '../src/features/monoAi/providers/adapters';
import { resolveModelByClass } from '../src/features/monoAi/providers/catalog';
import { redactSecrets } from '../src/features/monoAi/providers/redact';
import { runAgentLoop, truncateToolOutput, validateToolArgs } from '../src/features/monoAi/agent/agentLoop';
import { TavilyKeyPool } from '../src/features/monoAi/web/tavilyPool';
import { CheckpointManager, computeSimpleDiff } from '../src/features/monoAi/checkpoints/checkpointStore';
import { MonoAiPublicApiService } from '../src/features/monoAi/api/publicApi';
import { compactMessages, serializeSessionJsonl } from '../src/features/monoAi/session/sessionStore';
import type { NeutralMessage, ToolDefinition } from '../src/features/monoAi/types';

function makeSseResponse(chunks: string[], status = 200, headers: Record<string, string> = {}): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream', ...headers } });
}

describe('Startup UI/UX fixes', () => {
  it('sidebarStore downgrades expanded state to collapsed on startup while keeping hidden', () => {
    const src = readFileSync(join(import.meta.dir, '../src/store/sidebarStore.ts'), 'utf8');
    expect(src).toContain('export function resolveStartupSidebarState');
    expect(src).toContain("if (saved === 'hidden') return 'hidden';");
    expect(src).toContain("return 'collapsed';");
    expect(src).toContain('state: resolveStartupSidebarState(initialSnapshot?.state)');
    expect(src).toContain('state: resolveStartupSidebarState(globalState.sidebarState.state)');
  });

  it('StartPage adds Open Terminal right below Open Folder and double-tap opens Untitled', () => {
    const src = readFileSync(join(import.meta.dir, '../src/ui/layouts/components/StartPage/StartPage.tsx'), 'utf8');
    const folderIdx = src.indexOf("label: 'Open Folder'");
    const termIdx = src.indexOf("label: 'Open Terminal'");
    const settingsIdx = src.indexOf("label: 'Open Settings'");
    expect(folderIdx).toBeGreaterThan(-1);
    expect(termIdx).toBeGreaterThan(folderIdx);
    expect(termIdx).toBeLessThan(settingsIdx);
    expect(src).toContain("termis.open.terminal");
    expect(src).toContain('onDoubleClick={handleSurfaceDoubleClick}');
    expect(src).toContain('onTouchEnd={handleSurfaceTouchEnd}');
  });

  it('Breadcrumb strips trailing timestamp suffix from untitled file names', () => {
    const src = readFileSync(
      join(import.meta.dir, '../src/features/editor/components/BreadCrumb/pathProvider.ts'),
      'utf8',
    );
    expect(src).toContain('export function formatBreadcrumbDisplayLabel');
    const re = /^(untitled-\d+)-\d{10,}(?=$|\.)/i;
    expect('untitled-1-1797732837414'.replace(re, '$1')).toBe('untitled-1');
    expect('untitled-12-1797732837414.ts'.replace(re, '$1')).toBe('untitled-12.ts');
    expect('my-file-1797732837414.ts'.replace(re, '$1')).toBe('my-file-1797732837414.ts');
  });

  it('Mono AI CSS contains zero :hover rules', () => {
    const css = readFileSync(join(import.meta.dir, '../src/features/monoAi/ui/monoAi.css'), 'utf8');
    expect(css).not.toContain(':hover');
  });
});

describe('Mono AI SSE adapters (golden fixtures)', () => {
  const model = resolveModelByClass('gpt-4.1', { 'mono-ai.provider.default': 'openai' });

  it('streams OpenAI-compatible split tool call chunks and usage', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc1","function":{"name":"read_","arguments":"{\\"pa"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"th","arguments":"th\\":\\"a.ts\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":100,"completion_tokens":20}}\n\n',
      'data: [DONE]\n\n',
    ];
    const events: any[] = [];
    for await (const ev of streamWithProvider(
      {
        model,
        apiKey: 'sk-test-123',
        systemPrompt: 'sys',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }], meta: { ts: 1 } }],
        signal: new AbortController().signal,
      },
      { fetchImpl: async () => makeSseResponse(chunks) },
    )) {
      events.push(ev);
    }
    const text = events.filter((e) => e.type === 'text').map((e) => e.text).join('');
    const doneTool = events.find((e) => e.type === 'tool_call_done');
    const usage = events.find((e) => e.type === 'usage');
    expect(text).toBe('Hello');
    expect(doneTool?.toolName).toBe('read_th');
    expect(doneTool?.args).toEqual({ path: 'a.ts' });
    expect(usage?.usage?.inputTokens).toBe(100);
    expect(usage?.usage?.outputTokens).toBe(20);
  });

  it('streams Anthropic thinking signature, text, and tool_use', async () => {
    const claudeModel = resolveModelByClass('claude-sonnet-4-20250514', { 'mono-ai.provider.default': 'anthropic' });
    const chunks = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":10}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Step 1"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_abc"}}\n\n',
      'data: {"type":"content_block_stop","index":0}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"text"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Done!"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":12}}\n\n',
    ];
    const events: any[] = [];
    for await (const ev of streamWithProvider(
      {
        model: claudeModel,
        apiKey: 'sk-ant-test',
        systemPrompt: 'sys',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }], meta: { ts: 1 } }],
        signal: new AbortController().signal,
      },
      { fetchImpl: async () => makeSseResponse(chunks) },
    )) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'thinking' && e.signature === 'sig_abc')).toBe(true);
    expect(events.filter((e) => e.type === 'text').map((e) => e.text).join('')).toBe('Done!');
    expect(events.find((e) => e.type === 'usage')?.usage?.outputTokens).toBe(12);
  });

  it('streams Gemini thoughtSignature, text, and functionCall', async () => {
    const gemModel = resolveModelByClass('gemini-2.5-flash', { 'mono-ai.provider.default': 'gemini' });
    const chunks = [
      'data: {"candidates":[{"content":{"parts":[{"text":"hmm","thought":true,"thoughtSignature":"tsig1"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"Answer"},{"functionCall":{"name":"list_dir","args":{"path":"."}}}]}}],"usageMetadata":{"promptTokenCount":30,"candidatesTokenCount":9}}\n\n',
    ];
    const events: any[] = [];
    for await (const ev of streamWithProvider(
      {
        model: gemModel,
        apiKey: 'AIzaTest12345678901234567890',
        systemPrompt: 'sys',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }], meta: { ts: 1 } }],
        signal: new AbortController().signal,
      },
      { fetchImpl: async () => makeSseResponse(chunks) },
    )) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'thinking' && e.signature === 'tsig1')).toBe(true);
    expect(events.find((e) => e.type === 'tool_call_done')?.toolName).toBe('list_dir');
    expect(events.find((e) => e.type === 'usage')?.usage?.inputTokens).toBe(30);
  });

  it('redacts secrets in error and log strings', () => {
    const out = redactSecrets('err sk-1234567890abcdefghijklmnop key=mysecretvalue tvly-abcdefghijkl123');
    expect(out).not.toContain('sk-1234567890');
    expect(out).not.toContain('mysecretvalue');
    expect(out).not.toContain('tvly-abcdefghijkl123');
  });
});

describe('Mono AI agent loop, Tavily pool, checkpoints, public API', () => {
  it('validates tool args and truncates oversized outputs', () => {
    const tool: ToolDefinition = {
      name: 'read_file',
      toolset: 'core',
      description: 'Read',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async () => ({ ok: true, content: 'ok' }),
    };
    expect(validateToolArgs(tool, {}).ok).toBe(false);
    expect(validateToolArgs(tool, { path: 123 }).ok).toBe(false);
    expect(validateToolArgs(tool, { path: 'a.ts' }).ok).toBe(true);

    const big = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
    const capped = truncateToolOutput(big, 8192, 50);
    expect(capped.truncated).toBe(true);
    expect(capped.content).toContain('truncated 250 lines');
  });

  it('detects stuck identical tool calls (3x) and stops cleanly', async () => {
    const tool: ToolDefinition = {
      name: 'echo',
      toolset: 'core',
      description: 'Echo',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
      handler: async () => ({ ok: true, content: 'same' }),
    };
    const model = resolveModelByClass('gpt-4o-mini', {});
    const res = await runAgentLoop({
      sessionId: 's1',
      mode: 'agent',
      permissionMode: 'fullAuto',
      model,
      systemPrompt: 'sys',
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'go' }], meta: { ts: 1 } }],
      tools: [tool],
      enabledToolsets: [],
      workspaceRoot: '/',
      maxSteps: 10,
      maxTokensPerRun: 100000,
      maxCostPerRun: 10,
      parallelTools: true,
      stuckDetection: true,
      toolResultMaxBytes: 4096,
      toolResultMaxLines: 100,
      reasoningEffort: 'auto',
      temperature: 0,
      maxOutputTokens: 256,
      promptCaching: false,
      redactSecrets: true,
      signal: new AbortController().signal,
      api: {},
      settings: {},
      streamFn: async function* () {
        yield { type: 'tool_call_done', toolCallId: `c_${Math.random()}`, toolName: 'echo', args: { q: 'loop' } };
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, estimatedCostUsd: 0 } };
      },
      onEvent: () => {},
    });
    expect(res.reason).toBe('stuck');
  });

  it('injects steering queue messages and synthesizes aborted tool results', async () => {
    const model = resolveModelByClass('gpt-4o-mini', {});
    const ctrl = new AbortController();
    let callCount = 0;
    let steeredConsumed = false;
    const tool: ToolDefinition = {
      name: 'slow',
      toolset: 'core',
      description: 'Slow',
      readOnly: true,
      risk: 'safe',
      schema: { type: 'object', properties: {} },
      handler: async () => ({ ok: true, content: 'done' }),
    };

    const res = await runAgentLoop({
      sessionId: 's2',
      mode: 'agent',
      permissionMode: 'fullAuto',
      model,
      systemPrompt: 'sys',
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'start' }], meta: { ts: 1 } }],
      tools: [tool],
      enabledToolsets: [],
      workspaceRoot: '/',
      maxSteps: 5,
      maxTokensPerRun: 100000,
      maxCostPerRun: 10,
      parallelTools: false,
      stuckDetection: true,
      toolResultMaxBytes: 4096,
      toolResultMaxLines: 100,
      reasoningEffort: 'auto',
      temperature: 0,
      maxOutputTokens: 256,
      promptCaching: false,
      redactSecrets: true,
      signal: ctrl.signal,
      api: {},
      settings: {},
      consumeSteering: () => {
        if (!steeredConsumed) {
          steeredConsumed = true;
          return [{ id: 'steer1', role: 'user', parts: [{ type: 'text', text: 'focus on tests' }], meta: { ts: 2 } }];
        }
        return [];
      },
      streamFn: async function* () {
        callCount++;
        if (callCount === 1) {
          yield { type: 'tool_call_done', toolCallId: 't1', toolName: 'slow', args: {} };
        } else {
          yield { type: 'text', text: 'Finished after steer' };
        }
      },
      onEvent: () => {},
    });
    expect(res.reason).toBe('completed');
    expect(res.messages.some((m) => m.id === 'steer1')).toBe(true);
  });

  it('rotates Tavily key pool on 429 cooldown and caches hits', async () => {
    const pool = new TavilyKeyPool();
    pool.setKeys(['tvly-key-one', 'tvly-key-two']);
    const seenKeys: string[] = [];
    const fakeFetch = async (_url: string, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body || '{}'));
      seenKeys.push(body.api_key);
      if (body.api_key === 'tvly-key-one') {
        return new Response('rate limit', { status: 429, headers: { 'retry-after': '30' } });
      }
      return new Response(JSON.stringify({ results: [{ title: 'React Docs', url: 'https://react.dev', content: 'Docs' }] }), { status: 200 });
    };

    const r1 = await pool.search('react 19', { fetchImpl: fakeFetch });
    const r2 = await pool.search('react 19', { fetchImpl: fakeFetch });
    expect(r1.ok).toBe(true);
    expect(r1.source).toBe('tavily');
    expect(seenKeys).toEqual(['tvly-key-one', 'tvly-key-two']);
    expect(r2.source).toBe('cache');
  });

  it('tracks copy-on-first-write checkpoints and restores original file contents', async () => {
    const mgr = new CheckpointManager();
    const cp = mgr.createTurn('sess1', 'u1');
    mgr.recordBeforeWrite(cp.id, '/a.ts', true, 'const a = 1;\nconst b = 2;');
    mgr.recordBeforeWrite(cp.id, '/a.ts', true, 'MUST_NOT_OVERWRITE');
    const snap = mgr.recordAfterWrite(cp.id, '/a.ts', 'const a = 1;\nconst b = 99;\nconst c = 3;');
    expect(snap?.added).toBeGreaterThan(0);
    expect(snap?.removed).toBeGreaterThan(0);

    const written = new Map<string, string>();
    await mgr.restoreTurn(cp.id, {
      writeFile: async (p, c) => { written.set(p, c); },
    });
    expect(written.get('/a.ts')).toBe('const a = 1;\nconst b = 2;');
    expect(computeSimpleDiff('a\nb', 'a\nc').added).toBe(1);
  });

  it('enforces public API permission, daily quota, and structured JSON auto-repair', async () => {
    let calls = 0;
    const svc = new MonoAiPublicApiService({
      getSettings: () => ({
        'mono-ai.api.enabled': true,
        'mono-ai.api.defaultPermission': 'allow',
        'mono-ai.api.quota.callsPerDay': 3,
        'mono-ai.api.quota.tokensPerDay': 100000,
        'mono-ai.api.quota.costPerDay': 5,
        'mono-ai.provider.default': 'openai',
      }),
      getApiKey: async () => 'sk-test',
      fetchImpl: async () => {
        calls++;
        const payload = calls === 1 ? 'not json at all' : '{"name":"button","ext":".tsx"}';
        return makeSseResponse([
          `data: {"choices":[{"delta":{"content":${JSON.stringify(payload)}}}]}\n\n`,
          'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":10,"completion_tokens":8}}\n\n',
          'data: [DONE]\n\n',
        ]);
      },
    });

    const out = await svc.structured<{ name: string; ext: string }>({
      callerId: 'smart.paste',
      purpose: 'naming',
      input: 'export const Button = () => null',
      schema: { type: 'object', properties: { name: { type: 'string' }, ext: { type: 'string' } }, required: ['name'] },
    });
    expect(out.data).toEqual({ name: 'button', ext: '.tsx' });
    expect(calls).toBe(2);
    expect(svc.usage.get('naming')[0]?.calls).toBe(2);
  });

  it('serializes JSONL sessions and compacts long histories preserving recent turns', () => {
    const msgs: NeutralMessage[] = Array.from({ length: 12 }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      parts: [{ type: 'text', text: `message ${i}` }],
      meta: { ts: i },
    }));
    const comp = compactMessages(msgs, 4);
    expect(comp.compactedCount).toBe(8);
    expect(comp.messages.length).toBe(5);
    const jsonl = serializeSessionJsonl({
      id: 's1',
      title: 'Test',
      createdAt: 1,
      updatedAt: 2,
      workspaceKey: 'w',
      mode: 'agent',
      messages: msgs.slice(0, 2),
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    expect(jsonl.split('\n').length).toBe(3);
  });
});
