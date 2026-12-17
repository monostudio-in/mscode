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
} from './DebugSessionManager';
import type { DapCapabilities, DapExceptionInfoResponse, DapScope, DapThread } from './dap/protocol';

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
export type PhoneDebugSheetTab = 'variables' | 'watch' | 'callstack' | 'console';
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

export function clampDebugPanelHeight(height: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxH = Math.max(180, Math.floor(vh * 0.82));
  return Math.max(110, Math.min(maxH, Math.round(height)));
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
    if (Number.isFinite(n) && n >= 110 && n <= 1200) return clampDebugPanelHeight(n);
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
  resolve: (allowed: boolean) => void;
}

interface DebugStoreState {
  inDebugMode: boolean;
  debugState: 'inactive' | 'initializing' | 'running' | 'stopped';
  sessions: DebugSessionSnapshot[];
  activeSessionId: string | null;
  activeStackItem: ActiveStackItem | null;
  activeScopes: DapScope[];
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
  phoneSheetSnap: PhoneDebugSheetSnap;
  phoneSheetTab: PhoneDebugSheetTab;
  panelLocation: DebugPanelLocation;
  panelHeight: number;
  panelWidth: number;
  isPanelMinimized: boolean;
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
  restorePanel: (tab?: PhoneDebugSheetTab) => void;
  closePanel: () => void;
  requestCommandConfirm: (req: DebugCommandConfirmRequest) => Promise<boolean>;
  resolveCommandConfirm: (allowed: boolean) => void;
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
    activeExceptionInfo: debugSessionManager.getActiveExceptionInfo(),
    breakpoints,
    exceptionFilters,
    allBreakpointsMuted,
    watches: debugSessionManager.watches.getAll(),
    replEntries: debugSessionManager.repl.getEntries(),
  };
}

export const useDebugStore = create<DebugStoreState>((set, get) => ({
  ...buildSnapshot(),
  replFilter: '',
  launchConfigurations: [],
  launchCompounds: [],
  launchInputs: [],
  selectedConfigName: '',
  phoneSheetSnap: 'closed',
  phoneSheetTab: 'variables',
  panelLocation: loadSavedPanelLocation(),
  panelHeight: loadSavedPanelHeight(),
  panelWidth: loadSavedPanelWidth(),
  isPanelMinimized: false,
  pendingConfirm: null,

  setSelectedConfigName: (name) => set({ selectedConfigName: name }),
  setReplFilter: (filter) => set({ replFilter: filter }),

  setLaunchData: ({ configurations, compounds, inputs }) => {
    const prevSelected = get().selectedConfigName;
    const allNames = [...configurations.map((c) => c.name), ...compounds.map((c) => c.name)];
    const nextSelected = allNames.includes(prevSelected) ? prevSelected : allNames[0] ?? '';
    set({
      launchConfigurations: configurations,
      launchCompounds: compounds,
      launchInputs: inputs,
      selectedConfigName: nextSelected,
    });
  },

  setPhoneSheetSnap: (snap) => {
    const prev = get();
    let nextLoc = prev.panelLocation;
    if (prev.phoneSheetSnap === 'closed' && snap !== 'closed') {
      nextLoc = loadSavedPanelLocation();
    }
    set({
      phoneSheetSnap: snap,
      isPanelMinimized: snap === 'collapsed',
      panelLocation: nextLoc,
      panelHeight: clampDebugPanelHeight(prev.panelHeight),
      panelWidth: clampDebugPanelWidth(prev.panelWidth),
    });
    notifyLayoutResize();
  },

  setPhoneSheetTab: (tab) => set({ phoneSheetTab: tab }),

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
      try {
        localStorage.setItem(DEBUG_PANEL_LOC_KEY, location);
      } catch {
        /* ignore */
      }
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
    if (get().phoneSheetSnap === 'closed') return;
    set({ isPanelMinimized: true, phoneSheetSnap: 'collapsed' });
    notifyLayoutResize();
  },

  restorePanel: (tab) => {
    const prev = get();
    const nextLoc = prev.phoneSheetSnap === 'closed' ? loadSavedPanelLocation() : prev.panelLocation;
    set({
      phoneSheetSnap: 'half',
      isPanelMinimized: false,
      panelLocation: nextLoc,
      phoneSheetTab: tab ?? prev.phoneSheetTab,
      panelHeight: clampDebugPanelHeight(prev.panelHeight),
      panelWidth: clampDebugPanelWidth(prev.panelWidth),
    });
    notifyLayoutResize();
  },

  closePanel: () => {
    set({ phoneSheetSnap: 'closed', isPanelMinimized: false });
    notifyLayoutResize();
  },

  requestCommandConfirm: (req) =>
    new Promise<boolean>((resolve) => {
      set({ pendingConfirm: { ...req, resolve } });
    }),

  resolveCommandConfirm: (allowed) => {
    const pending = get().pendingConfirm;
    set({ pendingConfirm: null });
    pending?.resolve(allowed);
  },

  syncFromManager: () => {
    const snap = buildSnapshot();
    set((prev) => ({
      ...snap,
      phoneSheetSnap: !snap.inDebugMode ? 'closed' : prev.phoneSheetSnap,
      isPanelMinimized: !snap.inDebugMode ? false : prev.isPanelMinimized,
    }));
  },
}));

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
