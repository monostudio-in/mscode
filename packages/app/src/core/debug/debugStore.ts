// src/core/debug/debugStore.ts
// Zustand store mirroring DebugSessionManager + VS Code-compatible context key synchronization.

import { create } from 'zustand';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import type { ExceptionFilterState, ManagedBreakpoint } from './BreakpointManager';
import type {
  DebugCompoundConfiguration,
  DebugConfiguration,
  LaunchInputDefinition,
} from './ConfigurationManager';
import type { ReplEntry, WatchExpressionItem } from './DebugModels';
import type { DebugSessionState } from './DebugSession';
import {
  debugSessionManager,
  type ActiveStackItem,
  type DebugCommandConfirmRequest,
  type DebugCommandConfirmResult,
} from './DebugSessionManager';
import type { DapCapabilities, DapExceptionInfoResponse, DapScope, DapThread } from './dap/protocol';
import {
  notifyDebugPanelConsoleActivated,
  notifyDebugPanelConsoleDeactivated,
  registerDebugPanelConsolePeer,
} from './consoleSyncMediator';

export interface DebugSessionSnapshot {
  id: string;
  type: string;
  name: string;
  request: string;
  state: DebugSessionState;
  parentSessionId?: string;
  capabilities: DapCapabilities;
  threads: DapThread[];
  stoppedThreadId?: number;
  stoppedReason?: string;
}

export type PhoneDebugSheetSnap = 'closed' | 'collapsed' | 'half' | 'expanded';
export type PhoneDebugSheetTab = 'variables' | 'watch' | 'callstack' | 'breakpoints' | 'console';
export type DebugPanelLocation = 'bottom' | 'bottom-floating' | 'top' | 'left' | 'right';

const VALID_DEBUG_LOCATIONS: ReadonlySet<string> = new Set([
  'bottom',
  'bottom-floating',
  'top',
  'left',
  'right',
]);

const DEBUG_PANEL_LOC_KEY = 'mscode.debug.panelLocation';
const DEBUG_PANEL_HEIGHT_KEY = 'mscode.debug.panelHeight';
const DEBUG_PANEL_WIDTH_KEY = 'mscode.debug.panelWidth';

function notifyLayoutResize(): void {
  if (typeof window !== 'undefined' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
}

export const DEBUG_PANEL_MIN_BAR_HEIGHT = 36;

export function clampDebugPanelHeight(height: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxH = Math.max(180, Math.floor(vh * 0.82));
  return Math.max(DEBUG_PANEL_MIN_BAR_HEIGHT, Math.min(maxH, Math.round(height)));
}

export function clampDebugPanelWidth(width: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const minW = Math.min(200, Math.max(140, Math.floor(vw * 0.35)));
  const maxW = Math.max(minW + 40, Math.floor(vw * 0.85));
  return Math.max(minW, Math.min(maxW, Math.round(width)));
}

function getDefaultDebugPanelLocationFromSettings(): DebugPanelLocation {
  try {
    const raw = useSettingsStore.getState().settings['debug.panel.defaultLocation'];
    if (typeof raw === 'string' && VALID_DEBUG_LOCATIONS.has(raw)) {
      return raw as DebugPanelLocation;
    }
  } catch {
    /* ignore in isolated unit tests */
  }
  return 'bottom';
}

function loadSavedPanelLocation(): DebugPanelLocation {
  try {
    const raw = localStorage.getItem(DEBUG_PANEL_LOC_KEY);
    if (raw && VALID_DEBUG_LOCATIONS.has(raw)) {
      return raw as DebugPanelLocation;
    }
  } catch {
    /* ignore */
  }
  return getDefaultDebugPanelLocationFromSettings();
}

function loadSavedPanelHeight(): number {
  try {
    const raw = localStorage.getItem(DEBUG_PANEL_HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= DEBUG_PANEL_MIN_BAR_HEIGHT && n <= 1200) {
      return clampDebugPanelHeight(n);
    }
  } catch {
    /* ignore */
  }
  return clampDebugPanelHeight(260);
}

function loadSavedPanelWidth(): number {
  try {
    const raw = localStorage.getItem(DEBUG_PANEL_WIDTH_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 140 && n <= 1600) return clampDebugPanelWidth(n);
  } catch {
    /* ignore */
  }
  return clampDebugPanelWidth(340);
}

interface PendingConfirm extends DebugCommandConfirmRequest {
  resolve: (result: DebugCommandConfirmResult) => void;
}

interface DebugStoreState {
  inDebugMode: boolean;
  debugState: 'inactive' | 'initializing' | 'running' | 'stopped';
  sessions: DebugSessionSnapshot[];
  activeSessionId: string | null;
  activeStackItem: ActiveStackItem | null;
  activeScopes: DapScope[];
  scopesVersion: number;
  activeExceptionInfo: DapExceptionInfoResponse | null;
  breakpoints: ManagedBreakpoint[];
  exceptionFilters: ExceptionFilterState[];
  allBreakpointsMuted: boolean;
  watches: WatchExpressionItem[];
  replEntries: ReplEntry[];
  replFilter: string;
  launchConfigurations: DebugConfiguration[];
  launchCompounds: DebugCompoundConfiguration[];
  launchInputs: LaunchInputDefinition[];
  selectedConfigName: string;
  selectedConfigIsExplicit: boolean;
  phoneSheetSnap: PhoneDebugSheetSnap;
  phoneSheetTab: PhoneDebugSheetTab;
  panelLocation: DebugPanelLocation;
  panelHeight: number;
  panelWidth: number;
  isPanelMinimized: boolean;
  autoMinimizedByTermisConsole: boolean;
  preAutoMinimizeSnap: 'half' | 'expanded';
  pendingConfirm: PendingConfirm | null;

  setSelectedConfigName: (name: string) => void;
  setReplFilter: (filter: string) => void;
  setLaunchData: (data: {
    configurations: DebugConfiguration[];
    compounds: DebugCompoundConfiguration[];
    inputs: LaunchInputDefinition[];
  }) => void;
  setPhoneSheetSnap: (snap: PhoneDebugSheetSnap) => void;
  setPhoneSheetTab: (tab: PhoneDebugSheetTab) => void;
  togglePhoneSheet: () => void;
  setPanelLocation: (location: DebugPanelLocation, persist?: boolean) => void;
  setPanelHeight: (height: number) => void;
  setPanelWidth: (width: number) => void;
  minimizePanel: () => void;
  minimizePanelWithRestoreHeight: (restoreHeight: number) => void;
  restorePanel: (tab?: PhoneDebugSheetTab) => void;
  closePanel: () => void;
  requestCommandConfirm: (req: DebugCommandConfirmRequest) => Promise<DebugCommandConfirmResult>;
  resolveCommandConfirm: (result: boolean | DebugCommandConfirmResult) => void;
  syncFromManager: () => void;
}

function buildSnapshot() {
  const sessions: DebugSessionSnapshot[] = debugSessionManager.getSessions().map((s) => ({
    id: s.id,
    type: s.type,
    name: s.name,
    request: s.request,
    state: s.state,
    parentSessionId: s.parentSession?.id,
    capabilities: { ...s.capabilities },
    threads: [...s.threads],
    stoppedThreadId: s.stoppedThreadId,
    stoppedReason: s.stoppedReason,
  }));

  const active = debugSessionManager.getActiveSession();
  const inDebugMode = sessions.length > 0;
  const debugState: 'inactive' | 'initializing' | 'running' | 'stopped' = !active
    ? 'inactive'
    : active.state === 'terminated'
      ? 'inactive'
      : active.state;

  const breakpoints = debugSessionManager.breakpoints.getAllBreakpoints();
  const exceptionFilters = debugSessionManager.breakpoints.getExceptionFilters();
  const allBreakpointsMuted = debugSessionManager.breakpoints.isAllMuted();

  // Sync VS Code-compatible context keys
  try {
    contextKeyService.setContext('inDebugMode', inDebugMode);
    contextKeyService.setContext('debugState', debugState);
    contextKeyService.setContext('debugType', active?.type ?? '');
    contextKeyService.setContext('debugConfigurationType', active?.configuration.type ?? '');
    contextKeyService.setContext('breakpointsExist', breakpoints.length > 0);
    contextKeyService.setContext('debuggersAvailable', debugSessionManager.hasAnyDebugger());
    contextKeyService.setContext('stepBackSupported', Boolean(active?.capabilities.supportsStepBack));
    contextKeyService.setContext('restartFrameSupported', Boolean(active?.capabilities.supportsRestartFrame));
    contextKeyService.setContext('canSetVariable', Boolean(active?.capabilities.supportsSetVariable));
  } catch {
    /* ignore in unit tests */
  }

  return {
    inDebugMode,
    debugState,
    sessions,
    activeSessionId: active?.id ?? null,
    activeStackItem: debugSessionManager.getActiveStackItem(),
    activeScopes: debugSessionManager.getActiveScopes(),
    scopesVersion: debugSessionManager.getScopesVersion(),
    activeExceptionInfo: debugSessionManager.getActiveExceptionInfo(),
    breakpoints,
    exceptionFilters,
    allBreakpointsMuted,
    watches: debugSessionManager.watches.getAll(),
    replEntries: debugSessionManager.repl.getEntries(),
  };
}

// In-memory session override for header dock switches (resets on app restart or settings change).
let sessionPanelLocationOverride: DebugPanelLocation | null = null;

export const useDebugStore = create<DebugStoreState>((set, get) => ({
  ...buildSnapshot(),
  replFilter: '',
  launchConfigurations: [],
  launchCompounds: [],
  launchInputs: [],
  selectedConfigName: '',
  selectedConfigIsExplicit: false,
  phoneSheetSnap: 'closed',
  phoneSheetTab: 'variables',
  panelLocation: loadSavedPanelLocation(),
  panelHeight: loadSavedPanelHeight(),
  panelWidth: loadSavedPanelWidth(),
  isPanelMinimized: false,
  autoMinimizedByTermisConsole: false,
  preAutoMinimizeSnap: 'half',
  pendingConfirm: null,

  setSelectedConfigName: (name) => set({ selectedConfigName: name, selectedConfigIsExplicit: true }),
  setReplFilter: (filter) => set({ replFilter: filter }),

  setLaunchData: ({ configurations, compounds, inputs }) => {
    const prevSelected = get().selectedConfigName;
    const prevExplicit = get().selectedConfigIsExplicit;
    const allNames = [...configurations.map((c) => c.name), ...compounds.map((c) => c.name)];
    const keepPrev = prevExplicit && allNames.includes(prevSelected);
    const nextSelected = keepPrev ? prevSelected : allNames[0] ?? '';
    set({
      launchConfigurations: configurations,
      launchCompounds: compounds,
      launchInputs: inputs,
      selectedConfigName: nextSelected,
      selectedConfigIsExplicit: keepPrev,
    });
  },

  setPhoneSheetSnap: (snap) => {
    const prev = get();
    const nextMinimized = snap === 'collapsed';
    if (
      prev.phoneSheetSnap === snap &&
      prev.isPanelMinimized === nextMinimized &&
      (!prev.autoMinimizedByTermisConsole || nextMinimized)
    ) {
      return;
    }
    const wasAutoMinimized = prev.autoMinimizedByTermisConsole;
    const wasConsoleOpen =
      prev.inDebugMode &&
      prev.phoneSheetSnap !== 'closed' &&
      !prev.isPanelMinimized &&
      prev.phoneSheetTab === 'console';
    const willBeOpen = prev.inDebugMode && snap !== 'closed' && snap !== 'collapsed';

    let nextLoc = prev.panelLocation;
    if (prev.phoneSheetSnap === 'closed' && snap !== 'closed') {
      nextLoc = sessionPanelLocationOverride ?? loadSavedPanelLocation();
    }
    set({
      phoneSheetSnap: snap,
      isPanelMinimized: nextMinimized,
      autoMinimizedByTermisConsole: nextMinimized ? prev.autoMinimizedByTermisConsole : false,
      panelLocation: nextLoc,
      panelHeight: clampDebugPanelHeight(prev.panelHeight),
      panelWidth: clampDebugPanelWidth(prev.panelWidth),
    });
    notifyLayoutResize();

    if (willBeOpen && prev.phoneSheetTab === 'console' && !wasAutoMinimized) {
      notifyDebugPanelConsoleActivated();
    } else if (wasConsoleOpen && !willBeOpen) {
      notifyDebugPanelConsoleDeactivated();
    }
  },

  setPhoneSheetTab: (tab) => {
    const prev = get();
    const oldTab = prev.phoneSheetTab;
    if (oldTab === tab) return;
    const isCurrentlyOpen = prev.inDebugMode && prev.phoneSheetSnap !== 'closed' && !prev.isPanelMinimized;
    set({ phoneSheetTab: tab });
    if (isCurrentlyOpen) {
      if (tab === 'console') {
        notifyDebugPanelConsoleActivated();
      } else if (oldTab === 'console') {
        notifyDebugPanelConsoleDeactivated();
      }
    }
  },

  togglePhoneSheet: () => {
    const { phoneSheetSnap, isPanelMinimized } = get();
    if (phoneSheetSnap === 'closed' || isPanelMinimized) {
      get().restorePanel();
    } else {
      get().closePanel();
    }
  },

  setPanelLocation: (location, persist = true) => {
    if (!VALID_DEBUG_LOCATIONS.has(location)) return;
    if (persist) {
      sessionPanelLocationOverride = null;
      try {
        localStorage.setItem(DEBUG_PANEL_LOC_KEY, location);
      } catch {
        /* ignore */
      }
    } else {
      sessionPanelLocationOverride = location;
    }
    set((prev) => ({
      panelLocation: location,
      panelHeight: clampDebugPanelHeight(prev.panelHeight),
      panelWidth: clampDebugPanelWidth(prev.panelWidth),
    }));
    notifyLayoutResize();
  },

  setPanelHeight: (height) => {
    const clamped = clampDebugPanelHeight(height);
    set({ panelHeight: clamped });
    try {
      localStorage.setItem(DEBUG_PANEL_HEIGHT_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  },

  setPanelWidth: (width) => {
    const clamped = clampDebugPanelWidth(width);
    set({ panelWidth: clamped });
    try {
      localStorage.setItem(DEBUG_PANEL_WIDTH_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  },

  minimizePanel: () => {
    const prev = get();
    if (prev.phoneSheetSnap === 'closed') return;
    const wasConsoleOpen =
      prev.inDebugMode && !prev.isPanelMinimized && prev.phoneSheetTab === 'console';
    set({
      isPanelMinimized: true,
      phoneSheetSnap: 'collapsed',
      autoMinimizedByTermisConsole: false,
    });
    notifyLayoutResize();
    if (wasConsoleOpen) {
      notifyDebugPanelConsoleDeactivated();
    }
  },

  minimizePanelWithRestoreHeight: (restoreHeight) => {
    const prev = get();
    if (prev.phoneSheetSnap === 'closed') return;
    const wasConsoleOpen =
      prev.inDebugMode && !prev.isPanelMinimized && prev.phoneSheetTab === 'console';
    const clampedRestore = clampDebugPanelHeight(restoreHeight);
    set({
      panelHeight: clampedRestore,
      isPanelMinimized: true,
      phoneSheetSnap: 'collapsed',
      autoMinimizedByTermisConsole: false,
    });
    try {
      localStorage.setItem(DEBUG_PANEL_HEIGHT_KEY, String(clampedRestore));
    } catch {
      /* ignore */
    }
    notifyLayoutResize();
    if (wasConsoleOpen) {
      notifyDebugPanelConsoleDeactivated();
    }
  },

  restorePanel: (tab) => {
    const prev = get();
    const wasAutoMinimized = prev.autoMinimizedByTermisConsole;
    const nextTab = tab ?? prev.phoneSheetTab;
    const nextLoc =
      prev.phoneSheetSnap === 'closed'
        ? (sessionPanelLocationOverride ?? loadSavedPanelLocation())
        : prev.panelLocation;
    const nextSnap =
      prev.phoneSheetSnap === 'collapsed' && prev.preAutoMinimizeSnap
        ? prev.preAutoMinimizeSnap
        : prev.phoneSheetSnap === 'expanded'
          ? 'expanded'
          : 'half';
    set({
      phoneSheetSnap: nextSnap,
      isPanelMinimized: false,
      autoMinimizedByTermisConsole: false,
      panelLocation: nextLoc,
      phoneSheetTab: nextTab,
      panelHeight: clampDebugPanelHeight(prev.panelHeight),
      panelWidth: clampDebugPanelWidth(prev.panelWidth),
    });
    notifyLayoutResize();

    const switchingToConsoleFromAnotherTab = tab !== undefined && tab === 'console' && prev.phoneSheetTab !== 'console';
    if (nextTab === 'console' && (!wasAutoMinimized || switchingToConsoleFromAnotherTab)) {
      notifyDebugPanelConsoleActivated();
    } else if (prev.phoneSheetTab === 'console' && nextTab !== 'console') {
      notifyDebugPanelConsoleDeactivated();
    }
  },

  closePanel: () => {
    const prev = get();
    const wasConsoleOpen =
      prev.inDebugMode &&
      prev.phoneSheetSnap !== 'closed' &&
      !prev.isPanelMinimized &&
      prev.phoneSheetTab === 'console';
    set({
      phoneSheetSnap: 'closed',
      isPanelMinimized: false,
      autoMinimizedByTermisConsole: false,
    });
    notifyLayoutResize();
    if (wasConsoleOpen) {
      notifyDebugPanelConsoleDeactivated();
    }
  },

  requestCommandConfirm: (req) =>
    new Promise<DebugCommandConfirmResult>((resolve) => {
      set({ pendingConfirm: { ...req, resolve } });
    }),

  resolveCommandConfirm: (result) => {
    const pending = get().pendingConfirm;
    set({ pendingConfirm: null });
    if (!pending) return;
    const normalized: DebugCommandConfirmResult =
      typeof result === 'boolean'
        ? { allowed: result }
        : {
            allowed: Boolean(result?.allowed),
            alwaysAllowForExtension: Boolean(result?.alwaysAllowForExtension),
          };
    pending.resolve(normalized);
  },

  syncFromManager: () => {
    const snap = buildSnapshot();
    set((prev) => ({
      ...snap,
      phoneSheetSnap: !snap.inDebugMode ? 'closed' : prev.phoneSheetSnap,
      isPanelMinimized: !snap.inDebugMode ? false : prev.isPanelMinimized,
      autoMinimizedByTermisConsole: !snap.inDebugMode ? false : prev.autoMinimizedByTermisConsole,
    }));
  },
}));

registerDebugPanelConsolePeer({
  isConsoleOpen: () => {
    const s = useDebugStore.getState();
    return s.inDebugMode && s.phoneSheetSnap !== 'closed' && !s.isPanelMinimized && s.phoneSheetTab === 'console';
  },
  isAutoMinimized: () => {
    const s = useDebugStore.getState();
    return s.inDebugMode && s.phoneSheetSnap !== 'closed' && s.isPanelMinimized && s.autoMinimizedByTermisConsole;
  },
  autoMinimize: () => {
    const s = useDebugStore.getState();
    if (!s.inDebugMode || s.phoneSheetSnap === 'closed' || s.isPanelMinimized) return;
    const savedSnap: 'half' | 'expanded' = s.phoneSheetSnap === 'expanded' ? 'expanded' : 'half';
    useDebugStore.setState({
      preAutoMinimizeSnap: savedSnap,
      phoneSheetSnap: 'collapsed',
      isPanelMinimized: true,
      autoMinimizedByTermisConsole: true,
    });
    notifyLayoutResize();
  },
  autoExpand: () => {
    const s = useDebugStore.getState();
    if (!s.inDebugMode || s.phoneSheetSnap === 'closed' || !s.autoMinimizedByTermisConsole) return;
    const restoreSnap = s.preAutoMinimizeSnap === 'expanded' ? 'expanded' : 'half';
    useDebugStore.setState({
      phoneSheetSnap: restoreSnap,
      isPanelMinimized: false,
      autoMinimizedByTermisConsole: false,
      panelHeight: clampDebugPanelHeight(s.panelHeight),
      panelWidth: clampDebugPanelWidth(s.panelWidth),
    });
    notifyLayoutResize();
  },
});

let storeBound = false;
export function bindDebugStore(): void {
  if (storeBound) return;
  storeBound = true;
  const sync = () => useDebugStore.getState().syncFromManager();
  debugSessionManager.onDidChangeState(sync);
  debugSessionManager.configurations.onDidChangeContributedDebuggers(sync);
  debugSessionManager.watches.onDidChange(sync);
  debugSessionManager.repl.onDidChange(sync);
  sync();
}
