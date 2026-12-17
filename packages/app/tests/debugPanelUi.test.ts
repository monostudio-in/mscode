// packages/app/tests/debugPanelUi.test.ts
import { beforeEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  clampDebugPanelHeight,
  clampDebugPanelWidth,
  useDebugStore,
} from '@/core/debug';
import { debugSection } from '@/features/settings/config/branchs/debug/debugSettings';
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
});
