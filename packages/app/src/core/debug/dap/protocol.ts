// src/core/debug/dap/protocol.ts
// Debug Adapter Protocol (DAP 1.65+) TypeScript definitions.

export type DapMessageType = 'request' | 'response' | 'event';

export interface DapProtocolMessage {
  seq: number;
  type: DapMessageType | string;
}

export interface DapRequest<TArgs = Record<string, unknown>> extends DapProtocolMessage {
  type: 'request';
  command: string;
  arguments?: TArgs;
}

export interface DapResponse<TBody = Record<string, unknown>> extends DapProtocolMessage {
  type: 'response';
  request_seq: number;
  success: boolean;
  command: string;
  message?: string;
  body?: TBody;
}

export interface DapEvent<TBody = Record<string, unknown>> extends DapProtocolMessage {
  type: 'event';
  event: string;
  body?: TBody;
}

export type DapMessage = DapRequest<any> | DapResponse<any> | DapEvent<any>;

export interface DapExceptionBreakpointsFilter {
  filter: string;
  label: string;
  description?: string;
  default?: boolean;
  supportsCondition?: boolean;
  conditionDescription?: string;
}

export interface DapCapabilities {
  supportsConfigurationDoneRequest?: boolean;
  supportsFunctionBreakpoints?: boolean;
  supportsConditionalBreakpoints?: boolean;
  supportsHitConditionalBreakpoints?: boolean;
  supportsEvaluateForHovers?: boolean;
  exceptionBreakpointFilters?: DapExceptionBreakpointsFilter[];
  supportsStepBack?: boolean;
  supportsSetVariable?: boolean;
  supportsRestartFrame?: boolean;
  supportsGotoTargetsRequest?: boolean;
  supportsCompletionsRequest?: boolean;
  supportsRestartRequest?: boolean;
  supportsExceptionOptions?: boolean;
  supportsValueFormattingOptions?: boolean;
  supportsExceptionInfoRequest?: boolean;
  supportTerminateDebuggee?: boolean;
  supportSuspendDebuggee?: boolean;
  supportsDelayedStackTraceLoading?: boolean;
  supportsLogPoints?: boolean;
  supportsSetExpression?: boolean;
  supportsTerminateRequest?: boolean;
  supportsDataBreakpoints?: boolean;
  supportsCancelRequest?: boolean;
  supportsBreakpointLocationsRequest?: boolean;
  supportsClipboardContext?: boolean;
  supportsSteppingGranularity?: boolean;
}

export interface DapInitializeRequestArguments {
  clientID?: string;
  clientName?: string;
  adapterID: string;
  locale?: string;
  linesStartAt1?: boolean;
  columnsStartAt1?: boolean;
  pathFormat?: 'path' | 'uri';
  supportsVariableType?: boolean;
  supportsVariablePaging?: boolean;
  supportsRunInTerminalRequest?: boolean;
  supportsMemoryReferences?: boolean;
  supportsProgressReporting?: boolean;
  supportsInvalidatedEvent?: boolean;
  supportsStartDebuggingRequest?: boolean;
}

export interface DapSource {
  name?: string;
  path?: string;
  sourceReference?: number;
  presentationHint?: 'normal' | 'emphasize' | 'deemphasize';
  origin?: string;
  sources?: DapSource[];
  adapterData?: unknown;
}

export interface DapSourceBreakpoint {
  line: number;
  column?: number;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
}

export interface DapFunctionBreakpoint {
  name: string;
  condition?: string;
  hitCondition?: string;
}

export interface DapDataBreakpoint {
  dataId: string;
  accessType?: 'read' | 'write' | 'readWrite';
  condition?: string;
  hitCondition?: string;
}

export interface DapBreakpoint {
  id?: number;
  verified: boolean;
  message?: string;
  source?: DapSource;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  reason?: 'pending' | 'failed' | string;
}

export interface DapThread {
  id: number;
  name: string;
}

export interface DapStackFrame {
  id: number;
  name: string;
  source?: DapSource;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  canRestart?: boolean;
  presentationHint?: 'normal' | 'label' | 'subtle';
}

export interface DapScope {
  name: string;
  presentationHint?: 'arguments' | 'locals' | 'registers' | 'returnValue' | string;
  variablesReference: number;
  namedVariables?: number;
  indexedVariables?: number;
  expensive: boolean;
  source?: DapSource;
  line?: number;
  column?: number;
}

export interface DapVariable {
  name: string;
  value: string;
  type?: string;
  evaluateName?: string;
  variablesReference: number;
  namedVariables?: number;
  indexedVariables?: number;
  memoryReference?: string;
}

export interface DapEvaluateResponse {
  result: string;
  type?: string;
  variablesReference: number;
  namedVariables?: number;
  indexedVariables?: number;
  memoryReference?: string;
}

export interface DapCompletionItem {
  label: string;
  text?: string;
  sortText?: string;
  detail?: string;
  type?: string;
  start?: number;
  length?: number;
}

export interface DapExceptionInfoResponse {
  exceptionId: string;
  description?: string;
  breakMode: 'never' | 'always' | 'unhandled' | 'userUnhandled';
  details?: {
    message?: string;
    typeName?: string;
    fullTypeName?: string;
    stackTrace?: string;
  };
}

export interface DapGotoTarget {
  id: number;
  label: string;
  line: number;
  column?: number;
}

export interface DapStoppedEventBody {
  reason: 'step' | 'breakpoint' | 'exception' | 'pause' | 'entry' | 'goto' | 'function breakpoint' | 'data breakpoint' | string;
  description?: string;
  threadId?: number;
  preserveFocusHint?: boolean;
  text?: string;
  allThreadsStopped?: boolean;
  hitBreakpointIds?: number[];
}

export interface DapOutputEventBody {
  category?: 'console' | 'important' | 'stdout' | 'stderr' | 'telemetry' | string;
  output: string;
  group?: 'start' | 'startCollapsed' | 'end';
  variablesReference?: number;
  source?: DapSource;
  line?: number;
  column?: number;
  data?: unknown;
}

export interface DapRunInTerminalRequestArguments {
  kind?: 'integrated' | 'external';
  title?: string;
  cwd: string;
  args: string[];
  env?: Record<string, string | null>;
  argsCanBeInterpretedByShell?: boolean;
}

export interface DapStartDebuggingRequestArguments {
  configuration: Record<string, unknown>;
  request: 'launch' | 'attach';
}
