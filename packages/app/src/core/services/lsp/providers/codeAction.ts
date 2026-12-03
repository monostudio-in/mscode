// Auto-split from LspProviders.ts
import * as monaco from '@/core/mono';
import type { LspState } from '../types';
import { sendRequest } from '../LspTransport';
import { getDocUri, isNonLspModel } from '../utils/uriHelpers';
import { toLspRange, workspaceEditToMonaco } from './helpers';
export function registerCodeAction(state: LspState): void {
  const cap = state.serverCapabilities?.codeActionProvider;
  const supportsResolve = Boolean(cap && typeof cap === 'object' && (cap as any).resolveProvider);

  const provider: monaco.languages.CodeActionProvider = {
    provideCodeActions: async (model, range, context) => {
      if (!state.initialized || isNonLspModel(model)) return { actions: [], dispose: () => {} };
      try {
        const diagnostics = (context.markers || []).map((m: monaco.editor.IMarkerData) => {
          if ((m as any).rawLspDiagnostic) {
            return (m as any).rawLspDiagnostic;
          }
          return {
            range: {
              start: { line: m.startLineNumber - 1, character: m.startColumn - 1 },
              end:   { line: m.endLineNumber   - 1, character: m.endColumn   - 1 },
            },
            message: m.message,
            severity: m.severity === monaco.MarkerSeverity.Error ? 1
              : m.severity === monaco.MarkerSeverity.Warning ? 2
              : m.severity === monaco.MarkerSeverity.Info ? 3 : 4,
            source: m.source,
            code: typeof m.code === 'object' ? (m.code as any)?.value : m.code,
          };
        });

        const onlyList = Array.isArray(context.only)
          ? context.only
          : context.only
            ? [String(context.only)]
            : undefined;
        const isInvoke =
          context.trigger === monaco.languages.CodeActionTriggerType.Invoke ||
          context.trigger === 'invoke';

        const result: any = await sendRequest(state, 'textDocument/codeAction', {
          textDocument: { uri: getDocUri(model, state) },
          range: toLspRange(range),
          context: {
            diagnostics,
            only: onlyList,
            triggerKind: isInvoke ? 1 : 2,
          },
        });

        if (!Array.isArray(result)) return { actions: [], dispose: () => {} };

        const actions: monaco.languages.CodeAction[] = [];
        for (const item of result) {
          if (!item || typeof item !== 'object') continue;
          // Command object directly returned (LSP allows Command | CodeAction)
          const isRawCommand = typeof item.command === 'string' && !item.title && !item.edit;
          if (isRawCommand) {
            actions.push({
              title: item.title || item.command,
              kind: 'quickfix',
              command: {
                id: item.command,
                title: item.title || item.command,
                arguments: item.arguments,
              },
            });
            continue;
          }

          const action: monaco.languages.CodeAction & { __lspCodeAction?: any } = {
            title: item.title || item.command?.title || 'Code Action',
            kind: item.kind || 'quickfix',
            isPreferred: item.isPreferred,
            diagnostics: context.markers,
            ...(item.disabled ? { disabled: item.disabled } : {}),
            __lspCodeAction: item,
          };

          if (item.edit) {
            action.edit = workspaceEditToMonaco(item.edit);
          }
          if (item.command) {
            action.command = {
              id: item.command.command || item.command.id,
              title: item.command.title || action.title,
              arguments: item.command.arguments,
            };
          }
          actions.push(action);
        }
        return { actions, dispose: () => {} };
      } catch {
        return { actions: [], dispose: () => {} };
      }
    },
  };

  if (supportsResolve) {
    provider.resolveCodeAction = async (action: any, token: any) => {
      if (!state.initialized || token?.isCancellationRequested) return action;
      if (action.edit && action.command) return action;
      const raw = action.__lspCodeAction;
      if (!raw) return action;
      try {
        const resolved: any = await sendRequest(state, 'codeAction/resolve', raw);
        if (resolved?.disabled) {
          action.disabled = resolved.disabled;
        }
        if (resolved?.edit) {
          action.edit = workspaceEditToMonaco(resolved.edit);
        }
        if (resolved?.command) {
          action.command = {
            id: resolved.command.command || resolved.command.id,
            title: resolved.command.title || action.title,
            arguments: resolved.command.arguments,
          };
        }
      } catch {
        /* optional resolve */
      }
      return action;
    };
  }

  state.disposables.push(monaco.languages.registerCodeActionProvider(state.languageId, provider));
}
