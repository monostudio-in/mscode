// src/core/extensionAPI/modules/window/notificationAPI.ts

import { useNotificationStore, type NotificationAction } from '@/store/notificationStore';
import {
  resolveExtensionAssetIcon,
  resolveExtensionIconUrl,
} from '@/ui/components/Notification/notificationIconResolver';

export interface ExtensionNotificationOptions {
  /** Custom title override (defaults to Information / Warning / Error). */
  title?: string;
  /** Optional detailed body text (shown when expanded). */
  detail?: string;
  fullMessage?: string;
  /**
   * Custom notification icon — accepts either:
   * - a built-in icon name (e.g. `'rocket'`, `'terminal'`, `'flame'`)
   * - an image URL / data URI / relative path inside the extension folder
   * When omitted, automatically falls back to this extension's own icon.
   */
  icon?: string;
  /** Explicit image URL or extension-relative image path. */
  iconUrl?: string;
  modal?: boolean;
  /** Whether expandable details (`fullMessage`) start collapsed. */
  collapsed?: boolean;
  /** Initial progress percentage (0-100) for progress notifications. */
  progress?: number;
}

type NotificationArg = string | NotificationAction | ExtensionNotificationOptions;

function isOptionsObject(val: unknown): val is ExtensionNotificationOptions {
  if (!val || typeof val !== 'object') return false;
  // Distinguish from NotificationAction ({ label, onClick })
  if ('label' in val && 'onClick' in val) return false;
  return (
    'icon' in val ||
    'iconUrl' in val ||
    'detail' in val ||
    'fullMessage' in val ||
    'title' in val ||
    'modal' in val ||
    'collapsed' in val ||
    'progress' in val
  );
}

function normalizeActions(rawItems: Array<string | NotificationAction>): NotificationAction[] | undefined {
  if (!rawItems.length) return undefined;
  return rawItems.map((item) =>
    typeof item === 'string'
      ? { label: item, onClick: () => {} }
      : item,
  );
}

export const createNotificationAPI = (extId: string) => {
  const buildIconFields = (opts?: ExtensionNotificationOptions): { icon?: string; iconUrl?: string; extensionId: string } => {
    // 1. Explicit iconUrl or icon from caller options
    const explicit = resolveExtensionAssetIcon(extId, opts?.iconUrl || opts?.icon);
    if (explicit.iconUrl || explicit.icon) {
      return { ...explicit, extensionId: extId };
    }
    // 2. Fallback to this extension's own registered icon
    const ownIconUrl = resolveExtensionIconUrl(extId);
    return {
      iconUrl: ownIconUrl,
      extensionId: extId,
    };
  };

  const parseMessageArgs = (args: NotificationArg[]) => {
    let opts: ExtensionNotificationOptions | undefined;
    let rest = args;
    if (args.length > 0 && isOptionsObject(args[0])) {
      opts = args[0];
      rest = args.slice(1);
    }
    const actions = normalizeActions(rest.filter((x): x is string | NotificationAction => typeof x === 'string' || (typeof x === 'object' && x !== null && 'label' in x)));
    return { opts, actions };
  };

  const notificationMethods = {
    showInformationMessage: (message: string, ...args: NotificationArg[]) => {
      const { opts, actions } = parseMessageArgs(args);
      const iconFields = buildIconFields(opts);
      return useNotificationStore.getState().addNotification({
        type: 'info',
        title: opts?.title || 'Information',
        message,
        fullMessage: opts?.fullMessage || opts?.detail,
        source: extId,
        actions,
        ...iconFields,
      });
    },

    showWarningMessage: (message: string, ...args: NotificationArg[]) => {
      const { opts, actions } = parseMessageArgs(args);
      const iconFields = buildIconFields(opts);
      return useNotificationStore.getState().addNotification({
        type: 'warning',
        title: opts?.title || 'Warning',
        message,
        fullMessage: opts?.fullMessage || opts?.detail,
        source: extId,
        actions,
        ...iconFields,
      });
    },

    showErrorMessage: (message: string, fullMessageOrOpts?: string | ExtensionNotificationOptions, ...args: NotificationArg[]) => {
      let opts: ExtensionNotificationOptions | undefined;
      let fullMessage: string | undefined;
      let restArgs: NotificationArg[] = args;

      if (typeof fullMessageOrOpts === 'string') {
        fullMessage = fullMessageOrOpts;
      } else if (isOptionsObject(fullMessageOrOpts)) {
        opts = fullMessageOrOpts;
        fullMessage = opts.fullMessage || opts.detail;
      } else if (fullMessageOrOpts) {
        restArgs = [fullMessageOrOpts, ...args];
      }

      const actions = normalizeActions(
        restArgs.filter((x): x is string | NotificationAction => typeof x === 'string' || (typeof x === 'object' && x !== null && 'label' in x)),
      );
      const iconFields = buildIconFields(opts);

      return useNotificationStore.getState().addNotification({
        type: 'error',
        title: opts?.title || 'Error',
        message,
        fullMessage,
        source: extId,
        actions,
        ...iconFields,
      });
    },

    withProgress: (title: string, message: string, opts?: ExtensionNotificationOptions) => {
      const iconFields = buildIconFields(opts);
      const id = useNotificationStore.getState().addNotification({
        type: 'loading',
        title,
        message,
        fullMessage: opts?.fullMessage || opts?.detail,
        progress: opts?.progress ?? 0,
        collapsed: opts?.collapsed,
        source: extId,
        ...iconFields,
      });
      return {
        id,
        report: (updates: {
          title?: string;
          message?: string;
          fullMessage?: string;
          progress?: number;
          collapsed?: boolean;
          icon?: string;
          iconUrl?: string;
        }) => {
          const nextUpdates: any = { ...updates };
          if (updates.icon || updates.iconUrl) {
            const resolved = resolveExtensionAssetIcon(extId, updates.iconUrl || updates.icon);
            nextUpdates.icon = resolved.icon;
            nextUpdates.iconUrl = resolved.iconUrl;
          }
          useNotificationStore.getState().updateNotification(id, nextUpdates);
        },
        done: (finalMessage?: string, doneOpts?: { fullMessage?: string }) => {
          useNotificationStore.getState().updateNotification(id, {
            type: 'success',
            progress: undefined,
            message: finalMessage || 'Task completed.',
            ...(doneOpts?.fullMessage !== undefined ? { fullMessage: doneOpts.fullMessage } : {}),
          });
          setTimeout(() => useNotificationStore.getState().dismissToast(id), 3500);
        },
        error: (err: string, fullMessage?: string) =>
          useNotificationStore.getState().updateNotification(id, {
            type: 'error',
            progress: undefined,
            message: err,
            ...(fullMessage !== undefined ? { fullMessage } : {}),
          }),
      };
    },

    showConfirmation: (
      title: string,
      message: string,
      actions: NotificationAction[],
      opts?: ExtensionNotificationOptions,
    ) => {
      const iconFields = buildIconFields(opts);
      return useNotificationStore.getState().addNotification({
        type: 'confirmation',
        title,
        message,
        fullMessage: opts?.fullMessage || opts?.detail,
        source: extId,
        actions,
        ...iconFields,
      });
    },

    dismissNotification: (id: string) => useNotificationStore.getState().removeNotification(id),
  };

  return {
    notification: notificationMethods,

    // VS Code Style API
    showInformationMessage: notificationMethods.showInformationMessage,
    showWarningMessage: notificationMethods.showWarningMessage,
    showErrorMessage: notificationMethods.showErrorMessage,
    withProgress: notificationMethods.withProgress,
  };
};