import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const APP_ROOT = path.resolve(import.meta.dir, '..');
const MONO_ROOT = path.resolve(APP_ROOT, '../mono-editor');

function readAppFile(rel: string): string {
  return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
}

function readMonoFile(rel: string): string {
  return fs.readFileSync(path.join(MONO_ROOT, rel), 'utf8');
}

describe('Split-workbench typing scroll-jump regressions', () => {
  test('Breadcrumbs.tsx never calls scrollIntoView and adjusts bar scrollLeft directly', () => {
    const src = readAppFile('src/features/editor/components/BreadCrumb/Breadcrumbs.tsx');
    expect(src).not.toContain('scrollIntoView');
    expect(src).toContain('bar.scrollLeft');
  });

  test('index.css does not force min-height: 100svh on #root and uses overflow: clip', () => {
    const css = readAppFile('src/index.css');
    expect(css).not.toMatch(/min-height\s*:\s*100svh/i);
    expect(css).toContain('overflow: clip;');
  });

  test('split workbench and layout containers use overflow: clip to block Blink programmatic scrolling', () => {
    const stageCss = readAppFile('src/features/workbench/components/EditorWorkbenchStage.css');
    const mainCss = readAppFile('src/ui/layouts/MainLayout.css');
    const mainTsx = readAppFile('src/ui/layouts/MainLayout.tsx');
    const editorCss = readAppFile('src/features/editor/CodeEditor.css');
    const bootstrapTs = readMonoFile('src/browser/editor/editorBootstrap.ts');

    for (const selector of [
      '.ms-workbench-stage-root',
      '.ms-group-chrome-layer',
      '.ms-editor-host-layer',
      '.ms-editor-host-slot',
      '.ms-grid-branch',
      '.ms-grid-child',
      '.ms-editor-group-pane',
      '.ms-editor-group-slot',
    ]) {
      const idx = stageCss.indexOf(selector);
      expect(idx).toBeGreaterThanOrEqual(0);
      const blockEnd = stageCss.indexOf('}', idx);
      expect(stageCss.slice(idx, blockEnd)).toContain('overflow: clip;');
    }

    expect(mainCss).toContain('.ms-master-container');
    expect(mainCss).toContain('overflow: clip;');
    expect(mainTsx).not.toMatch(/className="ms-master-container"[^>]*overflow:\s*'hidden'/);
    expect(editorCss).toContain('overflow: clip;');
    expect(bootstrapTs).toContain("root.style.overflow = 'clip'");
  });
});
