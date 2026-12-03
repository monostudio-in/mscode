// src/core/services/lsp/lspCommandBridge.ts
// Bridges LSP server executeCommandProvider commands to CommandRegistry and
// registers standard client-side LSP/editor built-in commands (java.apply.workspaceEdit,
// editor.action.showReferences, etc.).

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { getActiveMonoEditor } from '@/core/bootstrap/actions/getActiveMonoEditor';
import type { LspState } from './types';
import { sendRequest, isTransportOpen } from './LspTransport';
import { collectActiveModels, flushDocumentSync } from './LspDocumentManager';
import { applyLspWorkspaceEdit } from './workspaceEditApplier';

const PROTECTED_PREFIXES = ['workbench.', 'explorer.', 'git.', 'termis.', 'mscode.'];
const PROTECTED_BUILTIN_IDS = new Set([
  'java.apply.workspaceEdit',
  'mscode.applyWorkspaceEdit',
  'editor.action.showReferences',
  'java.show.references',
  'editor.action.triggerParameterHints',
  'editor.action.triggerSuggest',
]);

/** Server-command registration stack per commandId to support multi-server safely. */
const commandOwners = new Map<string, LspState[]>();
const boundCommandsByState = new WeakMap<LspState, Set<string>>();

let builtinsRegistered = false;

function isProtectedCommand(cmdId: string): boolean {
  if (PROTECTED_BUILTIN_IDS.has(cmdId)) return true;
  return PROTECTED_PREFIXES.some((prefix) => cmdId.startsWith(prefix));
}

function registerServerCommandHandler(cmdId: string): void {
  commands.registerCommand(cmdId, async (...args: any[]) => {
    const owners = commandOwners.get(cmdId);
    const activeOwner = owners?.[owners.length - 1];
    if (!activeOwner || !activeOwner.initialized || !isTransportOpen(activeOwner)) {
      throw new Error(`No active language server owns command '${cmdId}'`);
    }

    for (const model of collectActiveModels()) {
      flushDocumentSync(activeOwner, model);
    }

    const result = await sendRequest(activeOwner, 'workspace/executeCommand', {
      command: cmdId,
      arguments: args,
    });

    if (
      result &&
      typeof result === 'object' &&
      ('changes' in result || 'documentChanges' in result || 'edits' in result)
    ) {
      await applyLspWorkspaceEdit(result, cmdId);
    }

    return result;
  });
}

/**
 * Registers client-side built-in commands referenced by LSP CodeActions and CodeLenses.
 * Safe to invoke multiple times (registers once).
 */
export function registerBuiltinLspClientCommands(): void {
  if (builtinsRegistered) return;
  builtinsRegistered = true;

  commands.registerCommand('java.apply.workspaceEdit', async (edit: any) => {
    const res = await applyLspWorkspaceEdit(edit, 'java.apply.workspaceEdit');
    return res.applied;
  });

  commands.registerCommand('mscode.applyWorkspaceEdit', async (edit: any) => {
    const res = await applyLspWorkspaceEdit(edit, 'mscode.applyWorkspaceEdit');
    return res.applied;
  });

  const forwardShowReferences = async (...args: any[]) => {
    const editor = getActiveMonoEditor();
    if (!editor) return false;
    editor.focus?.();
    if (typeof editor.executeCommand === 'function') {
      return await editor.executeCommand('editor.action.showReferences', ...args);
    }
    return false;
  };

  commands.registerCommand('editor.action.showReferences', forwardShowReferences);
  commands.registerCommand('java.show.references', forwardShowReferences);

  commands.registerCommand('editor.action.triggerParameterHints', async () => {
    const editor = getActiveMonoEditor();
    if (!editor) return false;
    editor.focus?.();
    if (typeof editor.executeCommand === 'function') {
      return await editor.executeCommand('editor.action.triggerParameterHints');
    }
    return false;
  });

  commands.registerCommand('editor.action.triggerSuggest', async () => {
    const editor = getActiveMonoEditor();
    if (!editor) return false;
    editor.focus?.();
    if (typeof editor.executeCommand === 'function') {
      return await editor.executeCommand('editor.action.triggerSuggest');
    }
    return false;
  });
}

/**
 * Registers all commands listed in `serverCapabilities.executeCommandProvider.commands`
 * into CommandRegistry, routing calls to `workspace/executeCommand`.
 */
export function bindLspCommandBridge(state: LspState): void {
  registerBuiltinLspClientCommands();
  unbindLspCommandBridge(state);

  const serverCommands: unknown = (state.serverCapabilities?.executeCommandProvider as any)?.commands;
  if (!Array.isArray(serverCommands) || serverCommands.length === 0) return;

  const ownedSet = new Set<string>();
  for (const rawId of serverCommands) {
    if (typeof rawId !== 'string' || !rawId || isProtectedCommand(rawId)) continue;
    const owners = commandOwners.get(rawId) ?? [];
    if (!owners.includes(state)) {
      owners.push(state);
      commandOwners.set(rawId, owners);
    }
    ownedSet.add(rawId);
    registerServerCommandHandler(rawId);
  }

  boundCommandsByState.set(state, ownedSet);
}

/**
 * Unregisters server commands previously bound for `state` without disturbing
 * commands still owned by other connected language servers.
 */
export function unbindLspCommandBridge(state: LspState): void {
  const ownedSet = boundCommandsByState.get(state);
  if (!ownedSet) return;

  for (const cmdId of ownedSet) {
    const owners = commandOwners.get(cmdId);
    if (!owners) continue;
    const nextOwners = owners.filter((o) => o !== state);
    if (nextOwners.length === 0) {
      commandOwners.delete(cmdId);
      commands.unregisterCommand(cmdId);
    } else {
      commandOwners.set(cmdId, nextOwners);
      registerServerCommandHandler(cmdId);
    }
  }

  boundCommandsByState.delete(state);
}
