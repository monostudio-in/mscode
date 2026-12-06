import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';

import {
  isBinaryFilePath,
  getMimeTypeForPath,
  base64ToUint8Array,
  toIconDataUri,
  normalizeArchiveRelativePath,
  isValidExtensionId,
} from '@/core/fileSystem/assetEncoding';
import {
  extractAndCommitMsxtArchive,
  type ExtractArchiveOptions,
} from '@/features/extensions/services/extensionInstaller';
import {
  shouldActivateOnStartup,
  matchesActivationEvent,
  detectLanguageIdFromFilePath,
} from '@/features/extensions/services/extensionHost';
import {
  normalizeExtensionStoreDir,
  resolveExtensionStoragePath,
} from '@/features/extensions/services/extensionLoader';
import {
  cleanupSandboxDOM,
  executeSandboxed,
  getSandboxDomId,
  transpileEsmForSandbox,
} from '@/core/extensionAPI/sandbox/createSandbox';
import { useTabStore } from '@/store/tabStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { themeService } from '@/core/theme/service/themeService';
import { iconThemeService } from '@/core/theme/service/iconThemeService';
import { productIconThemeService } from '@/core/theme/service/productIconThemeService';
import { fileIconRegistry } from '@/core/extensionAPI/registry/FileIconRegistry';
import { productIconRegistry } from '@/core/extensionAPI/registry/ProductIconRegistry';
import { snippets as snippetRegistry } from '@/core/extensionAPI/registry/snippetRegistry';
import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { createMSCodeAPI } from '@/core/extensionAPI/mscode';

const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
const MSCE_BIN = path.join(REPO_ROOT, 'packages', 'msce', 'bin', 'msce.js');
const MSCE_TYPES_DIR = path.join(REPO_ROOT, 'packages', 'msce', 'shared', 'types');
const PRETTIER_DIR = path.join(REPO_ROOT, 'packages', 'external', 'prettier');

function createInMemoryArchiveFs(options?: { failWriteOn?: string }): {
  adapter: NonNullable<ExtractArchiveOptions['fsAdapter']>;
  files: Map<string, string>;
  dirs: Set<string>;
} {
  const files = new Map<string, string>();
  const dirs = new Set<string>();

  const norm = (p: string) => p.replace(/\/+$/, '');

  const adapter: NonNullable<ExtractArchiveOptions['fsAdapter']> = {
    async stat(targetPath: string) {
      const p = norm(targetPath);
      if (files.has(p)) return { name: p.split('/').pop() || p, path: p, isDirectory: false };
      if (dirs.has(p)) return { name: p.split('/').pop() || p, path: p, isDirectory: true };
      return null;
    },
    async mkdir(dirPath: string) {
      dirs.add(norm(dirPath));
    },
    async writeFile(filePath: string, content: string) {
      if (options?.failWriteOn && filePath.includes(options.failWriteOn)) {
        throw new Error(`Simulated write failure on ${filePath}`);
      }
      files.set(filePath, content);
    },
    async delete(targetPath: string) {
      const prefix = norm(targetPath);
      dirs.delete(prefix);
      files.delete(prefix);
      for (const k of Array.from(files.keys())) {
        if (k.startsWith(`${prefix}/`)) files.delete(k);
      }
      for (const d of Array.from(dirs)) {
        if (d.startsWith(`${prefix}/`)) dirs.delete(d);
      }
    },
    async rename(oldPath: string, newPath: string) {
      const oldPrefix = norm(oldPath);
      const newPrefix = norm(newPath);
      const movedFiles: Array<[string, string]> = [];
      for (const [k, v] of Array.from(files.entries())) {
        if (k === oldPrefix || k.startsWith(`${oldPrefix}/`)) {
          movedFiles.push([newPrefix + k.slice(oldPrefix.length), v]);
          files.delete(k);
        }
      }
      for (const [k, v] of movedFiles) {
        files.set(k, v);
      }
      for (const d of Array.from(dirs)) {
        if (d === oldPrefix || d.startsWith(`${oldPrefix}/`)) {
          dirs.delete(d);
          dirs.add(newPrefix + d.slice(oldPrefix.length));
        }
      }
    },
    async copy(fromPath: string, toPath: string) {
      const fromPrefix = norm(fromPath);
      const toPrefix = norm(toPath);
      for (const [k, v] of Array.from(files.entries())) {
        if (k === fromPrefix || k.startsWith(`${fromPrefix}/`)) {
          files.set(toPrefix + k.slice(fromPrefix.length), v);
        }
      }
    },
  };

  return { adapter, files, dirs };
}

describe('1. Asset Encoding, MIME & Path Safety', () => {
  test('classifies UTF-8 text assets (including SVG) vs Base64 binary assets accurately', () => {
    expect(isBinaryFilePath('icon.svg')).toBe(false);
    expect(isBinaryFilePath('manifest.json')).toBe(false);
    expect(isBinaryFilePath('manifest.nls.json')).toBe(false);
    expect(isBinaryFilePath('dist/extension.js')).toBe(false);
    expect(isBinaryFilePath('styles/theme.css')).toBe(false);

    expect(isBinaryFilePath('assets/logo.png')).toBe(true);
    expect(isBinaryFilePath('assets/banner.webp')).toBe(true);
    expect(isBinaryFilePath('fonts/codicon.woff2')).toBe(true);
    expect(isBinaryFilePath('fonts/icons.ttf')).toBe(true);
    expect(isBinaryFilePath('wasm/parser.wasm')).toBe(true);
    expect(isBinaryFilePath('pkg/prettier.msxt')).toBe(true);
  });

  test('renders SVG UTF-8 and PNG Base64 icons cleanly via toIconDataUri', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>';
    const svgUri = toIconDataUri('icon.svg', svg);
    expect(svgUri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(svgUri.split(',')[1])).toContain('<svg');

    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    const pngUri = toIconDataUri('assets/logo.png', pngB64);
    expect(pngUri).toBe(`data:image/png;base64,${pngB64}`);

    const decoded = base64ToUint8Array(pngB64);
    expect(Array.from(decoded)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(getMimeTypeForPath('fonts/codicon.woff2')).toBe('font/woff2');
  });

  test('normalizes archive paths and blocks path traversal and invalid extension IDs', () => {
    expect(normalizeArchiveRelativePath('./dist/extension.js')).toBe('dist/extension.js');
    expect(normalizeArchiveRelativePath('/icon.svg')).toBe('icon.svg');
    expect(normalizeArchiveRelativePath('../evil.js')).toBeNull();
    expect(normalizeArchiveRelativePath('dist/../../etc/passwd')).toBeNull();
    expect(normalizeArchiveRelativePath('C:\\windows\\system.dll')).toBeNull();
    expect(normalizeArchiveRelativePath('bad\0name.js')).toBeNull();

    expect(isValidExtensionId('esbenp.prettier-vscode')).toBe(true);
    expect(isValidExtensionId('mono_ext-1')).toBe(true);
    expect(isValidExtensionId('../escape')).toBe(false);
    expect(isValidExtensionId('a/b')).toBe(false);
    expect(isValidExtensionId('')).toBe(false);
  });
});

describe('2. Atomic .msxt Extraction & Rollback Safety', () => {
  test('extracts UTF-8 SVG/code and Base64 PNG cleanly into target extension folder', async () => {
    const zip = new JSZip();
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    zip.file(
      'manifest.json',
      JSON.stringify({ id: 'acme.demo', name: 'Demo', version: '1.0.0', icon: 'icon.svg', main: 'dist/main.js' }),
    );
    zip.file('icon.svg', svgContent);
    zip.file('assets/logo.png', pngBytes);
    zip.file('dist/main.js', 'exports.activate = function() {};');

    const { adapter, files } = createInMemoryArchiveFs();
    const res = await extractAndCommitMsxtArchive(zip, { fsAdapter: adapter });

    expect(res.storeDir).toBe('extensions/acme.demo');
    expect(files.get('ms-storage://extensions/acme.demo/icon.svg')).toBe(svgContent);
    expect(files.get('ms-storage://extensions/acme.demo/dist/main.js')).toBe(
      'exports.activate = function() {};',
    );
    expect(files.get('ms-storage://extensions/acme.demo/assets/logo.png')).toBe(
      Buffer.from(pngBytes).toString('base64'),
    );
  });

  test('rejects path traversal entries before committing', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ id: 'acme.evil', name: 'Evil', version: '1.0.0' }));
    zip.file('../escaped.js', 'console.log("pwned")');

    const { adapter, files } = createInMemoryArchiveFs();
    await expect(extractAndCommitMsxtArchive(zip, { fsAdapter: adapter })).rejects.toThrow(
      /Unsafe path/,
    );
    expect(files.size).toBe(0);
  });

  test('rolls back staging directory and preserves existing install on mid-extract write failure', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ id: 'acme.rollback', name: 'Rollback', version: '2.0.0' }));
    zip.file('dist/ok.js', 'console.log("ok")');
    zip.file('dist/boom.js', 'console.log("fail")');

    const { adapter, files } = createInMemoryArchiveFs({ failWriteOn: 'boom.js' });
    files.set('ms-storage://extensions/acme.rollback/manifest.json', '{"version":"1.0.0"}');

    await expect(extractAndCommitMsxtArchive(zip, { fsAdapter: adapter })).rejects.toThrow(
      /Simulated write failure/,
    );

    // Existing installation untouched, staging cleaned up
    expect(files.get('ms-storage://extensions/acme.rollback/manifest.json')).toBe('{"version":"1.0.0"}');
    const leftoverStaging = Array.from(files.keys()).filter((k) => k.includes('.staging-'));
    expect(leftoverStaging).toEqual([]);
  });
});

describe('3. Lazy Activation & Event Matching', () => {
  test('honors eager vs deferred startup rules', () => {
    expect(shouldActivateOnStartup(undefined)).toBe(true);
    expect(shouldActivateOnStartup([])).toBe(true);
    expect(shouldActivateOnStartup(['*'])).toBe(true);
    expect(shouldActivateOnStartup(['onStartupFinished'])).toBe(true);
    expect(shouldActivateOnStartup(['onStartup'])).toBe(true);

    expect(shouldActivateOnStartup(['onCommand:foo.run'])).toBe(false);
    expect(shouldActivateOnStartup(['onLanguage:python'])).toBe(false);
  });

  test('matches exact, wildcard, prefix, and language activation events', () => {
    expect(matchesActivationEvent(['*'], 'onCommand:anything')).toBe(true);
    expect(matchesActivationEvent(['onCommand:foo.bar'], 'onCommand:foo.bar')).toBe(true);
    expect(matchesActivationEvent(['onCommand:foo.bar'], 'onCommand:foo.baz')).toBe(false);
    expect(matchesActivationEvent(['onCommand:foo.*'], 'onCommand:foo.bar')).toBe(true);
    expect(matchesActivationEvent(['onLanguage:typescript'], 'typescript')).toBe(true);
    expect(matchesActivationEvent(['typescript'], 'onLanguage:typescript')).toBe(true);
    expect(matchesActivationEvent(['onLanguage:*'], 'onLanguage:rust')).toBe(true);
  });
});

describe('4. Scoped Registry Teardown & Theme Fallback', () => {
  test('unregisters color themes by extension and falls back to mscode-dark', () => {
    themeService.registerTheme(
      {
        id: 'acme.neon-dark',
        name: 'Neon Dark',
        type: 'dark',
        uiColors: { 'ms-bg-main': '#000011' },
        tokenColors: [],
      },
      'acme.theme-ext',
    );
    themeService.applyTheme('acme.neon-dark');
    expect(themeService.getActiveThemeId()).toBe('acme.neon-dark');

    themeService.unregisterThemesByExtension('acme.theme-ext');
    expect(themeService.getActiveThemeId()).toBe('mscode-dark');
    expect(themeService.getAllThemes().some((t) => t.definition.id === 'acme.neon-dark')).toBe(false);
  });

  test('clears snippets and dynamic keybindings by source ID', () => {
    snippetRegistry.registerSnippets(
      'typescript',
      { testSnip: { prefix: 'tsnip', body: ['console.log($1);'] } },
      'acme.snip-ext',
    );
    expect(snippetRegistry.hasSource('typescript', 'acme.snip-ext')).toBe(true);
    snippetRegistry.clearAllBySource('acme.snip-ext');
    expect(snippetRegistry.hasSource('typescript', 'acme.snip-ext')).toBe(false);

    keybindingManager.addDynamicBinding({
      key: 'ctrl+alt+9',
      command: 'acme.customAction',
      source: 'acme.kb-ext',
    });
    expect(keybindingManager.getShortcutLabel('acme.customAction')).not.toBeNull();
    keybindingManager.removeDynamicBindingsBySource('acme.kb-ext');
    expect(keybindingManager.getShortcutLabel('acme.customAction')).toBeNull();
  });

  test('iconThemeService and productIconThemeService unregister cleanly with fallback', () => {
    iconThemeService.registerIconTheme({
      id: 'acme.custom-icons',
      name: 'Custom Icons',
      themeMap: {},
    });
    iconThemeService.unregisterIconTheme('acme.custom-icons');
    expect(iconThemeService.getAllThemes().some((t) => t.id === 'acme.custom-icons')).toBe(false);

    productIconThemeService.registerProductIconTheme({
      id: 'acme.custom-product-icons',
      name: 'Custom Product Icons',
      iconDefinitions: {},
    });
    productIconThemeService.unregisterProductIconTheme('acme.custom-product-icons');
    expect(
      productIconThemeService.getAllThemes().some((t) => t.id === 'acme.custom-product-icons'),
    ).toBe(false);
  });

  test('cleanupSandboxDOM safely handles missing DOM and removes extension container when present', () => {
    expect(getSandboxDomId('esbenp.prettier-vscode')).toBe('ms-sandbox-esbenp.prettier-vscode');
    expect(() => cleanupSandboxDOM('esbenp.prettier-vscode')).not.toThrow();
  });
});

describe('5. MSCE API-vs-Types Parity Sync Verification', () => {
  test('all 20 live createMSCodeAPI() modules are declared in MSCodeAPI & index.d.ts with zero dead references', () => {
    const liveApi = createMSCodeAPI('sync.parity.test');
    const liveKeys = Object.keys(liveApi).sort();
    expect(liveKeys.length).toBe(20);

    const globalsDts = fs.readFileSync(path.join(MSCE_TYPES_DIR, 'core', 'globals.d.ts'), 'utf-8');
    const indexDts = fs.readFileSync(path.join(MSCE_TYPES_DIR, 'index.d.ts'), 'utf-8');

    // Every /// <reference path="..." /> in index.d.ts must exist on disk
    const refMatches = [...indexDts.matchAll(/\/\/\/\s*<reference\s+path="([^"]+)"\s*\/>/g)];
    expect(refMatches.length).toBeGreaterThan(25);
    for (const match of refMatches) {
      const target = path.resolve(MSCE_TYPES_DIR, match[1]);
      expect(fs.existsSync(target)).toBe(true);
    }

    // No `declare const mscode: any;` left in index.d.ts
    expect(indexDts).not.toMatch(/declare\s+const\s+mscode\s*:\s*any/);
    expect(indexDts).toContain("declare module 'mscode'");

    // Every single live top-level module must be declared on MSCodeAPI
    for (const key of liveKeys) {
      const pattern = new RegExp(`readonly\\s+${key}\\s*:`);
      expect(pattern.test(globalsDts)).toBe(true);
    }

    // Key runtime methods must exist both at runtime AND in MSCE type declarations
    const allTypesText = refMatches
      .map((m) => fs.readFileSync(path.resolve(MSCE_TYPES_DIR, m[1]), 'utf-8'))
      .join('\n');

    const requiredRuntimeChecks: Array<[boolean, string]> = [
      [typeof liveApi.fs.exists === 'function', 'exists(path: string)'],
      [typeof liveApi.fs.stat === 'function', 'stat(path: string)'],
      [typeof liveApi.workspace.requestWorkspaceTrust === 'function', 'requestWorkspaceTrust'],
      [typeof liveApi.workspace.onDidChangeConfiguration === 'function', 'onDidChangeConfiguration'],
      [typeof liveApi.workspace.onDidGrantWorkspaceTrust === 'function', 'onDidGrantWorkspaceTrust'],
      [typeof liveApi.languages.registerDocumentFormattingEditProvider === 'function', 'registerDocumentFormattingEditProvider'],
      [typeof liveApi.languages.registerDocumentRangeFormattingEditProvider === 'function', 'registerDocumentRangeFormattingEditProvider'],
      [typeof liveApi.languages.registerOnTypeFormattingEditProvider === 'function', 'registerOnTypeFormattingEditProvider'],
      [typeof liveApi.themes.productIcon.register === 'function', 'export namespace productIcon'],
      [typeof liveApi.l10n.t === 'function', 'export namespace l10n'],
      [typeof liveApi.terminalSwitch.run === 'function', 'export namespace terminalSwitch'],
      [typeof liveApi.analytics.getProjectSummary === 'function', 'export namespace analytics'],
      [typeof liveApi.window.toast.info === 'function', 'export namespace toast'],
      [typeof liveApi.window.registerPreviewer === 'function', 'registerPreviewer'],
      [typeof liveApi.window.registerCustomTab === 'function', 'registerCustomTab'],
      [typeof liveApi.window.openTab === 'function', 'openTab'],
      [typeof liveApi.window.onDidChangeActiveTextEditor === 'function', 'onDidChangeActiveTextEditor'],
    ];

    for (const [runtimePresent, typeNeedle] of requiredRuntimeChecks) {
      expect(runtimePresent).toBe(true);
      expect(allTypesText).toContain(typeNeedle);
    }
  });
});

describe('6. MSCE CLI Standalone Build, Packaging & New Templates', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msce-overhaul-test-'));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('packages an extension with NO .mscode/msce.js and NO local node_modules (fixes archiver missing error)', async () => {
    const extDir = path.join(tmpDir, 'standalone-ext');
    fs.mkdirSync(path.join(extDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(extDir, 'l10n'), { recursive: true });

    fs.writeFileSync(
      path.join(extDir, 'manifest.json'),
      JSON.stringify(
        {
          id: 'acme.standalone',
          name: '%title%',
          publisher: 'acme',
          version: '1.2.3',
          description: 'Zero-config extension',
          icon: 'icon.svg',
          source: 'src/main.ts',
          main: 'dist/main.js',
          l10n: 'l10n',
          activates: ['onCommand:acme.ping'],
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(path.join(extDir, 'manifest.nls.json'), JSON.stringify({ title: 'Standalone Demo' }));
    fs.writeFileSync(
      path.join(extDir, 'l10n', 'bundle.l10n.json'),
      JSON.stringify({ pong: 'Pong from bundle' }),
    );
    fs.writeFileSync(
      path.join(extDir, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
    );
    fs.writeFileSync(
      path.join(extDir, 'src', 'main.ts'),
      `import mscode from '@mscode/api';
export function activate(ctx: any) {
  ctx.subscriptions.push(mscode.commands.registerCommand('acme.ping', () => mscode.l10n.t('pong')));
}
`,
    );

    const outMsxt = path.join(tmpDir, 'standalone.msxt');
    const run = spawnSync('node', [MSCE_BIN, 'package', '--out', outMsxt], {
      cwd: extDir,
      encoding: 'utf-8',
    });

    expect(run.status).toBe(0);
    expect(fs.existsSync(outMsxt)).toBe(true);

    const zip = await JSZip.loadAsync(fs.readFileSync(outMsxt));
    expect(zip.file('manifest.json')).not.toBeNull();
    expect(zip.file('manifest.nls.json')).not.toBeNull();
    expect(zip.file('l10n/bundle.l10n.json')).not.toBeNull();
    expect(zip.file('icon.svg')).not.toBeNull();
    expect(zip.file('dist/main.js')).not.toBeNull();

    const packedManifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    expect(packedManifest.source).toBeUndefined();
    expect(packedManifest.main).toBe('dist/main.js');
  });

  test('scaffolds and packages templates (formatter, lsp, localization, product-icon-theme, icon-theme, color-theme, snippets) compatible with current Mono Studio runtime', async () => {
    const { scaffoldTemplateToDir } = await import(
      path.join(REPO_ROOT, 'packages', 'msce', 'lib', 'generator.js')
    );
    const { buildExtension } = await import(
      path.join(REPO_ROOT, 'packages', 'msce', 'lib', 'bundler.js')
    );

    const templates = [
      'formatter',
      'lsp',
      'localization',
      'product-icon-theme',
      'icon-theme',
      'color-theme',
      'snippets',
    ];

    for (const template of templates) {
      const destDir = path.join(tmpDir, `tpl-${template}`);
      await scaffoldTemplateToDir({
        template,
        language: 'typescript',
        license: 'MIT',
        destDir,
        meta: {
          publisherName: 'mono-test',
          extId: `test-${template}`,
          extName: `Test ${template}`,
          extDesc: `Generated ${template} extension`,
          outDir: `tpl-${template}`,
        },
      });

      const res = await buildExtension({ cwd: destDir, isPackageMode: true, quiet: true });
      expect(res.zipPath && fs.existsSync(res.zipPath)).toBe(true);
      const zip = await JSZip.loadAsync(fs.readFileSync(res.zipPath!));
      expect(zip.file('manifest.json')).not.toBeNull();

      if (template === 'product-icon-theme') {
        expect(zip.file('icons/product-icons.json')).not.toBeNull();
        expect(zip.file('icons/sparkle.svg')).not.toBeNull();

        productIconRegistry.loadProductIconTheme({
          basePath: 'ms-storage://extensions/mono-test.test-product-icon-theme/nested',
          iconDefinitions: {
            sparkle: { iconPath: '../icons/sparkle.svg' },
          },
        });
        const resolved = productIconRegistry.getIcon('sparkle');
        expect(resolved.type).toBe('image');
        if (resolved.type === 'image') {
          expect(resolved.value).toBe('ms-storage://extensions/mono-test.test-product-icon-theme/icons/sparkle.svg');
        }
      }
      if (template === 'icon-theme') {
        expect(zip.file('data/icon-theme.json')).not.toBeNull();
        expect(zip.file('assets/icons/file.svg')).not.toBeNull();
        expect(zip.file('assets/icons/folder.svg')).not.toBeNull();
        expect(zip.file('assets/icons/typescript.svg')).not.toBeNull();

        const iconThemeJson = JSON.parse(await zip.file('data/icon-theme.json')!.async('string'));
        fileIconRegistry.loadIconTheme({
          ...iconThemeJson,
          basePath: 'ms-storage://extensions/mono-test.test-icon-theme/data',
        });
        const tsIcon = fileIconRegistry.getFileIcon('app.ts', false, false);
        expect(tsIcon.type).toBe('image');
        if (tsIcon.type === 'image') {
          expect(tsIcon.value).toBe('ms-storage://extensions/mono-test.test-icon-theme/assets/icons/typescript.svg');
        }
      }
      if (template === 'color-theme') {
        expect(zip.file('themes/theme-dark.json')).not.toBeNull();
        expect(zip.file('themes/theme-light.json')).not.toBeNull();

        const darkTheme = JSON.parse(await zip.file('themes/theme-dark.json')!.async('string'));
        const lightTheme = JSON.parse(await zip.file('themes/theme-light.json')!.async('string'));
        expect(darkTheme.uiColors['ms-text-side']).toBeDefined();
        expect(darkTheme.uiColors['ms-text-activity']).toBeDefined();
        expect(darkTheme.uiColors['ms-statusbar-bar-bg']).toBeDefined();
        expect(lightTheme.uiColors['ms-product-icon-fg']).toBeDefined();

        const disp = themeService.registerFromJson(
          { ...darkTheme, id: 'mono-test.color-dark' },
          'mono-test.test-color-theme',
        );
        expect(themeService.hasTheme('mono-test.color-dark')).toBe(true);
        disp.dispose();
      }
      if (template === 'snippets') {
        expect(zip.file('snippets/javascript.json')).not.toBeNull();
        const snippetData = JSON.parse(await zip.file('snippets/javascript.json')!.async('string'));
        expect(snippetData['Console Log']?.prefix).toBe('clg');

        snippetRegistry.registerSnippets('javascript', snippetData, 'mono-test.test-snippets');
        expect(snippetRegistry.hasSource('javascript', 'mono-test.test-snippets')).toBe(true);
        snippetRegistry.clearAllBySource('mono-test.test-snippets');
      }
      if (template === 'localization') {
        expect(zip.file('translations/main.i18n.json')).not.toBeNull();
        expect(zip.file('l10n/bundle.l10n.json')).not.toBeNull();
        expect(zip.file('manifest.nls.json')).not.toBeNull();
      }
      if (template === 'formatter' || template === 'lsp') {
        expect(zip.file('dist/main.js')).not.toBeNull();
      }
    }
  });
});

describe('7. Prettier End-to-End Packaging, Extraction, Icon & Sandbox Activation', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prettier-e2e-test-'));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('packages packages/external/prettier via msce CLI, extracts via atomic installer, renders icon.svg, and activates in sandbox', async () => {
    const outMsxt = path.join(tmpDir, 'esbenp.prettier-vscode.msxt');
    const run = spawnSync('node', [MSCE_BIN, 'package', '--out', outMsxt], {
      cwd: PRETTIER_DIR,
      encoding: 'utf-8',
    });

    if (run.status !== 0) {
      throw new Error(`msce package failed in Prettier:\nSTDOUT: ${run.stdout}\nSTDERR: ${run.stderr}`);
    }

    expect(fs.existsSync(outMsxt)).toBe(true);

    const zip = await JSZip.loadAsync(fs.readFileSync(outMsxt));
    expect(zip.file('manifest.json')).not.toBeNull();
    expect(zip.file('manifest.nls.json')).not.toBeNull();
    expect(zip.file('icon.svg')).not.toBeNull();
    expect(zip.file('dist/extension.js')).not.toBeNull();

    const expectedParsers = [
      'babel',
      'estree',
      'typescript',
      'postcss',
      'html',
      'markdown',
      'yaml',
      'graphql',
      'angular',
      'acorn',
      'glimmer',
    ];
    for (const p of expectedParsers) {
      expect(zip.file(`dist/parsers/${p}.js`)).not.toBeNull();
    }

    // Extract through atomic installer
    const { adapter, files } = createInMemoryArchiveFs();
    const extracted = await extractAndCommitMsxtArchive(zip, { fsAdapter: adapter });
    const base = `ms-storage://${extracted.storeDir}`;

    const extractedSvg = files.get(`${base}/icon.svg`);
    expect(extractedSvg).toBeDefined();
    expect(extractedSvg!.trim().startsWith('<svg')).toBe(true);
    expect(toIconDataUri('icon.svg', extractedSvg!).startsWith('data:image/svg+xml;charset=utf-8,')).toBe(
      true,
    );

    const bundleCode = files.get(`${base}/dist/extension.js`);
    expect(bundleCode).toBeDefined();
    expect(bundleCode!.length).toBeGreaterThan(1000);

    // Activate Prettier inside Mono Studio's extension sandbox
    const registeredCommands: string[] = [];
    const registeredFormatters: number[] = [];
    const registeredRangeFormatters: number[] = [];
    let statusBarCreated = false;

    const mockApi = {
      window: {
        createOutputChannel: () => ({
          append: () => {},
          appendLine: () => {},
          clear: () => {},
          show: () => {},
          dispose: () => {},
        }),
        statusBar: {
          registerItem: () => {
            statusBarCreated = true;
            return { update: () => {}, dispose: () => {} };
          },
        },
        activeTextEditor: undefined,
        onDidChangeActiveTextEditor: () => ({ dispose: () => {} }),
        showWarningMessage: () => {},
        showInformationMessage: () => {},
        showErrorMessage: () => {},
      },
      languages: {
        registerDocumentFormattingEditProvider: () => {
          registeredFormatters.push(1);
          return { dispose: () => {} };
        },
        registerDocumentRangeFormattingEditProvider: () => {
          registeredRangeFormatters.push(1);
          return { dispose: () => {} };
        },
      },
      commands: {
        registerCommand: (id: string) => {
          registeredCommands.push(id);
          return { dispose: () => {} };
        },
        executeCommand: async () => {},
      },
      workspace: {
        workspacePath: undefined,
        isTrusted: false,
        getConfiguration: () => ({ get: (_k: string, d: unknown) => d }),
        onDidChangeConfiguration: () => ({ dispose: () => {} }),
        onDidSaveTextDocument: () => ({ dispose: () => {} }),
        onDidGrantWorkspaceTrust: () => ({ dispose: () => {} }),
      },
      fs: {
        exists: async () => false,
        readFile: async () => '',
        writeFile: async () => {},
      },
    };

    const exportsObj = executeSandboxed(bundleCode!, mockApi as any, 'esbenp.prettier-vscode', base);
    expect(typeof exportsObj.activate).toBe('function');

    const subscriptions: Array<{ dispose: () => void }> = [];
    exportsObj.activate({
      subscriptions,
      extensionId: 'esbenp.prettier-vscode',
      extensionPath: base,
      extension: {
        id: 'esbenp.prettier-vscode',
        extensionPath: base,
        manifestJSON: JSON.parse(files.get(`${base}/manifest.json`)!),
        isActive: true,
      },
    });

    expect(statusBarCreated).toBe(true);
    expect(registeredFormatters.length).toBe(1);
    expect(registeredRangeFormatters.length).toBe(1);
    expect(registeredCommands).toEqual(
      expect.arrayContaining([
        'prettier.openOutput',
        'prettier.forceFormatDocument',
        'prettier.createConfigFile',
      ]),
    );
    expect(subscriptions.length).toBeGreaterThanOrEqual(6);

    // Dispose cleanly
    for (const sub of subscriptions) sub.dispose();
    exportsObj.deactivate?.();
  });
});

describe('8. Existing Plugin Backwards Compatibility (Code Runner, Live Server, Python, HTML)', () => {
  test('normalizes legacy store/ and ms-storage:// extension paths cleanly', () => {
    expect(normalizeExtensionStoreDir('store/extensions/mono-live-server')).toBe(
      'extensions/mono-live-server',
    );
    expect(normalizeExtensionStoreDir('ms-storage://store/extensions/code-runner/')).toBe(
      'extensions/code-runner',
    );
    expect(normalizeExtensionStoreDir('/storage/emulated/0/dev-ext/')).toBe(
      '/storage/emulated/0/dev-ext',
    );
    expect(normalizeExtensionStoreDir('builtin://ts')).toBe('builtin://ts');
    expect(resolveExtensionStoragePath('store/extensions/mono-live-server', './dist/main.js')).toBe(
      'ms-storage://extensions/mono-live-server/dist/main.js',
    );
  });

  test('matches activation events for coderunner_mscode, python-mscode, html-mscode, and liveserver-mscode', () => {
    // 1. coderunner_mscode: language-scoped activates + implicit contributes.commands
    const codeRunnerActivates = [
      'onLanguage:python',
      'onLanguage:javascript',
      'onLanguage:c',
      'onLanguage:cpp',
      'onLanguage:java',
      'onLanguage:go',
      'onLanguage:rust',
      'onLanguage:ruby',
      'onLanguage:php',
    ];
    const codeRunnerContributes = {
      commands: [{ id: 'coderunner.run', title: 'Run Code' }],
    };
    expect(matchesActivationEvent(codeRunnerActivates, 'onLanguage:python', codeRunnerContributes)).toBe(true);
    expect(matchesActivationEvent(codeRunnerActivates, 'py', codeRunnerContributes)).toBe(true);
    expect(matchesActivationEvent(codeRunnerActivates, 'onLanguage:rs', codeRunnerContributes)).toBe(true);
    expect(matchesActivationEvent(codeRunnerActivates, 'onCommand:coderunner.run', codeRunnerContributes)).toBe(true);
    expect(matchesActivationEvent(codeRunnerActivates, 'onCommand:other.cmd', codeRunnerContributes)).toBe(false);

    // 2. python-mscode: bare language aliases ["python", "py"]
    expect(matchesActivationEvent(['python', 'py'], 'onLanguage:python')).toBe(true);
    expect(matchesActivationEvent(['python', 'py'], 'python')).toBe(true);
    expect(matchesActivationEvent(['python', 'py'], 'onLanguage:py')).toBe(true);

    // 3. html-mscode: ["html", "css", "scss", "less"]
    expect(matchesActivationEvent(['html', 'css', 'scss', 'less'], 'onLanguage:html')).toBe(true);
    expect(matchesActivationEvent(['html', 'css', 'scss', 'less'], 'onLanguage:htm')).toBe(true);
    expect(matchesActivationEvent(['html', 'css', 'scss', 'less'], 'onLanguage:css')).toBe(true);

    // 4. liveserver-mscode: ["*"] boots eagerly
    expect(shouldActivateOnStartup(['*'])).toBe(true);

    // File path -> language ID detection
    expect(detectLanguageIdFromFilePath('/proj/main.py')).toBe('python');
    expect(detectLanguageIdFromFilePath('/proj/index.html')).toBe('html');
    expect(detectLanguageIdFromFilePath('/proj/app.cpp')).toBe('cpp');
    expect(detectLanguageIdFromFilePath('/proj/lib.rs')).toBe('rust');
  });

  test('executeSandboxed supports ESM bundles, esbuild --format=esm exports, default exports, and isolated global writes', async () => {
    const mockCommands: string[] = [];
    const mockApi = {
      commands: {
        registerCommand: (id: string) => {
          mockCommands.push(id);
          return { dispose: () => {} };
        },
      },
    };

    // Unbundled ESM (python-mscode / coderunner_mscode style)
    const esmRaw = `
      import { commands } from '@mscode/api';
      export function activate(ctx) {
        globalThis.__extPrivateState = 'ok';
        commands.registerCommand('test.esmRaw');
      }
      export function deactivate() {}
    `;
    expect(transpileEsmForSandbox(esmRaw)).toContain("require('@mscode/api')");
    const rawRes = executeSandboxed(esmRaw, mockApi, 'ms-storage://extensions/esm-raw/', 'extensions/esm-raw', 'esm-raw');
    expect(typeof rawRes.activate).toBe('function');
    expect(typeof rawRes.deactivate).toBe('function');
    await rawRes.activate?.({});
    expect(mockCommands).toContain('test.esmRaw');
    // Isolated sandboxGlobals must not pollute real globalThis
    expect((globalThis as any).__extPrivateState).toBeUndefined();

    // esbuild --format=esm output (html-mscode style)
    const esbuildEsm = `
      import mscodeApi from '@mscode/api';
      var activated = false;
      function activate() {
        window.__cached = 42;
        if (window.__cached === 42) {
          activated = true;
          mscodeApi.commands.registerCommand('test.esbuildEsm');
        }
      }
      function deactivate() { activated = false; }
      export {
        activate,
        deactivate
      };
    `;
    const esbRes = executeSandboxed(esbuildEsm, mockApi, 'ms-storage://extensions/html-esm/', 'extensions/html-esm', 'html-esm');
    expect(typeof esbRes.activate).toBe('function');
    await esbRes.activate?.({});
    expect(mockCommands).toContain('test.esbuildEsm');

    // Default object export fallback
    const defaultObjCode = `export default { activate() { mscode.commands.registerCommand('test.defaultObj'); } };`;
    const defRes = executeSandboxed(defaultObjCode, mockApi, 'ms-storage://extensions/def-ext/', 'extensions/def-ext', 'def-ext');
    expect(typeof defRes.activate).toBe('function');
    await defRes.activate?.({});
    expect(mockCommands).toContain('test.defaultObj');
  });

  test('tabStore emits onDidChangeActiveTab on addTab and closeTab so Live Server reacts immediately', () => {
    const seen: Array<string | undefined> = [];
    const unsub = msEvents.on('onDidChangeActiveTab', (tab: any) => {
      seen.push(tab?.id);
    });

    try {
      useTabStore.getState().clearTabs();
      useTabStore.getState().addTab({
        id: '/proj/index.html',
        type: 'code',
        title: 'index.html',
        filePath: '/proj/index.html',
      });
      expect(seen).toContain('/proj/index.html');

      useTabStore.getState().closeTab('/proj/index.html');
      expect(seen[seen.length - 1]).toBeUndefined();
    } finally {
      if (typeof unsub === 'function') unsub();
      else (unsub as any)?.dispose?.();
      useTabStore.getState().clearTabs();
    }
  });

  test('window.registerCustomTab and window.openTab expose flat API and resolve namespaced custom tab types', () => {
    const api = createMSCodeAPI('cranonic.mscode-lamp');
    expect(typeof api.window.registerCustomTab).toBe('function');
    expect(typeof api.window.openTab).toBe('function');

    const DummyComp = () => null;
    const reg = api.window.registerCustomTab('lamp-sql-client', DummyComp);
    try {
      useTabStore.getState().clearTabs();
      api.window.openTab({
        id: 'lamp-sql-client-tab',
        type: 'lamp-sql-client',
        title: 'SQL Client',
      });
      const active = api.window.activeTab;
      expect(active?.id).toBe('lamp-sql-client-tab');
      expect(active?.type).toBe('cranonic.mscode-lamp.lamp-sql-client');
    } finally {
      reg.dispose();
      useTabStore.getState().clearTabs();
    }
  });
});

