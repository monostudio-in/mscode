// src/ui/components/QuickKeyboard/QuickKeyboardBar.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { haptic, MonoCommands, type IMonoEditor } from '@mono/editor';
import * as monaco from '@/core/mono';
import {
  useQuickKeyboardStore,
  type ModifierKey,
  type ModifierState,
} from '@/store/quickKeyboardStore';
import {
  mergeNativeAndStickyModifiers,
  normalizeNativeKey,
  shouldInterceptNativeKeyDown,
} from '@/store/quickKeyboardModifiers';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import './QuickKeyboardBar.css';

interface Mods {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** Tracks synthetic KeyboardEvents dispatched by QuickKeyboardBar so the capture listener won't re-intercept them. */
const SYNTHETIC_KEY_EVENTS = new WeakSet<Event>();
const TAP_MOVE_TOLERANCE_PX = 10;

function getActiveMonoEditor(): IMonoEditor | null {
  const fromStore = useActiveEditorStore.getState().activeEditor;
  if (fromStore) return fromStore;
  const winEd = (window as any).__monoEditor as IMonoEditor | undefined;
  if (winEd) return winEd;
  const editors = monaco.editor.getEditors?.() ?? [];
  return (editors.find((e: any) => e.hasTextFocus?.()) ?? editors[0] ?? null) as IMonoEditor | null;
}

function getMonoInputTarget(editor: IMonoEditor): HTMLElement | null {
  const root = editor.getDomNode?.();
  if (!root) return null;
  return (root.querySelector('textarea') as HTMLElement | null) ?? root;
}

/**
 * Only re-focuses Mono's textarea if focus was actually lost.
 * Calling `.focus()` redundantly while the textarea is already focused can cause
 * Android WebView to toggle/dismiss the soft keyboard.
 */
function preserveMonoFocus(editor: IMonoEditor): void {
  const target = getMonoInputTarget(editor);
  if (target && document.activeElement === target) return;
  editor.focus?.();
}

function isEditableElementOutsideEditor(target: EventTarget | null, editorDom: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (editorDom.contains(target)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function dispatchMonoKey(
  editor: IMonoEditor,
  key: string,
  code: string,
  keyCode: number,
  mods: Mods,
): boolean {
  const target = getMonoInputTarget(editor);
  if (!target) return false;
  const evt = new KeyboardEvent('keydown', {
    key,
    code,
    keyCode,
    which: keyCode,
    ctrlKey: mods.ctrl,
    altKey: mods.alt,
    shiftKey: mods.shift,
    metaKey: false,
    bubbles: true,
    cancelable: true,
  });
  SYNTHETIC_KEY_EVENTS.add(evt);
  target.dispatchEvent(evt);
  return evt.defaultPrevented;
}

function charToCode(char: string): { code: string; keyCode: number } {
  const upper = char.toUpperCase();
  if (upper >= 'A' && upper <= 'Z') {
    return { code: `Key${upper}`, keyCode: upper.charCodeAt(0) };
  }
  if (char >= '0' && char <= '9') {
    return { code: `Digit${char}`, keyCode: char.charCodeAt(0) };
  }
  const punctuation: Record<string, [string, number]> = {
    '/': ['Slash', 191],
    '.': ['Period', 190],
    ',': ['Comma', 188],
    ';': ['Semicolon', 186],
    '[': ['BracketLeft', 219],
    ']': ['BracketRight', 221],
    '\\': ['Backslash', 220],
    '-': ['Minus', 189],
    '=': ['Equal', 187],
    '`': ['Backquote', 192],
    "'": ['Quote', 222],
  };
  const hit = punctuation[char];
  if (hit) return { code: hit[0], keyCode: hit[1] };
  return { code: '', keyCode: upper.charCodeAt(0) || 0 };
}

function runModifierCharAction(char: string, mods: Mods, editor: IMonoEditor): void {
  const lower = char.toLowerCase();

  // Workbench shortcuts that bubble to window
  if (mods.ctrl && lower === 'p') {
    const evt = new KeyboardEvent('keydown', {
      key: 'p',
      code: 'KeyP',
      keyCode: 80,
      ctrlKey: true,
      shiftKey: mods.shift,
      bubbles: true,
      cancelable: true,
    });
    SYNTHETIC_KEY_EVENTS.add(evt);
    window.dispatchEvent(evt);
    return;
  }

  // Explicit save command
  if (mods.ctrl && !mods.alt && !mods.shift && lower === 's') {
    if (commands.hasCommand('workbench.action.files.save')) {
      void commands.executeCommand('workbench.action.files.save');
    } else {
      void editor.executeCommand?.('editor.action.save');
    }
    return;
  }

  // Touch-safe paste
  if (mods.ctrl && !mods.alt && !mods.shift && lower === 'v') {
    if (navigator.clipboard?.readText) {
      navigator.clipboard
        .readText()
        .then((text) => {
          if (text) editor.trigger?.('keyboard', 'type', { text });
        })
        .catch(() => {
          void editor.executeCommand?.('editor.action.clipboardPasteAction');
        });
    } else {
      void editor.executeCommand?.('editor.action.clipboardPasteAction');
    }
    return;
  }

  // Shift-only printable character typing
  if (mods.shift && !mods.ctrl && !mods.alt) {
    const shiftMap: Record<string, string> = {
      '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
      '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
      '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|',
      ';': ':', "'": '"', ',': '<', '.': '>', '/': '?',
    };
    editor.trigger?.('keyboard', 'type', { text: shiftMap[lower] ?? lower.toUpperCase() });
    return;
  }

  // Route through Mono's native KeybindingService / KeyboardController
  const { code, keyCode } = charToCode(char);
  const handled = dispatchMonoKey(editor, lower, code, keyCode, mods);
  if (handled) return;

  // Fallbacks for direct Mono commands
  if (mods.ctrl && !mods.alt) {
    if (lower === 'a') void editor.executeCommand?.(MonoCommands.SelectAll);
    else if (lower === 'z') void editor.executeCommand?.(mods.shift ? MonoCommands.Redo : MonoCommands.Undo);
    else if (lower === 'y') void editor.executeCommand?.(MonoCommands.Redo);
    else if (lower === '/') void editor.executeCommand?.(MonoCommands.CommentLine);
    else if (lower === 'f') editor.revealFind?.();
    else if (lower === 'h') editor.revealReplace?.();
    else if (lower === 'g') void editor.executeCommand?.(MonoCommands.GoToLine);
    else if (lower === 'd') void editor.executeCommand?.(MonoCommands.AddSelectionToNextFindMatch);
  } else if (mods.alt && !mods.ctrl && lower === 'z') {
    void editor.executeCommand?.('editor.action.toggleWordWrap');
  }
}

function runMergedSpecialKey(
  editor: IMonoEditor,
  key: string,
  code: string,
  keyCode: number,
  mods: Mods,
): void {
  if (key === 'ArrowUp' && mods.alt && !mods.ctrl) {
    void editor.executeCommand?.(
      mods.shift ? MonoCommands.CopyLinesUp : MonoCommands.MoveLinesUp,
    );
    return;
  }
  if (key === 'ArrowDown' && mods.alt && !mods.ctrl) {
    void editor.executeCommand?.(
      mods.shift ? MonoCommands.CopyLinesDown : MonoCommands.MoveLinesDown,
    );
    return;
  }
  dispatchMonoKey(editor, key, code, keyCode, mods);
}

/**
 * How far the soft keyboard covers the bottom of the layout viewport (0 when the WebView / browser
 * already resized itself above the keyboard).
 *
 * Measured from `visualViewport` instead of `navigator.virtualKeyboard`: forcing
 * `virtualKeyboard.overlaysContent = true` while the native shell (Android 15+ edge-to-edge) also pads
 * the content by the IME height counted the keyboard twice — the bar floated a whole keyboard-height
 * above the keyboard, leaving a big blank block between them.
 */
function useKeyboardOffset(isVisible: boolean) {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (!isVisible) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const covered = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      setOffset(covered > 48 ? covered : 0); // ignore sub-keyboard jitter (toolbars, rounding)
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isVisible]);
  return isVisible ? offset : 0;
}

const SPECIAL_KEY_MAP: Record<string, [string, string, number]> = {
  cursorUp: ['ArrowUp', 'ArrowUp', 38],
  cursorDown: ['ArrowDown', 'ArrowDown', 40],
  cursorLeft: ['ArrowLeft', 'ArrowLeft', 37],
  cursorRight: ['ArrowRight', 'ArrowRight', 39],
  tab: ['Tab', 'Tab', 9],
  enter: ['Enter', 'Enter', 13],
  esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
};

export const QuickKeyboardBar: React.FC = () => {
  const {
    isVisible,
    isExpanded,
    keys,
    row2Keys,
    setKeys,
    setRow2Keys,
    setExpanded,
    hideBySwipe,
    modifierStates,
    toggleModifier,
    lockModifier,
    consumeArmedModifiers,
  } = useQuickKeyboardStore();
  const { activeTabId, tabs } = useTabStore();
  const settings = useSettingsStore((s) => s.settings);
  const keyboardOffset = useKeyboardOffset(isVisible);
  const touchStartRef = useRef<{ x: number; y: number; action: string } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; handled: boolean } | null>(null);
  const lastSwipeAtRef = useRef(0);
  const lastTouchTapAtRef = useRef(0);

  useEffect(() => {
    const configKeys = settings['workbench.editor.quickKeyboard.keys'];
    if (Array.isArray(configKeys)) setKeys(configKeys);
    const configRow2 = settings['workbench.editor.quickKeyboard.row2Keys'];
    if (Array.isArray(configRow2)) setRow2Keys(configRow2);
  }, [settings, setKeys, setRow2Keys]);

  // Intercept soft-keyboard & hardware-keyboard `keydown` AND `beforeinput` events
  // while a Quick Tool Bar sticky modifier (Ctrl / Alt / Shift) is armed or locked.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (SYNTHETIC_KEY_EVENTS.has(e)) return;
      const sticky = useQuickKeyboardStore.getState().modifiers;
      if (!shouldInterceptNativeKeyDown(e, sticky)) return;

      const editor = getActiveMonoEditor();
      if (!editor) return;
      const dom = editor.getDomNode?.();
      if (!dom) return;

      // Never hijack keys typed into another input (Command Palette, Find widget, etc.)
      if (isEditableElementOutsideEditor(e.target, dom)) return;
      if (!dom.contains(e.target as Node) && !editor.hasTextFocus?.()) return;

      const norm = normalizeNativeKey(e.key, e.keyCode, e.code);
      const merged = mergeNativeAndStickyModifiers(
        { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey },
        sticky,
      );

      e.preventDefault();
      e.stopImmediatePropagation();

      if (norm.key.length === 1) {
        runModifierCharAction(norm.key, merged, editor);
      } else {
        runMergedSpecialKey(editor, norm.key, norm.code, norm.keyCode, merged);
      }
      consumeArmedModifiers();
    };

    const onBeforeInput = (e: InputEvent) => {
      const sticky = useQuickKeyboardStore.getState().modifiers;
      if (!sticky.ctrl && !sticky.alt && !sticky.shift) return;

      const editor = getActiveMonoEditor();
      if (!editor) return;
      const dom = editor.getDomNode?.();
      if (!dom || !dom.contains(e.target as Node)) return;

      // Handle soft keyboards (e.g. Gboard) that fire delete/enter via beforeinput
      if (e.inputType === 'deleteContentBackward') {
        e.preventDefault();
        e.stopPropagation();
        runMergedSpecialKey(editor, 'Backspace', 'Backspace', 8, sticky);
        consumeArmedModifiers();
        return;
      }
      if (e.inputType === 'deleteContentForward') {
        e.preventDefault();
        e.stopPropagation();
        runMergedSpecialKey(editor, 'Delete', 'Delete', 46, sticky);
        consumeArmedModifiers();
        return;
      }
      if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
        e.preventDefault();
        e.stopPropagation();
        runMergedSpecialKey(editor, 'Enter', 'Enter', 13, sticky);
        consumeArmedModifiers();
        return;
      }

      const char = e.data;
      if (!char || char.length !== 1) return;

      e.preventDefault();
      e.stopPropagation();
      runModifierCharAction(char, sticky, editor);
      consumeArmedModifiers();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforeinput', onBeforeInput as EventListener, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforeinput', onBeforeInput as EventListener, true);
    };
  }, [consumeArmedModifiers]);

  const handleKeyClick = useCallback(
    (action: string) => {
      haptic('light');
      if (action === 'ctrl' || action === 'alt' || action === 'shift') {
        toggleModifier(action as ModifierKey);
        const editor = getActiveMonoEditor();
        if (editor) preserveMonoFocus(editor);
        return;
      }

      const { ctrl, alt, shift } = useQuickKeyboardStore.getState().modifiers;
      const mods: Mods = { ctrl, alt, shift };
      const hasModifier = ctrl || alt || shift;

      const rawTab = tabs.find((t) => t.id === activeTabId);
      if (rawTab?.type === 'termis') {
        const tc = (rawTab as any).terminalComponent;
        if (action.startsWith('type_') && tc?.terminal) {
          tc.terminal.paste?.(action.slice(5));
        } else if (tc?.terminal?.textarea && SPECIAL_KEY_MAP[action]) {
          const [key, code, keyCode] = SPECIAL_KEY_MAP[action]!;
          const evt = new KeyboardEvent('keydown', {
            key,
            code,
            keyCode,
            which: keyCode,
            ctrlKey: ctrl,
            altKey: alt,
            shiftKey: shift,
            bubbles: true,
            cancelable: true,
          });
          SYNTHETIC_KEY_EVENTS.add(evt);
          tc.terminal.textarea.dispatchEvent(evt);
        }
        if (hasModifier) consumeArmedModifiers();
        return;
      }

      const editor = getActiveMonoEditor();
      if (!editor) return;

      // Special keys: route through real Mono keydown / MonoCommands
      if (SPECIAL_KEY_MAP[action]) {
        const [key, code, keyCode] = SPECIAL_KEY_MAP[action]!;
        runMergedSpecialKey(editor, key, code, keyCode, mods);
        preserveMonoFocus(editor);
        if (hasModifier) consumeArmedModifiers();
        return;
      }

      if (action.startsWith('type_')) {
        const char = action.slice(5);
        if (hasModifier) runModifierCharAction(char, mods, editor);
        else editor.trigger?.('keyboard', 'type', { text: char });
        preserveMonoFocus(editor);
        if (hasModifier) consumeArmedModifiers();
        return;
      }

      if (action === 'actions.find' || action === 'editor.action.startFindAction') {
        editor.revealFind?.();
        if (hasModifier) consumeArmedModifiers();
        return;
      }

      if (commands.hasCommand(action)) {
        void commands.executeCommand(action);
        if (!action.includes('showCommands') && !action.includes('Find') && !action.includes('gotoLine')) {
          preserveMonoFocus(editor);
        }
        if (hasModifier) consumeArmedModifiers();
        return;
      }

      if (typeof editor.executeCommand === 'function') {
        void editor.executeCommand(action);
      } else {
        editor.trigger?.('keyboard', action, null);
      }
      preserveMonoFocus(editor);
      if (hasModifier) consumeArmedModifiers();
    },
    [toggleModifier, consumeArmedModifiers, tabs, activeTabId],
  );

  const activeTab = tabs.find((t) => t.id === activeTabId);
  if (!(isVisible && !!activeTab && activeTab.showQuickBar !== false)) return null;

  const rawMinWidth = Number(settings['workbench.editor.quickKeyboard.keyMinWidth']);
  const minKeyWidthPx = Number.isFinite(rawMinWidth) && rawMinWidth >= 4 ? rawMinWidth : 40;

  const barStyle: React.CSSProperties = {
    ['--ms-qk-min-width' as any]: `${minKeyWidthPx}px`,
    ...(keyboardOffset > 0
      ? {
          position: 'absolute',
          bottom: `${keyboardOffset}px`,
          left: 0,
          right: 0,
          zIndex: 99999,
          boxShadow: '0 -4px 10px rgba(0,0,0,0.4)',
          borderTop: '1px solid var(--ms-accent)',
        }
      : {}),
  };

  const rowsToRender = isExpanded
    ? [keys, row2Keys]
    : [[...keys, ...row2Keys]];

  const handleBarTouchMove = (x: number, y: number) => {
    const start = swipeStartRef.current;
    if (!start || start.handled) return;
    const dx = x - start.x;
    const dy = y - start.y;
    if (Math.abs(dy) >= 14 && Math.abs(dy) > Math.abs(dx) * 1.15) {
      start.handled = true;
      lastSwipeAtRef.current = performance.now();
      touchStartRef.current = null;
      if (dy < 0) {
        setExpanded(true);
      } else if (isExpanded) {
        setExpanded(false);
      } else {
        hideBySwipe();
      }
    }
  };

  return (
    <div
      className={`ms-quick-keyboard${isExpanded ? ' is-expanded' : ''}`}
      data-mono-keep-focus="true"
      data-expanded={isExpanded ? 'true' : 'false'}
      style={barStyle}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) swipeStartRef.current = { x: t.clientX, y: t.clientY, handled: false };
      }}
      onTouchMove={(e) => {
        const t = e.touches[0];
        if (t) handleBarTouchMove(t.clientX, t.clientY);
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        if (t) handleBarTouchMove(t.clientX, t.clientY);
        swipeStartRef.current = null;
      }}
      onTouchCancel={() => {
        swipeStartRef.current = null;
      }}
      onPointerDown={(e) => {
        // Keep horizontal touch-scrolling working; prevent focus steal for mouse/pen
        if (e.pointerType !== 'touch') {
          e.preventDefault();
          swipeStartRef.current = { x: e.clientX, y: e.clientY, handled: false };
        }
        e.stopPropagation();
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'touch') {
          handleBarTouchMove(e.clientX, e.clientY);
        }
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== 'touch') {
          handleBarTouchMove(e.clientX, e.clientY);
          swipeStartRef.current = null;
        }
      }}
    >
      {rowsToRender.map((rowKeys, rowIdx) => (
        <div key={`row-${rowIdx}`} className="ms-qk-row">
          {rowKeys.map((k: any, keyIdx: number) => {
            const isModKey = k.action === 'ctrl' || k.action === 'alt' || k.action === 'shift';
            const modState: ModifierState = isModKey
              ? modifierStates[k.action as ModifierKey]
              : 'off';
            const modClass =
              modState === 'locked'
                ? ' mod-locked'
                : modState === 'armed'
                  ? ' mod-armed'
                  : '';
            const title = isModKey
              ? modState === 'locked'
                ? `${k.label} locked (tap to unlock)`
                : modState === 'armed'
                  ? `${k.label} armed for next key (double-tap to lock)`
                  : `${k.label} (tap for one-shot, double-tap to lock)`
              : k.label || k.action;

            return (
              <div
                key={`r${rowIdx}-${k.id}-${keyIdx}`}
                role="button"
                aria-label={title}
                className={`ms-qk-btn${modClass}`}
                aria-pressed={isModKey ? modState !== 'off' : undefined}
                data-mod-state={isModKey ? modState : undefined}
                title={title}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onPointerDown={(e) => {
                  if (e.pointerType !== 'touch') {
                    e.preventDefault();
                  }
                  e.stopPropagation();
                }}
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (t) {
                    touchStartRef.current = { x: t.clientX, y: t.clientY, action: k.action };
                  }
                }}
                onTouchEnd={(e) => {
                  const start = touchStartRef.current;
                  touchStartRef.current = null;
                  if (swipeStartRef.current?.handled || performance.now() - lastSwipeAtRef.current < 350) return;
                  const t = e.changedTouches[0];
                  if (!start || !t || start.action !== k.action) return;
                  const moved =
                    Math.abs(t.clientX - start.x) > TAP_MOVE_TOLERANCE_PX ||
                    Math.abs(t.clientY - start.y) > TAP_MOVE_TOLERANCE_PX;
                  if (moved) return;
                  // Prevent synthetic focus-stealing mousedown/click so mobile soft keyboard stays open
                  e.preventDefault();
                  e.stopPropagation();
                  lastTouchTapAtRef.current = performance.now();
                  handleKeyClick(k.action);
                }}
                onTouchCancel={() => {
                  touchStartRef.current = null;
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (performance.now() - lastTouchTapAtRef.current < 450) return;
                  if (swipeStartRef.current?.handled || performance.now() - lastSwipeAtRef.current < 350) return;
                  handleKeyClick(k.action);
                }}
                onDoubleClick={(e) => {
                  if (!isModKey) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (performance.now() - lastTouchTapAtRef.current < 450) return;
                  lockModifier(k.action as ModifierKey);
                  const editor = getActiveMonoEditor();
                  if (editor) preserveMonoFocus(editor);
                }}
              >
                {k.icon ? <Icon name={k.icon as any} size={14} /> : k.label}
                {modState === 'armed' && <span className="ms-qk-mod-dot" aria-hidden="true" />}
                {modState === 'locked' && <span className="ms-qk-mod-lock" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};