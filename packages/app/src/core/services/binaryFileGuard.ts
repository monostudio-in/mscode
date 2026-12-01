// src/core/services/binaryFileGuard.ts
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useModalStore } from '@/store/modalStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore, type Tab } from '@/store/tabStore';

/**
 * Warn before opening unpreviewed files above 3 MB, and hard-cutoff above 8 MB
 * so huge binaries/dumps never OOM or crash the IDE WebView.
 */
export const LARGE_FILE_WARN_BYTES = 3 * 1024 * 1024;
export const HARD_CRASH_LIMIT_BYTES = 8 * 1024 * 1024;

export const KNOWN_BINARY_EXTENSIONS = new Set<string>([
  // Images (treated as supported if registered in customPreviewerRegistry)
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'tiff', 'tif', 'heic', 'psd',
  // Audio & Video (binary unless an external previewer plugin registers them)
  'mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'wma', 'opus', 'mid', 'midi',
  'mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'm4v', '3gp',
  // Archives & Disk Images
  'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst', 'lz4', 'cab',
  'iso', 'img', 'dmg', 'vhd', 'vmdk',
  // Documents & Spreadsheets (binary container formats)
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'epub',
  // Executables, Libraries & Compiled Artifacts
  'exe', 'dll', 'so', 'dylib', 'bin', 'dat', 'o', 'obj', 'a', 'lib', 'wasm',
  'apk', 'aab', 'ipa', 'deb', 'rpm', 'msi', 'appimage',
  'class', 'jar', 'war', 'ear', 'pyc', 'pyo', 'pyd', 'dex', 'odex',
  // Databases
  'db', 'sqlite', 'sqlite3', 'mdb', 'accdb', 'leveldb', 'realm',
  // Fonts
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  // 3D / CAD / Design
  'glb', 'gltf', 'fbx', 'blend', 'sketch', 'fig',
]);

/** Virtual/internal MS Code document paths that are never filesystem binaries. */
export function isVirtualOrUntitledPath(filePath?: string): boolean {
  if (!filePath) return true;
  return (
    filePath.startsWith('untitled') ||
    filePath.startsWith('mscode://') ||
    filePath.startsWith('inmemory:')
  );
}

export function getLowerFileExtension(filePath: string): string {
  const clean = filePath.split('?')[0]?.split('#')[0] || filePath;
  const slashIdx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  const baseName = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) return '';
  return baseName.slice(dotIdx + 1).toLowerCase();
}

export function hasRegisteredPreviewer(filePath?: string): boolean {
  if (!filePath || isVirtualOrUntitledPath(filePath)) return false;
  return Boolean(customPreviewerRegistry.getPreviewerForExtension(filePath));
}

export function isKnownBinaryExtension(filePath?: string): boolean {
  if (!filePath || isVirtualOrUntitledPath(filePath)) return false;
  const ext = getLowerFileExtension(filePath);
  if (!ext) return false;
  return KNOWN_BINARY_EXTENSIONS.has(ext);
}

export function isUnregisteredBinaryFile(filePath?: string): boolean {
  if (!filePath || isVirtualOrUntitledPath(filePath)) return false;
  if (hasRegisteredPreviewer(filePath)) return false;
  return isKnownBinaryExtension(filePath);
}

/**
 * Sniffs raw string content for binary bytes without false positives on valid UTF-8
 * scripts (Bengali, Hindi, Urdu, CJK, Arabic, Emoji, etc.).
 */
export function isBinaryTextContent(text: string): boolean {
  if (!text) return false;

  const inspectSlice = (start: number, end: number): boolean => {
    let badControls = 0;
    let replacementChars = 0;
    const len = end - start;
    if (len <= 0) return false;

    for (let i = start; i < end; i++) {
      const code = text.charCodeAt(i);
      if (code === 0) return true; // NUL byte is an unambiguous binary indicator
      if (code === 0xfffd) {
        replacementChars++;
      } else if (code < 32 && code !== 9 && code !== 10 && code !== 13 && code !== 12 && code !== 8) {
        badControls++;
      }
    }

    if (len >= 32 && replacementChars / len > 0.12) return true;
    if (len >= 32 && badControls / len > 0.05) return true;
    if (len < 32 && (badControls >= 2 || replacementChars >= 4)) return true;
    return false;
  };

  const headEnd = Math.min(text.length, 8192);
  if (inspectSlice(0, headEnd)) return true;

  if (text.length > 8192) {
    const tailStart = Math.max(headEnd, text.length - 4096);
    if (inspectSlice(tailStart, text.length)) return true;
  }

  return false;
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export interface FileOpenCandidate {
  name: string;
  path: string;
  size?: number;
}

/**
 * Guards file open operations before loading into the editor:
 * 1) Files with a registered previewer (e.g. PNG/JPG/WebP/SVG) open immediately.
 * 2) Files exceeding HARD_CRASH_LIMIT_BYTES are blocked to prevent IDE OOM crashes.
 * 3) Unregistered binary files or oversized text files prompt a confirmation modal.
 */
export async function confirmAndOpenFileWithBinaryGuard(
  file: FileOpenCandidate,
  openAsCode: () => void,
  openAsFallbackText: () => void,
): Promise<void> {
  if (hasRegisteredPreviewer(file.path)) {
    useExplorerStore.getState().clearBinaryWarningPath(file.path);
    openAsCode();
    return;
  }

  if (typeof file.size === 'number' && file.size > HARD_CRASH_LIMIT_BYTES) {
    useExplorerStore.getState().addBinaryWarningPath(file.path);
    useNotificationStore.getState().addNotification({
      id: `crash_guard_${file.path}`,
      type: 'error',
      icon: 'settings-gear',
      source: 'Settings',
      title: 'File Too Large for Editor',
      message: `"${file.name}" (${formatByteSize(file.size)}) exceeds the ${formatByteSize(HARD_CRASH_LIMIT_BYTES)} safe limit and was blocked to prevent crashing the IDE.`,
      actions: [
        {
          label: 'Open Settings',
          variant: 'type2',
          onClick: () => commands.executeCommand('workbench.action.openSettings'),
        },
      ],
    });
    await useModalStore.getState().showModal({
      title: 'Crash Prevention Limit Exceeded',
      message: `"${file.name}" (${formatByteSize(file.size)}) exceeds the maximum safe editor size (${formatByteSize(HARD_CRASH_LIMIT_BYTES)}). Opening this file was blocked to prevent the IDE from crashing.`,
      iconName: 'warning',
      buttons: ['Close'],
    });
    return;
  }

  if (isKnownBinaryExtension(file.path)) {
    const choice = await useModalStore.getState().showModal({
      title: 'Binary File Warning',
      message: `"${file.name}" appears to be a binary file and has no previewer registered in Studio. Are you sure you want to open it as raw text?`,
      iconName: 'warning',
      buttons: ['Cancel', 'Open Anyway'],
    });
    if (choice !== 'Open Anyway') return;
    openAsFallbackText();
    return;
  }

  if (typeof file.size === 'number' && file.size > LARGE_FILE_WARN_BYTES) {
    const choice = await useModalStore.getState().showModal({
      title: 'Large File Warning',
      message: `"${file.name}" is ${formatByteSize(file.size)}. Opening very large files may slow down or crash the editor. Are you sure you want to open it?`,
      iconName: 'warning',
      buttons: ['Cancel', 'Open Anyway'],
    });
    if (choice !== 'Open Anyway') return;
  }

  openAsCode();
}

/**
 * Evicts a binary or crash-risk file from the active tab, marks the file name
 * with a red underline in File Explorer, and emits a Settings notification.
 */
export function evictActiveBinaryTab(
  tabId: string,
  filePath: string,
  reason: 'binary' | 'size' = 'binary',
  byteLength?: number,
): void {
  const fileName = filePath.split('/').filter(Boolean).pop() || filePath;

  const { tabs, closeTab } = useTabStore.getState();
  if (tabs.some((t) => t.id === tabId)) {
    closeTab(tabId);
  }

  useExplorerStore.getState().addBinaryWarningPath(filePath);

  const message =
    reason === 'size'
      ? `"${fileName}" (${byteLength ? formatByteSize(byteLength) : 'exceeds limit'}) exceeded the safe editor memory limit and was closed to prevent crashing the IDE.`
      : `"${fileName}" is a binary file with no registered previewer in Studio, so it was removed from the active tab.`;

  useNotificationStore.getState().addNotification({
    id: `binary_tab_evicted_${reason}_${filePath}`,
    type: 'warning',
    icon: 'settings-gear',
    source: 'Settings',
    title:
      reason === 'size'
        ? 'Large File Closed to Prevent Crash'
        : 'Binary File Removed from Tab',
    message,
    actions: [
      {
        label: 'Open Settings',
        variant: 'type2',
        onClick: () => commands.executeCommand('workbench.action.openSettings'),
      },
    ],
  });
}

/**
 * Checks whether an active editor tab should be evicted for being an
 * unregistered binary or exceeding the crash-protection size limit.
 * Returns true if evicted.
 */
export function guardActiveTabIfBinaryOrOversized(
  tab: Tab | undefined,
  content?: string,
  isActive = true,
): boolean {
  if (!tab) return false;
  const filePath = tab.filePath || tab.id;
  if (isVirtualOrUntitledPath(filePath)) return false;

  if (content && content.length > HARD_CRASH_LIMIT_BYTES) {
    evictActiveBinaryTab(tab.id, filePath, 'size', content.length);
    return true;
  }

  // Only normal code tabs (not explicit fallback_text or direct custom content) can host unregistered binaries
  const hasDirectContent = Boolean((tab as Tab & { content?: unknown }).content);
  if (tab.type !== 'code' || hasDirectContent) {
    return false;
  }

  if (hasRegisteredPreviewer(filePath)) {
    useExplorerStore.getState().clearBinaryWarningPath(filePath);
    return false;
  }

  if (!isActive) return false;

  if (isKnownBinaryExtension(filePath) || (content !== undefined && isBinaryTextContent(content))) {
    evictActiveBinaryTab(tab.id, filePath, 'binary');
    return true;
  }

  return false;
}
