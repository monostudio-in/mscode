import { describe, expect, test, beforeEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { createKeybindingsModule } from '@/core/extensionAPI/modules/keybindingsModule';
import { KeybindingService } from '../../mono-editor/src/platform/keybindings/KeybindingService';
import {
  clearExternalConflictForTab,
  reconcileExternalConflictWithBuffer,
  reportExternalConflict,
  useExternalConflictStore,
} from '@/core/services/externalFileSyncService';
import { useNotificationStore } from '@/store/notificationStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { settingsRegistry, getDefaultSettings } from '@/features/settings/config/settingsSchema';
import { getDefaultExplorerInputMode } from '@/features/settings/config/branchs/workbench/workbenchSettings';
import { WebLspEngine } from '@/features/lsp/workers/webLspEngine';
import { isSuppressedSuggestOperator } from '../../mono-editor/src/contrib/suggest/suggestFilter';
import { MonoThemeService } from '../../mono-editor/src/platform/theme/ThemeService';
import { rulesToTokenColors } from '../../mono-editor/src/platform/theme/mapTokens';
import { mscodeLightTheme } from '@/core/theme/themes/mscode-light';
import {
  catppuccinLatteTheme,
  githubLightTheme,
  solarizedLightTheme,
} from '@/core/theme/themes/builtinExtraThemes';
import { SelectionState } from '../../mono-editor/src/common/core/SelectionState';
import { TextModel } from '../../mono-editor/src/common/model/TextModel';
import { buildFrameContext } from '../../mono-editor/src/browser/render/frameContext';
import { DEFAULT_THEME } from '../../mono-editor/src/common/config/themeTypes';
import { InlayHintsController } from '../../mono-editor/src/contrib/inlayHints/InlayHintsController';

const REPO_ROOT = join(import.meta.dirname, '../../..');

describe('Unified KeybindingManager & MonoEditor KeybindingService Bridge', () => {
  beforeEach(() => {
    keybindingManager.setMonoDefaults([]);
    keybindingManager.loadKeybindings([], []);
  });

  test('supports 4-layer precedence, -command unbinding, and extension dynamic bindings', () => {
    keybindingManager.setMonoDefaults([
      { key: 'ctrl+g', command: 'editor.action.gotoLine', when: 'editorTextFocus', source: 'Mono Editor' },
    ]);
    keybindingManager.loadKeybindings(
      [
        { key: 'ctrl+g', command: 'workbench.action.gotoLine', source: 'Default' },
        { key: 'ctrl+,', command: 'workbench.action.openSettings', source: 'Default' },
      ],
      [],
    );

    const extKb = createKeybindingsModule('ai-agent');
    extKb.registerKeybinding({ key: 'alt+i', command: 'ai.agent.open' });

    let eff = keybindingManager.getEffectiveBindings();
    expect(eff.some((b) => b.command === 'ai.agent.open' && b.key === 'alt+i' && b.source === 'ai-agent')).toBe(true);

    // Override ctrl+g to settings and rebind gotoLine to ctrl+j while removing old ctrl+g gotoLine + extension alt+i
    keybindingManager.setUserOverrides([
      { command: '-workbench.action.gotoLine', key: 'ctrl+g' },
      { command: '-editor.action.gotoLine', key: 'ctrl+g' },
      { command: 'workbench.action.gotoLine', key: 'ctrl+j' },
      { command: 'workbench.action.openSettings', key: 'ctrl+g' },
      { command: '-ai.agent.open', key: 'alt+i' },
    ]);

    eff = keybindingManager.getEffectiveBindings();
    expect(eff.some((b) => b.command === 'workbench.action.gotoLine' && b.key === 'ctrl+j')).toBe(true);
    expect(eff.some((b) => b.command === 'workbench.action.gotoLine' && b.key === 'ctrl+g')).toBe(false);
    expect(eff.some((b) => b.command === 'editor.action.gotoLine' && b.key === 'ctrl+g')).toBe(false);
    expect(eff.some((b) => b.command === 'workbench.action.openSettings' && b.key === 'ctrl+g')).toBe(true);
    expect(eff.some((b) => b.command === 'ai.agent.open')).toBe(false);

    extKb.removeExtensionKeybindings();
  });

  test('executes only active rebound command when paused=false and skips internal KeybindingService dispatch when externalManaged=true', () => {
    const prevWin = (globalThis as any).window;
    const listeners: Array<(e: any) => void> = [];
    (globalThis as any).window = {
      addEventListener(_t: string, fn: any) { listeners.push(fn); },
      removeEventListener(_t: string, fn: any) {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      },
      setTimeout,
      clearTimeout,
    };

    try {
      const executed: string[] = [];
      commands.registerCommand('workbench.action.gotoLine', () => { executed.push('gotoLine'); });
      commands.registerCommand('workbench.action.openSettings', () => { executed.push('openSettings'); });

      keybindingManager.loadKeybindings(
        [{ key: 'ctrl+g', command: 'workbench.action.gotoLine' }],
        [
          { command: '-workbench.action.gotoLine', key: 'ctrl+g' },
          { command: 'workbench.action.openSettings', key: 'ctrl+g' },
        ],
      );
      keybindingManager.initialize();

      const svc = new KeybindingService();
      svc.add({ id: 'editor.action.gotoLine', primary: 'ctrl+g', handler: () => { executed.push('monoGotoLine'); } });
      svc.setExternalManaged(true);

      const fakeEvent: any = {
        key: 'g',
        code: 'KeyG',
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        stopImmediatePropagation() {},
        getModifierState: () => false,
      };

      expect(svc.dispatchDetailed(fakeEvent).matched).toBe(false);
      listeners[0]?.(fakeEvent);
      expect(executed).toEqual(['openSettings']);

      // When paused (editing keybindings modal), global keybindingManager ignores strokes
      keybindingManager.setPaused(true);
      listeners[0]?.({ ...fakeEvent, defaultPrevented: false });
      expect(executed).toEqual(['openSettings']);
      keybindingManager.setPaused(false);
    } finally {
      keybindingManager.dispose();
      (globalThis as any).window = prevWin;
    }
  });
});

describe('0-Diff External Conflict Reconciliation', () => {
  test('clears active conflict warning immediately when edited buffer matches diskContent', () => {
    const tabId = 'tab-conflict-test';
    const filePath = '/tmp/a.js';
    clearExternalConflictForTab(tabId, filePath);

    reportExternalConflict(tabId, filePath, 'abc', 'watch');
    expect(useExternalConflictStore.getState().conflicts[tabId]?.diskContent).toBe('abc');

    // Editing to non-matching content keeps conflict active
    expect(reconcileExternalConflictWithBuffer(tabId, filePath, 'ab')).toBe(false);
    expect(useExternalConflictStore.getState().conflicts[tabId]).toBeDefined();

    // Editing to match diskContent clears conflict and notification
    expect(reconcileExternalConflictWithBuffer(tabId, filePath, 'abc')).toBe(true);
    expect(useExternalConflictStore.getState().conflicts[tabId]).toBeUndefined();
    expect(
      useNotificationStore.getState().notifications.some((n) => n.id === `ext_conflict_${tabId}`),
    ).toBe(false);
  });
});

describe('Settings, Termis Left Dock & External Plugins Configuration', () => {
  test('defaults vertical and horizontal scrollbar sizes to 20 and picks modal/inline by viewport size', () => {
    const defaults = getDefaultSettings();
    expect(defaults['editor.scrollbar.verticalScrollbarSize']).toBe(20);
    expect(defaults['editor.scrollbar.horizontalScrollbarSize']).toBe(20);

    const inputModeSchema = settingsRegistry.find((s) => s.id === 'workbench.explorer.inputMode');
    expect(inputModeSchema).toBeDefined();
    expect(inputModeSchema?.enumItemLabels).toContain('Like F2 Rename');
    expect(JSON.stringify(inputModeSchema)).not.toContain('Modal Dialog');

    const prevWin = (globalThis as any).window;
    try {
      (globalThis as any).window = { innerWidth: 390, innerHeight: 844 };
      expect(getDefaultExplorerInputMode()).toBe('modal');

      (globalThis as any).window = { innerWidth: 1024, innerHeight: 768 };
      expect(getDefaultExplorerInputMode()).toBe('inline');
    } finally {
      (globalThis as any).window = prevWin;
    }
  });

  test('orders quick keyboard save/up and ↓c/↓m pairs cleanly and keeps expanded rows independently scrollable', () => {
    const qkSchema = settingsRegistry.find((s) => s.id === 'workbench.editor.quickKeyboard.doubleRowKeys');
    const row1 = (qkSchema?.defaultValue as any)?.row1 as Array<{ id: string }>;
    const row2 = (qkSchema?.defaultValue as any)?.row2 as Array<{ id: string; label?: string }>;
    const idxSave = row1.findIndex((b) => b.id === 'd-save');
    const idxUp = row1.findIndex((b) => b.id === 'd-up');
    expect(idxSave).toBeGreaterThanOrEqual(0);
    expect(idxUp).toBeGreaterThan(idxSave);

    const idxCopyDown = row2.findIndex((b) => b.id === 'd-copy-down');
    const idxMoveDown = row2.findIndex((b) => b.id === 'd-move-down');
    expect(idxCopyDown).toBeGreaterThanOrEqual(0);
    expect(idxMoveDown).toBeGreaterThan(idxCopyDown);
    expect(row2[idxCopyDown]?.label).toBe('↓c');
    expect(row2[idxMoveDown]?.label).toBe('↓m');

    const qkBarSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/QuickKeyboard/QuickKeyboardBar.tsx'),
      'utf8',
    );
    expect(qkBarSrc).toContain("renderRowScroller(doubleRow1, 'row1', true)");
    expect(qkBarSrc).toContain("renderRowScroller(doubleRow2, 'row2', false)");
  });

  test('standardizes action icon size & 8px gap and protects soft keyboard & notification drawer bounds', () => {
    const fpToolbar = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/FilePicker/FilePickerToolbar.tsx'),
      'utf8',
    );
    expect(fpToolbar).toContain('size={18}');
    expect(fpToolbar).toContain("gap: '8px'");

    const sidebarSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/SidebarEngine/SidebarEngine.tsx'),
      'utf8',
    );
    expect(sidebarSrc).toContain('actionIconGap="8px"');

    const tabsSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/layouts/components/TopBar/components/Tabs.tsx'),
      'utf8',
    );
    expect(tabsSrc).toContain('data-mono-keep-focus="true"');

    const notifSrc = readFileSync(
      join(REPO_ROOT, 'packages/app/src/ui/components/Notification/NotificationUI.tsx'),
      'utf8',
    );
    expect(notifSrc).toContain('{isCenterOpen && (');
  });

  test('supports left dock location in termis.defaultLocation and openTermis auto routing', () => {
    const termisSchema = settingsRegistry.find((s) => s.id === 'termis.defaultLocation');
    expect(termisSchema?.enum).toContain('left');

    useSettingsStore.setState((s) => ({
      settings: { ...s.settings, 'termis.defaultLocation': 'left' },
    }));
    useTermisStore.getState().openTermis('terminal', 'auto');
    expect(useTermisStore.getState().location).toBe('left');
    expect(useTermisStore.getState().isOpen).toBe(true);
    useTermisStore.getState().closePanel();
  });

  test('places Code Runner settings under Extensions > Code Runner', () => {
    const raw = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/external/coderunner/settings.json'), 'utf8'));
    const entries = Object.values(raw) as Array<{ category?: string; subCategory?: string }>;
    expect(entries.length).toBeGreaterThan(0);
    for (const item of entries) {
      expect(item.category).toBe('Extensions');
      expect(item.subCategory?.startsWith('Code Runner')).toBe(true);
    }
  });

  test('sets Live Server default previewTarget to mono-browser with Mono Browser integration in dist/main.js', () => {
    const settingsJson = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages/external/liveserver/config/settings.json'), 'utf8'),
    );
    const previewTarget = settingsJson['mono-live-server.previewTarget'];
    expect(previewTarget.defaultValue).toBe('mono-browser');
    expect(previewTarget.options.some((o: any) => o.value === 'mono-browser')).toBe(true);

    const liveMain = readFileSync(join(REPO_ROOT, 'packages/external/liveserver/src/main.jsx'), 'utf8');
    expect(liveMain).toContain("settings.previewTarget === 'mono-browser'");
    expect(liveMain).toContain('window.browser?.open');

    const liveDist = readFileSync(join(REPO_ROOT, 'packages/external/liveserver/dist/main.js'), 'utf8');
    expect(liveDist).toContain('mono-browser');
    expect(liveDist).toContain('live-server-browser');
  });
});

describe('CSS Semicolon Completion Suppression', () => {
  test('suppresses ; in SuggestFilter and returns empty completions after ; in CSS and HTML <style>', async () => {
    expect(isSuppressedSuggestOperator(';')).toBe(true);

    const messages: any[] = [];
    const engine = new WebLspEngine({ send: (m) => messages.push(m) });
    const req = (method: string, params?: any) =>
      new Promise<any>((resolve) => {
        const id = Math.floor(Math.random() * 1e9) + 1;
        engine.handleMessage({ jsonrpc: '2.0', id, method, params });
        const check = setInterval(() => {
          const hit = messages.find((m) => m.id === id);
          if (hit) {
            clearInterval(check);
            resolve(hit.result);
          }
        }, 1);
      });

    const init = await req('initialize', {});
    expect(init.capabilities.completionProvider.triggerCharacters).not.toContain(';');

    engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///test.css',
          languageId: 'css',
          version: 1,
          text: '.a { display: flex ; }',
        },
      },
    });
    const cssRes = await req('textDocument/completion', {
      textDocument: { uri: 'file:///test.css' },
      position: { line: 0, character: 20 },
      context: { triggerKind: 2, triggerCharacter: ';' },
    });
    expect(cssRes.items).toEqual([]);

    engine.handleMessage({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: 'file:///test.html',
          languageId: 'html',
          version: 1,
          text: '<style>.a { display: flex ; }</style>',
        },
      },
    });
    const htmlStyleRes = await req('textDocument/completion', {
      textDocument: { uri: 'file:///test.html' },
      position: { line: 0, character: 27 },
      context: { triggerKind: 1 },
    });
    expect(htmlStyleRes.items).toEqual([]);
  });
});

describe('Light Theme Syntax Color Mapping', () => {
  function luminance(hex: string): number {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  }

  test('resolves high-contrast theme-adaptive colors for property, operator, punctuation, plain, and variable on light themes', () => {
    const svc = new MonoThemeService();
    const lightThemes = [mscodeLightTheme, solarizedLightTheme, githubLightTheme, catppuccinLatteTheme];

    for (const def of lightThemes) {
      svc.defineFromVSCodeTheme(def.id, def);
      const resolved = svc.resolve(def.id);
      const tc = resolved.tokenColors;
      for (const role of ['plain', 'property', 'operator', 'punctuation', 'variable', 'tag'] as const) {
        const col = tc[role]!;
        expect(col).toBeDefined();
        expect(col.toLowerCase()).not.toBe('#9cdcfe');
        expect(col.toLowerCase()).not.toBe('#d4d4d4');
        expect(luminance(col)).toBeLessThan(0.35);
      }
    }

    // Minimal light rule set should derive operator/property/plain from light defaults & editor.foreground, never Dark+
    const minimalLight = rulesToTokenColors(
      [{ token: 'comment', foreground: '#008000' }],
      { type: 'light', foreground: '#1f2328' },
    );
    expect(minimalLight.plain).toBe('#1f2328');
    expect(minimalLight.operator).toBe('#1f2328');
    expect(minimalLight.property).toBe('#1f2328');
  });
});

describe('Inlay Hint Left/Right Click & Teardrop Side Placement', () => {
  test('sets virtualSide before vs after on left vs right click of an inlay hint and positions caret/teardrop identically', () => {
    const line = 'fn(123)';
    const model = new TextModel(line, 'typescript');
    const selection = new SelectionState();
    selection.setCaret(1, 1);

    let lastPos: any = null;
    let focused = false;
    const fakeHost: any = {
      initialOptions: { inlayHints: { enabled: true, onClick: 'placeCursor' } },
      selection,
      view: {
        setLineInlayHintsProvider() {},
        getVisibleLineRange: () => ({ startLineNumber: 1, endLineNumber: 1 }),
        lastSticky: [],
        measureInlayTextWidth: (t: string) => t.length * 8,
        measureTextWidth: (t: string) => t.length * 10,
        invalidateVirtualLayout() {},
        schedulePaint() {},
      },
      isDisposed: () => false,
      getModel: () => model,
      modelAsFeatureLike: () => ({ uri: 'file:///a.ts' }),
      emitInlayHintClick() {},
      setPosition(pos: any) {
        lastPos = pos;
        selection.setCaret(pos.lineNumber, pos.column, pos.virtualSide);
      },
      focus() {
        focused = true;
      },
    };

    const ctrl = new InlayHintsController(fakeHost);
    const hint = {
      lineNumber: 1,
      column: 4,
      text: 'val:',
      parts: [{ label: 'val:' }],
      paddingLeft: false,
      paddingRight: true,
      marginLeftPx: 2,
      chipWidthPx: 40,
      totalAdvancePx: 46,
    };
    const hit = { x: 100, y: 10, w: 40, h: 18, hint };

    // Left half click -> 'before'
    ctrl.onInlayHintClick(hit, { clickCount: 1, source: 'touch', localX: 108, localY: 16 });
    expect(focused).toBe(true);
    expect(lastPos.virtualSide).toBe('before');
    expect(selection.active.virtualSide).toBe('before');
    expect(selection.anchor.virtualSide).toBe('before');

    // Right half click -> 'after'
    ctrl.onInlayHintClick(hit, { clickCount: 1, source: 'mouse', localX: 132, localY: 16 });
    expect(lastPos.virtualSide).toBe('after');
    expect(selection.active.virtualSide).toBe('after');
    expect(selection.anchor.virtualSide).toBe('after');

    // Render frame xAt places caret/teardrop on the matching side of the inlay block
    const metrics = {
      fontFamily: 'monospace',
      fontSize: 14,
      lineHeight: 20,
      charWidth: 10,
      gutterWidth: 40,
      paddingLeft: 10,
      paddingTop: 6,
    };
    const frame = buildFrameContext(
      {
        model,
        selection,
        scrollTop: 0,
        scrollLeft: 0,
        cssWidth: 400,
        cssHeight: 200,
        metrics,
        theme: DEFAULT_THEME,
        showLineNumbers: true,
        overscan: 1,
        getLineInlayHints: () => [hint],
      },
      (t, c) => Math.max(0, c - 1) * 10,
      (t) => t.length * 10,
    );
    const xBefore = frame.xAt(1, 4, 'caret', 'before');
    const xAfter = frame.xAt(1, 4, 'caret', 'after');
    expect(xAfter - xBefore).toBe(46);

    ctrl.dispose();
  });
});

