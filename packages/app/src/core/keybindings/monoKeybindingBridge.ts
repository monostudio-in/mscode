// src/core/keybindings/monoKeybindingBridge.ts

import type { IMonoEditor } from '@monostudio/editor';
import { commands } from '../extensionAPI/registry/commandRegistry';
import { contextKeyService } from './contextKeyService';
import { keybindingManager, type Keybinding } from './keybindingManager';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';

const MONO_COMMAND_ALIAS: Record<string, string> = {
  undo: 'editor.action.undo',
  redo: 'editor.action.redo',
  'redo.y': 'editor.action.redo',
};

// Handled canonically by MS Code workbench defaults (QuickNav uses 'external' mode)
const SKIP_MONO_KEYBINDINGS = new Set([
  'workbench.action.showCommands',
  'editor.action.gotoLine',
  'editor.action.quickOutline',
]);

const MONO_COMMAND_META: Record<string, { title: string; category: string }> = {
  'editor.action.undo': { title: 'Undo', category: 'Edit' },
  'editor.action.redo': { title: 'Redo', category: 'Edit' },
  'editor.action.clipboardCopyAction': { title: 'Copy', category: 'Edit' },
  'editor.action.clipboardCutAction': { title: 'Cut', category: 'Edit' },
  'editor.action.clipboardPasteAction': { title: 'Paste', category: 'Edit' },
  'editor.action.selectAll': { title: 'Select All', category: 'Edit' },
  'actions.find': { title: 'Find', category: 'Edit' },
  'editor.action.startFindReplaceAction': { title: 'Replace', category: 'Edit' },
  'editor.action.nextMatchFindAction': { title: 'Find Next', category: 'Edit' },
  'editor.action.previousMatchFindAction': { title: 'Find Previous', category: 'Edit' },
  'editor.action.commentLine': { title: 'Toggle Line Comment', category: 'Edit' },
  'editor.action.blockComment': { title: 'Toggle Block Comment', category: 'Edit' },
  'editor.action.moveLinesUpAction': { title: 'Move Line Up', category: 'Edit' },
  'editor.action.moveLinesDownAction': { title: 'Move Line Down', category: 'Edit' },
  'editor.action.copyLinesUpAction': { title: 'Copy Line Up', category: 'Edit' },
  'editor.action.copyLinesDownAction': { title: 'Copy Line Down', category: 'Edit' },
  'editor.action.deleteLines': { title: 'Delete Line', category: 'Edit' },
  deleteAllLeft: { title: 'Delete All Left', category: 'Edit' },
  'editor.action.insertLineAfter': { title: 'Insert Line Below', category: 'Edit' },
  'editor.action.insertLineBefore': { title: 'Insert Line Above', category: 'Edit' },
  'editor.action.transposeLetters': { title: 'Transpose Characters', category: 'Edit' },
  'editor.action.triggerSuggest': { title: 'Trigger Suggest', category: 'Edit' },
  'editor.action.triggerParameterHints': { title: 'Trigger Parameter Hints', category: 'Edit' },
  'editor.action.showHover': { title: 'Show Hover', category: 'View' },
  'editor.action.quickFix': { title: 'Quick Fix...', category: 'Refactor' },
  'editor.action.rename': { title: 'Rename Symbol', category: 'Refactor' },
  'editor.action.formatDocument': { title: 'Format Document', category: 'Edit' },
  'editor.action.revealDefinition': { title: 'Go to Definition', category: 'Go' },
  'editor.action.peekDefinition': { title: 'Peek Definition', category: 'Go' },
  'editor.action.goToImplementation': { title: 'Go to Implementations', category: 'Go' },
  'editor.action.referenceSearch.trigger': { title: 'Find All References', category: 'Go' },
  'editor.action.addSelectionToNextFindMatch': { title: 'Add Selection To Next Find Match', category: 'Selection' },
  'editor.action.smartSelect.expand': { title: 'Expand Selection', category: 'Selection' },
  'editor.action.smartSelect.shrink': { title: 'Shrink Selection', category: 'Selection' },
  'editor.action.insertCursorAbove': { title: 'Add Cursor Above', category: 'Selection' },
  'editor.action.insertCursorBelow': { title: 'Add Cursor Below', category: 'Selection' },
  'editor.fold': { title: 'Fold', category: 'View' },
  'editor.unfold': { title: 'Unfold', category: 'View' },
  'editor.toggleFold': { title: 'Toggle Fold', category: 'View' },
  'editor.foldAll': { title: 'Fold All', category: 'View' },
  'editor.unfoldAll': { title: 'Unfold All', category: 'View' },
  'editor.action.inlineSuggest.trigger': { title: 'Trigger Inline Suggestion', category: 'Edit' },
  'editor.action.inlineSuggest.showNext': { title: 'Next Inline Suggestion', category: 'Edit' },
  'editor.action.inlineSuggest.showPrevious': { title: 'Previous Inline Suggestion', category: 'Edit' },
  'breadcrumbs.focus': { title: 'Focus Breadcrumbs', category: 'Breadcrumbs' },
  'breadcrumbs.focusAndSelect': { title: 'Focus and Select Breadcrumbs', category: 'Breadcrumbs' },
  'breadcrumbs.toggle': { title: 'Toggle Breadcrumbs', category: 'Breadcrumbs' },
};

/**
 * MonoKeybindingBridge Subsystem Engine
 * Hands Mono Editor's internal keybinding dispatch exclusively to MS Code's central
 * keybindingManager while exposing all Mono actions/shortcuts in the unified Keybindings UI.
 */
class MonoKeybindingBridge {
  private boundEditors = new WeakSet<IMonoEditor>();
  private attachedEditors = new Set<IMonoEditor>();
  private activeEditor: IMonoEditor | null = null;

  private hasSelectionCtx = contextKeyService.createKey('editorHasSelection', false);
  private hasTextFocusCtx = contextKeyService.createKey('editorTextFocus', false);

  public attach(editor: IMonoEditor): void {
    this.attachedEditors.add(editor);
    if (
      !this.activeEditor ||
      (this.activeEditor as any)?.isDisposed?.() ||
      editor.hasTextFocus?.()
    ) {
      this.activeEditor = editor;
    }
    (editor as any).setExternalKeybindingsManaged?.(true);

    if (this.boundEditors.has(editor)) return;
    this.boundEditors.add(editor);

    this.syncCommandsAndKeybindings(editor);
    this.syncContextKeys(editor);

    (editor as any).onDidChangeKeybindings?.(() => {
      if (!(editor as any).isDisposed?.()) {
        this.syncCommandsAndKeybindings(editor);
      }
    });
  }

  private getFocusedAttachedEditor(): IMonoEditor | null {
    for (const ed of this.attachedEditors) {
      if ((ed as any)?.isDisposed?.()) {
        this.attachedEditors.delete(ed);
        continue;
      }
      if (ed.hasTextFocus?.()) return ed;
    }
    return null;
  }

  private getTargetEditor(fallback: IMonoEditor): IMonoEditor | null {
    const focusedAttached = this.getFocusedAttachedEditor();
    if (focusedAttached) return focusedAttached;
    const liveStoreEditor = useActiveEditorStore.getState().activeEditor;
    if (liveStoreEditor && !(liveStoreEditor as any)?.isDisposed?.() && liveStoreEditor.hasTextFocus?.()) {
      return liveStoreEditor;
    }
    const target =
      (this.activeEditor && !(this.activeEditor as any)?.isDisposed?.() ? this.activeEditor : null) ??
      (liveStoreEditor && !(liveStoreEditor as any)?.isDisposed?.() ? liveStoreEditor : null) ??
      fallback;
    if (!target || (target as any)?.isDisposed?.()) return null;
    return target;
  }

  private syncCommandsAndKeybindings(editor: IMonoEditor): void {
    const actions = (editor as any).getSupportedActions?.() ?? [];
    const paletteItems = (editor as any).getCommandsForPalette?.() ?? [];
    const rawKeybindings = (editor as any).listKeybindings?.() ?? [];

    const metaMap = new Map<string, { title?: string; category?: string }>();
    for (const [id, meta] of Object.entries(MONO_COMMAND_META)) {
      metaMap.set(id, meta);
    }
    for (const p of paletteItems) {
      if (!p?.id) continue;
      const canonId = MONO_COMMAND_ALIAS[p.id] ?? p.id;
      metaMap.set(canonId, {
        title: p.title || metaMap.get(canonId)?.title,
        category: p.category || metaMap.get(canonId)?.category,
      });
    }
    for (const a of actions) {
      if (!a?.id) continue;
      const canonId = MONO_COMMAND_ALIAS[a.id] ?? a.id;
      metaMap.set(canonId, {
        title: a.label || metaMap.get(canonId)?.title,
        category: metaMap.get(canonId)?.category ?? 'Editor',
      });
    }

    // Ensure every Mono command has an executable workbench command handler
    const registerMonoCommand = (rawId: string) => {
      const canonId = MONO_COMMAND_ALIAS[rawId] ?? rawId;
      if (canonId.startsWith('workbench.') || canonId.startsWith('explorer.')) return;
      const meta = metaMap.get(canonId);

      if (canonId === 'editor.action.clipboardPasteAction') {
        commands.registerCommand(
          canonId,
          (payload?: any) => {
            if (typeof document !== 'undefined') {
              const active = document.activeElement as HTMLElement | null;
              if (active) {
                const insideModalOrPalette = Boolean(
                  active.closest('.ms-palette-overlay, .ms-modal-backdrop, .ms-compare-modal'),
                );
                if (insideModalOrPalette) {
                  return;
                }
                if (
                  payload?.__fromKeyboard &&
                  !active.closest('.mono-editor, [data-mono-editor="true"]') &&
                  (active.tagName === 'INPUT' ||
                    active.tagName === 'TEXTAREA' ||
                    active.isContentEditable)
                ) {
                  return;
                }
              }
            }
            const target = this.getTargetEditor(editor);
            if (!target) return;
            if (!target.hasTextFocus?.()) target.focus();
            if (payload?.__fromKeyboard) {
              // Wait briefly to let native browser paste finish if supported; fall back if buffer unchanged
              const altBefore = (target as any).getAlternativeVersionId?.() ?? 0;
              window.setTimeout(() => {
                if (!(target as any).isDisposed?.() && ((target as any).getAlternativeVersionId?.() ?? 0) === altBefore) {
                  void target.executeCommand('editor.action.clipboardPasteAction');
                }
              }, 60);
              return;
            }
            return target.executeCommand('editor.action.clipboardPasteAction');
          },
          { title: meta?.title || 'Paste', category: meta?.category || 'Edit' },
        );
        return;
      }

      commands.registerCommand(
        canonId,
        (...args: any[]) => {
          const target = this.getTargetEditor(editor);
          if (!target) return;
          if (!target.hasTextFocus?.()) target.focus();
          if (rawId === 'undo' || rawId === 'editor.action.undo') {
            return target.executeCommand('undo', ...args);
          }
          if (rawId === 'redo' || rawId === 'redo.y' || rawId === 'editor.action.redo') {
            return target.executeCommand('redo', ...args);
          }
          if (typeof target.executeCommand === 'function') {
            return target.executeCommand(rawId, ...args);
          }
          target.trigger?.('keyboard', rawId, null);
        },
        { title: meta?.title || canonId, category: meta?.category || 'Editor' },
      );
    };

    for (const action of actions) {
      if (action?.id) registerMonoCommand(action.id);
    }
    for (const p of paletteItems) {
      if (p?.id) registerMonoCommand(p.id);
    }
    for (const kb of rawKeybindings) {
      if (kb?.id) registerMonoCommand(kb.id);
    }

    // Export all non-duplicate Mono Editor keybindings as the Mono layer in master keybindingManager
    const monoBindings: Keybinding[] = [];
    for (const kb of rawKeybindings) {
      if (!kb?.id || !kb?.primary) continue;
      const canonId = MONO_COMMAND_ALIAS[kb.id] ?? kb.id;
      if (SKIP_MONO_KEYBINDINGS.has(canonId)) continue;
      if (canonId.startsWith('workbench.') || canonId.startsWith('explorer.')) continue;

      const meta = metaMap.get(canonId);
      const rawId = kb.id;
      const hasCustomWhen = typeof kb.when === 'function';

      monoBindings.push({
        key: kb.primary,
        command: canonId,
        when: 'editorTextFocus',
        whenEvaluator: hasCustomWhen
          ? () => {
              const target = this.getTargetEditor(editor);
              const liveMatch = (target as any)?.listKeybindings?.().find((x: any) => x.id === rawId && x.primary === kb.primary);
              return typeof liveMatch?.when === 'function' ? Boolean(liveMatch.when()) : true;
            }
          : undefined,
        preventDefault: kb.preventDefault,
        args: canonId === 'editor.action.clipboardPasteAction' ? { __fromKeyboard: true } : undefined,
        source: 'Mono Editor',
        title: meta?.title,
        category: meta?.category,
      });
    }

    keybindingManager.setMonoDefaults(monoBindings);
  }

  private syncContextKeys(editor: IMonoEditor): void {
    editor.onDidChangeCursorSelection?.((e: any) => {
      const sel = e?.selection;
      const isEmpty =
        typeof sel?.isEmpty === 'function'
          ? sel.isEmpty()
          : sel
            ? sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn
            : true;
      this.hasSelectionCtx.set(!isEmpty);
    });

    editor.onDidFocusEditorText?.(() => {
      this.activeEditor = editor;
      this.hasTextFocusCtx.set(true);
    });

    editor.onDidBlurEditorText?.(() => {
      setTimeout(() => {
        const focused = this.getFocusedAttachedEditor();
        if (focused) {
          this.activeEditor = focused;
          this.hasTextFocusCtx.set(true);
          return;
        }
        if (this.activeEditor === editor) {
          this.hasTextFocusCtx.set(false);
        }
      }, 0);
    });

    (editor as any).onDidDispose?.(() => {
      this.attachedEditors.delete(editor);
      if (this.activeEditor === editor) {
        const nextActive = this.getFocusedAttachedEditor() ?? useActiveEditorStore.getState().activeEditor;
        this.activeEditor = nextActive && nextActive !== editor && !(nextActive as any)?.isDisposed?.() ? nextActive : null;
        if (!this.activeEditor) {
          this.hasTextFocusCtx.set(false);
          this.hasSelectionCtx.set(false);
        }
      }
    });
  }
}

export const monoKeybindingBridge = new MonoKeybindingBridge();
