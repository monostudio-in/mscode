// src/features/termis/components/output/store/outputStore.ts
// Output channels backed by Mono Editor text models (@mono/editor).

import { create } from 'zustand';
import {
  editor as monoEditor,
  Range,
  Uri,
  type IStandaloneTextModel,
} from '@mono/editor';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

// ─── Mono Model & Batching Registry ───────────────────────────────────────────

const DEFAULT_MAX_LOG_LINES = 2000;
const MIN_LOG_LINES = 200;
const MAX_LOG_LINES = 50000;
const FLUSH_INTERVAL_MS = 32;
const IMMEDIATE_FLUSH_CHUNKS = 256;
const IMMEDIATE_FLUSH_CHARS = 128 * 1024;

const channelModels = new Map<string, IStandaloneTextModel>();
const pendingChunks = new Map<string, { chunks: string[]; chars: number }>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function getMaxOutputLines(): number {
  const raw = Number(useSettingsStore.getState().settings['output.maxLogLines']);
  if (!Number.isFinite(raw)) return DEFAULT_MAX_LOG_LINES;
  return Math.max(MIN_LOG_LINES, Math.min(MAX_LOG_LINES, Math.floor(raw)));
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

export function flushChannel(channel: string): void {
  const entry = pendingChunks.get(channel);
  if (!entry || entry.chunks.length === 0) return;
  pendingChunks.delete(channel);

  const model = getOrCreateModel(channel);
  const lineCount = model.getLineCount();
  const lastCol = model.getLineMaxColumn(lineCount);
  const lastLineLen = model.getLineLength(lineCount);

  let isEmptyModel = lineCount === 1 && lastLineLen === 0;
  let endsWithNewline = isEmptyModel || lastLineLen === 0;
  let combined = '';

  for (let i = 0; i < entry.chunks.length; i++) {
    const chunk = entry.chunks[i];
    if (!chunk) continue;
    if (!isEmptyModel && !endsWithNewline && !chunk.startsWith('\n')) {
      combined += '\n';
    }
    combined += chunk;
    isEmptyModel = false;
    endsWithNewline = chunk.endsWith('\n');
  }

  if (combined.length === 0) return;

  model.applyEdits([
    {
      range: new Range(lineCount, lastCol, lineCount, lastCol),
      text: combined,
    },
  ]);

  trimModelLines(model, getMaxOutputLines(), true);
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
  for (const model of channelModels.values()) {
    trimModelLines(model, next, false);
  }
});

export const getOrCreateModel = (channel: string): IStandaloneTextModel => {
  if (!channelModels.has(channel)) {
    const uri = Uri.parse(`output://channel/${encodeURIComponent(channel)}`);
    channelModels.set(channel, monoEditor.createModel('', 'log', uri));
  }
  return channelModels.get(channel)!;
};

export const destroyModel = (channel: string): void => {
  pendingChunks.delete(channel);
  channelModels.get(channel)?.dispose();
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
    getOrCreateModel(channel).setValue('');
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
    flushChannel(ch);
    const content = getOrCreateModel(ch).getValue();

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
    flushChannel(ch);
    const content = getOrCreateModel(ch).getValue();
    const virtualPath = `output://${ch.replace(/\s+/g, '_')}`;

    try {
      const uri = Uri.parse(virtualPath);
      let existingModel = monoEditor.getModel(uri);
      if (!existingModel) {
        existingModel = monoEditor.createModel(content, 'log', uri);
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
