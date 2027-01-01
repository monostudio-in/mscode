import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectMsCodeApiDebugSnapshot,
  collectMsCodeApiTypeFiles,
  computeUpdatedExtensionTsConfig,
  ensureExtensionTsConfigForTerminal,
  inspectAndEnsureExtensionTsConfigForTerminal,
  isMissingMsCodeApiDiagnostic,
  type FsEntryLike,
  type MinimalFsReader,
} from '../src/features/editor/hooks/tsWorkspaceTypes.ts';
import { TsLspEngine } from '../src/features/lsp/workers/tsLspEngine.ts';
import ts from '../node_modules/typescript/lib/typescript.js';

function createMemoryFs(tree: Record<string, string>): MinimalFsReader {
  const dirs = new Set<string>(['/']);
  for (const filePath of Object.keys(tree)) {
    const parts = filePath.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur += `/${parts[i]}`;
      dirs.add(cur);
    }
  }

  return {
    async readDir(dir: string): Promise<FsEntryLike[]> {
      const clean = dir.replace(/\/+$/, '') || '/';
      if (!dirs.has(clean)) throw new Error(`ENOENT: ${clean}`);
      const prefix = clean === '/' ? '/' : `${clean}/`;
      const seen = new Map<string, FsEntryLike>();

      for (const filePath of Object.keys(tree)) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash === -1) {
          seen.set(rest, { name: rest, path: filePath, isDirectory: false });
        } else {
          const name = rest.slice(0, slash);
          seen.set(name, { name, path: `${prefix}${name}`, isDirectory: true });
        }
      }
      return Array.from(seen.values());
    },
    async readFile(filePath: string): Promise<string> {
      if (!(filePath in tree)) throw new Error(`ENOENT: ${filePath}`);
      return tree[filePath]!;
    },
  };
}

test('prefers .mscode/types and ignores .mscode/.local and non-.d.ts files', async () => {
  const mem = createMemoryFs({
    '/ext/.mscode/types/index.d.ts': "declare module 'mscode' { export * from '@mscode/api'; }",
    '/ext/.mscode/types/modules/commands/commands.d.ts': "declare module '@mscode/api' { export namespace commands {} }",
    '/ext/.mscode/types/tsconfig.json': '{}',
    '/ext/.mscode/.local/secret.d.ts': 'should not load',
    '/ext/node_modules/@monostudio/msce/shared/types/index.d.ts': 'old version fallback',
  });

  const files = await collectMsCodeApiTypeFiles(mem, '/ext');
  assert.deepEqual(
    files.map((f) => f.path).sort(),
    [
      '/ext/.mscode/types/index.d.ts',
      '/ext/.mscode/types/modules/commands/commands.d.ts',
    ],
  );
});

test('falls back to node_modules/@monostudio/msce/shared/types when .mscode/types is missing', async () => {
  const mem = createMemoryFs({
    '/ext/node_modules/@monostudio/msce/shared/types/index.d.ts': "declare module 'mscode' {}",
    '/ext/node_modules/@monostudio/msce/shared/types/core/globals.d.ts': "declare module '@mscode/api' {}",
    '/ext/node_modules/@monostudio/msce/lib/bundler.js': 'ignore me',
  });

  const files = await collectMsCodeApiTypeFiles(mem, '/ext');
  assert.deepEqual(
    files.map((f) => f.path).sort(),
    [
      '/ext/node_modules/@monostudio/msce/shared/types/core/globals.d.ts',
      '/ext/node_modules/@monostudio/msce/shared/types/index.d.ts',
    ],
  );
});

test('returns empty array when no MS Code API types exist', async () => {
  const mem = createMemoryFs({
    '/app/src/index.ts': 'console.log(1);',
  });

  const files = await collectMsCodeApiTypeFiles(mem, '/app');
  assert.deepEqual(files, []);
});

test('SDK _package.json version matches msce package.json and generator.js configures paths fallback', () => {
  const mscePkg = JSON.parse(
    fs.readFileSync(path.resolve('packages/external/mscode-sdk/msce/package.json'), 'utf8'),
  );
  const sharedPkg = JSON.parse(
    fs.readFileSync(path.resolve('packages/external/mscode-sdk/msce/shared/_package.json'), 'utf8'),
  );
  assert.equal(sharedPkg.devDependencies['@monostudio/msce'], `^${mscePkg.version}`);

  const genSrc = fs.readFileSync(
    path.resolve('packages/external/mscode-sdk/msce/lib/generator.js'),
    'utf8',
  );
  assert.equal(genSrc.includes("'.mscode/types/index.d.ts'") || genSrc.includes("'./.mscode/types/index.d.ts'"), true);
  assert.equal(genSrc.includes("'./node_modules/@monostudio/msce/shared/types/index.d.ts'"), true);
});

test('computeUpdatedExtensionTsConfig leaves healthy and extends configs untouched', () => {
  const healthyInclude = JSON.stringify({
    compilerOptions: { target: 'ES2020' },
    include: ['src/**/*', '.mscode/types/**/*.d.ts'],
  });
  assert.deepEqual(
    computeUpdatedExtensionTsConfig(healthyInclude, { hasDotMscode: true, hasNodeModulesMsce: true }),
    { content: healthyInclude, changed: false, reason: 'already-configured' },
  );

  const healthyPaths = JSON.stringify({
    compilerOptions: {
      paths: { '@mscode/api': ['./node_modules/@monostudio/msce/shared/types/index.d.ts'] },
    },
  });
  assert.deepEqual(
    computeUpdatedExtensionTsConfig(healthyPaths, { hasDotMscode: false, hasNodeModulesMsce: true }),
    { content: healthyPaths, changed: false, reason: 'already-configured' },
  );

  const withExtends = JSON.stringify({ extends: '../../tsconfig.base.json' });
  assert.deepEqual(
    computeUpdatedExtensionTsConfig(withExtends, { hasDotMscode: false, hasNodeModulesMsce: true }),
    { content: withExtends, changed: false, reason: 'uses-extends' },
  );
});

test('computeUpdatedExtensionTsConfig repairs missing tsconfig or stale .mscode/types include', () => {
  const created = computeUpdatedExtensionTsConfig(null, {
    hasDotMscode: false,
    hasNodeModulesMsce: true,
  });
  assert.ok(created);
  assert.equal(created.changed, true);
  assert.equal(created.reason, 'created-tsconfig');
  const createdJson = JSON.parse(created.content);
  assert.deepEqual(createdJson.compilerOptions.paths['@mscode/api'], [
    './node_modules/@monostudio/msce/shared/types/index.d.ts',
  ]);
  assert.deepEqual(createdJson.include, [
    'src/**/*',
    'node_modules/@monostudio/msce/shared/types/**/*.d.ts',
  ]);

  const stale = `{
    // user comment should parse cleanly
    "compilerOptions": {
      "target": "ES2022",
      "strict": true,
    },
    "include": ["src/**/*", ".mscode/types/**/*.d.ts",],
  }`;
  const patched = computeUpdatedExtensionTsConfig(stale, {
    hasDotMscode: false,
    hasNodeModulesMsce: true,
  });
  assert.ok(patched);
  assert.equal(patched.changed, true);
  assert.equal(patched.reason, 'added-mscode-api-paths');
  const patchedJson = JSON.parse(patched.content);
  assert.equal(patchedJson.compilerOptions.target, 'ES2022');
  assert.deepEqual(patchedJson.compilerOptions.paths['@mscode/api'], [
    './node_modules/@monostudio/msce/shared/types/index.d.ts',
  ]);
  assert.deepEqual(patchedJson.compilerOptions.paths.mscode, [
    './node_modules/@monostudio/msce/shared/types/index.d.ts',
  ]);
});

test('ensureExtensionTsConfigForTerminal finds extension root inside parent workspace and patches tsconfig', async () => {
  const tree: Record<string, string> = {
    '/projects/extensions/ms_ext_2/manifest.json': '{"id":"demo","name":"Demo","version":"0.1.0"}',
    '/projects/extensions/ms_ext_2/src/main.ts': "import { commands } from '@mscode/api';",
    '/projects/extensions/ms_ext_2/node_modules/@monostudio/msce/shared/types/index.d.ts': "declare module 'mscode' {}",
  };
  const written: Record<string, string> = {};
  const memRW = {
    ...createMemoryFs(tree),
    async writeFile(filePath: string, content: string): Promise<void> {
      written[filePath] = content;
      tree[filePath] = content;
    },
  };

  const res = await ensureExtensionTsConfigForTerminal(
    memRW,
    '/projects/extensions/ms_ext_2/src/main.ts',
    '/projects/extensions',
  );
  assert.deepEqual(res, {
    extRoot: '/projects/extensions/ms_ext_2',
    tsconfigPath: '/projects/extensions/ms_ext_2/tsconfig.json',
    reason: 'created-tsconfig',
  });
  assert.ok(written['/projects/extensions/ms_ext_2/tsconfig.json']);

  // Second run is a no-op (idempotent)
  const second = await ensureExtensionTsConfigForTerminal(
    memRW,
    '/projects/extensions/ms_ext_2/src/main.ts',
    '/projects/extensions',
  );
  assert.equal(second, null);

  // Regular non-extension projects are untouched
  const regular = await ensureExtensionTsConfigForTerminal(
    memRW,
    '/projects/web-app/src/index.ts',
    '/projects',
  );
  assert.equal(regular, null);
});

test('isMissingMsCodeApiDiagnostic detects TS2307 for @mscode/api and mscode only', () => {
  assert.equal(
    isMissingMsCodeApiDiagnostic({
      code: 2307,
      message: "Cannot find module '@mscode/api' or its corresponding type declarations.",
    }),
    true,
  );
  assert.equal(
    isMissingMsCodeApiDiagnostic({
      code: { value: '2307' },
      message: 'Cannot find module "mscode" or its corresponding type declarations.',
    }),
    true,
  );
  assert.equal(
    isMissingMsCodeApiDiagnostic({
      code: 2307,
      message: "Cannot find module 'lodash' or its corresponding type declarations.",
    }),
    false,
  );
  assert.equal(
    isMissingMsCodeApiDiagnostic({
      code: 2304,
      message: "Cannot find module '@mscode/api'.",
    }),
    false,
  );
});

test('forcePaths and files[] trigger explicit @mscode/api paths patching', () => {
  const includeOnly = JSON.stringify({
    compilerOptions: { target: 'ES2020' },
    include: ['src/**/*', '.mscode/types/**/*.d.ts'],
  });
  const forced = computeUpdatedExtensionTsConfig(
    includeOnly,
    { hasDotMscode: true, hasNodeModulesMsce: true },
    { forcePaths: true },
  );
  assert.ok(forced);
  assert.equal(forced.changed, true);
  assert.equal(forced.reason, 'added-mscode-api-paths');
  const forcedJson = JSON.parse(forced.content);
  assert.deepEqual(forcedJson.compilerOptions.paths['@mscode/api'], [
    './.mscode/types/index.d.ts',
    './node_modules/@monostudio/msce/shared/types/index.d.ts',
  ]);

  const withFilesField = JSON.stringify({
    compilerOptions: { target: 'ES2020' },
    files: ['src/main.ts'],
    include: ['src/**/*', '.mscode/types/**/*.d.ts'],
  });
  const patchedFiles = computeUpdatedExtensionTsConfig(withFilesField, {
    hasDotMscode: true,
    hasNodeModulesMsce: false,
  });
  assert.ok(patchedFiles);
  assert.equal(patchedFiles.changed, true);
  assert.equal(patchedFiles.reason, 'added-mscode-api-paths');
});

test('inspectAndEnsureExtensionTsConfigForTerminal handles Android /storage/emulated/0 vs /sdcard boundary and post-npm-install arrival', async () => {
  const tree: Record<string, string> = {
    '/storage/emulated/0/Code/ms_ext_3/manifest.json': '{"id":"ext3","name":"Ext3","version":"0.1.0"}',
    '/storage/emulated/0/Code/ms_ext_3/src/main.ts': "import { commands } from '@mscode/api';",
  };
  const memRW = {
    ...createMemoryFs(tree),
    async writeFile(filePath: string, content: string): Promise<void> {
      tree[filePath] = content;
    },
  };

  // Before npm install: types missing
  const before = await inspectAndEnsureExtensionTsConfigForTerminal(
    memRW,
    '/storage/emulated/0/Code/ms_ext_3/src/main.ts',
    '/sdcard/Code',
  );
  assert.equal(before.status, 'missing-types');

  // User runs npm i @monostudio/msce@2.0.8
  tree['/storage/emulated/0/Code/ms_ext_3/node_modules/@monostudio/msce/shared/types/index.d.ts'] =
    "declare module 'mscode' {}";

  // After npm install: creates tsconfig using real /storage/emulated/0 path even with /sdcard rootDir
  const after = await inspectAndEnsureExtensionTsConfigForTerminal(
    memRW,
    '/storage/emulated/0/Code/ms_ext_3/src/main.ts',
    '/sdcard/Code',
    { forcePaths: true },
  );
  assert.equal(after.status, 'created-tsconfig');
  assert.equal(after.tsconfigPath, '/storage/emulated/0/Code/ms_ext_3/tsconfig.json');
  assert.ok(tree['/storage/emulated/0/Code/ms_ext_3/tsconfig.json']);

  // Subsequent inspection sees healthy config
  const again = await inspectAndEnsureExtensionTsConfigForTerminal(
    memRW,
    '/storage/emulated/0/Code/ms_ext_3/src/main.ts',
    '/sdcard/Code',
    { forcePaths: true },
  );
  assert.equal(again.status, 'already-configured');
  assert.equal(again.extRoot, '/storage/emulated/0/Code/ms_ext_3');
});

test('computeUpdatedExtensionTsConfig rebases @mscode/api paths when baseUrl points to ./src', () => {
  const withSrcBaseUrl = JSON.stringify({
    compilerOptions: {
      target: 'ES2020',
      baseUrl: './src',
      paths: { '@mscode/api': ['./.mscode/types/index.d.ts'] },
    },
    include: ['src/**/*'],
  });
  const fixed = computeUpdatedExtensionTsConfig(withSrcBaseUrl, {
    hasDotMscode: true,
    hasNodeModulesMsce: true,
  });
  assert.ok(fixed);
  assert.equal(fixed.changed, true);
  assert.equal(fixed.reason, 'added-mscode-api-paths');
  const parsed = JSON.parse(fixed.content);
  assert.deepEqual(parsed.compilerOptions.paths['@mscode/api'], [
    '../.mscode/types/index.d.ts',
    '../node_modules/@monostudio/msce/shared/types/index.d.ts',
  ]);

  const second = computeUpdatedExtensionTsConfig(fixed.content, {
    hasDotMscode: true,
    hasNodeModulesMsce: true,
  });
  assert.deepEqual(second, {
    content: fixed.content,
    changed: false,
    reason: 'already-configured',
  });
});

test('collectMsCodeApiDebugSnapshot reports tsconfig and type integrity without throwing', async () => {
  const mem = createMemoryFs({
    '/ext/tsconfig.json': '{ // comment\n "compilerOptions": { "paths": { "@mscode/api": ["./.mscode/types/index.d.ts"] } } }',
    '/ext/.mscode/types/index.d.ts': '/// <reference path="./core/globals.d.ts" />\n',
    '/ext/.mscode/types/core/globals.d.ts': "declare module '@mscode/api' {}",
    '/ext/.mscode/types/modules/commands/commands.d.ts': "declare module '@mscode/api' {}",
  });
  const snap = await collectMsCodeApiDebugSnapshot(mem, '/ext', '/ext/tsconfig.json');
  assert.equal(snap.hasDotMscodeGlobals, true);
  assert.equal(snap.hasDotMscodeCommands, true);
  assert.equal(snap.dotMscodeDirCount, 3);
  assert.equal(snap.nmMsceIndexBytes, -1);
  assert.equal(snap.nmMsceHasGlobals, false);
  assert.ok(snap.tsconfig?.includes('@mscode/api'));
  assert.ok(snap.dotMscodeIndexHead.includes('globals.d.ts'));
});

test('TsLspEngine resolves @mscode/api and ../manifest.json even when rootUri falls back to src/', () => {
  const published = new Map<string, Array<{ code?: number; message?: string }>>();
  const engine = new TsLspEngine({
    ts,
    send: (msg: any) => {
      if (msg?.method === 'textDocument/publishDiagnostics' && msg?.params?.uri) {
        published.set(msg.params.uri, msg.params.diagnostics ?? []);
      }
    },
  });

  const extRoot = '/data/user/0/com.editor.monostudio/files/projects/tools/ms_ext_4';
  const mainUri = `file://${extRoot}/src/main.ts`;

  engine.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { rootUri: `file://${extRoot}/src` },
  });

  engine.handleMessage({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: {
      textDocument: {
        uri: mainUri,
        languageId: 'typescript',
        version: 1,
        text: [
          "import { commands } from '@mscode/api';",
          "import manifest from '../manifest.json';",
          'export const id: string = manifest.id;',
          'export const cmd = commands;',
        ].join('\n'),
      },
    },
  });

  // Confirm errors occur before workspace sync
  const before = published.get(mainUri) ?? [];
  assert.equal(before.some((d) => d.code === 2307), true);

  // Sync ancestor configs + .mscode/types (matching updated collectWorkspaceTsFiles)
  engine.handleMessage({
    jsonrpc: '2.0',
    method: 'mscode/syncFiles',
    params: {
      files: [
        {
          uri: `file://${extRoot}/manifest.json`,
          text: JSON.stringify({ id: 'ms-ext-4', name: 'Ext 4', version: '0.1.0' }),
        },
        {
          uri: `file://${extRoot}/tsconfig.json`,
          text: JSON.stringify({
            compilerOptions: {
              target: 'ES2020',
              module: 'ESNext',
              moduleResolution: 'bundler',
              resolveJsonModule: true,
              noEmit: true,
              paths: {
                '@mscode/api': ['./.mscode/types/index.d.ts'],
              },
            },
            include: ['src/**/*', '.mscode/types/**/*.d.ts'],
          }),
        },
        {
          uri: `file://${extRoot}/.mscode/types/index.d.ts`,
          text: "/// <reference path=\"./core/globals.d.ts\" />\ndeclare module 'mscode' { export * from '@mscode/api'; }",
        },
        {
          uri: `file://${extRoot}/.mscode/types/core/globals.d.ts`,
          text: "declare module '@mscode/api' { export namespace commands { function registerCommand(id: string, cb: () => void): void; } }",
        },
      ],
    },
  });

  const after = published.get(mainUri) ?? [];
  const missingModuleErrors = after.filter((d) => d.code === 2307);
  assert.deepEqual(missingModuleErrors, []);
});

