import assert from 'node:assert/strict';
import { attachRootDomListeners } from '../../mono-editor/src/browser/editor/editorLifecycle';
import { keybindingManager } from '../src/core/keybindings/keybindingManager';
import { contextKeyService } from '../src/core/keybindings/contextKeyService';
import { commands } from '../src/core/extensionAPI/registry/commandRegistry';

type ListenerEntry = { fn: (e: any) => void; capture: boolean };

function createMockWindowAndDom() {
  const winListeners = new Map<string, ListenerEntry[]>();
  const docListeners = new Map<string, ListenerEntry[]>();

  const textarea: any = {
    closest: () => null,
    contains: (n: any) => n === textarea,
  };
  const root: any = {
    contains: (n: any) => n === root || n === textarea,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mockWindow: any = {
    addEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = winListeners.get(type) ?? [];
      list.push({ fn, capture });
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = winListeners.get(type) ?? [];
      winListeners.set(type, list.filter((x) => !(x.fn === fn && x.capture === capture)));
    },
    dispatchKeyDown(init: { key: string; code?: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }) {
      let defaultPrevented = false;
      let immediateStopped = false;
      const evt: any = {
        type: 'keydown',
        key: init.key,
        code: init.code ?? '',
        ctrlKey: Boolean(init.ctrlKey),
        shiftKey: Boolean(init.shiftKey),
        altKey: Boolean(init.altKey),
        metaKey: false,
        keyCode: init.key.length === 1 ? init.key.toUpperCase().charCodeAt(0) : 0,
        which: init.key.length === 1 ? init.key.toUpperCase().charCodeAt(0) : 0,
        get defaultPrevented() {
          return defaultPrevented;
        },
        preventDefault() {
          defaultPrevented = true;
        },
        stopPropagation() {},
        stopImmediatePropagation() {
          immediateStopped = true;
        },
        getModifierState: () => false,
      };
      const list = [...(winListeners.get('keydown') ?? [])];
      for (const entry of list) {
        if (!entry.capture) continue;
        entry.fn(evt);
        if (immediateStopped) break;
      }
      return evt;
    },
    setTimeout,
    clearTimeout,
  };

  const mockDocument: any = {
    activeElement: textarea,
    addEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = docListeners.get(type) ?? [];
      list.push({ fn, capture });
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = docListeners.get(type) ?? [];
      docListeners.set(type, list.filter((x) => !(x.fn === fn && x.capture === capture)));
    },
  };

  return { mockWindow, mockDocument, root, textarea };
}

(function run() {
  const prevWin = (globalThis as any).window;
  const prevDoc = (globalThis as any).document;
  const prevHTMLElement = (globalThis as any).HTMLElement;
  const { mockWindow, mockDocument, root, textarea } = createMockWindowAndDom();
  (globalThis as any).window = mockWindow;
  (globalThis as any).document = mockDocument;
  (globalThis as any).HTMLElement = class {};

  let undoCount = 0;
  let detachRoot: (() => void) | null = null;

  try {
    const focusKey = contextKeyService.createKey('editorTextFocus', true);
    focusKey.set(true);

    commands.registerCommand('editor.action.undo', () => {
      undoCount += 1;
    });

    keybindingManager.loadKeybindings(
      [{ key: 'ctrl+z', command: 'editor.action.undo', when: 'editorTextFocus' }],
      [],
    );
    keybindingManager.initialize();

    detachRoot = attachRootDomListeners({
      root,
      textarea,
      isDisposed: () => false,
      getContributions: () => [],
      dispatchKeybinding: (e) => {
        if (e.ctrlKey && e.key.toLowerCase() === 'z') {
          undoCount += 1;
          return { matched: true, preventDefault: true };
        }
        return { matched: false, preventDefault: false };
      },
      onOutsidePointerDown: () => {},
      onWheelScroll: () => {},
      onWheelEnd: () => {},
    });

    // Single Ctrl+Z must execute Undo ONCE, never twice
    const evt1 = mockWindow.dispatchKeyDown({ key: 'z', code: 'KeyZ', ctrlKey: true });
    assert.equal(evt1.defaultPrevented, true);
    assert.equal(undoCount, 1, 'Ctrl+Z must fire undo exactly once when both keybindingManager and MonoEditor listen on window capture');

    // Second Ctrl+Z increments to 2
    mockWindow.dispatchKeyDown({ key: 'z', code: 'KeyZ', ctrlKey: true });
    assert.equal(undoCount, 2, 'Second Ctrl+Z must fire undo once more');

    // Even if an external capture listener only calls preventDefault() without stopImmediatePropagation(),
    // MonoEditor onRootKeyDown must skip already-prevented events.
    keybindingManager.dispose();
    let externalHandled = 0;
    const extListener = (e: any) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        externalHandled += 1;
      }
    };
    mockWindow.addEventListener('keydown', extListener, true);
    detachRoot();
    detachRoot = attachRootDomListeners({
      root,
      textarea,
      isDisposed: () => false,
      getContributions: () => [],
      dispatchKeybinding: () => {
        undoCount += 1;
        return { matched: true, preventDefault: true };
      },
      onOutsidePointerDown: () => {},
      onWheelScroll: () => {},
      onWheelEnd: () => {},
    });

    mockWindow.dispatchKeyDown({ key: 'z', code: 'KeyZ', ctrlKey: true });
    assert.equal(externalHandled, 1);
    assert.equal(undoCount, 2, 'MonoEditor onRootKeyDown must ignore defaultPrevented events');
    mockWindow.removeEventListener('keydown', extListener, true);

    console.log('✓ keybinding-dedup tests passed (Ctrl+Z executes exactly once)');
  } finally {
    detachRoot?.();
    keybindingManager.dispose();
    (globalThis as any).window = prevWin;
    (globalThis as any).document = prevDoc;
    (globalThis as any).HTMLElement = prevHTMLElement;
  }
})();
