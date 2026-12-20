// Neutral Pi-referenced agent loop:
// - Parallel read-only tools, serial write/exec tools
// - JSON-schema argument validation
// - Steering queue (injected after current tool batch) & follow-up queue (after agent_end)
// - Abort consistency (synthesizes `aborted` toolResult for any started call)
// - Stuck detection (same tool+args x3 or same error x3)
// - Step, token, and cost budgets

import type {
  AgentEvent,
  AgentMode,
  ApprovalDecision,
  ApprovalRequest,
  ModelSpec,
  NeutralMessage,
  PermissionMode,
  ProviderStreamChunk,
  ProviderStreamRequest,
  QuestionRequest,
  ReasoningEffort,
  TokenUsage,
  ToolCallPart,
  ToolContext,
  ToolDefinition,
  ToolResultPart,
} from '../types';
import { estimateTokens } from '../providers/catalog';
import { safeJsonParse } from '../providers/sse';
import { redactSecrets } from '../providers/redact';

export type ProviderStreamFn = (
  req: ProviderStreamRequest,
) => AsyncGenerator<ProviderStreamChunk, void, unknown>;

export interface AgentLoopConfig {
  sessionId: string;
  mode: AgentMode;
  permissionMode: PermissionMode;
  model: ModelSpec;
  apiKey?: string;
  baseUrl?: string;
  systemPrompt: string;
  messages: NeutralMessage[];
  tools: ToolDefinition[];
  enabledToolsets: string[];
  workspaceRoot: string;
  maxSteps: number;
  maxTokensPerRun: number;
  maxCostPerRun: number;
  parallelTools: boolean;
  stuckDetection: boolean;
  toolResultMaxBytes: number;
  toolResultMaxLines: number;
  reasoningEffort: ReasoningEffort;
  temperature: number;
  maxOutputTokens: number;
  promptCaching: boolean;
  redactSecrets: boolean;
  signal: AbortSignal;
  api: any;
  settings: Record<string, any>;
  streamFn: ProviderStreamFn;
  onEvent: (ev: AgentEvent) => void;
  consumeSteering?: () => NeutralMessage[];
  requestApproval?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  askUser?: (req: QuestionRequest) => Promise<string>;
  recordCheckpoint?: (filePath: string) => Promise<void>;
  enableToolset?: (toolsetId: string) => void;
  sessionAllowedTools?: Set<string>;
}

export function validateToolArgs(
  tool: ToolDefinition,
  args: Record<string, any>,
): { ok: true; value: Record<string, any> } | { ok: false; error: string } {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: `Invalid arguments for ${tool.name}: expected JSON object.` };
  }
  const required = tool.schema.required || [];
  for (const key of required) {
    if (args[key] === undefined || args[key] === null || args[key] === '') {
      return { ok: false, error: `Missing required argument '${key}' for tool '${tool.name}'.` };
    }
  }
  for (const [key, spec] of Object.entries(tool.schema.properties || {})) {
    const val = args[key];
    if (val === undefined) continue;
    const allowedTypes = Array.isArray(spec.type) ? spec.type : spec.type ? [spec.type] : [];
    if (allowedTypes.length > 0) {
      const actual = Array.isArray(val) ? 'array' : val === null ? 'null' : typeof val;
      if (!allowedTypes.includes(actual)) {
        return {
          ok: false,
          error: `Argument '${key}' for '${tool.name}' expected ${allowedTypes.join('|')}, got ${actual}.`,
        };
      }
    }
    if (spec.enum && !spec.enum.includes(val)) {
      return {
        ok: false,
        error: `Argument '${key}' for '${tool.name}' must be one of: ${spec.enum.join(', ')}.`,
      };
    }
  }
  return { ok: true, value: args };
}

export function truncateToolOutput(
  content: string,
  maxBytes: number,
  maxLines: number,
): { content: string; truncated: boolean } {
  const safe = content ?? '';
  const lines = safe.split('\n');
  let truncated = false;
  let result = safe;
  if (lines.length > maxLines) {
    const omitted = lines.length - maxLines;
    result = `${lines.slice(0, maxLines).join('\n')}\n…truncated ${omitted} lines, use read_file range or refine query`;
    truncated = true;
  }
  if (result.length > maxBytes) {
    const omittedBytes = result.length - maxBytes;
    result = `${result.slice(0, maxBytes)}\n…truncated ${omittedBytes} bytes, use read_file range`;
    truncated = true;
  }
  return { content: result, truncated };
}

function shouldAskPermission(
  tool: ToolDefinition,
  permissionMode: PermissionMode,
  sessionAllowed?: Set<string>,
): boolean {
  if (tool.readOnly || tool.risk === 'safe') return false;
  if (sessionAllowed?.has(tool.name)) return false;
  if (permissionMode === 'fullAuto') return false;
  if (permissionMode === 'askAll') return true;
  if (permissionMode === 'readOnly') return true;
  // autoEdit: allow file writes automatically, ask before exec/network mutations
  return tool.risk === 'exec' || tool.risk === 'network';
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function runAgentLoop(config: AgentLoopConfig): Promise<{
  messages: NeutralMessage[];
  usage: TokenUsage;
  reason: 'completed' | 'aborted' | 'max_steps' | 'budget' | 'stuck' | 'error';
}> {
  const history: NeutralMessage[] = [...config.messages];
  const totalUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, estimatedCostUsd: 0 };
  const toolMap = new Map<string, ToolDefinition>(config.tools.map((t) => [t.name, t]));
  const sessionAllowed = config.sessionAllowedTools ?? new Set<string>();
  const callSignatureCounts = new Map<string, number>();
  const errorCounts = new Map<string, number>();

  config.onEvent({ type: 'agent_start', sessionId: config.sessionId, mode: config.mode });

  let reason: 'completed' | 'aborted' | 'max_steps' | 'budget' | 'stuck' | 'error' = 'completed';
  let stuckError = false;

  try {
    for (let turnIndex = 0; turnIndex < config.maxSteps; turnIndex++) {
      if (config.signal.aborted) {
        reason = 'aborted';
        break;
      }

      // Check run budget before each turn
      if (
        (config.maxTokensPerRun > 0 && totalUsage.inputTokens + totalUsage.outputTokens >= config.maxTokensPerRun) ||
        (config.maxCostPerRun > 0 && (totalUsage.estimatedCostUsd ?? 0) >= config.maxCostPerRun)
      ) {
        reason = 'budget';
        break;
      }

      config.onEvent({ type: 'turn_start', turnIndex });
      const msgId = createId('asst');
      config.onEvent({ type: 'message_start', messageId: msgId, role: 'assistant' });

      const textChunks: string[] = [];
      let thinkingText = '';
      let thinkingSignature: string | undefined;
      const thinkingStart = Date.now();
      const toolCalls: ToolCallPart[] = [];
      const rawArgsByCall = new Map<string, { name: string; raw: string }>();
      let turnUsage: TokenUsage | undefined;

      const req: ProviderStreamRequest = {
        model: config.model,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        systemPrompt: config.systemPrompt,
        messages: history,
        tools: config.tools.length > 0 ? config.tools : undefined,
        temperature: config.temperature,
        maxOutputTokens: config.maxOutputTokens,
        reasoningEffort: config.reasoningEffort,
        cacheKey: config.sessionId,
        promptCaching: config.promptCaching,
        signal: config.signal,
      };

      for await (const chunk of config.streamFn(req)) {
        if (config.signal.aborted) break;
        if (chunk.type === 'text' && chunk.text) {
          textChunks.push(chunk.text);
          config.onEvent({ type: 'message_delta', messageId: msgId, deltaKind: 'text', text: chunk.text });
        } else if (chunk.type === 'thinking') {
          if (chunk.text) {
            thinkingText += chunk.text;
            config.onEvent({ type: 'message_delta', messageId: msgId, deltaKind: 'thinking', text: chunk.text });
          }
          if (chunk.signature) thinkingSignature = chunk.signature;
        } else if (chunk.type === 'tool_call_delta' && chunk.toolCallId) {
          const prev = rawArgsByCall.get(chunk.toolCallId) ?? { name: chunk.toolName || '', raw: '' };
          if (chunk.toolName) prev.name = chunk.toolName;
          prev.raw += chunk.argsDelta || '';
          rawArgsByCall.set(chunk.toolCallId, prev);
          config.onEvent({
            type: 'message_delta',
            messageId: msgId,
            deltaKind: 'toolcall_args',
            toolCallId: chunk.toolCallId,
            toolName: prev.name,
            argsDelta: chunk.argsDelta,
          });
        } else if (chunk.type === 'tool_call_done' && chunk.toolCallId && chunk.toolName) {
          const parsed =
            chunk.args && typeof chunk.args === 'object'
              ? chunk.args
              : safeJsonParse<Record<string, any>>(chunk.argsDelta || '{}', {});
          toolCalls.push({
            type: 'toolCall',
            id: chunk.toolCallId,
            name: chunk.toolName,
            args: parsed,
            rawArgs: chunk.argsDelta,
          });
        } else if (chunk.type === 'usage' && chunk.usage) {
          turnUsage = chunk.usage;
        }
      }

      if (!turnUsage) {
        const estIn = estimateTokens(config.systemPrompt) + estimateTokens(JSON.stringify(history));
        const estOut = estimateTokens(textChunks.join('') + thinkingText + JSON.stringify(toolCalls));
        turnUsage = { inputTokens: estIn, outputTokens: estOut, estimatedCostUsd: 0 };
      }

      totalUsage.inputTokens += turnUsage.inputTokens;
      totalUsage.outputTokens += turnUsage.outputTokens;
      totalUsage.cachedTokens = (totalUsage.cachedTokens ?? 0) + (turnUsage.cachedTokens ?? 0);
      totalUsage.estimatedCostUsd = Number(
        ((totalUsage.estimatedCostUsd ?? 0) + (turnUsage.estimatedCostUsd ?? 0)).toFixed(6),
      );
      config.onEvent({ type: 'usage', usage: { ...totalUsage } });

      const parts: NeutralMessage['parts'] = [];
      if (thinkingText || thinkingSignature) {
        parts.push({
          type: 'thinking',
          text: thinkingText,
          signature: thinkingSignature,
          durationMs: Date.now() - thinkingStart,
        });
      }
      const joinedText = textChunks.join('');
      if (joinedText) parts.push({ type: 'text', text: joinedText });
      for (const tc of toolCalls) parts.push(tc);

      const assistantMsg: NeutralMessage = {
        id: msgId,
        parentId: history[history.length - 1]?.id ?? null,
        role: 'assistant',
        parts,
        meta: {
          provider: String(config.model.provider),
          model: config.model.id,
          usage: turnUsage,
          ts: Date.now(),
          aborted: config.signal.aborted || undefined,
        },
      };
      history.push(assistantMsg);
      config.onEvent({ type: 'message_end', message: assistantMsg });

      if (config.signal.aborted) {
        if (toolCalls.length > 0) {
          const abortedParts: ToolResultPart[] = toolCalls.map((tc) => ({
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: 'Tool call aborted by user.',
            meta: { aborted: true },
          }));
          const toolMsg: NeutralMessage = {
            id: createId('tool'),
            parentId: assistantMsg.id,
            role: 'tool',
            parts: abortedParts,
            meta: { ts: Date.now(), aborted: true },
          };
          history.push(toolMsg);
          for (const r of abortedParts) config.onEvent({ type: 'tool_end', callId: r.id, result: r });
          config.onEvent({ type: 'message_end', message: toolMsg });
        }
        reason = 'aborted';
        config.onEvent({ type: 'turn_end', turnIndex });
        break;
      }

      if (toolCalls.length === 0) {
        config.onEvent({ type: 'turn_end', turnIndex });
        reason = 'completed';
        break;
      }

      // Stuck detection check on identical tool+args
      if (config.stuckDetection) {
        for (const tc of toolCalls) {
          const sig = `${tc.name}:${JSON.stringify(tc.args)}`;
          const count = (callSignatureCounts.get(sig) ?? 0) + 1;
          callSignatureCounts.set(sig, count);
          if (count >= 3) {
            reason = 'stuck';
          }
        }
        if (reason === 'stuck') {
          config.onEvent({
            type: 'error',
            message: 'Stopped automatically: detected repeated identical tool calls (3×).',
            recoverable: true,
            code: 'stuck_detected',
          });
          config.onEvent({ type: 'turn_end', turnIndex });
          break;
        }
      }

      const executeSingle = async (tc: ToolCallPart): Promise<ToolResultPart> => {
        config.onEvent({ type: 'tool_start', call: tc });
        const start = Date.now();
        if (config.signal.aborted) {
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: 'Tool call aborted.',
            durationMs: 0,
            meta: { aborted: true },
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          return r;
        }

        const tool = toolMap.get(tc.name);
        if (!tool) {
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: `Unknown tool '${tc.name}'. Call tool_search to discover available tools.`,
            durationMs: Date.now() - start,
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          return r;
        }

        const validated = validateToolArgs(tool, tc.args);
        if (validated.ok === false) {
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: validated.error,
            durationMs: Date.now() - start,
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          return r;
        }

        let effectiveArgs = validated.value;
        if (config.mode === 'ask' && !tool.readOnly) {
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: `Tool '${tc.name}' is disabled in Ask mode (read-only).`,
            durationMs: Date.now() - start,
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          return r;
        }

        if (shouldAskPermission(tool, config.permissionMode, sessionAllowed)) {
          if (config.permissionMode === 'readOnly') {
            const r: ToolResultPart = {
              type: 'toolResult',
              id: tc.id,
              name: tc.name,
              ok: false,
              content: `Blocked by readOnly permission mode.`,
              durationMs: Date.now() - start,
            };
            config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
            return r;
          }
          if (config.requestApproval) {
            const decision = await config.requestApproval({
              id: tc.id,
              toolName: tc.name,
              risk: tool.risk,
              summary: `${tool.name}(${JSON.stringify(effectiveArgs).slice(0, 120)})`,
              detail: JSON.stringify(effectiveArgs, null, 2),
              editableCommand: typeof effectiveArgs.command === 'string' ? effectiveArgs.command : undefined,
            });
            if (decision.action === 'deny') {
              const r: ToolResultPart = {
                type: 'toolResult',
                id: tc.id,
                name: tc.name,
                ok: false,
                content: decision.reason || 'Denied by user.',
                durationMs: Date.now() - start,
              };
              config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
              return r;
            }
            if (decision.action === 'allow_session') {
              sessionAllowed.add(tool.name);
            }
            if (decision.action === 'allow_once' && decision.editedCommand !== undefined && typeof effectiveArgs.command === 'string') {
              effectiveArgs = { ...effectiveArgs, command: decision.editedCommand };
            }
          }
        }

        const ctx: ToolContext = {
          signal: config.signal,
          workspaceRoot: config.workspaceRoot,
          mode: config.mode,
          permissionMode: config.permissionMode,
          turnId: msgId,
          sessionId: config.sessionId,
          onProgress: (text) => config.onEvent({ type: 'tool_progress', callId: tc.id, text }),
          requestApproval: config.requestApproval,
          askUser: config.askUser,
          recordCheckpoint: config.recordCheckpoint,
          enableToolset: config.enableToolset,
          enabledToolsets: config.enabledToolsets,
          api: config.api,
          settings: config.settings,
        };

        try {
          const out = await tool.handler(effectiveArgs, ctx);
          const redacted = redactSecrets(out.content, config.redactSecrets);
          const capped = truncateToolOutput(redacted, config.toolResultMaxBytes, config.toolResultMaxLines);
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: out.ok,
            content: capped.content,
            truncated: capped.truncated || undefined,
            durationMs: Date.now() - start,
            meta: out.meta,
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          if (!out.ok && config.stuckDetection) {
            const ek = `${tc.name}:${redacted.slice(0, 120)}`;
            const ec = (errorCounts.get(ek) ?? 0) + 1;
            errorCounts.set(ek, ec);
            if (ec >= 3) stuckError = true;
          }
          return r;
        } catch (err: any) {
          const msg = redactSecrets(err?.message || String(err), config.redactSecrets);
          const r: ToolResultPart = {
            type: 'toolResult',
            id: tc.id,
            name: tc.name,
            ok: false,
            content: config.signal.aborted ? 'Tool call aborted.' : `Tool error: ${msg}`,
            durationMs: Date.now() - start,
            meta: config.signal.aborted ? { aborted: true } : undefined,
          };
          config.onEvent({ type: 'tool_end', callId: tc.id, result: r });
          return r;
        }
      };

      // Partition read-only tools (parallelizable) and write/exec tools (serial)
      const readOnlyCalls: ToolCallPart[] = [];
      const serialCalls: ToolCallPart[] = [];
      for (const tc of toolCalls) {
        const def = toolMap.get(tc.name);
        if (config.parallelTools && def?.readOnly) readOnlyCalls.push(tc);
        else serialCalls.push(tc);
      }

      const results: ToolResultPart[] = [];
      if (readOnlyCalls.length > 0) {
        const parallelResults = await Promise.all(readOnlyCalls.map((tc) => executeSingle(tc)));
        results.push(...parallelResults);
      }
      for (const tc of serialCalls) {
        results.push(await executeSingle(tc));
      }

      const toolResultMsg: NeutralMessage = {
        id: createId('tool'),
        parentId: assistantMsg.id,
        role: 'tool',
        parts: results,
        meta: { ts: Date.now() },
      };
      history.push(toolResultMsg);
      config.onEvent({ type: 'message_end', message: toolResultMsg });
      config.onEvent({ type: 'turn_end', turnIndex });

      if (stuckError) {
        reason = 'stuck';
        config.onEvent({
          type: 'error',
          message: 'Stopped automatically: same tool error occurred 3 times.',
          recoverable: true,
          code: 'stuck_error',
        });
        break;
      }

      if (config.signal.aborted) {
        reason = 'aborted';
        break;
      }

      // Steering queue: inject any user steering messages after the current tool batch
      if (config.consumeSteering) {
        const steered = config.consumeSteering();
        for (const sMsg of steered) {
          history.push(sMsg);
          config.onEvent({ type: 'message_end', message: sMsg });
        }
      }

      if (turnIndex === config.maxSteps - 1) {
        reason = 'max_steps';
      }
    }
  } catch (err: any) {
    if (config.signal.aborted) {
      reason = 'aborted';
    } else {
      reason = 'error';
      config.onEvent({
        type: 'error',
        message: redactSecrets(err?.message || String(err), config.redactSecrets),
        recoverable: Boolean(err?.normalized?.retryable),
      });
    }
  }

  config.onEvent({ type: 'agent_end', reason, usage: { ...totalUsage } });
  return { messages: history, usage: totalUsage, reason };
}
