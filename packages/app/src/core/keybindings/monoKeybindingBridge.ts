// src/core/keybindings/monoKeybindingBridge.ts

import { KeyCode, KeyMod, type IMonoEditor } from '@mono/editor';
import { commands } from '../extensionAPI/registry/commandRegistry';
import { contextKeyService } from './contextKeyService';
import { keybindingManager } from './keybindingManager';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';

/**
 * MonoKeybindingBridge Subsystem Engine
 * Adapts Mono Editor instance lifecycles to the central keybinding,
 * command registry, and context key evaluation systems.
 */
class MonoKeybindingBridge {
  private boundEditors = new WeakSet<IMonoEditor>();
  private activeEditor: IMonoEditor | null = null;

  private hasSelectionCtx = contextKeyService.createKey('editorHasSelection', false);
  private hasTextFocusCtx = contextKeyService.createKey('editorTextFocus', false);

  public attach(editor: IMonoEditor): void {
    this.activeEditor = editor;
    if (this.boundEditors.has(editor)) return;
    this.boundEditors.add(editor);

    this.syncCommands(editor);
    this.syncContextKeys(editor);
  }

  private syncCommands(editor: IMonoEditor): void {
    const actions = (editor as any).getSupportedActions?.() ?? [];

    const ignoredActionsForBindings = [
      'actions.find',
      'editor.actions.findWithSelection',
      'editor.action.nextMatchFindAction',
      'editor.action.previousMatchFindAction',
      'editor.action.startFindReplaceAction',
    ];

    actions.forEach((action: any) => {
      if (
        typeof action?.id === 'string' &&
        (action.id.startsWith('workbench.') || action.id.startsWith('explorer.'))
      ) {
        return;
      }

      commands.registerCommand(action.id, (...args: any[]) => {
        const liveStoreEditor = useActiveEditorStore.getState().activeEditor;
        const target = this.activeEditor ?? liveStoreEditor ?? editor;
        if ((target as any)?.isDisposed?.()) return;
        if (!target.hasTextFocus?.()) target.focus();
        if (args.length > 0 && typeof target.executeCommand === 'function') {
          return target.executeCommand(action.id, ...args);
        }
        if (target === editor) {
          return action.run?.();
        } else if (typeof target.executeCommand === 'function') {
          return target.executeCommand(action.id);
        } else {
          target.trigger?.('keyboard', action.id, null);
        }
      });

      if (ignoredActionsForBindings.includes(action.id)) {
        return;
      }

      const keybindings: number[] = action._keybindings || [];
      keybindings.forEach((kbCode: number) => {
        const chordStr = this.convertKeyCodeToString(kbCode);
        if (chordStr && chordStr !== 'enter' && chordStr !== 'space' && chordStr !== 'tab') {
          keybindingManager.addDynamicBinding({
            key: chordStr,
            command: action.id,
            when: 'editorTextFocus',
          });
        }
      });
    });

    commands.registerCommand('editor.action.undo', () => {
      const target = this.activeEditor ?? editor;
      target.trigger('keyboard', 'undo', null);
    });
    commands.registerCommand('editor.action.redo', () => {
      const target = this.activeEditor ?? editor;
      target.trigger('keyboard', 'redo', null);
    });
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
      if (this.activeEditor === editor) {
        this.hasTextFocusCtx.set(false);
      }
    });

    (editor as any).onDidDispose?.(() => {
      if (this.activeEditor === editor) {
        const nextActive = useActiveEditorStore.getState().activeEditor;
        this.activeEditor = nextActive && nextActive !== editor ? nextActive : null;
        if (!this.activeEditor) {
          this.hasTextFocusCtx.set(false);
          this.hasSelectionCtx.set(false);
        }
      }
    });
  }

  private convertKeyCodeToString(keyCode: number): string | null {
    const ctrlCmd = (keyCode & KeyMod.CtrlCmd) !== 0;
    const shift = (keyCode & KeyMod.Shift) !== 0;
    const alt = (keyCode & KeyMod.Alt) !== 0;
    const winCtrl = (keyCode & KeyMod.WinCtrl) !== 0;

    const key = keyCode & 0x000000ff;

    let keyStr = '';
    if (key >= KeyCode.KeyA && key <= KeyCode.KeyZ) {
      keyStr = String.fromCharCode(key - KeyCode.KeyA + 97);
    } else if (key >= KeyCode.Digit0 && key <= KeyCode.Digit9) {
      keyStr = String.fromCharCode(key - KeyCode.Digit0 + 48);
    } else if (key >= KeyCode.F1 && key <= KeyCode.F12) {
      keyStr = `f${key - KeyCode.F1 + 1}`;
    } else if (key === KeyCode.Slash) {
      keyStr = '/';
    }

    if (!keyStr) return null;

    const parts: string[] = [];
    if (ctrlCmd) parts.push('ctrl');
    if (winCtrl) parts.push('meta');
    if (alt) parts.push('alt');
    if (shift) parts.push('shift');
    parts.push(keyStr);

    return parts.join('+');
  }
}

export const monoKeybindingBridge = new MonoKeybindingBridge();
