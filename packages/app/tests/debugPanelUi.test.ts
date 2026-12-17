// packages/app/tests/debugPanelUi.test.ts
import { beforeEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  clampDebugPanelHeight,
  clampDebugPanelWidth,
  DEBUG_PANEL_MIN_BAR_HEIGHT,
  useDebugStore,
} from '@/core/debug';
import {
  clampPanelHeight,
  TERMIS_MIN_BAR_HEIGHT,
  useTermisStore,
} from '@/features/termis/store/termisStore';
import { debugSection } from '@/features/settings/config/branchs/debug/debugSettings';
import { terminalSection } from '@/features/settings/config/branchs/terminal/terminalSettings';
import {
  applyTouchEffectSetting,
  normalizeTouchEffect,
  TOUCH_EFFECT_VALUES,
} from '@/core/theme/touchEffects';

const PACKAGE_ROOT = join(import.meta.dirname, '..');
const SRC_ROOT = join(PACKAGE_ROOT, 'src');

function collectCssFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectCssFiles(full, out);
    } else if (entry.endsWith('.css')) {
      out.push(full);
    }
  }
  return out;
}

describe('Dockable Debugger Panel, Global Touch Effects & Button Tactile Feedback', () => {
  beforeEach(() => {
    useDebugStore.setState({
      inDebugMode: true,
      phoneSheetSnap: 'closed',
      phoneSheetTab: 'variables',
      panelLocation: 'bottom',
      panelHeight: 260,
      panelWidth: 340,
      isPanelMinimized: false,
    });
  });

  test('removes all :hover rules across all CSS files in packages/app/src', () => {
    const cssFiles = collectCssFiles(SRC_ROOT);
    expect(cssFiles.length).toBeGreaterThan(20);
    const offenders: string[] = [];
    for (const file of cssFiles) {
      const content = readFileSync(file, 'utf8');
      if (content.includes(':hover')) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('DebugToolbar enforces 10px gap, +2px (17px) icons, haptic feedback, and rightmost inspector toggle', () => {
    const toolbarSrc = readFileSync(
      join(SRC_ROOT, 'features/debug/components/DebugToolbar.tsx'),
      'utf8',
    );
    const debugCss = readFileSync(join(SRC_ROOT, 'features/debug/Debug.css'), 'utf8');

    expect(debugSection.properties['debug.toolbar.showInspectorButton']?.defaultValue).toBe(true);
    expect(toolbarSrc).not.toContain('gap: 10px'); // style lives in Debug.css

    // Toolbar uses size={17} (+2px over old 15px) on all action icons + list-tree rightmost button
    const icon17Count = (toolbarSrc.match(/size=\{17\}/g) || []).length;
    expect(icon17Count).toBeGreaterThanOrEqual(8);
    expect(toolbarSrc).toContain("haptic('soft')");
    expect(toolbarSrc).toContain('data-ms-haptic="handled"');

    // Bottom-sheet inspector toggle is the final button in the rightmost group
    const lastBtnIdx = toolbarSrc.lastIndexOf('<button');
    const toggleIdx = toolbarSrc.indexOf('is-inspector-toggle');
    expect(lastBtnIdx).toBeGreaterThan(0);
    expect(toggleIdx).toBeGreaterThan(lastBtnIdx);

    // CSS spacing & active scale-up
    expect(debugCss).toMatch(/\.ms-debug-toolbar\s*\{[\s\S]*?gap:\s*10px;/);
    expect(debugCss).toMatch(/\.ms-debug-toolbar-group\s*\{[\s\S]*?gap:\s*10px;/);
    expect(debugCss).toMatch(/\.ms-debug-toolbar-btn:active:not\(:disabled\)\s*\{[\s\S]*?transform:\s*scale\(/);
  });

  test('PhoneDebugSheet supports bottom (default), bottom-floating, top, left, right docking, resizing, and bar/floating minimize', () => {
    expect(debugSection.properties['debug.panel.defaultLocation']?.defaultValue).toBe('bottom');
    expect(debugSection.properties['debug.panel.defaultLocation']?.enum).toEqual([
      'bottom',
      'bottom-floating',
      'top',
      'left',
      'right',
    ]);
    expect(debugSection.properties['debug.panel.minimizeMode']?.defaultValue).toBe('bar');
    expect(debugSection.properties['debug.panel.resizeControl']?.defaultValue).toBe('header');

    // State transitions: toggle opens -> minimize collapses -> restore restores -> close closes
    useDebugStore.getState().togglePhoneSheet();
    expect(useDebugStore.getState().phoneSheetSnap).toBe('half');
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);

    useDebugStore.getState().minimizePanel();
    expect(useDebugStore.getState().isPanelMinimized).toBe(true);
    expect(useDebugStore.getState().phoneSheetSnap).toBe('collapsed');

    // Toggling while minimized restores instead of closing
    useDebugStore.getState().togglePhoneSheet();
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);
    expect(useDebugStore.getState().phoneSheetSnap).toBe('half');

    // Dock positions & resize clamping
    for (const loc of ['bottom-floating', 'top', 'left', 'right', 'bottom'] as const) {
      useDebugStore.getState().setPanelLocation(loc, false);
      expect(useDebugStore.getState().panelLocation).toBe(loc);
    }

    useDebugStore.getState().setPanelHeight(20);
    expect(useDebugStore.getState().panelHeight).toBe(clampDebugPanelHeight(20));
    useDebugStore.getState().setPanelWidth(40);
    expect(useDebugStore.getState().panelWidth).toBe(clampDebugPanelWidth(40));

    useDebugStore.getState().closePanel();
    expect(useDebugStore.getState().phoneSheetSnap).toBe('closed');

    // Structural checks in MainLayout & PhoneDebugSheet & Debug.css
    const mainLayoutSrc = readFileSync(join(SRC_ROOT, 'ui/layouts/MainLayout.tsx'), 'utf8');
    expect(mainLayoutSrc).toContain('<PhoneDebugSheet dockSlot="left" />');
    expect(mainLayoutSrc).toContain('<PhoneDebugSheet dockSlot="top" />');
    expect(mainLayoutSrc).toContain('<PhoneDebugSheet dockSlot="bottom-floating" />');
    expect(mainLayoutSrc).toContain('<PhoneDebugSheet dockSlot="bottom" />');
    expect(mainLayoutSrc).toContain('<PhoneDebugSheet dockSlot="right" />');

    const sheetSrc = readFileSync(
      join(SRC_ROOT, 'features/debug/components/PhoneDebugSheet.tsx'),
      'utf8',
    );
    expect(sheetSrc).toContain('ms-debug-sheet-resizer');
    expect(sheetSrc).toContain('ms-debug-floating-btn');
    expect(sheetSrc).toContain('is-header-resizable');
    expect(sheetSrc).toContain('handleDockPositionClick');
  });

  test('touchEffects centralizes workbench.list.touchEffect variants and button tactile scale-up without breaking positioned buttons', () => {
    expect(TOUCH_EFFECT_VALUES).toEqual(['android', 'ripple', 'highlight', 'bounce']);
    expect(normalizeTouchEffect('RIPPLE')).toBe('ripple');
    expect(normalizeTouchEffect('unknown')).toBe('android');
    expect(applyTouchEffectSetting('bounce')).toBe('bounce');

    const touchCss = readFileSync(join(SRC_ROOT, 'core/theme/touchEffects.css'), 'utf8');
    for (const v of TOUCH_EFFECT_VALUES) {
      expect(touchCss).toContain(`data-touch-effect='${v}'`);
    }
    expect(touchCss).toContain('.ms-touch-btn.ms-btn-press-active');
    expect(touchCss).toContain('transform: scale(');

    const touchTs = readFileSync(join(SRC_ROOT, 'core/theme/touchEffects.ts'), 'utf8');
    expect(touchTs).toContain("getComputedStyle(item).position === 'static'");
    expect(touchTs).toContain("haptic('soft')");

    const buttonSrc = readFileSync(
      join(SRC_ROOT, 'ui/components/Button/Button.tsx'),
      'utf8',
    );
    expect(buttonSrc).toContain("data-ms-haptic={disableFeedback ? 'none' : 'handled'}");
  });

  test('supports top-dock bottom header, side-dock thin resizer, tab drag resize, overflow tabs setting, and drag-minimize restore height', () => {
    expect(debugSection.properties['debug.panel.onOverflowTabs']?.defaultValue).toBe('keep');
    expect(debugSection.properties['debug.panel.onOverflowTabs']?.enum).toEqual([
      'keep',
      'makeSelect',
    ]);
    expect(terminalSection.properties['termis.onOverflowTabs']?.defaultValue).toBe('keep');
    expect(terminalSection.properties['termis.onOverflowTabs']?.enum).toEqual([
      'keep',
      'makeSelect',
    ]);

    // Height clamp allows full resize down to minimized bar height (36px)
    expect(clampDebugPanelHeight(20)).toBe(DEBUG_PANEL_MIN_BAR_HEIGHT);
    expect(clampPanelHeight(20)).toBe(TERMIS_MIN_BAR_HEIGHT);

    // minimizePanelWithRestoreHeight remembers pre-drag height on expand
    useDebugStore.setState({ inDebugMode: true, phoneSheetSnap: 'half', panelHeight: 240, isPanelMinimized: false });
    useDebugStore.getState().minimizePanelWithRestoreHeight(285);
    expect(useDebugStore.getState().isPanelMinimized).toBe(true);
    expect(useDebugStore.getState().panelHeight).toBe(285);
    useDebugStore.getState().restorePanel();
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);
    expect(useDebugStore.getState().panelHeight).toBe(285);

    useTermisStore.setState({ isOpen: true, location: 'bottom', panelHeight: 240, isMinimized: false });
    useTermisStore.getState().minimizePanelWithRestoreHeight(310);
    expect(useTermisStore.getState().isMinimized).toBe(true);
    expect(useTermisStore.getState().panelHeight).toBe(310);
    useTermisStore.getState().restorePanel();
    expect(useTermisStore.getState().isMinimized).toBe(false);
    expect(useTermisStore.getState().panelHeight).toBe(310);

    // Top-dock bottom header, side-dock permanent thin resizer, and tab drag resize markers
    const termisSrc = readFileSync(join(SRC_ROOT, 'features/termis/TermisPanel.tsx'), 'utf8');
    const sheetSrc = readFileSync(join(SRC_ROOT, 'features/debug/components/PhoneDebugSheet.tsx'), 'utf8');
    const termisCss = readFileSync(join(SRC_ROOT, 'features/termis/TermisPanel.css'), 'utf8');
    const debugCss = readFileSync(join(SRC_ROOT, 'features/debug/Debug.css'), 'utf8');

    expect(termisSrc).toContain('is-top-dock-content');
    expect(termisSrc).toContain('is-top-bottom-header');
    expect(termisSrc).toContain('isSideDock || resizeControl === \'handle\'');
    expect(termisSrc).toContain('fromTabs');
    expect(termisSrc).toContain('minimizePanelWithRestoreHeight');

    expect(sheetSrc).toContain('is-top-dock-content');
    expect(sheetSrc).toContain('is-top-bottom-header');
    expect(sheetSrc).toContain('isSideDock || resizeControl === \'handle\'');
    expect(sheetSrc).toContain('fromTabs');
    expect(sheetSrc).toContain('minimizePanelWithRestoreHeight');

    expect(termisCss).toContain('.ms-panel-content.is-top-dock-content');
    expect(termisCss).toContain('flex-direction: column-reverse;');
    expect(debugCss).toContain('.ms-debug-sheet-content.is-top-dock-content');
    expect(debugCss).toContain('flex-direction: column-reverse;');
  });

  test('coordinates mutual Debug Console auto-minimize and auto-expand between TermisPanel and PhoneDebugSheet', () => {
    // Reset both panels
    useTermisStore.setState({
      isOpen: true,
      location: 'bottom',
      isMinimized: false,
      activeView: 'debug-console',
      autoMinimizedByDebugConsole: false,
      autoMinimizedByEditor: false,
      panelHeight: 260,
    });
    useDebugStore.setState({
      inDebugMode: true,
      phoneSheetSnap: 'half',
      phoneSheetTab: 'variables',
      isPanelMinimized: false,
      autoMinimizedByTermisConsole: false,
      preAutoMinimizeSnap: 'half',
    });

    // Case 1: Termis Debug Console is open -> Debug Panel switches to Console -> Termis auto-minimizes
    useDebugStore.getState().setPhoneSheetTab('console');
    expect(useTermisStore.getState().isMinimized).toBe(true);
    expect(useTermisStore.getState().autoMinimizedByDebugConsole).toBe(true);
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);

    // Subcase 1a: Switching Debug Panel away from Console auto-expands Termis
    useDebugStore.getState().setPhoneSheetTab('variables');
    expect(useTermisStore.getState().isMinimized).toBe(false);
    expect(useTermisStore.getState().autoMinimizedByDebugConsole).toBe(false);

    // Subcase 1b: Re-trigger auto-minimize, then manually restore Termis -> Debug Panel stays open
    useDebugStore.getState().setPhoneSheetTab('console');
    expect(useTermisStore.getState().isMinimized).toBe(true);
    useTermisStore.getState().restorePanel();
    expect(useTermisStore.getState().isMinimized).toBe(false);
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);
    expect(useDebugStore.getState().phoneSheetTab).toBe('console');

    // Case 2: Debug Panel Console is open -> Termis switches to Debug Console -> Debug Panel auto-minimizes
    useTermisStore.getState().setActiveView('terminal');
    useDebugStore.setState({
      phoneSheetSnap: 'expanded',
      phoneSheetTab: 'console',
      isPanelMinimized: false,
      autoMinimizedByTermisConsole: false,
    });
    useTermisStore.getState().setActiveView('debug-console');
    expect(useDebugStore.getState().isPanelMinimized).toBe(true);
    expect(useDebugStore.getState().autoMinimizedByTermisConsole).toBe(true);
    expect(useDebugStore.getState().preAutoMinimizeSnap).toBe('expanded');
    expect(useTermisStore.getState().isMinimized).toBe(false);

    // Subcase 2a: Switching Termis to another tab auto-expands Debug Panel back to 'expanded'
    useTermisStore.getState().setActiveView('terminal');
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);
    expect(useDebugStore.getState().phoneSheetSnap).toBe('expanded');
    expect(useDebugStore.getState().autoMinimizedByTermisConsole).toBe(false);

    // Subcase 2b: Re-trigger auto-minimize, then manually restore Debug Panel -> Termis stays open
    useTermisStore.getState().setActiveView('debug-console');
    expect(useDebugStore.getState().isPanelMinimized).toBe(true);
    useDebugStore.getState().restorePanel();
    expect(useDebugStore.getState().isPanelMinimized).toBe(false);
    expect(useTermisStore.getState().isMinimized).toBe(false);
    expect(useTermisStore.getState().activeView).toBe('debug-console');
  });
});
