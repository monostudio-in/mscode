// src/features/editor/mono/codeActionsOnSave.ts
// Implements `editor.codeActionsOnSave` (e.g. source.organizeImports, source.fixAll)
// during manual save and auto-save.

import { languageFeatures, type IMonoEditor } from '@monostudio/editor';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';

export type CodeActionOnSaveSetting = 'explicit' | 'always' | 'never' | boolean;

function shouldRunMode(value: unknown, isAutoSave: boolean): boolean {
  if (value === true || value === 'always') return true;
  if (value === 'explicit') return !isAutoSave;
  return false;
}

function getEnabledKinds(
  setting: unknown,
  isAutoSave: boolean,
): string[] {
  if (!setting) return [];
  if (Array.isArray(setting)) {
    return isAutoSave ? [] : setting.filter((x): x is string => typeof x === 'string' && x.length > 0);
  }
  if (typeof setting === 'object') {
    const out: string[] = [];
    for (const [kind, mode] of Object.entries(setting as Record<string, unknown>)) {
      if (kind && shouldRunMode(mode, isAutoSave)) {
        out.push(kind);
      }
    }
    return out;
  }
  return [];
}

/**
 * Runs configured `editor.codeActionsOnSave` source actions before formatting on save.
 */
export async function runCodeActionsOnSave(
  editor: IMonoEditor,
  settings: Record<string, unknown>,
  isAutoSave = false,
): Promise<boolean> {
  if (!editor || editor.getOption('readOnly')) return false;

  const kinds = getEnabledKinds(settings['editor.codeActionsOnSave'], isAutoSave);
  if (!kinds.length) return false;

  const model = editor.getModel?.();
  if (!model) return false;

  const langId = editor.getLanguageId();
  const providers = languageFeatures.getCodeActionProviders(langId);
  if (!providers.length) return false;

  const range = model.getFullModelRange();
  const currentUri = model.uri?.toString?.() ?? '';
  let didRunAny = false;

  for (const kind of kinds) {
    for (const provider of providers) {
      try {
        const res = await Promise.resolve(
          provider.provideCodeActions(
            model as any,
            range,
            {
              markers: [],
              only: kind,
              trigger: isAutoSave ? 'auto' : 'invoke',
            },
            { isCancellationRequested: false },
          ),
        );
        const list = Array.isArray(res) ? res : (res?.actions ?? []);
        for (const rawAction of list) {
          if (!rawAction || rawAction.disabled) continue;
          if (rawAction.kind && rawAction.kind !== kind && !rawAction.kind.startsWith(`${kind}.`)) {
            continue;
          }

          let resolved = rawAction;
          if ((!resolved.edit || !resolved.command) && typeof provider.resolveCodeAction === 'function') {
            try {
              const r = await Promise.resolve(
                provider.resolveCodeAction(resolved, { isCancellationRequested: false }),
              );
              if (r) resolved = r;
            } catch {
              /* ignore resolve failure */
            }
          }
          if (resolved.disabled) continue;

          if (resolved.edit) {
            const hasResourceOps = Boolean(resolved.edit.resourceOperations?.length);
            const hasExternalEdits = Boolean(
              resolved.edit.edits?.some((it: any) => it.resource && it.resource.toString() !== currentUri),
            );
            editor.pushUndoStop?.();
            try {
              const applySingleFile = () => {
                const fn = (editor as any).applyWorkspaceEdit;
                if (typeof fn === 'function') {
                  fn.call(editor, resolved.edit, 'codeActionsOnSave');
                } else if (Array.isArray(resolved.edit?.edits)) {
                  editor.executeEdits(
                    'codeActionsOnSave',
                    resolved.edit.edits.map((it: any) => ({
                      range: it.textEdit.range,
                      text: it.textEdit.text ?? '',
                    })),
                  );
                }
              };
              if (hasResourceOps || hasExternalEdits) {
                const ok = await commands.executeCommand('mscode.applyWorkspaceEdit', resolved.edit);
                if (!ok) applySingleFile();
              } else {
                applySingleFile();
              }
            } finally {
              editor.pushUndoStop?.();
            }
            didRunAny = true;
          }

          if (resolved.command) {
            await commands.executeCommand(resolved.command.id, ...(resolved.command.arguments ?? []));
            didRunAny = true;
          }
        }
      } catch (err) {
        console.warn(`[codeActionsOnSave] failed for kind=${kind}:`, err);
      }
    }
  }

  return didRunAny;
}
