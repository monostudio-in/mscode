// src/core/bootstrap/openWithIntentHandler.ts
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { detectMediaMode } from '@/core/media/mediaKinds';
import { useTabStore } from '@/store/tabStore';

export interface OpenWithIntentPayload {
  uri: string;
  path?: string;
  name?: string;
  mimeType?: string;
  action?: string;
}

export interface OpenWithTabConfig {
  id: string;
  type: 'code';
  title: string;
  filePath: string;
  showStatusBar: boolean;
  showBreadcrumb: boolean;
  isPreviewer: boolean;
}

export type PreviewerMatcher = (fileNameOrPath: string) => unknown;

function extractDisplayName(target: string): string {
  if (!target) return '';
  const cleaned = target.split('?')[0].split('#')[0];
  const segments = cleaned.split(/[\\/]/).filter(Boolean);
  const last = segments[segments.length - 1] || '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * Resolves how an Android "Open With" file intent should open in MS Code:
 * - Registered previewers and media files open with Status Bar & Breadcrumb hidden.
 * - Code/text files open in the code editor with Status Bar & Breadcrumb visible.
 */
export function resolveOpenWithTabConfig(
  payload: OpenWithIntentPayload,
  previewerMatcher: PreviewerMatcher = (name) =>
    customPreviewerRegistry.getPreviewerForExtension(name),
): OpenWithTabConfig | null {
  const filePath = (payload.path || payload.uri || '').trim();
  if (!filePath) return null;

  const title = (payload.name || '').trim() || extractDisplayName(filePath) || 'Untitled';
  const hasPreviewer = Boolean(previewerMatcher(title) || previewerMatcher(filePath));
  const isMedia = detectMediaMode(title) !== 'unknown' || detectMediaMode(filePath) !== 'unknown';
  const isPreviewer = hasPreviewer || isMedia;

  return {
    id: filePath,
    type: 'code',
    title,
    filePath,
    showStatusBar: !isPreviewer,
    showBreadcrumb: !isPreviewer,
    isPreviewer,
  };
}

type OpenWithWindow = Window & {
  __mscodePendingOpenFile?: OpenWithIntentPayload | null;
};

export function openFileFromIntentPayload(payload: OpenWithIntentPayload | null | undefined): boolean {
  if (!payload) return false;
  const tabConfig = resolveOpenWithTabConfig(payload);
  if (!tabConfig) return false;

  useTabStore.getState().addTab({
    id: tabConfig.id,
    type: tabConfig.type,
    title: tabConfig.title,
    filePath: tabConfig.filePath,
    showStatusBar: tabConfig.showStatusBar,
    showBreadcrumb: tabConfig.showBreadcrumb,
  });
  return true;
}

export function drainPendingOpenWithIntent(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as OpenWithWindow;
  const pending = win.__mscodePendingOpenFile;
  if (!pending) return false;
  win.__mscodePendingOpenFile = null;
  return openFileFromIntentPayload(pending);
}

/**
 * Listens for Android Open With intents dispatched by MainActivity.
 * Call `drainPendingOpenWithIntent()` after app bootstrap (tabs & previewers ready)
 * so restored session tabs do not override a cold-launch Open With file.
 */
export function setupOpenWithIntentListener(): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const custom = event as CustomEvent<OpenWithIntentPayload>;
    if (!custom.detail) return;
    (window as OpenWithWindow).__mscodePendingOpenFile = null;
    openFileFromIntentPayload(custom.detail);
  };
  window.addEventListener('mscode:openFileIntent', handler);
  return () => {
    window.removeEventListener('mscode:openFileIntent', handler);
  };
}
