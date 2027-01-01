import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { customPreviewerRegistry } from '../src/core/extensionAPI/registry/previewerRegistry';
import { DEFAULT_TEXT_EDITOR_ID } from '../src/core/extensionAPI/registry/editorRegistry';
import { resolveOpenWithTabConfig } from '../src/core/bootstrap/openWithIntentHandler';

const DummyComp = (() => null) as any;

describe('Registered previewer detection & Status Bar defaults', () => {
  beforeEach(() => {
    customPreviewerRegistry.registerPreviewer({
      id: 'test.imagePreview',
      name: 'Test Image Preview',
      extensions: ['.png', '.jpg', '.svg', '.ico'],
      component: DummyComp,
      priority: 10,
    });
  });

  afterEach(() => {
    customPreviewerRegistry.unregisterPreviewer('test.imagePreview');
    customPreviewerRegistry.unregisterPreviewer('test.pdfPreview');
  });

  test('routes built-in image previewer files with Status Bar & Breadcrumb hidden', () => {
    for (const file of ['/sdcard/pic.png', '/sdcard/logo.svg', '/sdcard/favicon.ico']) {
      const cfg = resolveOpenWithTabConfig({ uri: `file://${file}`, path: file });
      expect(cfg).not.toBeNull();
      expect(cfg!.isPreviewer).toBe(true);
      expect(cfg!.showStatusBar).toBe(false);
      expect(cfg!.showBreadcrumb).toBe(false);
    }
  });

  test('routes dynamically registered extension previewers with Status Bar hidden', () => {
    customPreviewerRegistry.registerPreviewer({
      id: 'test.pdfPreview',
      name: 'Test PDF Preview',
      extensions: ['.pdf'],
      component: DummyComp,
      priority: 20,
    });
    const cfg = resolveOpenWithTabConfig({
      uri: 'content://com.android.providers.downloads/document/42',
      path: '/cache/open_with/abc/manual.pdf',
      name: 'manual.pdf',
    });
    expect(cfg).not.toBeNull();
    expect(cfg!.isPreviewer).toBe(true);
    expect(cfg!.showStatusBar).toBe(false);
    expect(cfg!.showBreadcrumb).toBe(false);
    expect(cfg!.title).toBe('manual.pdf');
  });

  test('routes code and text files to the code editor with Status Bar visible', () => {
    for (const [path, mimeType] of [
      ['/sdcard/project/index.ts', 'text/plain'],
      ['/sdcard/project/script.py', 'text/x-python'],
      ['/sdcard/project/notes.txt', 'text/plain'],
    ]) {
      const cfg = resolveOpenWithTabConfig({ uri: `file://${path}`, path, mimeType });
      expect(cfg).not.toBeNull();
      expect(cfg!.isPreviewer).toBe(false);
      expect(cfg!.type).toBe('code');
      expect(cfg!.showStatusBar).toBe(true);
      expect(cfg!.showBreadcrumb).toBe(true);
    }
  });

  test('decodes URL-encoded filenames when display name is omitted', () => {
    const cfg = resolveOpenWithTabConfig({
      uri: 'file:///sdcard/My%20App.tsx',
    });
    expect(cfg).not.toBeNull();
    expect(cfg!.title).toBe('My App.tsx');
    expect(cfg!.isPreviewer).toBe(false);
  });

  test('MainLayout and editorPartStore respect registered previewers and plain-text override', () => {
    const mainLayoutSrc = readFileSync(
      resolve(import.meta.dir, '../src/ui/layouts/MainLayout.tsx'),
      'utf8',
    );
    const editorPartSrc = readFileSync(
      resolve(import.meta.dir, '../src/features/workbench/editorPartStore.ts'),
      'utf8',
    );
    expect(mainLayoutSrc).toContain('customPreviewerRegistry.subscribe');
    expect(mainLayoutSrc).toContain('hasRegisteredPreviewer');
    expect(mainLayoutSrc).toContain(`activeTab.customEditorId !== DEFAULT_TEXT_EDITOR_ID`);
    expect(editorPartSrc).toContain('export function isRegisteredPreviewerTab');
    expect(editorPartSrc).toContain("tab.type === 'fallback_text'");
    expect(DEFAULT_TEXT_EDITOR_ID).toBe('default');
  });
});

describe('Mono Browser pinch zoom vibration guards', () => {
  test('iframe bridge computes pinch distance using unscaled screenX/screenY with clamping', () => {
    const resolverSrc = readFileSync(
      resolve(import.meta.dir, '../src/features/browser/services/localFileResolver.ts'),
      'utf8',
    );
    expect(resolverSrc).toContain('t0.screenX');
    expect(resolverSrc).toContain('t1.screenY');
    expect(resolverSrc).toContain('Math.max(0.75, Math.min(1.35, rawFactor))');
    expect(resolverSrc).toContain('Math.abs(factor - 1) >= 0.02');
  });

  test('BrowserView rounds focal scroll offsets, uses screen coords, and promotes scaled frame layer', () => {
    const viewSrc = readFileSync(
      resolve(import.meta.dir, '../src/features/browser/components/BrowserView.tsx'),
      'utf8',
    );
    const cssSrc = readFileSync(
      resolve(import.meta.dir, '../src/features/browser/components/BrowserView.css'),
      'utf8',
    );
    expect(viewSrc).toContain('stage.scrollLeft = Math.round(computed.scrollLeft)');
    expect(viewSrc).toContain('stage.scrollTop = Math.round(computed.scrollTop)');
    expect(viewSrc).toContain('Number.isFinite(t0.screenX)');
    expect(cssSrc).toContain('will-change: transform;');
  });
});

describe('Android Open With manifest & MainActivity integration', () => {
  test('AndroidManifest declares ACTION_VIEW/ACTION_EDIT filters for code, text, and image previewers', () => {
    const manifest = readFileSync(
      resolve(import.meta.dir, '../android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('android:mimeType="text/*"');
    expect(manifest).toContain('android:mimeType="image/*"');
    expect(manifest).toContain('android:mimeType="application/json"');
    expect(manifest).toContain('android:pathPattern=".*\\\\.ts"');
    expect(manifest).toContain('android:pathPattern=".*\\\\.py"');
    expect(manifest).toContain('android:pathPattern=".*\\\\.svg"');
    expect(manifest).toContain('android:scheme="mscode" android:host="auth"');
  });

  test('MainActivity safely handles file intents via JSONObject without breaking OAuth or Process Manager', () => {
    const java = readFileSync(
      resolve(import.meta.dir, '../android/app/src/main/java/com/editor/monostudio/MainActivity.java'),
      'utf8',
    );
    expect(java).toContain('handleOpenFileIntent(getIntent());');
    expect(java).toContain('handleOpenFileIntent(intent);');
    expect(java).toContain('new JSONObject()');
    expect(java).toContain('window.__mscodePendingOpenFile=p;');
    expect(java).toContain('mscode:openFileIntent');
    expect(java).toContain('OpenableColumns.DISPLAY_NAME');
  });
});
