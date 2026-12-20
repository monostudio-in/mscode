// Neutral message, event, tool, provider, and session types for Mono AI (Pi-referenced design).

export type AgentMode = 'ask' | 'plan' | 'agent';
export type PermissionMode = 'readOnly' | 'askAll' | 'autoEdit' | 'fullAuto';
export type ReasoningEffort = 'auto' | 'low' | 'medium' | 'high';
export type ModelClass = 'fast' | 'balanced' | 'smart';
export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'openai-compat';
export type ToolRisk = 'safe' | 'write' | 'exec' | 'network';

export interface TextPart {
  type: 'text';
  text: string;
}

export interface ImagePart {
  type: 'image';
  mimeType: string;
  data: string; // base64 or data URL
  name?: string;
}

export interface FilePart {
  type: 'file';
  path: string;
  content: string;
  range?: { startLine: number; endLine: number };
}

export interface ThinkingPart {
  type: 'thinking';
  text: string;
  /** Provider-specific replay signature (Anthropic signature, Gemini thoughtSignature, OpenAI item id). */
  signature?: string;
  durationMs?: number;
}

export interface ToolCallPart {
  type: 'toolCall';
  id: string;
  name: string;
  args: Record<string, any>;
  rawArgs?: string;
}

export interface ToolResultPart {
  type: 'toolResult';
  id: string;
  name: string;
  ok: boolean;
  content: string;
  truncated?: boolean;
  durationMs?: number;
  meta?: Record<string, any>;
}

export type MessagePart =
  | TextPart
  | ImagePart
  | FilePart
  | ThinkingPart
  | ToolCallPart
  | ToolResultPart;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  estimatedCostUsd?: number;
}

export interface MessageMeta {
  provider?: string;
  model?: string;
  usage?: TokenUsage;
  ts: number;
  cacheKey?: string;
  checkpointId?: string;
  aborted?: boolean;
  error?: string;
}

export interface NeutralMessage {
  id: string;
  parentId?: string | null;
  role: 'user' | 'assistant' | 'tool';
  parts: MessagePart[];
  meta: MessageMeta;
}

export type AgentEvent =
  | { type: 'agent_start'; sessionId: string; mode: AgentMode }
  | { type: 'turn_start'; turnIndex: number }
  | { type: 'message_start'; messageId: string; role: 'assistant' }
  | {
      type: 'message_delta';
      messageId: string;
      deltaKind: 'text' | 'thinking' | 'toolcall_args';
      text?: string;
      toolCallId?: string;
      toolName?: string;
      argsDelta?: string;
    }
  | { type: 'message_end'; message: NeutralMessage }
  | { type: 'tool_start'; call: ToolCallPart }
  | { type: 'tool_progress'; callId: string; text: string }
  | { type: 'tool_end'; callId: string; result: ToolResultPart }
  | { type: 'turn_end'; turnIndex: number }
  | { type: 'compaction'; summary: string; compactedCount: number }
  | { type: 'retry'; attempt: number; delayMs: number; reason: string; provider?: string }
  | { type: 'error'; message: string; recoverable?: boolean; code?: string }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'agent_end'; reason: 'completed' | 'aborted' | 'max_steps' | 'budget' | 'stuck' | 'error'; usage: TokenUsage };

export interface ModelSpec {
  id: string;
  provider: ProviderKind | string;
  label: string;
  contextWindow: number;
  maxOutput: number;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  caching: boolean;
  priceInPerM: number;
  priceOutPerM: number;
  priceCachedPerM?: number;
  classHint?: ModelClass;
  baseUrl?: string;
}

export interface ToolSchema {
  type: 'object';
  properties: Record<string, { type?: string | string[]; description?: string; enum?: any[]; items?: any; default?: any }>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolContext {
  signal: AbortSignal;
  workspaceRoot: string;
  mode: AgentMode;
  permissionMode: PermissionMode;
  turnId: string;
  sessionId: string;
  onProgress?: (text: string) => void;
  requestApproval?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  askUser?: (req: QuestionRequest) => Promise<string>;
  recordCheckpoint?: (filePath: string) => Promise<void>;
  enableToolset?: (toolsetId: string) => void;
  enabledToolsets: string[];
  api: any;
  settings: Record<string, any>;
}

export interface ToolDefinition {
  name: string;
  toolset: 'core' | 'editor' | 'git' | 'terminal' | 'commands' | 'settings' | 'extensions' | 'web' | 'memory';
  description: string; // concise 1-line description for token efficiency
  schema: ToolSchema;
  readOnly: boolean;
  risk: ToolRisk;
  handler: (args: Record<string, any>, ctx: ToolContext) => Promise<{
    ok: boolean;
    content: string;
    meta?: Record<string, any>;
  }>;
}

export interface ApprovalRequest {
  id: string;
  toolName: string;
  risk: ToolRisk;
  summary: string;
  detail?: string;
  editableCommand?: string;
}

export type ApprovalDecision =
  | { action: 'allow_once'; editedCommand?: string }
  | { action: 'allow_session' }
  | { action: 'deny'; reason?: string };

export interface QuestionRequest {
  id: string;
  question: string;
  options?: string[];
}

export interface TodoItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface PlanState {
  title: string;
  steps: TodoItem[];
  approved?: boolean;
}

export interface FileDiffSnapshot {
  filePath: string;
  existed: boolean;
  before: string;
  after?: string;
  added: number;
  removed: number;
  kept?: boolean;
  undone?: boolean;
}

export interface TurnCheckpoint {
  id: string;
  sessionId: string;
  userMessageId: string;
  createdAt: number;
  files: Record<string, FileDiffSnapshot>;
}

export interface SessionRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  workspaceKey: string;
  mode: AgentMode;
  messages: NeutralMessage[];
  plan?: PlanState | null;
  todos?: TodoItem[];
  usage: TokenUsage;
}

export interface NormalizedProviderError {
  message: string;
  status?: number;
  retryable: boolean;
  retryAfterMs?: number;
  quotaExceeded?: boolean;
  authError?: boolean;
}

export interface ProviderStreamRequest {
  model: ModelSpec;
  apiKey?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  systemPrompt: string;
  messages: NeutralMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffort;
  cacheKey?: string;
  promptCaching?: boolean;
  timeoutMs?: number;
  signal: AbortSignal;
}

export interface ProviderStreamChunk {
  type: 'text' | 'thinking' | 'tool_call_delta' | 'tool_call_done' | 'usage' | 'done';
  text?: string;
  signature?: string;
  toolCallId?: string;
  toolName?: string;
  argsDelta?: string;
  args?: Record<string, any>;
  usage?: TokenUsage;
}
