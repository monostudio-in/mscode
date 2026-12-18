import { describe, expect, test, mock } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
  OPTIONAL_CPP_BUILTIN: null,
}));
mock.module('virtual:ts-lsp-libs', () => ({
  TS_LSP_LIBS: {},
  default: {},
}));
mock.module('@/features/lsp/workers/tsLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));
mock.module('@/features/lsp/workers/webLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const VUE_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'vue-mscode');
const HTML_EXT_DIR = path.join(REPO_ROOT, 'packages', 'external', 'html');

describe('Vue & HTML external config & terminal initialization guarantees', () => {
  test('vue-mscode always defines initializationOptions.typescript.tsdk (never undefined)', async () => {
    const serverConfig = await import(path.join(VUE_EXT_DIR, 'serverConfig.js'));
    const opts = serverConfig.resolveVueOptions({});
    expect(opts.initializationOptions.typescript).toBeDefined();
    expect(typeof opts.initializationOptions.typescript.tsdk).toBe('string');
    expect(opts.initializationOptions.typescript.tsdk.length).toBeGreaterThan(0);

    const custom = serverConfig.resolveVueOptions({
      'vue.server.tsdk': '/custom/lib/ts/lib',
    });
    expect(custom.initializationOptions.typescript.tsdk).toBe('/custom/lib/ts/lib');

    // Check useLspSync also ensures typescript.tsdk for terminal vue-language-server
    const useLspSyncSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'packages', 'app', 'src', 'features', 'editor', 'hooks', 'useLspSync.ts'),
      'utf8',
    );
    expect(useLspSyncSrc).toContain('typescript.tsdk');
  });

  test('external/html defines html.completion.engine and zero forbidden brand strings', async () => {
    const htmlSettings = JSON.parse(
      fs.readFileSync(path.join(HTML_EXT_DIR, 'config', 'settings.json'), 'utf8'),
    );
    expect(htmlSettings['html.completion.engine']).toBeDefined();
    expect(htmlSettings['html.completion.engine'].default).toBe('auto');
    expect(htmlSettings['html.completion.engine'].enum).toEqual(['auto', 'worker', 'process']);
    expect(JSON.stringify(htmlSettings['html.completion.engine'])).not.toMatch(/vs.?code/i);

    const htmlServerConfig = await import(path.join(HTML_EXT_DIR, 'serverConfig.js'));
    const flat = htmlServerConfig.resolveWebOptions({});
    expect(flat['html.completion.engine']).toBe('auto');
    const procFlat = htmlServerConfig.resolveWebOptions({ 'html.completion.engine': 'process' });
    expect(procFlat['html.completion.engine']).toBe('process');
  });
});
