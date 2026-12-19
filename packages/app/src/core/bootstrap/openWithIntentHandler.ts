// src/core/bootstrap/openWithIntentHandler.ts
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { detectMediaMode } from '@/core/media/mediaKinds';
import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore } from '@/store/tabStore';
import { t } from '@/core/l10n';

export interface OpenWithIntentPayload {
  uri: string;
  path?: string;
  name?: string;
  mimeType?: string;
  action?: string;
  canWrite?: boolean;
  isTempCopy?: boolean;
  error?: string;
  errorCode?: string;
}

export interface OpenWithTabConfig {
  id: string;
  type: 'code';
  title: string;
  filePath: string;
  showStatusBar: boolean;
  showBreadcrumb: boolean;
  isPreviewer: boolean;
  readOnly?: boolean;
  sourceUri?: string;
  isTempCopy?: boolean;
}

export type PreviewerMatcher = (fileNameOrPath: string) => unknown;

const UNSUPPORTED_BINARY_EXTS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz',
  '.apk', '.aab', '.exe', '.msi', '.dmg', '.iso', '.bin',
  '.so', '.dll', '.class', '.dex', '.wasm', '.jar',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac',
  '.mp4', '.mkv', '.avi', '.mov', '.webm', '.3gp',
  '.ttf', '.otf', '.woff', '.woff2',
  '.db', '.sqlite', '.sqlite3',
]);

const openWithSourceUriByPath = new Map<string, string>();

export function getOpenWithSourceUri(filePath: string): string | undefined {
  return openWithSourceUriByPath.get(filePath);
}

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

function extractExtension(nameOrPath: string): string {
  const cleaned = nameOrPath.split('?')[0].split('#')[0];
  const match = cleaned.match(/\.[0-9a-z]+$/i);
  return match ? match[0].toLowerCase() : '';
}

export function isUnsupportedBinaryIntent(
  payload: OpenWithIntentPayload,
  displayName: string,
  hasPreviewer: boolean,
  isMedia: boolean,
): boolean {
  if (hasPreviewer || isMedia) return false;
  const ext = extractExtension(displayName) || extractExtension(payload.path || payload.uri || '');
  if (ext && UNSUPPORTED_BINARY_EXTS.has(ext)) return true;

  const mime = (payload.mimeType || '').toLowerCase();
  if (!mime || mime === '*/*' || mime.startsWith('text/')) return false;
  if (
    mime === 'application/json' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/typescript' ||
    mime === 'application/xml' ||
    mime === 'application/xhtml+xml' ||
    mime === 'application/x-sh' ||
    mime === 'application/x-shellscript' ||
    mime === 'application/x-python' ||
    mime === 'application/sql' ||
    mime === 'application/yaml' ||
    mime === 'application/x-yaml' ||
    mime === 'application/toml' ||
    mime === 'application/x-httpd-php' ||
    mime === 'application/octet-stream'
  ) {
    return false;
  }
  return (
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime.startsWith('image/') ||
    mime.startsWith('font/') ||
    mime === 'application/pdf' ||
    mime === 'application/zip' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/vnd.android.package-archive'
  );
}

function notifyOpenWithIssue(
  type: 'error' | 'warning',
  title: string,
  message: string,
): void {
  try {
    useNotificationStore.getState().addNotification({
      type,
      title,
      message,
      source: t('Open With'),
    });
  } catch {
    console.warn(`[OpenWith] ${title}: ${message}`);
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
  if (payload.error) return null;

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
    readOnly: payload.canWrite === false && !isPreviewer ? true : undefined,
    sourceUri: payload.uri?.startsWith('content://') ? payload.uri : undefined,
    isTempCopy: payload.isTempCopy,
  };
}

type OpenWithWindow = Window & {
  __mscodePendingOpenFile?: OpenWithIntentPayload | null;
};

export function openFileFromIntentPayload(payload: OpenWithIntentPayload | null | undefined): boolean {
  if (!payload) return false;

  const displayName =
    (payload.name || '').trim() ||
    extractDisplayName(payload.path || payload.uri || '') ||
    t('File');

  if (payload.error) {
    notifyOpenWithIssue(
      'error',
      t('Cannot Open File'),
      t('{0}: {1}', displayName, payload.error),
    );
    return false;
  }

  const tabConfig = resolveOpenWithTabConfig(payload);
  if (!tabConfig) {
    notifyOpenWithIssue(
      'error',
      t('Cannot Open File'),
      t('"{0}" is inaccessible or has an invalid file path.', displayName),
    );
    return false;
  }

  if (
    isUnsupportedBinaryIntent(
      payload,
      tabConfig.title,
      Boolean(customPreviewerRegistry.getPreviewerForExtension(tabConfig.title) ||
        customPreviewerRegistry.getPreviewerForExtension(tabConfig.filePath)),
      detectMediaMode(tabConfig.title) !== 'unknown' ||
        detectMediaMode(tabConfig.filePath) !== 'unknown',
    )
  ) {
    notifyOpenWithIssue(
      'warning',
      t('Unsupported File Type'),
      t('"{0}" cannot be opened because no previewer is registered for this format.', tabConfig.title),
    );
    return false;
  }

  if (tabConfig.isTempCopy && tabConfig.sourceUri && tabConfig.sourceUri !== tabConfig.filePath) {
    openWithSourceUriByPath.set(tabConfig.filePath, tabConfig.sourceUri);
  }

  if (tabConfig.readOnly) {
    notifyOpenWithIssue(
      'warning',
      t('Opened Read-Only'),
      t('"{0}" was shared without write permission. Use Save As to save changes to a new file.', tabConfig.title),
    );
  }

  useTabStore.getState().addTab({
    id: tabConfig.id,
    type: tabConfig.type,
    title: tabConfig.title,
    filePath: tabConfig.filePath,
    showStatusBar: tabConfig.showStatusBar,
    showBreadcrumb: tabConfig.showBreadcrumb,
    ...(tabConfig.readOnly ? { readOnly: true } : {}),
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
