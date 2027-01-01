import { describe, expect, test, beforeEach } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { computeFastForwardProgress } from '../src/starting-animation/MonoLogoAnimation';
import {
  recordBootMark,
  measureBootSpan,
  getBootReport,
  formatBootReportMarkdown,
  resetBootTraceForTest,
} from '../src/core/diagnostics/bootTrace';
import {
  isUnsupportedBinaryIntent,
  resolveOpenWithTabConfig,
  openFileFromIntentPayload,
  getOpenWithSourceUri,
} from '../src/core/bootstrap/openWithIntentHandler';
import { THIRD_PARTY_NOTICES_TEXT } from '../src/ui/components/Modal/AboutDialog';
import { useNotificationStore } from '../src/store/notificationStore';

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
}

describe('computeFastForwardProgress', () => {
  test('starts at p0 and monotonically eases out to target within durationMs', () => {
    const start = computeFastForwardProgress(0.2, 1.0, 0, 300);
    const q1 = computeFastForwardProgress(0.2, 1.0, 75, 300);
    const mid = computeFastForwardProgress(0.2, 1.0, 150, 300);
    const end = computeFastForwardProgress(0.2, 1.0, 300, 300);
    const past = computeFastForwardProgress(0.2, 1.0, 450, 300);

    expect(start).toBeCloseTo(0.2, 6);
    expect(q1).toBeGreaterThan(start);
    expect(mid).toBeGreaterThan(q1);
    expect(mid).toBeGreaterThan(0.6); // easeOutCubic moves faster initially
    expect(end).toBeCloseTo(1.0, 6);
    expect(past).toBeCloseTo(1.0, 6);
  });

  test('clamps immediately when p0 >= target or durationMs <= 0', () => {
    expect(computeFastForwardProgress(1.0, 0.8, 100, 300)).toBe(1.0);
    expect(computeFastForwardProgress(0.3, 1.0, 0, 0)).toBe(1.0);
  });

  test('handles fast boot starting from p0 = 0', () => {
    expect(computeFastForwardProgress(0, 1, 0, 300)).toBe(0);
    expect(computeFastForwardProgress(0, 1, 150, 300)).toBeCloseTo(0.875, 5);
    expect(computeFastForwardProgress(0, 1, 300, 300)).toBe(1);
  });
});

describe('bootTrace', () => {
  beforeEach(() => {
    resetBootTraceForTest();
  });

  test('records marks, computes deltas/spans, and formats markdown report', () => {
    recordBootMark('html-start', 0);
    recordBootMark('main-start', 45);
    recordBootMark('app-ready', 320);

    expect(measureBootSpan('main-to-ready', 'main-start', 'app-ready')).toBe(275);
    expect(measureBootSpan('missing', 'main-start', 'nope')).toBeNull();

    const report = getBootReport();
    expect(report.totalMs).toBe(320);
    expect(report.marks.map((m) => m.name)).toEqual(['html-start', 'main-start', 'app-ready']);
    expect(report.marks[1]!.deltaMs).toBe(45);
    expect(report.marks[2]!.deltaMs).toBe(275);

    const md = formatBootReportMarkdown(report);
    expect(md).toContain('Total: 320 ms');
    expect(md).toContain('app-ready: 320 ms (+275 ms)');
  });

  test('does not overwrite an already-recorded mark', () => {
    recordBootMark('app-ready', 120);
    recordBootMark('app-ready', 999);
    const report = getBootReport();
    expect(report.marks).toHaveLength(1);
    expect(report.marks[0]!.atMs).toBe(120);
  });
});

describe('startup assets and security hygiene', () => {
  test('index.html removes boot-time Suger CDN and external render-blocking links', () => {
    const html = readAppFile('index.html');
    expect(html).not.toContain('suger-cdn.vercel.app');
    expect(html).not.toMatch(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']https?:/i);
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/i);
    expect(html).toContain('mscode.bootPendingCount');
    expect(html).toContain('__MS_SAFE_MODE__');
    expect(html).toContain('id="ms-boot-splash"');
    expect(html).toContain('<circle');
    expect(html).not.toMatch(/id="ms-boot-splash"[\s\S]*?<rect/i);
  });

  test('SAF storage roots exclude single-file Open With URIs and release grants on remove', () => {
    const plugin = readAppFile('android/app/src/main/java/com/editor/monostudio/SafStoragePlugin.java');
    const resolver = readAppFile('android/app/src/main/java/com/editor/monostudio/storage/SafUriResolver.java');
    const androidFs = readAppFile('src/platforms/android/FileSystem.ts');
    const picker = readAppFile('src/ui/components/FilePicker/FilePickerModal.tsx');

    expect(plugin).toContain('DocumentsContract.isTreeUri(u)');
    expect(resolver).toContain('DocumentsContract.isTreeUri(tree)');
    expect(androidFs).toContain(".includes('/tree/')");
    expect(androidFs).toContain('releaseSafTree(');
    expect(picker).toContain('releaseSafTree');
    expect(picker).toContain("uri.includes('/tree/')");
  });

  test('Mono Browser on-demand devtool remains intact', () => {
    expect(fs.existsSync(path.join(APP_ROOT, 'src/features/browser/services/sugerDevtools.ts'))).toBe(true);
    expect(fs.existsSync(path.join(APP_ROOT, 'public/suger-dev.min.js'))).toBe(true);
  });

  test('devToolsActions removes toggleDevTools and registers showBootReport', () => {
    const src = readAppFile('src/core/bootstrap/actions/devToolsActions.ts');
    expect(src).not.toContain('workbench.action.toggleDevTools');
    expect(src).toContain('developer.showBootReport');
  });

  test('AboutDialog includes VS Code Codicons CC BY 4.0 attribution', () => {
    expect(THIRD_PARTY_NOTICES_TEXT).toContain('@vscode/codicons');
    expect(THIRD_PARTY_NOTICES_TEXT).toContain('CC BY 4.0');
  });
});

describe('Open With error handling and SD card save support', () => {
  beforeEach(() => {
    useNotificationStore.setState({ notifications: [] });
  });

  test('resolveOpenWithTabConfig returns null on native error payload', () => {
    expect(
      resolveOpenWithTabConfig({
        uri: 'content://com.example/missing.js',
        name: 'missing.js',
        error: 'Permission denied',
        errorCode: 'permission_denied',
      }),
    ).toBeNull();
  });

  test('resolveOpenWithTabConfig marks non-writable code files as readOnly', () => {
    const cfg = resolveOpenWithTabConfig({
      uri: 'content://com.example/readonly.ts',
      path: 'content://com.example/readonly.ts',
      name: 'readonly.ts',
      canWrite: false,
    });
    expect(cfg).not.toBeNull();
    expect(cfg?.readOnly).toBe(true);
    expect(cfg?.showStatusBar).toBe(true);
  });

  test('isUnsupportedBinaryIntent flags binary archives/docs without previewers', () => {
    expect(
      isUnsupportedBinaryIntent(
        { uri: 'file:///sdcard/archive.zip', mimeType: 'application/zip' },
        'archive.zip',
        false,
        false,
      ),
    ).toBe(true);
    expect(
      isUnsupportedBinaryIntent(
        { uri: 'file:///sdcard/doc.pdf', mimeType: 'application/pdf' },
        'doc.pdf',
        false,
        false,
      ),
    ).toBe(true);
    expect(
      isUnsupportedBinaryIntent(
        { uri: 'file:///sdcard/song.mp3', mimeType: 'audio/mpeg' },
        'song.mp3',
        false,
        false,
      ),
    ).toBe(true);
    expect(
      isUnsupportedBinaryIntent(
        { uri: 'file:///sdcard/app.ts', mimeType: 'text/plain' },
        'app.ts',
        false,
        false,
      ),
    ).toBe(false);
    expect(
      isUnsupportedBinaryIntent(
        { uri: 'file:///sdcard/doc.pdf', mimeType: 'application/pdf' },
        'doc.pdf',
        true,
        false,
      ),
    ).toBe(false);
  });

  test('openFileFromIntentPayload surfaces clear notification on error or unsupported binary', () => {
    const errOk = openFileFromIntentPayload({
      uri: 'content://com.example/secret.py',
      name: 'secret.py',
      error: 'Permission denied',
      errorCode: 'permission_denied',
    });
    expect(errOk).toBe(false);
    let list = useNotificationStore.getState().notifications;
    expect(list.length).toBe(1);
    expect(list[0]!.type).toBe('error');
    expect(list[0]!.message).toContain('secret.py');
    expect(list[0]!.message).toContain('Permission denied');

    useNotificationStore.setState({ notifications: [] });
    const binOk = openFileFromIntentPayload({
      uri: 'file:///sdcard/backup.zip',
      path: '/sdcard/backup.zip',
      name: 'backup.zip',
      mimeType: 'application/zip',
    });
    expect(binOk).toBe(false);
    list = useNotificationStore.getState().notifications;
    expect(list.length).toBe(1);
    expect(list[0]!.type).toBe('warning');
    expect(list[0]!.message).toContain('backup.zip');
  });

  test('getOpenWithSourceUri returns undefined for unmapped paths', () => {
    expect(getOpenWithSourceUri('/sdcard/not-mapped.ts')).toBeUndefined();
  });

  test('MainActivity resolves direct disk paths and reports explicit errors/flags', () => {
    const java = readAppFile('android/app/src/main/java/com/editor/monostudio/MainActivity.java');
    expect(java).toContain('resolveDirectDiskPath');
    expect(java).toContain('copyContentUriToCache');
    expect(java).toContain('isTempCopy');
    expect(java).toContain('canWrite');
    expect(java).toContain('errorCode');
    expect(java).toContain('isImageLike');
  });
});
