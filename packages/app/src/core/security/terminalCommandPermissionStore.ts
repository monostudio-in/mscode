// src/core/security/terminalCommandPermissionStore.ts
import { create } from 'zustand';
import { parseCommandRisk, type ParsedCommandRisk } from './commandRiskParser';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

export type CommandExecutionSource = 'task' | 'extension' | 'installer' | 'workbench';

export const TERMINAL_ASK_SENSITIVE_STORAGE_KEY = 'terminal_ask_sensitive_commands';
export const TERMINAL_ASK_SENSITIVE_SETTING_KEY = 'terminal.security.askSensitiveCommands';
export const TERMINAL_TRUSTED_EXTENSIONS_STORAGE_KEY = 'mscode.terminal.trustedExtensions.v1';

export type CommandPermissionDecision = 'deny' | 'allow-once' | 'allow-session' | 'allow-always';

export interface CommandPermissionContext {
  source?: CommandExecutionSource;
  sourceLabel?: string;
  execType?: 'native' | 'proot';
  /** Human-readable intent shown prominently in the permission prompt. */
  reason?: string;
  /** Logical action/workflow group key scoped with `"Allow this session"` for non-critical commands. */
  groupKey?: string;
}

export interface PendingCommandPrompt {
  id: string;
  parsed: ParsedCommandRisk;
  source: CommandExecutionSource;
  sourceLabel?: string;
  execType?: 'native' | 'proot';
  reason?: string;
  groupKey?: string;
  resolve: (allowed: boolean) => void;
}

// Tier 2: In-memory Session Cache (cleared on app restart or Clear Session Permissions)
const sessionApprovedPatterns = new Set<string>();
const sessionApprovedGroups = new Set<string>();
const sessionApprovedExtensionModerate = new Set<string>();
let sessionApprovalCount = 0;

// Tier 3: Persistent Trusted Extensions Cache (survives app restarts)
function loadTrustedExtensions(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(TERMINAL_TRUSTED_EXTENSIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0));
  } catch {
    return new Set();
  }
}

const trustedExtensions = loadTrustedExtensions();

function saveTrustedExtensions(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      TERMINAL_TRUSTED_EXTENSIONS_STORAGE_KEY,
      JSON.stringify(Array.from(trustedExtensions)),
    );
  } catch {
    /* ignore */
  }
}

function makeTrustedKey(source: CommandExecutionSource, sourceLabel: string | undefined): string | null {
  const label = (sourceLabel || '').trim();
  if (!label) return null;
  if (source === 'extension') return label;
  return `${source}:${label}`;
}

export function isSourceAlwaysTrusted(
  source: CommandExecutionSource,
  sourceLabel: string | undefined,
): boolean {
  const key = makeTrustedKey(source, sourceLabel);
  if (!key) return false;
  return trustedExtensions.has(key);
}

export function trustSourceAlways(
  source: CommandExecutionSource,
  sourceLabel: string | undefined,
): boolean {
  const key = makeTrustedKey(source, sourceLabel);
  if (!key) return false;
  const added = !trustedExtensions.has(key);
  trustedExtensions.add(key);
  saveTrustedExtensions();
  return added;
}

export function revokeTrustedSource(
  source: CommandExecutionSource,
  sourceLabel: string | undefined,
): boolean {
  const key = makeTrustedKey(source, sourceLabel);
  if (!key) return false;
  const removed = trustedExtensions.delete(key);
  if (removed) saveTrustedExtensions();
  return removed;
}

export function getTrustedSources(): string[] {
  return Array.from(trustedExtensions);
}

export function clearTrustedSources(): void {
  trustedExtensions.clear();
  saveTrustedExtensions();
}

function makeGroupCacheKey(
  source: CommandExecutionSource,
  sourceLabel: string | undefined,
  groupKey: string,
): string {
  return `${source}:${sourceLabel || ''}:${groupKey}`;
}

function isPromptAutoAllowed(prompt: Pick<PendingCommandPrompt, 'source' | 'sourceLabel' | 'groupKey' | 'parsed'>): boolean {
  if (isSourceAlwaysTrusted(prompt.source, prompt.sourceLabel)) {
    return true;
  }
  if (sessionApprovedPatterns.has(prompt.parsed.signature)) {
    return true;
  }
  if (prompt.parsed.overallRisk !== 'critical') {
    if (
      prompt.groupKey &&
      sessionApprovedGroups.has(makeGroupCacheKey(prompt.source, prompt.sourceLabel, prompt.groupKey))
    ) {
      return true;
    }
    if (
      prompt.source === 'extension' &&
      prompt.sourceLabel &&
      sessionApprovedExtensionModerate.has(prompt.sourceLabel)
    ) {
      return true;
    }
  }
  return false;
}

export function readAskSensitiveCommands(): boolean {
  try {
    const settingVal = useSettingsStore.getState().settings?.[TERMINAL_ASK_SENSITIVE_SETTING_KEY];
    if (typeof settingVal === 'boolean') return settingVal;
  } catch {
    /* ignore */
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(TERMINAL_ASK_SENSITIVE_STORAGE_KEY);
      if (raw === 'false') return false;
      if (raw === 'true') return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function writeAskSensitiveCommands(ask: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TERMINAL_ASK_SENSITIVE_STORAGE_KEY, ask ? 'true' : 'false');
    }
  } catch {
    /* ignore */
  }
  try {
    const store = useSettingsStore.getState();
    if (store.settings?.[TERMINAL_ASK_SENSITIVE_SETTING_KEY] !== ask) {
      store.updateSetting(TERMINAL_ASK_SENSITIVE_SETTING_KEY, ask, 'user');
    }
  } catch {
    /* ignore */
  }
}

export function getSessionApprovedCount(): number {
  return sessionApprovalCount;
}

export function isPatternSessionApproved(signature: string): boolean {
  return sessionApprovedPatterns.has(signature);
}

export function approvePatternForSession(signature: string): void {
  if (signature && !sessionApprovedPatterns.has(signature)) {
    sessionApprovedPatterns.add(signature);
    sessionApprovalCount += 1;
    useCommandPermissionStore.setState({ sessionCount: sessionApprovalCount });
  }
}

export function clearSessionPermissions(): number {
  const prev = sessionApprovalCount;
  sessionApprovedPatterns.clear();
  sessionApprovedGroups.clear();
  sessionApprovedExtensionModerate.clear();
  sessionApprovalCount = 0;
  useCommandPermissionStore.setState({ sessionCount: 0 });
  return prev;
}

interface CommandPermissionState {
  activePrompt: PendingCommandPrompt | null;
  queue: PendingCommandPrompt[];
  sessionCount: number;
  enqueuePrompt: (prompt: PendingCommandPrompt) => void;
  respondActive: (decision: CommandPermissionDecision, askAlwaysNextTime?: boolean) => void;
}

export const useCommandPermissionStore = create<CommandPermissionState>((set, get) => ({
  activePrompt: null,
  queue: [],
  sessionCount: 0,

  enqueuePrompt: (prompt) => {
    set((state) => {
      if (!state.activePrompt) {
        return { activePrompt: prompt };
      }
      return { queue: [...state.queue, prompt] };
    });
  },

  respondActive: (decision, askAlwaysNextTime) => {
    const current = get().activePrompt;
    if (!current) return;

    if (typeof askAlwaysNextTime === 'boolean' && !askAlwaysNextTime) {
      writeAskSensitiveCommands(false);
    }

    if (decision === 'allow-always') {
      trustSourceAlways(current.source, current.sourceLabel);
      if (!sessionApprovedPatterns.has(current.parsed.signature)) {
        sessionApprovedPatterns.add(current.parsed.signature);
        sessionApprovalCount += 1;
      }
      if (current.source === 'extension' && current.sourceLabel) {
        sessionApprovedExtensionModerate.add(current.sourceLabel);
      }
    } else if (decision === 'allow-session') {
      let added = false;
      if (!sessionApprovedPatterns.has(current.parsed.signature)) {
        sessionApprovedPatterns.add(current.parsed.signature);
        added = true;
      }
      // Security Guard: Only moderate (non-critical) permissions widen to groupKey / extension scope.
      // Critical operations (e.g. rm -rf, dd, chmod 777, curl|sh) always require their own approval.
      if (current.parsed.overallRisk !== 'critical') {
        if (current.groupKey) {
          const gk = makeGroupCacheKey(current.source, current.sourceLabel, current.groupKey);
          if (!sessionApprovedGroups.has(gk)) {
            sessionApprovedGroups.add(gk);
            added = true;
          }
        }
        if (current.source === 'extension' && current.sourceLabel) {
          if (!sessionApprovedExtensionModerate.has(current.sourceLabel)) {
            sessionApprovedExtensionModerate.add(current.sourceLabel);
            added = true;
          }
        }
      }
      if (added) {
        sessionApprovalCount += 1;
      }
    }

    // Auto-resolve any already-queued prompts covered by the newly granted approval
    // so extensions that queued 4-5 commands in parallel don't re-prompt repeatedly.
    const autoApproved: PendingCommandPrompt[] = [];
    const remainingQueue: PendingCommandPrompt[] = [];
    for (const queued of get().queue) {
      if (decision !== 'deny' && isPromptAutoAllowed(queued)) {
        autoApproved.push(queued);
      } else {
        remainingQueue.push(queued);
      }
    }

    const [nextPrompt, ...restQueue] = remainingQueue;
    set({
      activePrompt: nextPrompt ?? null,
      queue: restQueue,
      sessionCount: sessionApprovalCount,
    });

    current.resolve(decision !== 'deny');
    for (const approved of autoApproved) {
      approved.resolve(true);
    }
  },
}));

/**
 * Evaluates a shell command against 3-tier security rules and prompts the user when
 * a background command from tasks, extensions, or installers has moderate or critical risk.
 */
export async function requestCommandPermission(
  commandOrParsed: string | ParsedCommandRisk,
  context: CommandPermissionContext = {},
): Promise<boolean> {
  const source: CommandExecutionSource = context.source ?? 'task';
  // Internal read-only workbench probes bypass modals
  if (source === 'workbench') {
    return true;
  }

  const parsed =
    typeof commandOrParsed === 'string'
      ? parseCommandRisk(commandOrParsed)
      : commandOrParsed;

  if (parsed.overallRisk === 'safe') {
    return true;
  }

  if (!readAskSensitiveCommands()) {
    return true;
  }

  if (isSourceAlwaysTrusted(source, context.sourceLabel)) {
    return true;
  }

  if (sessionApprovedPatterns.has(parsed.signature)) {
    return true;
  }

  if (parsed.overallRisk !== 'critical') {
    if (
      context.groupKey &&
      sessionApprovedGroups.has(makeGroupCacheKey(source, context.sourceLabel, context.groupKey))
    ) {
      return true;
    }
    if (
      source === 'extension' &&
      context.sourceLabel &&
      sessionApprovedExtensionModerate.has(context.sourceLabel)
    ) {
      return true;
    }
  }

  return await new Promise<boolean>((resolve) => {
    const id = `cmd-perm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const normalizedReason = typeof context.reason === 'string' ? context.reason.trim() : '';
    const normalizedGroup = typeof context.groupKey === 'string' ? context.groupKey.trim() : '';
    useCommandPermissionStore.getState().enqueuePrompt({
      id,
      parsed,
      source,
      sourceLabel: context.sourceLabel,
      execType: context.execType,
      reason: normalizedReason || undefined,
      groupKey: normalizedGroup || undefined,
      resolve,
    });
  });
}
