import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

const vscodeShim = path.resolve(__dirname, './src/shims/vscode.ts');
const utilShim = path.resolve(__dirname, './src/shims/util.ts');
const tsLibDir = path.resolve(__dirname, './node_modules/typescript/lib');
const optionalTsExtDir = path.resolve(__dirname, '../extensions/ts');
const optionalHtmlCssExtDir = path.resolve(__dirname, '../extensions/external/html-mscode');

const TS_STDLIB_FILES = [
  'lib.es5.d.ts',
  'lib.es2015.core.d.ts',
  'lib.es2015.collection.d.ts',
  'lib.es2015.iterable.d.ts',
  'lib.es2015.promise.d.ts',
  'lib.es2015.symbol.d.ts',
  'lib.es2016.array.include.d.ts',
  'lib.es2017.object.d.ts',
  'lib.es2018.promise.d.ts',
  'lib.es2019.array.d.ts',
  'lib.es2020.promise.d.ts',
  'lib.es2020.string.d.ts',
  'lib.es2022.array.d.ts',
  'lib.es2022.object.d.ts',
  'lib.dom.d.ts',
  'lib.dom.iterable.d.ts',
];

/**
 * Provides TypeScript stdlib .d.ts contents as plain strings via a virtual module.
 * Avoids Vite 8's dependency optimizer stripping `.d.ts?raw` imports in dev mode.
 */
function tsLspLibsPlugin(): Plugin {
  const virtualId = 'virtual:ts-lsp-libs';
  const resolvedId = '\0' + virtualId;
  return {
    name: 'ms-ts-lsp-libs',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const libs: Record<string, string> = {};
      for (const name of TS_STDLIB_FILES) {
        const full = path.join(tsLibDir, name);
        if (fs.existsSync(full)) {
          libs[name] = fs.readFileSync(full, 'utf8');
        }
      }
      return `export default ${JSON.stringify(libs)};`;
    },
  };
}

/**
 * Optionally bundles `packages/extensions/ts` and `packages/extensions/external/html-mscode`
 * as built-in extensions ONLY if present on disk. When removed or omitted before building mscode,
 * they gracefully export `null` so `vite dev`, `vite build`, and `tsc -b` succeed with zero errors.
 */
function optionalBuiltinExtensionsPlugin(): Plugin {
  const virtualId = 'virtual:optional-builtin-extensions';
  const resolvedId = '\0' + virtualId;
  return {
    name: 'ms-optional-builtin-extensions',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const lines: string[] = [];

      // 1. Optional TypeScript built-in extension
      const tsManifestPath = path.join(optionalTsExtDir, 'manifest.json');
      const tsServerConfigPath = path.join(optionalTsExtDir, 'serverConfig.js');
      if (!fs.existsSync(tsManifestPath) || !fs.existsSync(tsServerConfigPath)) {
        lines.push('export const OPTIONAL_TS_BUILTIN = null;');
      } else {
        const toTsImport = (rel: string) =>
          JSON.stringify(path.join(optionalTsExtDir, rel).replace(/\\/g, '/'));
        const hasTsFile = (rel: string) => fs.existsSync(path.join(optionalTsExtDir, rel));

        lines.push(
          `import tsManifest from ${toTsImport('manifest.json')};`,
          `import { TS_JS_LANGS, buildServerConfig as buildTsServerConfig } from ${toTsImport('serverConfig.js')};`,
          hasTsFile('settings.json')
            ? `import tsSettings from ${toTsImport('settings.json')};`
            : 'const tsSettings = {};',
          hasTsFile('snippets/typescript.json')
            ? `import tsSnippets from ${toTsImport('snippets/typescript.json')};`
            : 'const tsSnippets = {};',
          hasTsFile('snippets/javascript.json')
            ? `import jsSnippets from ${toTsImport('snippets/javascript.json')};`
            : 'const jsSnippets = {};',
          hasTsFile('README.md')
            ? `import tsReadme from ${JSON.stringify(path.join(optionalTsExtDir, 'README.md').replace(/\\/g, '/') + '?raw')};`
            : 'const tsReadme = "";',
          hasTsFile('CHANGELOG.md')
            ? `import tsChangelog from ${JSON.stringify(path.join(optionalTsExtDir, 'CHANGELOG.md').replace(/\\/g, '/') + '?raw')};`
            : 'const tsChangelog = "";',
          hasTsFile('image/icon.png')
            ? `import tsIconUrl from ${toTsImport('image/icon.png')};`
            : 'const tsIconUrl = "";',
          'export const OPTIONAL_TS_BUILTIN = { manifest: tsManifest, settings: tsSettings, tsSnippets, jsSnippets, readme: tsReadme, changelog: tsChangelog, iconUrl: tsIconUrl, TS_JS_LANGS, buildServerConfig: buildTsServerConfig };',
        );
      }

      // 2. Optional HTML & CSS / SCSS / Less extension (packages/extensions/external/html-mscode)
      const htmlManifestPath = path.join(optionalHtmlCssExtDir, 'manifest.json');
      const htmlServerConfigPath = path.join(optionalHtmlCssExtDir, 'serverConfig.js');
      if (!fs.existsSync(htmlManifestPath) || !fs.existsSync(htmlServerConfigPath)) {
        lines.push('export const OPTIONAL_HTML_CSS_BUILTIN = null;');
      } else {
        const toHtmlImport = (rel: string) =>
          JSON.stringify(path.join(optionalHtmlCssExtDir, rel).replace(/\\/g, '/'));
        const hasHtmlFile = (rel: string) => fs.existsSync(path.join(optionalHtmlCssExtDir, rel));

        lines.push(
          `import htmlManifest from ${toHtmlImport('manifest.json')};`,
          `import { WEB_LANGS, buildServerConfig as buildWebServerConfig } from ${toHtmlImport('serverConfig.js')};`,
          hasHtmlFile('config/settings.json')
            ? `import htmlSettings from ${toHtmlImport('config/settings.json')};`
            : 'const htmlSettings = {};',
          hasHtmlFile('snippets.json')
            ? `import htmlSnippets from ${toHtmlImport('snippets.json')};`
            : 'const htmlSnippets = {};',
          hasHtmlFile('css-snippets.json')
            ? `import cssSnippets from ${toHtmlImport('css-snippets.json')};`
            : 'const cssSnippets = {};',
          hasHtmlFile('README.md')
            ? `import htmlReadme from ${JSON.stringify(path.join(optionalHtmlCssExtDir, 'README.md').replace(/\\/g, '/') + '?raw')};`
            : 'const htmlReadme = "";',
          hasHtmlFile('CHANGELOG.md')
            ? `import htmlChangelog from ${JSON.stringify(path.join(optionalHtmlCssExtDir, 'CHANGELOG.md').replace(/\\/g, '/') + '?raw')};`
            : 'const htmlChangelog = "";',
          hasHtmlFile('image/icon.png')
            ? `import htmlIconUrl from ${toHtmlImport('image/icon.png')};`
            : 'const htmlIconUrl = "";',
          'export const OPTIONAL_HTML_CSS_BUILTIN = { manifest: htmlManifest, settings: htmlSettings, htmlSnippets, cssSnippets, readme: htmlReadme, changelog: htmlChangelog, iconUrl: htmlIconUrl, WEB_LANGS, buildServerConfig: buildWebServerConfig };',
        );
      }

      return lines.join('\n');
    },
  };
}

export default defineConfig({
  plugins: [react(), tsLspLibsPlugin(), optionalBuiltinExtensionsPlugin()],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      { find: '@mono/editor/preview', replacement: path.resolve(__dirname, '../mono-editor/src/preview/index.ts') },
      { find: '@mono/editor/react', replacement: path.resolve(__dirname, '../mono-editor/src/react/MonoEditor.tsx') },
      { find: '@mono/editor', replacement: path.resolve(__dirname, '../mono-editor/src/index.ts') },
      { find: 'vscode', replacement: vscodeShim },
      { find: /^util$/, replacement: utilShim },
    ],
  },
  worker: {
    format: 'es',
    plugins: () => [tsLspLibsPlugin()],
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    hmr: false,
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
