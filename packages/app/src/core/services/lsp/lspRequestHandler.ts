// src/core/services/lsp/lspRequestHandler.ts
// Handles JSON-RPC server -> client requests (workspace/applyEdit,
// window/showMessageRequest, window/showMessage, window/showDocument,
// workspace/workspaceFolders, and refresh requests).

import { fs } from '@/core/fileSystem';
import { useNotificationStore, type NotificationType } from '@/store/notificationStore';
import { useTabStore } from '@/store/tabStore';
import { getWorkspaceName } from './LspProtocol';
import { sendResponse } from './LspTransport';
import { refreshCodeLenses } from './providers/codeLens';
import { refreshInlayHints } from './providers/inlayHints';
import { refreshSemanticTokens } from './providers/semanticTokens';
import type { LspState } from './types';
import { applyLspWorkspaceEdit, resolveSafeWorkspacePath } from './workspaceEditApplier';

const MESSAGE_REQUEST_TIMEOUT_MS = 60_000;

function mapLspMessageType(typeNum?: number): NotificationType {
  if (typeNum === 1) return 'error';
  if (typeNum === 2) return 'warning';
  return 'info';
}

function handleShowMessageRequest(state: LspState, params: any): Promise<{ title: string } | null> {
  const notifStore = useNotificationStore.getState();
  const message = String(params?.message ?? '');
  const source = state.languageId ? `LSP (${state.languageId})` : 'LSP';
  const rawActions: Array<{ title?: string }> = Array.isArray(params?.actions) ? params.actions : [];

  if (!rawActions.length) {
    notifStore.addNotification({
      type: mapLspMessageType(params?.type),
      title: source,
      message,
      source,
    });
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const notifId = `lsp_msg_req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const finish = (choice: { title: string } | null) => {
      if (settled) return;
      settled = true;
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(choice);
    };

    timer = setTimeout(() => {
      finish(null);
      useNotificationStore.getState().removeNotification(notifId);
    }, MESSAGE_REQUEST_TIMEOUT_MS);

    notifStore.addNotification({
      id: notifId,
      type: 'confirmation',
      title: source,
      message,
      source,
      actions: [
        ...rawActions.map((act, idx) => {
          const title = String(act?.title ?? `Option ${idx + 1}`);
          return {
            label: title,
            variant: (idx === 0 ? 'type1' : 'type2') as 'type1' | 'type2',
            onClick: () => {
              finish({ title });
              useNotificationStore.getState().removeNotification(notifId);
            },
          };
        }),
        {
          label: 'Dismiss',
          variant: 'type2' as const,
          onClick: () => {
            finish(null);
            useNotificationStore.getState().removeNotification(notifId);
          },
        },
      ],
    });
  });
}

async function handleShowDocument(params: any): Promise<{ success: boolean }> {
  const uri = String(params?.uri ?? '');
  if (!uri || params?.external) {
    return { success: false };
  }

  const target = resolveSafeWorkspacePath(uri);
  if (!target) {
    return { success: false };
  }

  try {
    await fs.readFile(target.diskPath);
  } catch {
    return { success: false };
  }

  const title = target.diskPath.split('/').pop() || target.diskPath;
  const tabStore = useTabStore.getState();
  tabStore.addTab({
    id: target.diskPath,
    type: 'code',
    title,
    filePath: target.diskPath,
  });
  return { success: true };
}

/**
 * Processes an incoming JSON-RPC request from the language server and always
 * sends back an appropriate JSON-RPC response.
 */
export async function handleServerRequest(
  state: LspState,
  id: number,
  method: string,
  params: any,
  resolveWorkspaceConfiguration: (s: LspState, p: any) => unknown[],
): Promise<void> {
  try {
    switch (method) {
      case 'window/workDoneProgress/create': {
        sendResponse(state, id, null);
        return;
      }

      case 'workspace/configuration': {
        sendResponse(state, id, resolveWorkspaceConfiguration(state, params));
        return;
      }

      case 'workspace/applyEdit': {
        const res = await applyLspWorkspaceEdit(params?.edit, params?.label || 'workspace/applyEdit');
        sendResponse(state, id, {
          applied: res.applied,
          ...(res.failureReason ? { failureReason: res.failureReason } : {}),
        });
        return;
      }

      case 'window/showMessageRequest': {
        const chosen = await handleShowMessageRequest(state, params);
        sendResponse(state, id, chosen);
        return;
      }

      case 'window/showMessage': {
        useNotificationStore.getState().addNotification({
          type: mapLspMessageType(params?.type),
          title: state.languageId ? `LSP (${state.languageId})` : 'Language Server',
          message: String(params?.message ?? ''),
          source: 'LSP',
        });
        sendResponse(state, id, null);
        return;
      }

      case 'window/showDocument': {
        const res = await handleShowDocument(params);
        sendResponse(state, id, res);
        return;
      }

      case 'workspace/workspaceFolders': {
        const folders = state.rootUri
          ? [{ uri: state.rootUri, name: getWorkspaceName(state.rootUri) }]
          : [];
        sendResponse(state, id, folders);
        return;
      }

      case 'workspace/codeLens/refresh': {
        refreshCodeLenses(state.languageId);
        sendResponse(state, id, null);
        return;
      }

      case 'workspace/inlayHint/refresh': {
        refreshInlayHints(state.languageId);
        sendResponse(state, id, null);
        return;
      }

      case 'workspace/semanticTokens/refresh': {
        refreshSemanticTokens(state.languageId);
        sendResponse(state, id, null);
        return;
      }

      case 'workspace/diagnostic/refresh': {
        sendResponse(state, id, null);
        return;
      }

      default: {
        sendResponse(state, id, null);
        return;
      }
    }
  } catch (err) {
    console.warn(`[LSP] handleServerRequest(${method}) error:`, err);
    sendResponse(state, id, null);
  }
}
