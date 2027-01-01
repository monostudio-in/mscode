import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  decodeSafDocumentPath,
  deriveFolderName,
  formatFriendlyPath,
  getDisplayBaseName,
  isGitSupportedPath,
  isSafUri,
  resolveRelativePath,
  resolveSafToPathIfAccessible,
} from '../src/features/workspace/workspacePathResolver';
import {
  buildSelectedTree,
  normalizePath,
  toRelativePath,
} from '../src/features/explorer/utils/explorerTreeCopy';
import { computeExplorerSuggestions } from '../src/features/explorer/utils/explorerInputSuggestions';

const appRoot = resolve(import.meta.dir, '..');

const TERMUX_TREE_URI =
  'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2Fmy-app';
const TERMUX_DOC_URI =
  'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2Fmy-app/document/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2Fmy-app%2Fsrc%2FApp.tsx';
const TERMUX_DOUBLE_ENCODED_URI =
  'content://com.termux.documents/tree/%252Fdata%252Fdata%252Fcom.termux%252Ffiles%252Fhome%252Fmy-app/document/%252Fdata%252Fdata%252Fcom.termux%252Ffiles%252Fhome%252Fmy-app%252Findex.html';

describe('Centralized Termux/SAF path decoding (workspacePathResolver)', () => {
  test('decodes single and double percent-encoded Termux SAF URIs for display only', () => {
    expect(isSafUri(TERMUX_TREE_URI)).toBe(true);
    expect(isSafUri('/storage/emulated/0/app')).toBe(false);

    expect(decodeSafDocumentPath(TERMUX_TREE_URI)).toBe('/data/data/com.termux/files/home/my-app');
    expect(decodeSafDocumentPath(TERMUX_DOC_URI)).toBe(
      '/data/data/com.termux/files/home/my-app/src/App.tsx',
    );
    expect(decodeSafDocumentPath(TERMUX_DOUBLE_ENCODED_URI)).toBe(
      '/data/data/com.termux/files/home/my-app/index.html',
    );

    expect(getDisplayBaseName(TERMUX_TREE_URI)).toBe('my-app');
    expect(getDisplayBaseName(TERMUX_DOC_URI)).toBe('App.tsx');
    expect(getDisplayBaseName(TERMUX_DOUBLE_ENCODED_URI)).toBe('index.html');
    expect(getDisplayBaseName('%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2Ffoo.js')).toBe('foo.js');
    expect(deriveFolderName(TERMUX_TREE_URI)).toBe('my-app');

    // I/O resolver MUST continue returning null for foreign app-private storage (keeps content://)
    expect(resolveSafToPathIfAccessible(TERMUX_TREE_URI)).toBeNull();
    expect(resolveSafToPathIfAccessible(TERMUX_DOC_URI)).toBeNull();
  });

  test('isGitSupportedPath blocks SAF content:// and foreign app-private paths', () => {
    expect(isGitSupportedPath(TERMUX_TREE_URI)).toBe(false);
    expect(isGitSupportedPath(TERMUX_DOC_URI)).toBe(false);
    expect(isGitSupportedPath('/data/data/com.termux/files/home/my-app')).toBe(false);
    expect(isGitSupportedPath('/data/user/0/com.termux/files/home/my-app')).toBe(false);
    expect(isGitSupportedPath('')).toBe(false);

    expect(isGitSupportedPath('/storage/emulated/0/Ay/React Test')).toBe(true);
    expect(isGitSupportedPath('/data/user/0/com.editor.monostudio/files/home/proj')).toBe(true);
  });

  test('formatFriendlyPath, resolveRelativePath, explorerTreeCopy, and suggestions decode Termux SAF URIs', () => {
    const wsTree =
      'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode';
    const docManifest =
      'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode/document/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode%2FPROJECT%2Fext%2Fls%2Fmanifest.json';
    const collapsedDoc = docManifest.replace('content://', 'content:/');
    const outsideDoc =
      'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FOther/document/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FOther%2Findex.js';

    // Friendly Copy Path format
    expect(formatFriendlyPath(docManifest)).toBe('home/Code/PROJECT/ext/ls/manifest.json');
    expect(formatFriendlyPath(collapsedDoc)).toBe('home/Code/PROJECT/ext/ls/manifest.json');
    expect(formatFriendlyPath('/storage/emulated/0/Code/index.js')).toBe('/storage/emulated/0/Code/index.js');

    // Relative to open workspace folder (and friendly fallback outside workspace)
    expect(resolveRelativePath(docManifest, wsTree)).toBe('PROJECT/ext/ls/manifest.json');
    expect(resolveRelativePath(collapsedDoc, wsTree)).toBe('PROJECT/ext/ls/manifest.json');
    expect(resolveRelativePath(outsideDoc, wsTree)).toBe('home/Other/index.js');
    expect(toRelativePath(docManifest, wsTree)).toBe('PROJECT/ext/ls/manifest.json');
    expect(normalizePath(docManifest)).toBe(docManifest);

    // Copy Tree root label & structure
    const tree = buildSelectedTree([docManifest], wsTree, null, {});
    expect(tree).toContain('Code/');
    expect(tree).toContain('manifest.json');
    expect(tree).not.toContain('content://');
    expect(tree).not.toContain('%2F');

    // New File/Folder suggestion palette decodes SAF entry names
    const dirUri =
      'content://com.termux.documents/tree/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode/document/%2Fdata%2Fdata%2Fcom.termux%2Ffiles%2Fhome%2FCode%2FPROJECT%2Fext%2Fls';
    const suggestions = computeExplorerSuggestions({
      query: 'h',
      kind: 'newFile',
      parentPath: dirUri,
      loadedDirEntries: {
        [dirUri]: [
          { path: `${dirUri}%2Fhelpers.js`, isDirectory: false },
          { path: `${dirUri}%2Fhooks`, isDirectory: true },
        ],
      },
    });
    expect(suggestions.some((s) => s.label === 'helpers.js')).toBe(true);
    expect(suggestions.some((s) => s.label === 'hooks/')).toBe(true);
    expect(suggestions.every((s) => !s.label.includes('%2F') && !s.label.includes('content:'))).toBe(true);
  });
});

describe('Wiring across Explorer, Breadcrumbs, Git, and Android SAF Java', () => {
  test('Explorer Insert decodes SAF names and AndroidFileSystem.copy supports content:// sources', () => {
    const actions = readFileSync(
      resolve(appRoot, 'src/features/explorer/hooks/useExplorerActions.ts'),
      'utf8',
    );
    expect(actions).toContain("getDisplayBaseName(src, 'item')");

    const fsTs = readFileSync(resolve(appRoot, 'src/platforms/android/FileSystem.ts'), 'utf8');
    expect(fsTs).toContain("if (fromPath.startsWith('content://'))");
    expect(fsTs).toContain('SafStorage.copyUriToPath');
  });

  test('FileTree and Breadcrumbs pathProvider reuse centralized workspacePathResolver helpers', () => {
    const fileTree = readFileSync(
      resolve(appRoot, 'src/features/explorer/components/FileTree/FileTree.tsx'),
      'utf8',
    );
    expect(fileTree).toContain('decodeSafDocumentPath');
    expect(fileTree).toContain('getDisplayBaseName');

    const pathProvider = readFileSync(
      resolve(appRoot, 'src/features/editor/components/BreadCrumb/pathProvider.ts'),
      'utf8',
    );
    expect(pathProvider).toContain('decodeSafDocumentPath');
    expect(pathProvider).toContain('getDisplayBaseName');
    expect(pathProvider).toContain('buildSafAncestorUri');
  });

  test('Git guards block Termux/SAF URIs from falling back to $TMPDIR and decode repo names', () => {
    const statusSlice = readFileSync(
      resolve(appRoot, 'src/features/git/store/slices/gitStatusSlice.ts'),
      'utf8',
    );
    expect(statusSlice).toContain('if (!isGitSupportedPath(workspacePath))');
    expect(statusSlice).toContain('getDisplayBaseName(activeRepoRoot, activeRepoRoot)');

    const runner = readFileSync(
      resolve(appRoot, 'src/features/git/core/modules/gitRunner.ts'),
      'utf8',
    );
    expect(runner).toContain('!isGitSupportedPath(cwd)');

    const emptyState = readFileSync(
      resolve(appRoot, 'src/features/git/components/GitEmptyState.tsx'),
      'utf8',
    );
    expect(emptyState).toContain('if (!isGitSupportedPath(workspacePath))');

    const safResolver = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/storage/SafUriResolver.java'),
      'utf8',
    );
    expect(safResolver).toContain('URLDecoder.decode');
    expect(safResolver).toContain("lastIndexOf('/')");
  });
});

describe('Android shared storage npm run dev bin shim generator', () => {
  test('generates executable shims for package bins (including scoped packages) when .bin symlinks are absent', () => {
    const javaSrc = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/NpmBinShimWriter.java'),
      'utf8',
    );
    const match = javaSrc.match(/String script =\s*([\s\S]*?);\s*File out =/);
    expect(match).not.toBeNull();

    // Extract Java string literals concatenated in `String script = ...;`
    const jsScript = Array.from(match![1]!.matchAll(/"((?:[^"\\]|\\.)*)"/g))
      .map((m) => JSON.parse(`"${m[1]}"`) as string)
      .join('');

    const root = mkdtempSync(join(tmpdir(), 'mscode-shim-test-'));
    try {
      const projectDir = join(root, 'React Test');
      const fakeTmp = join(root, 'tmp');
      const fakePrefix = join(root, 'usr');
      mkdirSync(join(projectDir, 'node_modules', 'vite', 'bin'), { recursive: true });
      mkdirSync(join(projectDir, 'node_modules', '@scope', 'tool'), { recursive: true });
      mkdirSync(fakeTmp, { recursive: true });
      mkdirSync(join(fakePrefix, 'bin'), { recursive: true });

      writeFileSync(
        join(projectDir, 'node_modules', 'vite', 'package.json'),
        JSON.stringify({ name: 'vite', bin: { vite: 'bin/vite.js' } }),
      );
      writeFileSync(
        join(projectDir, 'node_modules', 'vite', 'bin', 'vite.js'),
        '#!/usr/bin/env node\nconsole.log("VITE_OK");\n',
      );
      writeFileSync(
        join(projectDir, 'node_modules', '@scope', 'tool', 'package.json'),
        JSON.stringify({ name: '@scope/tool', bin: './cli.mjs' }),
      );
      writeFileSync(
        join(projectDir, 'node_modules', '@scope', 'tool', 'cli.mjs'),
        '#!/usr/bin/env node\nconsole.log("TOOL_OK");\n',
      );

      const scriptPath = join(root, 'mscode_npm_bins.js');
      writeFileSync(scriptPath, jsScript);

      const shimDir = execFileSync(process.execPath, [scriptPath], {
        cwd: projectDir,
        env: { ...process.env, TMPDIR: fakeTmp, PREFIX: fakePrefix, MSCODE_LINKER: '' },
        encoding: 'utf8',
      }).trim();

      expect(shimDir.startsWith(fakeTmp)).toBe(true);
      const viteShim = readFileSync(join(shimDir, 'vite'), 'utf8');
      expect(viteShim).toContain('bin/vite.js');
      expect(viteShim).toContain('#!/system/bin/sh');

      const toolShim = readFileSync(join(shimDir, 'tool'), 'utf8');
      expect(toolShim).toContain('cli.mjs');

      const nodeShim = readFileSync(join(shimDir, 'node'), 'utf8');
      expect(nodeShim).toContain('bin/node');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('shell wrappers invoke _mscode_npm_bin_dir and SharedEnvCache stamp is bumped to v24', () => {
    const wrappers = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/PrefixWrappersFragment.java'),
      'utf8',
    );
    expect(wrappers).toContain('_mscode_npm_bin_dir');
    expect(wrappers).toContain('_mscode_npm_needs_shims');
    expect(wrappers).toContain('export PATH=\\"$_npm_shim:$PATH\\"');
    expect(wrappers).toContain('export PATH=\\"$_npx_shim:$PATH\\"');

    const bashEnv = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/BashEnvWriter.java'),
      'utf8',
    );
    expect(bashEnv).toContain('_mscode_npm_bin_dir');
    expect(bashEnv).toContain('export PATH=\\"$_shim:$PATH\\"');

    const builder = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/SharedEnvBuilder.java'),
      'utf8',
    );
    expect(builder).toContain('NpmBinShimWriter.write(prefix);');

    const cache = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/SharedEnvCache.java'),
      'utf8',
    );
    expect(cache).toContain('s.append("v24|");');
  });
});

describe('Android shared storage native addon staging (NodePreloadWriter)', () => {
  function extractPreloadScript(): string {
    const javaSrc = readFileSync(
      resolve(appRoot, 'android/app/src/main/java/com/editor/monostudio/terminal/initenv/NodePreloadWriter.java'),
      'utf8',
    );
    const match = javaSrc.match(/String script =\s*([\s\S]*?);\s*try \(FileOutputStream/);
    expect(match).not.toBeNull();
    const expr = match![1]!.replace(/" \+ jsEscape\(prefixPath\) \+ "/g, '');
    return Array.from(expr.matchAll(/"((?:[^"\\]|\\.)*)"/g))
      .map((m) => JSON.parse(`"${m[1]}"`) as string)
      .join('');
  }

  test('preload script parses cleanly and stages .node addons and sibling .so files on linker namespace error', () => {
    const jsScript = extractPreloadScript();
    // Ensure valid CommonJS syntax
    expect(() => new Function('require', 'process', 'global', 'Buffer', jsScript)).not.toThrow();

    const root = mkdtempSync(join(tmpdir(), 'mscode-dlopen-test-'));
    try {
      const addonDir = join(root, 'pkg');
      const stageRoot = join(root, 'stage');
      const preloadPath = join(root, 'mscode_node_preload.cjs');
      mkdirSync(addonDir, { recursive: true });
      mkdirSync(stageRoot, { recursive: true });

      const addonFile = join(addonDir, 'rolldown-binding.android-arm64.node');
      const sibSo = join(addonDir, 'libhelper.so');
      const sibSoVer = join(addonDir, 'libextra.so.1');
      const ignoredFile = join(addonDir, 'index.js');

      writeFileSync(addonFile, Buffer.from('\x7fELF-v1-addon'));
      writeFileSync(sibSo, Buffer.from('\x7fELF-helper'));
      writeFileSync(sibSoVer, Buffer.from('\x7fELF-extra'));
      writeFileSync(ignoredFile, 'module.exports = {};\n');
      writeFileSync(preloadPath, jsScript);

      const driver = `
        const assert = require('assert');
        const fs = require('fs');
        const path = require('path');
        const calls = [];
        process.dlopen = function(mod, filename, flags) {
          calls.push({ filename, hasFlags: arguments.length >= 3, flags });
          if (filename.startsWith(${JSON.stringify(addonDir)})) {
            throw new Error('dlopen failed: library "' + filename + '" needed or dlopened by "/data/data/com.editor.monostudio/files/usr/bin/node" is not accessible for the namespace "(default)"');
          }
          if (filename.includes('unrelated-fail')) {
            throw new Error('cannot locate symbol "foo"');
          }
          return { loaded: filename, flags };
        };
        require(${JSON.stringify(preloadPath)});

        // 1. Namespace error triggers read-only staging + sibling .so copy + flags preservation
        const res1 = process.dlopen({}, ${JSON.stringify(addonFile)}, 2);
        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[0].hasFlags, true);
        assert.strictEqual(calls[0].flags, 2);
        assert.strictEqual(calls[1].hasFlags, true);
        assert.strictEqual(calls[1].flags, 2);
        const stagedPath = calls[1].filename;
        assert.ok(stagedPath.startsWith(${JSON.stringify(stageRoot)} + path.sep), 'expected staged under stageRoot');
        assert.strictEqual(fs.statSync(stagedPath).mode & 0o777, 0o555);
        assert.strictEqual(fs.readFileSync(stagedPath, 'utf8'), '\\x7fELF-v1-addon');

        const stageDir = path.dirname(stagedPath);
        assert.ok(fs.existsSync(path.join(stageDir, 'libhelper.so')));
        assert.ok(fs.existsSync(path.join(stageDir, 'libextra.so.1')));
        assert.ok(!fs.existsSync(path.join(stageDir, 'index.js')));

        // 2. Cache hit avoids replacing the staged file
        const ino1 = fs.statSync(stagedPath).ino;
        process.dlopen({}, ${JSON.stringify(addonFile)});
        assert.strictEqual(calls[calls.length - 1].hasFlags, false);
        const ino2 = fs.statSync(stagedPath).ino;
        assert.strictEqual(ino1, ino2);

        // 3. Updating source replaces read-only staged file cleanly
        fs.writeFileSync(${JSON.stringify(addonFile)}, Buffer.from('\\x7fELF-v2-updated-addon'));
        process.dlopen({}, ${JSON.stringify(addonFile)});
        assert.strictEqual(fs.readFileSync(stagedPath, 'utf8'), '\\x7fELF-v2-updated-addon');
        assert.strictEqual(fs.statSync(stagedPath).mode & 0o777, 0o555);

        // 4. Already-staged path is not double-staged
        const callsBefore = calls.length;
        process.dlopen({}, stagedPath);
        assert.strictEqual(calls.length, callsBefore + 1);
        assert.strictEqual(calls[calls.length - 1].filename, stagedPath);

        // 5. Unrelated dlopen error passes through untouched
        const unrelated = path.join(${JSON.stringify(root)}, 'unrelated-fail.node');
        fs.writeFileSync(unrelated, Buffer.from('\\x7fELF-bad'));
        assert.throws(() => process.dlopen({}, unrelated), /cannot locate symbol/);
      `;

      execFileSync(process.execPath, ['-e', driver], {
        env: { ...process.env, MSCODE_NATIVE_ADDON_DIR: stageRoot },
        encoding: 'utf8',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

