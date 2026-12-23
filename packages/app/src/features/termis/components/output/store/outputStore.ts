// src/features/termis/components/output/store/outputStore.ts
// High-performance Output channels backed by bounded in-memory ring buffers
// with lazy Mono Editor text model hydration (@monostudio/editor).

import { create } from 'zustand';
import {
  editor as monoEditor,
  Range,
  Uri,
  type IStandaloneTextModel,
} from '@monostudio/editor';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  registerVirtualDocument,
  notifyVirtualDocumentChanged,
} from '@/core/services/virtualDocumentRegistry';

// ─── Bounded Ring Buffer & Lazy Model Registry ────────────────────────────────

const DEFAULT_MAX_LOG_LINES = 2000;
const MIN_LOG_LINES = 200;
const MAX_LOG_LINES = 20000;
const MAX_CHANNEL_CHARS = 300 * 1024; // 300 KB cap per channel keeps open/scroll instant
const MAX_SINGLE_LINE_CHARS = 2000;   // Prevent huge single-line JSON-RPC/stack dumps from stalling layout
const FLUSH_INTERVAL_MS = 64;
const IMMEDIATE_FLUSH_CHUNKS = 256;
const IMMEDIATE_FLUSH_CHARS = 128 * 1024;

interface ChannelBuffer {
  lines: string[];
  totalChars: number;
  modelDirty: boolean;
}

const channelBuffers = new Map<string, ChannelBuffer>();
const channelModels = new Map<string, IStandaloneTextModel>();
const pendingChunks = new Map<string, { chunks: string[]; chars: number }>();
const activeViewers = new Map<string, number>();
const channelListeners = new Map<string, Set<() => void>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function getMaxOutputLines(): number {
  try {
    const raw = Number(useSettingsStore?.getState?.().settings['output.maxLogLines']);
    if (!Number.isFinite(raw)) return DEFAULT_MAX_LOG_LINES;
    return Math.max(MIN_LOG_LINES, Math.min(MAX_LOG_LINES, Math.floor(raw)));
  } catch {
    return DEFAULT_MAX_LOG_LINES;
  }
}

function getOrCreateBuffer(channel: string): ChannelBuffer {
  ensureOutputSettingsSubscribed();
  let buf = channelBuffers.get(channel);
  if (!buf) {
    buf = { lines: [], totalChars: 0, modelDirty: false };
    channelBuffers.set(channel, buf);
  }
  return buf;
}

function sanitizeLine(line: string): string {
  const cleaned = line.endsWith('\r') ? line.slice(0, -1) : line;
  if (cleaned.length <= MAX_SINGLE_LINE_CHARS) return cleaned;
  const omitted = cleaned.length - MAX_SINGLE_LINE_CHARS;
  return `${cleaned.slice(0, MAX_SINGLE_LINE_CHARS)} … [truncated ${omitted} chars]`;
}

function trimBuffer(buf: ChannelBuffer, maxLines: number): boolean {
  let dropped = false;
  if (buf.lines.length > maxLines) {
    const excess = buf.lines.length - maxLines;
    for (let i = 0; i < excess; i++) {
      buf.totalChars -= buf.lines[i]!.length + 1;
    }
    buf.lines.splice(0, excess);
    dropped = true;
  }

  if (buf.totalChars > MAX_CHANNEL_CHARS && buf.lines.length > 1) {
    let dropIdx = 0;
    while (buf.totalChars > MAX_CHANNEL_CHARS && dropIdx < buf.lines.length - 1) {
      buf.totalChars -= buf.lines[dropIdx]!.length + 1;
      dropIdx++;
    }
    if (dropIdx > 0) {
      buf.lines.splice(0, dropIdx);
      dropped = true;
    }
  }

  if (buf.totalChars < 0) {
    buf.totalChars = buf.lines.reduce((acc, l) => acc + l.length + 1, 0);
  }
  return dropped;
}

function appendChunksToBuffer(buf: ChannelBuffer, chunks: string[]): string[] {
  const appendedLines: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const raw = chunks[i];
    if (!raw) continue;
    const parts = raw.split('\n');
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j]!;
      // Skip trailing empty element caused by a chunk ending with '\n'
      if (j === parts.length - 1 && part === '' && parts.length > 1) {
        continue;
      }
      const safe = sanitizeLine(part);
      buf.lines.push(safe);
      buf.totalChars += safe.length + 1;
      appendedLines.push(safe);
    }
  }
  return appendedLines;
}

function notifyChannelListeners(channel: string): void {
  const set = channelListeners.get(channel);
  if (!set || set.size === 0) return;
  for (const fn of set) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
}

function syncModelFromBuffer(channel: string, model: IStandaloneTextModel, buf: ChannelBuffer): void {
  const text = buf.lines.join('\n');
  if (model.getValue() !== text) {
    model.setValue(text);
  }
  buf.modelDirty = false;
}

function trimModelLines(
  model: IStandaloneTextModel,
  maxLines: number,
  allowHysteresis: boolean,
): void {
  const triggerLimit = allowHysteresis
    ? maxLines + Math.max(100, Math.floor(maxLines * 0.15))
    : maxLines;
  const lineCount = model.getLineCount();
  if (lineCount <= triggerLimit) return;
  const dropLines = Math.min(lineCount - 1, lineCount - maxLines);
  if (dropLines > 0) {
    model.applyEdits([{ range: new Range(1, 1, dropLines + 1, 1), text: '' }]);
  }
}

function isModelAlive(model: IStandaloneTextModel | undefined): model is IStandaloneTextModel {
  if (!model) return false;
  const maybeDisposed = (model as { isDisposed?: () => boolean; _isDisposed?: boolean });
  if (typeof maybeDisposed.isDisposed === 'function' && maybeDisposed.isDisposed()) return false;
  if (maybeDisposed._isDisposed === true) return false;
  return true;
}

function getAliveModel(channel: string): IStandaloneTextModel | undefined {
  const model = channelModels.get(channel);
  if (!model) return undefined;
  if (!isModelAlive(model)) {
    channelModels.delete(channel);
    const buf = channelBuffers.get(channel);
    if (buf) buf.modelDirty = true;
    return undefined;
  }
  return model;
}

export function retainOutputChannelViewer(channel: string): () => void {
  activeViewers.set(channel, (activeViewers.get(channel) ?? 0) + 1);
  // Ensure any queued background logs are hydrated into the model once opened
  flushChannel(channel);
  const buf = channelBuffers.get(channel);
  const model = getAliveModel(channel);
  if (buf && model && buf.modelDirty) {
    syncModelFromBuffer(channel, model, buf);
  }
  return () => {
    const next = (activeViewers.get(channel) ?? 1) - 1;
    if (next <= 0) {
      activeViewers.delete(channel);
    } else {
      activeViewers.set(channel, next);
    }
  };
}

export function subscribeChannelUpdates(channel: string, listener: () => void): () => void {
  let set = channelListeners.get(channel);
  if (!set) {
    set = new Set();
    channelListeners.set(channel, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      channelListeners.delete(channel);
    }
  };
}

export function getChannelText(channel: string, filterQuery?: string): string {
  flushChannel(channel);
  const buf = channelBuffers.get(channel);
  if (!buf || buf.lines.length === 0) return '';
  const trimmed = filterQuery?.trim().toLowerCase();
  if (!trimmed) {
    return buf.lines.join('\n');
  }
  const matched: string[] = [];
  for (let i = 0; i < buf.lines.length; i++) {
    const line = buf.lines[i]!;
    if (line.toLowerCase().includes(trimmed)) {
      matched.push(line);
    }
  }
  return matched.join('\n');
}

export function flushChannel(channel: string): void {
  const entry = pendingChunks.get(channel);
  if (!entry || entry.chunks.length === 0) return;
  pendingChunks.delete(channel);

  const buf = getOrCreateBuffer(channel);
  const maxLines = getMaxOutputLines();
  const appendedLines = appendChunksToBuffer(buf, entry.chunks);
  const dropped = trimBuffer(buf, maxLines);

  if (appendedLines.length === 0 && !dropped) return;

  const isViewed = (activeViewers.get(channel) ?? 0) > 0;
  const existingModel = getAliveModel(channel);

  // Lazy model update: only mutate the Mono editor model when this channel is actively viewed.
  // Background channels (Extension Host, LSP, etc.) stay in the lightweight JS ring buffer
  // so accumulating huge logs never stalls the editor or UI thread.
  if (isViewed && existingModel) {
    if (buf.modelDirty || dropped) {
      syncModelFromBuffer(channel, existingModel, buf);
    } else {
      const lineCount = existingModel.getLineCount();
      const lastCol = existingModel.getLineMaxColumn(lineCount);
      const lastLineLen = existingModel.getLineLength(lineCount);
      const isEmptyModel = lineCount === 1 && lastLineLen === 0;
      const prefix = isEmptyModel ? '' : '\n';
      existingModel.applyEdits([
        {
          range: new Range(lineCount, lastCol, lineCount, lastCol),
          text: prefix + appendedLines.join('\n'),
        },
      ]);
      trimModelLines(existingModel, maxLines, true);
    }
  } else {
    buf.modelDirty = true;
  }

  notifyChannelListeners(channel);
}

function flushAllPending(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingChunks.size === 0) return;
  const channels = Array.from(pendingChunks.keys());
  for (const ch of channels) {
    flushChannel(ch);
  }
}

let lastConfiguredMaxLines = DEFAULT_MAX_LOG_LINES;
let settingsSubscribed = false;

function ensureOutputSettingsSubscribed(): void {
  if (settingsSubscribed) return;
  if (typeof useSettingsStore?.subscribe !== 'function') return;
  settingsSubscribed = true;
  useSettingsStore.subscribe((state) => {
    const raw = Number(state.settings['output.maxLogLines']);
    const next = Number.isFinite(raw)
      ? Math.max(MIN_LOG_LINES, Math.min(MAX_LOG_LINES, Math.floor(raw)))
      : DEFAULT_MAX_LOG_LINES;
    if (next === lastConfiguredMaxLines) return;
    const decreased = next < lastConfiguredMaxLines;
    lastConfiguredMaxLines = next;
    if (!decreased) return;
    flushAllPending();
    for (const [ch, buf] of channelBuffers.entries()) {
      const trimmed = trimBuffer(buf, next);
      if (trimmed) {
        const model = getAliveModel(ch);
        if (model && (activeViewers.get(ch) ?? 0) > 0) {
          syncModelFromBuffer(ch, model, buf);
        } else {
          buf.modelDirty = true;
        }
      }
    }
  });
}

queueMicrotask(() => {
  ensureOutputSettingsSubscribed();
});

export const getOrCreateModel = (channel: string): IStandaloneTextModel => {
  flushChannel(channel);
  const buf = getOrCreateBuffer(channel);
  let model = getAliveModel(channel);
  if (!model) {
    const uri = Uri.parse(`output://channel/${encodeURIComponent(channel)}`);
    const existingByUri = monoEditor.getModel(uri);
    if (existingByUri && isModelAlive(existingByUri)) {
      model = existingByUri;
    } else {
      model = monoEditor.createModel(buf.lines.join('\n'), 'log', uri);
    }
    channelModels.set(channel, model);
    syncModelFromBuffer(channel, model, buf);
  } else if (buf.modelDirty) {
    syncModelFromBuffer(channel, model, buf);
  }
  return model;
};

export const destroyModel = (channel: string): void => {
  pendingChunks.delete(channel);
  channelBuffers.delete(channel);
  activeViewers.delete(channel);
  channelListeners.delete(channel);
  const model = channelModels.get(channel);
  if (model && isModelAlive(model)) {
    model.dispose();
  }
  channelModels.delete(channel);
};

// ─── State Interface ──────────────────────────────────────────────────────────

interface OutputState {
  channels: string[];
  activeChannel: string;
  killHandlers: Record<string, () => void>;

  createChannel: (name: string) => void;
  removeChannel: (name: string) => void;
  setActiveChannel: (name: string) => void;
  appendLog: (channel: string, text: string) => void;
  clearChannel: (channel: string) => void;
  registerKillHandler: (channel: string, handler: () => void) => void;
  unregisterKillHandler: (channel: string) => void;
  triggerKill: (channel: string) => void;

  saveLog: (channel?: string) => Promise<void>;
  openInEditor: (channel?: string) => void;
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useOutputStore = create<OutputState>((set, get) => ({
  channels: ['Extension Host', 'Tasks'],
  activeChannel: 'Extension Host',
  killHandlers: {},

  createChannel: (name) => {
    if (!get().channels.includes(name)) {
      set((s) => ({ channels: [...s.channels, name] }));
      msEvents.emit('onDidOpenOutputChannel', name);
    }
  },

  removeChannel: (name) => {
    destroyModel(name);
    let newActive = get().activeChannel;

    set((s) => {
      const handlers = { ...s.killHandlers };
      delete handlers[name];
      const newChs = s.channels.filter((c) => c !== name);
      newActive = s.activeChannel === name ? (newChs[0] ?? '') : s.activeChannel;
      return { channels: newChs, activeChannel: newActive, killHandlers: handlers };
    });

    msEvents.emit('onDidCloseOutputChannel', name);
    if (get().activeChannel !== newActive) {
      msEvents.emit('onDidChangeActiveOutputChannel', newActive);
    }
  },

  setActiveChannel: (name) => {
    if (!get().channels.includes(name)) return;
    flushChannel(name);
    if (get().activeChannel !== name) {
      set({ activeChannel: name });
      msEvents.emit('onDidChangeActiveOutputChannel', name);
    }
  },

  appendLog: (channel, text) => {
    if (!text) return;
    if (!get().channels.includes(channel)) get().createChannel(channel);

    let bucket = pendingChunks.get(channel);
    if (!bucket) {
      bucket = { chunks: [], chars: 0 };
      pendingChunks.set(channel, bucket);
    }
    bucket.chunks.push(text);
    bucket.chars += text.length;

    if (
      bucket.chunks.length >= IMMEDIATE_FLUSH_CHUNKS ||
      bucket.chars >= IMMEDIATE_FLUSH_CHARS
    ) {
      flushChannel(channel);
      return;
    }

    if (flushTimer === null) {
      flushTimer = setTimeout(flushAllPending, FLUSH_INTERVAL_MS);
    }
  },

  clearChannel: (channel) => {
    pendingChunks.delete(channel);
    const buf = channelBuffers.get(channel);
    if (buf) {
      buf.lines = [];
      buf.totalChars = 0;
      buf.modelDirty = false;
    }
    const model = getAliveModel(channel);
    if (model) {
      model.setValue('');
    }
    notifyChannelListeners(channel);
  },

  registerKillHandler: (channel, handler) =>
    set((s) => ({ killHandlers: { ...s.killHandlers, [channel]: handler } })),

  unregisterKillHandler: (channel) =>
    set((s) => {
      const c = { ...s.killHandlers };
      delete c[channel];
      return { killHandlers: c };
    }),

  triggerKill: (channel) => {
    const handler = get().killHandlers[channel];
    if (handler) {
      handler();
      get().appendLog(channel, '\n[WARN] Process killed by user.');
    }
  },

  saveLog: async (channel) => {
    const ch = channel ?? get().activeChannel;
    const content = getChannelText(ch);

    if (!content.trim()) {
      const { useNotificationStore } = await import('@/store/notificationStore');
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: 'Output',
        source: 'Output',
        message: `Channel "${ch}" is empty — nothing to save.`,
      });
      return;
    }

    const safeName = ch.replace(/[^a-zA-Z0-9_\-]/g, '_');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${safeName}_${timestamp}.log`;

    try {
      if (Capacitor.isNativePlatform()) {
        await Filesystem.writeFile({
          path: `Download/${filename}`,
          data: content,
          directory: Directory.ExternalStorage,
          encoding: Encoding.UTF8,
          recursive: true,
        });

        const { useNotificationStore } = await import('@/store/notificationStore');
        useNotificationStore.getState().addNotification({
          type: 'success',
          title: 'Output Saved',
          source: 'Output',
          message: `Log saved to Downloads/${filename}`,
        });
      } else {
        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e: any) {
      const { useNotificationStore } = await import('@/store/notificationStore');
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: 'Save Failed',
        source: 'Output',
        message: e?.message ?? 'Could not save log file.',
      });
    }
  },

  openInEditor: (channel) => {
    const ch = channel ?? get().activeChannel;
    const content = getChannelText(ch);
    const virtualPath = `output://${ch.replace(/\s+/g, '_')}`;

    try {
      void import('../utils/logTokensProvider').then(({ ensureLogLanguageRegistered }) => {
        ensureLogLanguageRegistered();
      });

      registerVirtualDocument(virtualPath, {
        title: `Output: ${ch}`,
        language: 'log',
        readOnly: true,
        read: () => getChannelText(ch),
      });
      notifyVirtualDocumentChanged(virtualPath, content);

      const uri = Uri.parse(virtualPath);
      const existingModel = monoEditor.getModel(uri);
      if (!existingModel || !isModelAlive(existingModel)) {
        monoEditor.createModel(content, 'log', uri);
      } else {
        existingModel.setValue(content);
      }

      void import('@/store/tabStore').then(({ useTabStore }) => {
        useTabStore.getState().addTab({
          id: virtualPath,
          type: 'code',
          title: `Output: ${ch}`,
          filePath: virtualPath,
          icon: 'output',
          showStatusBar: false,
          showBreadcrumb: false,
        });
      });
    } catch (e) {
      console.error('[OutputStore] openInEditor failed:', e);
    }
  },
}));
