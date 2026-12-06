// src/core/extensionAPI/modules/window/browserAPI.ts
// Public extension API exposed as `window.browser`.
// Keeps `previewerAPI` completely untouched.

import {
  onBrowserEvent,
  useBrowserStore,
  MONO_BROWSER_TAB_ID,
} from '@/features/browser/store/browserStore';
import { registerFileServerProvider } from '@/features/browser/services/localFileResolver';
import type {
  BrowserConsoleEntry,
  BrowserOpenOptions,
  BrowserTab,
} from '@/features/browser/types';
import { useTabStore } from '@/store/tabStore';

export interface BrowserTabInfo {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  zoom: number;
  createdBy: string;
  sourceFilePath?: string;
}

export interface BrowserHandle {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  reload(): void;
  navigate(url: string): void;
  close(): void;
  focus(): void;
  setOverlay(open: boolean, opacity?: number): void;
  onDidNavigate(listener: (url: string) => void): { dispose: () => void };
  onDidChangeTitle(listener: (title: string) => void): { dispose: () => void };
  onDidLoad(listener: (url: string) => void): { dispose: () => void };
  onDidClose(listener: () => void): { dispose: () => void };
  onConsole(listener: (entry: BrowserConsoleEntry) => void): { dispose: () => void };
}

function toTabInfo(tab: BrowserTab): BrowserTabInfo {
  return {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    zoom: tab.zoom,
    createdBy: tab.createdBy,
    sourceFilePath: tab.sourceFilePath,
  };
}

function createHandle(tabId: string): BrowserHandle {
  return {
    get id() {
      return tabId;
    },
    get url() {
      return useBrowserStore.getState().tabs.find((t) => t.id === tabId)?.url ?? '';
    },
    get title() {
      return useBrowserStore.getState().tabs.find((t) => t.id === tabId)?.title ?? '';
    },
    reload() {
      useBrowserStore.getState().reloadTab(tabId);
    },
    navigate(url: string) {
      useBrowserStore.getState().navigate(tabId, url);
    },
    close() {
      useBrowserStore.getState().closeTab(tabId);
    },
    focus() {
      useBrowserStore.getState().setActiveTab(tabId);
      const tabStore = useTabStore.getState();
      const wsTab = tabStore.tabs.find((t) => t.id === MONO_BROWSER_TAB_ID || t.type === 'browser');
      if (wsTab) tabStore.setActiveTab(wsTab.id);
    },
    setOverlay(open: boolean, opacity?: number) {
      useBrowserStore.getState().setOverlay({
        open,
        ...(opacity !== undefined ? { opacity } : {}),
      });
    },
    onDidNavigate(listener) {
      const dispose = onBrowserEvent('navigate', (id, url) => {
        if (id === tabId) listener(url);
      });
      return { dispose };
    },
    onDidChangeTitle(listener) {
      const dispose = onBrowserEvent('title', (id, title) => {
        if (id === tabId) listener(title);
      });
      return { dispose };
    },
    onDidLoad(listener) {
      const dispose = onBrowserEvent('load', (id, url) => {
        if (id === tabId) listener(url);
      });
      return { dispose };
    },
    onDidClose(listener) {
      const dispose = onBrowserEvent('close', (id) => {
        if (id === tabId) listener();
      });
      return { dispose };
    },
    onConsole(listener) {
      const dispose = onBrowserEvent('console', (id, entry) => {
        if (id === tabId) listener(entry);
      });
      return { dispose };
    },
  };
}

export const createBrowserAPI = (extId: string) => ({
  browser: {
    async open(input: string | BrowserOpenOptions): Promise<BrowserHandle> {
      const opts: BrowserOpenOptions =
        typeof input === 'string'
          ? { url: input, createdBy: extId }
          : { ...input, createdBy: input.createdBy || extId };
      const tab = useBrowserStore.getState().openUrl(opts);
      return createHandle(tab.id);
    },

    async openFile(filePath: string, opts?: Partial<BrowserOpenOptions>): Promise<BrowserHandle> {
      const tab = await useBrowserStore.getState().openFile(filePath, {
        ...opts,
        createdBy: opts?.createdBy || extId,
      });
      return createHandle(tab.id);
    },

    list(): BrowserTabInfo[] {
      return useBrowserStore.getState().tabs.map(toTabInfo);
    },

    get(id: string): BrowserHandle | undefined {
      const exists = useBrowserStore.getState().tabs.some((t) => t.id === id);
      return exists ? createHandle(id) : undefined;
    },

    close(id: string): void {
      useBrowserStore.getState().closeTab(id);
    },

    closeAll(opts?: { ownedOnly?: boolean }): void {
      useBrowserStore.getState().closeAllTabs(opts?.ownedOnly ? { ownedOnly: extId } : undefined);
    },

    registerHomeWidget(widget: {
      id: string;
      label: string;
      description?: string;
      url?: string;
      command?: string;
      icon?: string;
    }): { dispose: () => void } {
      const fullId = widget.id.includes('.') ? widget.id : `${extId}.${widget.id}`;
      const dispose = useBrowserStore.getState().registerHomeWidget({
        ...widget,
        id: fullId,
        extensionId: extId,
      });
      return { dispose };
    },

    registerErrorAction(action: {
      id?: string;
      match: string | RegExp;
      label: string;
      command: string;
      args?: unknown[];
    }): { dispose: () => void } {
      const fullId = action.id ? `${extId}.${action.id}` : `${extId}.err_${Date.now()}`;
      const dispose = useBrowserStore.getState().registerErrorAction({
        id: fullId,
        extensionId: extId,
        match: action.match,
        label: action.label,
        command: action.command,
        args: action.args,
      });
      return { dispose };
    },

    registerFileServerProvider(provider: {
      id: string;
      priority?: number;
      resolveUrl: (filePath: string, workspacePath: string | null) => Promise<string | null> | string | null;
    }): { dispose: () => void } {
      const fullId = provider.id.includes('.') ? provider.id : `${extId}.${provider.id}`;
      const dispose = registerFileServerProvider({
        id: fullId,
        extensionId: extId,
        priority: provider.priority ?? 50,
        resolveUrl: provider.resolveUrl,
      });
      return { dispose };
    },

    onDidOpen(listener: (tab: BrowserTabInfo) => void): { dispose: () => void } {
      const dispose = onBrowserEvent('open', (tab) => listener(toTabInfo(tab)));
      return { dispose };
    },

    onDidCloseAny(listener: (id: string) => void): { dispose: () => void } {
      const dispose = onBrowserEvent('close', listener);
      return { dispose };
    },
  },
});
