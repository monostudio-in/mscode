// src/ui/components/Notification/notificationIconResolver.ts
import type { AppNotification, NotificationType } from '@/store/notificationStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { loadBuiltinIcon } from '@/features/extensions/builtin/builtinExtensions';

export type NotificationIconKind =
  | 'custom-image'
  | 'custom-icon'
  | 'extension'
  | 'terminal'
  | 'git'
  | 'explorer'
  | 'lsp'
  | 'extensions'
  | 'task'
  | 'search'
  | 'settings'
  | 'sync'
  | 'error'
  | 'warning'
  | 'confirmation'
  | 'success'
  | 'loading'
  | 'info';

export interface ResolvedNotificationIcon {
  kind: NotificationIconKind;
  /** Safe image URL (https:, http:, data:image/, blob:, capacitor:, ms-storage://, or /relative). */
  imageUrl?: string;
  /** Built-in Codicon / ProductIconRegistry icon name (always present as fallback). */
  iconName: string;
  /** Theme-aware foreground color for built-in icon glyphs. */
  color: string;
  /** Whether the icon should spin (e.g., generic loading notifications). */
  spin?: boolean;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)(\?.*)?$/i;

/**
 * Validates that a candidate URL uses a safe image scheme and cannot execute scripts.
 */
export function isSafeImageUrl(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:image/') ||
    lower.startsWith('blob:') ||
    lower.startsWith('capacitor://') ||
    lower.startsWith('ms-storage://') ||
    trimmed.startsWith('/')
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves an extension's registered icon URL from the extension store or bundled built-ins.
 */
export function resolveExtensionIconUrl(extIdOrSource?: string | null): string | undefined {
  if (!extIdOrSource) return undefined;
  const needle = extIdOrSource.trim();
  if (!needle) return undefined;
  const lowerNeedle = needle.toLowerCase();

  try {
    const { allExtensions } = useExtensionStore.getState();
    const ext = allExtensions.find(
      (e) =>
        e.id === needle ||
        e.id.toLowerCase() === lowerNeedle ||
        e.name.toLowerCase() === lowerNeedle,
    );
    if (!ext) return undefined;

    if (ext.storeDir) {
      const builtinIcon = loadBuiltinIcon(ext.storeDir);
      if (builtinIcon && isSafeImageUrl(builtinIcon)) return builtinIcon;
    }

    if (typeof ext.icon === 'string' && ext.icon.trim()) {
      if (isSafeImageUrl(ext.icon)) return ext.icon;
      // Relative path inside installed extension folder
      if (ext.storeDir && !ext.icon.includes('..')) {
        const cleanDir = ext.storeDir.replace(/^ms-storage:\/\//, '').replace(/\/+$/, '');
        const cleanRel = ext.icon.replace(/^\/+/, '');
        return `ms-storage://${cleanDir}/${cleanRel}`;
      }
    }
  } catch {
    // Store may not be hydrated yet
  }
  return undefined;
}

/**
 * Resolves a custom icon asset passed by an extension (supports full URLs, data URIs,
 * or relative file paths inside the extension's directory).
 */
export function resolveExtensionAssetIcon(extId: string, candidate?: string): { icon?: string; iconUrl?: string } {
  if (!candidate || typeof candidate !== 'string') return {};
  const trimmed = candidate.trim();
  if (!trimmed) return {};

  if (isSafeImageUrl(trimmed)) {
    return { iconUrl: trimmed };
  }

  // Relative image path inside the extension folder (e.g. "assets/icon.svg" or "./badge.png")
  if (IMAGE_EXT_RE.test(trimmed) && !trimmed.includes('..')) {
    try {
      const ext = useExtensionStore.getState().allExtensions.find((e) => e.id === extId);
      if (ext?.storeDir) {
        const cleanDir = ext.storeDir.replace(/^ms-storage:\/\//, '').replace(/\/+$/, '');
        const cleanRel = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
        return { iconUrl: `ms-storage://${cleanDir}/${cleanRel}` };
      }
    } catch {
      // ignore
    }
  }

  // Otherwise treat as a built-in Codicon / ProductIconRegistry icon name
  return { icon: trimmed };
}

function colorForSeverity(type: NotificationType, fallback: string): string {
  switch (type) {
    case 'error':
      return 'var(--vscode-errorForeground, #f48771)';
    case 'warning':
    case 'confirmation':
      return 'var(--vscode-editorWarning-foreground, #cca700)';
    case 'success':
      return 'var(--vscode-testing-iconPassed, #73c991)';
    default:
      return fallback;
  }
}

function defaultIconForType(type: NotificationType): ResolvedNotificationIcon {
  switch (type) {
    case 'error':
      return { kind: 'error', iconName: 'error', color: 'var(--vscode-errorForeground, #f48771)' };
    case 'warning':
      return { kind: 'warning', iconName: 'warning', color: 'var(--vscode-editorWarning-foreground, #cca700)' };
    case 'loading':
      return {
        kind: 'loading',
        iconName: 'sync',
        color: 'var(--vscode-textLink-foreground, #3794ff)',
        spin: true,
      };
    case 'confirmation':
      return {
        kind: 'confirmation',
        iconName: 'question',
        color: 'var(--vscode-editorWarning-foreground, #cca700)',
      };
    case 'success':
      return { kind: 'success', iconName: 'check', color: 'var(--vscode-testing-iconPassed, #73c991)' };
    default:
      return { kind: 'info', iconName: 'info', color: 'var(--vscode-textLink-foreground, #3794ff)' };
  }
}

function resolveSubsystemIcon(notif: AppNotification): ResolvedNotificationIcon | null {
  const src = `${notif.source || ''} ${notif.title || ''} ${notif.id || ''}`.toLowerCase();

  // Terminal / Shell / Output / Alpine / Termux
  if (
    /\b(terminal|termis|output|shell|bash|alpine|proot|termux|console)\b/.test(src) ||
    src.includes('terminal') ||
    src.includes('output')
  ) {
    return {
      kind: 'terminal',
      iconName: 'terminal',
      color: colorForSeverity(notif.type, 'var(--vscode-textLink-foreground, #3794ff)'),
    };
  }

  // Git / Source Control / GitHub
  if (/\b(git|github|branch|commit|repository|repo|pull request|merge|stash|remote)\b/.test(src)) {
    return {
      kind: 'git',
      iconName: 'source-control',
      color: colorForSeverity(notif.type, '#f07152'),
    };
  }

  // File Explorer / Filesystem / Workspace / File Picker / Archive
  if (
    /\b(explorer|file explorer|filesystem|workspace|folder|files|file picker|save|autosave|archive|compress|extract)\b/.test(
      src,
    )
  ) {
    return {
      kind: 'explorer',
      iconName: 'files',
      color: colorForSeverity(notif.type, '#dcb67a'),
    };
  }

  // Language Server / LSP / Intellisense
  if (/\b(lsp|language server|intellisense|diagnostics|typescript server|html server|css server)\b/.test(src)) {
    return {
      kind: 'lsp',
      iconName: 'symbol-namespace',
      color: colorForSeverity(notif.type, 'var(--vscode-textLink-foreground, #3794ff)'),
    };
  }

  // Extensions / Marketplace / Plugins
  if (/\b(extension|extensions|marketplace|plugin)\b/.test(src)) {
    return {
      kind: 'extensions',
      iconName: 'extensions',
      color: colorForSeverity(notif.type, '#b180d7'),
    };
  }

  // Tasks / Build / Runner / Debug
  if (/\b(task|tasks|build|runner|debug|compile)\b/.test(src)) {
    return {
      kind: 'task',
      iconName: 'tools',
      color: colorForSeverity(notif.type, '#4ec9b0'),
    };
  }

  // Search / Find
  if (/\b(search|find|replace)\b/.test(src)) {
    return {
      kind: 'search',
      iconName: 'search',
      color: colorForSeverity(notif.type, 'var(--vscode-textLink-foreground, #3794ff)'),
    };
  }

  // Settings / Configuration / Themes
  if (/\b(settings|config|configuration|preferences|theme)\b/.test(src)) {
    return {
      kind: 'settings',
      iconName: 'settings-gear',
      color: colorForSeverity(notif.type, 'var(--ms-text-main, #cccccc)'),
    };
  }

  // Update / Sync / Cloud / Backup
  if (/\b(update|backup|cloud|sync)\b/.test(src)) {
    return {
      kind: 'sync',
      iconName: 'cloud-download',
      color: colorForSeverity(notif.type, 'var(--vscode-textLink-foreground, #3794ff)'),
    };
  }

  return null;
}

/**
 * Resolves the display icon for any notification across both the toast icon rail and card header.
 *
 * Resolution hierarchy:
 * 1. Explicit custom image URL (`notif.iconUrl` or URL in `notif.icon`)
 * 2. Explicit custom built-in icon name (`notif.icon`)
 * 3. Calling extension's registered icon (`notif.extensionId` or matching `notif.source`)
 * 4. Built-in subsystem icon (Terminal, Git, File Explorer, LSP, Extensions, Tasks, Search, Settings, Sync)
 * 5. Default MS Code severity icon (`info`, `warning`, `error`, `success`, `loading`, `confirmation`)
 */
export function resolveNotificationIcon(notif: AppNotification): ResolvedNotificationIcon {
  const defaultResolved = defaultIconForType(notif.type);
  const subsystemResolved = resolveSubsystemIcon(notif);
  const fallback = subsystemResolved ?? defaultResolved;

  // 1. Explicit custom image URL
  const explicitUrl = isSafeImageUrl(notif.iconUrl)
    ? notif.iconUrl.trim()
    : isSafeImageUrl(notif.icon)
      ? notif.icon.trim()
      : undefined;

  if (explicitUrl) {
    return {
      kind: notif.extensionId ? 'extension' : 'custom-image',
      imageUrl: explicitUrl,
      iconName: notif.extensionId ? 'extensions' : fallback.iconName,
      color: fallback.color,
    };
  }

  // 2. Explicit custom built-in Codicon / Product Icon name
  if (notif.icon && typeof notif.icon === 'string' && notif.icon.trim()) {
    return {
      kind: 'custom-icon',
      iconName: notif.icon.trim(),
      color: colorForSeverity(notif.type, 'var(--vscode-textLink-foreground, #3794ff)'),
    };
  }

  // 3. Extension icon fallback (extensionId or extension source match)
  const extIconUrl = resolveExtensionIconUrl(notif.extensionId || notif.source);
  if (extIconUrl) {
    return {
      kind: 'extension',
      imageUrl: extIconUrl,
      iconName: 'extensions',
      color: colorForSeverity(notif.type, '#b180d7'),
    };
  }
  if (notif.extensionId) {
    return {
      kind: 'extension',
      iconName: 'extensions',
      color: colorForSeverity(notif.type, '#b180d7'),
    };
  }

  // 4. Subsystem icon (Terminal, Git, File Explorer, LSP, Extensions, Tasks, etc.)
  if (subsystemResolved) {
    return subsystemResolved;
  }

  // 5. Default MS Code severity / info icon
  return defaultResolved;
}
