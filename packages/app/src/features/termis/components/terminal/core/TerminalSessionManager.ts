// src/features/termis/components/terminal/core/TerminalSessionManager.ts
// Production singleton wiring TerminalSessionManagerCore to real TerminalProcess & XtermAdapter.

import { TerminalProcess } from './TerminalProcess';
import { XtermAdapter, type TerminalOptions, type XtermTheme } from './XtermAdapter';
import { terminalProcessRegistry } from './TerminalRegistry';
import {
  createTerminalSessionManager,
  type TerminalSessionCallbacks,
  type SessionManagerDeps,
} from './TerminalSessionManagerCore';

export { createTerminalSessionManager, type TerminalSessionCallbacks, type SessionManagerDeps };

export interface ManagedTerminalSession {
  id: string;
  proc: TerminalProcess;
  adapter: XtermAdapter;
  host: HTMLDivElement;
  bootPromise: Promise<void>;
  activeContainer: HTMLElement | null;
  destroyed: boolean;
  syncTimers: Array<ReturnType<typeof setTimeout>>;
  unsubProc?: () => void;
  callbacks: TerminalSessionCallbacks;
}

export const terminalSessionManager = createTerminalSessionManager<
  TerminalProcess,
  XtermAdapter,
  XtermTheme,
  TerminalOptions
>({
  createProcess: (opts) => new TerminalProcess(opts),
  createAdapter: (host, proc, theme, options) => new XtermAdapter(host, proc, theme, options),
  createHost: () => {
    const el = document.createElement('div');
    el.className = 'ms-terminal-host';
    return el;
  },
  registry: terminalProcessRegistry,
});
