import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildErrorFileKeySet,
  MARKER_SEVERITY_ERROR,
  normalizeTabErrorPathKey,
  resolveTabLabelColor,
  TAB_ERROR_COLOR,
} from '../src/features/workbench/tabErrorUtils.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

describe('Editor tab error label coloring', () => {
  it('normalizes file:// URIs, encoded spaces, and Android /sdcard <-> /storage/emulated/0', () => {
    assert.equal(
      normalizeTabErrorPathKey('file:///storage/emulated/0/My%20App/src/app.ts'),
      '/sdcard/my app/src/app.ts',
    );
    assert.equal(
      normalizeTabErrorPathKey('/sdcard/My App/src/app.ts'),
      '/sdcard/my app/src/app.ts',
    );
    assert.equal(normalizeTabErrorPathKey('inmemory://memory/123'), '');
  });

  it('colors tab label red only when the file has Error diagnostics and reverts when cleared', () => {
    const errorKeys = buildErrorFileKeySet([
      { severity: MARKER_SEVERITY_ERROR, resource: { path: '/storage/emulated/0/app/main.ts' } },
      { severity: 4 /* Warning */, resource: { path: '/storage/emulated/0/app/warn.ts' } },
    ]);

    assert.equal(resolveTabLabelColor('/sdcard/app/main.ts', '#e2c08d', errorKeys), TAB_ERROR_COLOR);
    assert.equal(resolveTabLabelColor('/sdcard/app/warn.ts', '#e2c08d', errorKeys), '#e2c08d');
    assert.equal(resolveTabLabelColor('/sdcard/app/clean.ts', undefined, errorKeys), undefined);

    const clearedKeys = buildErrorFileKeySet([]);
    assert.equal(resolveTabLabelColor('/sdcard/app/main.ts', '#e2c08d', clearedKeys), '#e2c08d');
    assert.equal(resolveTabLabelColor('/sdcard/app/main.ts', undefined, clearedKeys), undefined);
  });
});

describe('Output panel Open in Browser & File Picker scroll-blink guards', () => {
  it('registers and disposes OPEN_IN_BROWSER_COMMAND inside MemoryCodeEditor', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'packages/app/src/features/editor/MemoryCodeEditor.tsx'),
      'utf8',
    );
    assert.match(src, /registerCommand\(OPEN_IN_BROWSER_COMMAND/);
    assert.match(src, /extractSelectedUrl/);
    assert.match(src, /commands\.executeCommand\('mscode\.browser\.open'/);
    assert.match(src, /subOpenInBrowser\.dispose\(\)/);
  });

  it('avoids resetting scrollTop before target folder items finish loading', () => {
    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'packages/app/src/ui/components/FilePicker/FilePickerModal.tsx'),
      'utf8',
    );
    const navFn = modalSrc.match(/const navigateTo = [\s\S]*?\n  \};/)?.[0] || '';
    assert.ok(navFn, 'navigateTo must exist');
    assert.equal(navFn.includes('listRef.current?.setScrollTop(0)'), false);

    const listSrc = fs.readFileSync(
      path.join(ROOT, 'packages/app/src/ui/components/FilePicker/FilePickerList.tsx'),
      'utf8',
    );
    const effectBlock =
      listSrc.match(/if \(!pendingScrollTop \|\| pendingScrollTop\.path !== currentPath\) return;[\s\S]*?onScrollRestored\?\.\(\);/)?.[0] || '';
    assert.ok(effectBlock, 'pendingScrollTop effect must exist');
    const guardIdx = effectBlock.indexOf('itemsLoadedPath !== currentPath');
    const scrollWriteIdx = effectBlock.indexOf('el.scrollTop =');
    assert.ok(guardIdx > -1 && scrollWriteIdx > guardIdx, 'itemsLoadedPath guard must run before el.scrollTop write');
  });
});
