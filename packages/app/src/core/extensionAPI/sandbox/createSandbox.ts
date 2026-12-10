// src/core/extensionAPI/sandbox/createSandbox.ts
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';
import { fs } from '@/core/fileSystem';
import {
  base64ToUint8Array,
  getMimeTypeForPath,
  isBinaryFilePath,
} from '@/core/fileSystem/assetEncoding';
import { resolveExtensionStoragePath } from '@/features/extensions/services/extensionLoader';

export interface SandboxResult {
  activate:   ((context?: any) => void | Promise<void>) | undefined;
  deactivate: (() => void | Promise<void>) | undefined;
}

// 1. REACT ESM INTEROP
const getInterop = (mod: any) => {
  if (!mod) return {};
  const interop: any = { ...mod, __esModule: true };
  interop.default = mod.default || mod;
  if (mod.createElement || interop.default.createElement) {
    interop.createElement = mod.createElement || interop.default.createElement;
  }
  return interop;
};

const ALLOWED_MODULES: Record<string, unknown> = {
  'react': getInterop(React),
  'react-dom': getInterop(ReactDOM),
  'react-dom/client': getInterop(ReactDOMClient),
  'react/jsx-runtime': getInterop(ReactJsxRuntime),
  'react/jsx-dev-runtime': getInterop(ReactJsxDevRuntime),
};

const createApiModuleInterop = (mscodeAPI: any) => {
  if (!mscodeAPI || typeof mscodeAPI !== 'object') return mscodeAPI;
  return new Proxy(mscodeAPI, {
    get(target, prop, receiver) {
      if (prop === '__esModule') return true;
      if (prop === 'default' || prop === 'mscode') return target;
      return Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      if (prop === '__esModule' || prop === 'default' || prop === 'mscode') return true;
      return Reflect.has(target, prop);
    },
    getOwnPropertyDescriptor(target, prop) {
      if (prop === '__esModule') {
        return { configurable: true, enumerable: false, value: true, writable: false };
      }
      if (prop === 'default' || prop === 'mscode') {
        return { configurable: true, enumerable: true, value: target, writable: false };
      }
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
  });
};

const createSafeRequire = (mscodeAPI: any, extId: string) => {
  const apiModule = createApiModuleInterop(mscodeAPI);
  return (mod: string): unknown => {
    if (mod === '@mscode/api' || mod === 'mscode') return apiModule;
    if (mod === '@mscode/ui') return mscodeAPI.ui;
    if (ALLOWED_MODULES[mod]) return ALLOWED_MODULES[mod];

    console.error(`[Sandbox] 🚨 BLOCKED module requirement: '${mod}' in [${extId}]`);
    throw new Error(`[Sandbox] require('${mod}') is not permitted.`);
  };
};

function resolveExtensionAssetPath(storeDir: string, relativePath: string): string {
  return resolveExtensionStoragePath(storeDir, relativePath);
}

const TOP_LEVEL_ESM_DETECT_RE =
  /^[ \t]*(?:import\s+(?:[\s\S]*?from\s+)?['"][^'"]+['"]|export\s+(?:default\b|async\s+function\b|function\b|class\b|const\b|let\b|var\b|\{|\*))/m;

function formatImportBindings(rawSpecifiers: string): string {
  return rawSpecifiers
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const aliasMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part);
      return aliasMatch ? `${aliasMatch[1]}: ${aliasMatch[2]}` : part;
    })
    .join(', ');
}

function formatExportAssignments(rawSpecifiers: string, sourceExpr?: string): string {
  return rawSpecifiers
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const aliasMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part);
      const local = aliasMatch ? aliasMatch[1] : part;
      const exported = aliasMatch ? aliasMatch[2] : part;
      const rhs = sourceExpr ? `${sourceExpr}.${local}` : local;
      return `exports.${exported} = ${rhs};`;
    })
    .join(' ');
}

/**
 * Lightweight ESM-to-CJS adapter for extension bundles built with `--format=esm`
 * or unbundled ESM entrypoints (`import ... from '@mscode/api'; export function activate...`).
 * Leaves CommonJS bundles completely untouched.
 */
export function transpileEsmForSandbox(code: string): string {
  if (!code || (!TOP_LEVEL_ESM_DETECT_RE.test(code) && !/\bimport\.meta\b/.test(code))) {
    return code;
  }

  let transformed = code;
  let importCounter = 0;
  const deferredExports: string[] = [];

  // Guard import.meta inside new Function()
  transformed = transformed.replace(/\bimport\.meta\.url\b/g, '(__filename)');
  transformed = transformed.replace(/\bimport\.meta\b/g, '({ url: __filename })');

  // import * as ns from 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, ns, mod) => `const ${ns} = require(${mod});`,
  );

  // import def, * as ns from 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s+([A-Za-z_$][\w$]*)\s*,\s*\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, def, ns, mod) =>
      `const ${ns} = require(${mod}); const ${def} = (${ns} && ${ns}.__esModule && 'default' in ${ns}) ? ${ns}.default : ${ns};`,
  );

  // import def, { a, b as c } from 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*?)\}\s*from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, def, specs, mod) => {
      const tmp = `__ms_imp_${importCounter++}`;
      const bindings = formatImportBindings(specs);
      return `const ${tmp} = require(${mod}); const ${def} = (${tmp} && ${tmp}.__esModule && 'default' in ${tmp}) ? ${tmp}.default : ${tmp}; const { ${bindings} } = ${tmp};`;
    },
  );

  // import { a, b as c } from 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s*\{([\s\S]*?)\}\s*from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, specs, mod) => {
      const bindings = formatImportBindings(specs);
      return `const { ${bindings} } = require(${mod});`;
    },
  );

  // import def from 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, def, mod) => {
      const tmp = `__ms_imp_${importCounter++}`;
      return `const ${tmp} = require(${mod}); const ${def} = (${tmp} && ${tmp}.__esModule && 'default' in ${tmp}) ? ${tmp}.default : ${tmp};`;
    },
  );

  // import 'mod';
  transformed = transformed.replace(
    /^[ \t]*import\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, mod) => `require(${mod});`,
  );

  // export * from 'mod';
  transformed = transformed.replace(
    /^[ \t]*export\s+\*\s+from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, mod) => `Object.assign(exports, require(${mod}));`,
  );

  // export { a, b as c } from 'mod';
  transformed = transformed.replace(
    /^[ \t]*export\s*\{([\s\S]*?)\}\s*from\s+(['"][^'"]+['"])\s*;?/gm,
    (_m, specs, mod) => {
      const tmp = `__ms_re_${importCounter++}`;
      return `const ${tmp} = require(${mod}); ${formatExportAssignments(specs, tmp)}`;
    },
  );

  // export { a, b as c };
  transformed = transformed.replace(
    /^[ \t]*export\s*\{([\s\S]*?)\}\s*;?/gm,
    (_m, specs) => formatExportAssignments(specs),
  );

  // export default ...
  transformed = transformed.replace(
    /^[ \t]*export\s+default\s+/gm,
    'exports.default = ',
  );

  // export async function name(
  transformed = transformed.replace(
    /^[ \t]*export\s+async\s+function\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, name) => {
      deferredExports.push(`exports.${name} = ${name};`);
      return `async function ${name}`;
    },
  );

  // export function name(
  transformed = transformed.replace(
    /^[ \t]*export\s+function\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, name) => {
      deferredExports.push(`exports.${name} = ${name};`);
      return `function ${name}`;
    },
  );

  // export class name
  transformed = transformed.replace(
    /^[ \t]*export\s+class\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, name) => {
      deferredExports.push(`exports.${name} = ${name};`);
      return `class ${name}`;
    },
  );

  // export const/let/var name = ...
  transformed = transformed.replace(
    /^[ \t]*export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, decl, name) => {
      deferredExports.push(`exports.${name} = ${name};`);
      return `${decl} ${name}`;
    },
  );

  if (deferredExports.length > 0) {
    transformed = `${transformed}\n${deferredExports.join('\n')}`;
  }

  return transformed;
}

export const createSafeFetch = (baseUrl: string, storeDir: string) => {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let requestUrl = typeof input === 'string' ? input : input.toString();

    // Handle relative paths (e.g. './dist/parsers/babel.js' or 'assets/logo.svg')
    if (requestUrl.startsWith('./')) {
      requestUrl = `${normalizedBase}${requestUrl.slice(2)}`;
    } else if (
      !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(requestUrl) &&
      !requestUrl.startsWith('/')
    ) {
      requestUrl = `${normalizedBase}${requestUrl}`;
    }

    if (requestUrl.startsWith(normalizedBase)) {
      const cleanFileName = requestUrl.slice(normalizedBase.length).replace(/^\/+/, '');
      if (!cleanFileName || cleanFileName.includes('..')) {
        return new Response('Forbidden', { status: 403 });
      }
      const targetPath = resolveExtensionAssetPath(storeDir, cleanFileName);
      try {
        const fileContent = await fs.readFile(targetPath);
        const binary = isBinaryFilePath(cleanFileName);
        const body = binary ? base64ToUint8Array(fileContent) : fileContent;
        const contentType = getMimeTypeForPath(cleanFileName);

        return new Response(body as any, {
          status: 200,
          headers: { 'Content-Type': contentType },
        });
      } catch {
        return new Response('Not Found', { status: 404 });
      }
    }

    return fetch(requestUrl, init);
  };
};

const createScopedConsole = (extId: string) => ({
  ...console,
  log: (...args: any[]) => console.log(`[Ext:${extId}]`, ...args),
  warn: (...args: any[]) => console.warn(`[Ext:${extId}]`, ...args),
  error: (...args: any[]) => console.error(`[Ext:${extId}]`, ...args),
  info: (...args: any[]) => console.info(`[Ext:${extId}]`, ...args),
});

export function getSandboxDomId(extId: string): string {
  return `ms-sandbox-${extId}`;
}

/**
 * Removes the off-screen sandbox DOM container created for an extension during deactivation.
 */
export function cleanupSandboxDOM(extId: string): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(getSandboxDomId(extId));
  if (el && typeof el.remove === 'function') {
    el.remove();
  }
}

const BLOCKED_WINDOW_WRITES = new Set<PropertyKey>([
  'document',
  'location',
  'top',
  'parent',
  'frames',
  'self',
  'window',
  'globalThis',
  'opener',
]);

const createProtectedDOM = (extId: string) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    const sandboxGlobals = new Map<PropertyKey, unknown>();
    const fallbackWindow: Record<PropertyKey, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (
            prop === 'top' ||
            prop === 'parent' ||
            prop === 'frames' ||
            prop === 'self' ||
            prop === 'window' ||
            prop === 'globalThis'
          ) {
            return fallbackWindow;
          }
          if (sandboxGlobals.has(prop)) return sandboxGlobals.get(prop);
          return (globalThis as any)[prop];
        },
        set(_target, prop, value) {
          if (BLOCKED_WINDOW_WRITES.has(prop)) return true;
          sandboxGlobals.set(prop, value);
          return true;
        },
        has(_target, prop) {
          return sandboxGlobals.has(prop) || prop in globalThis;
        },
        deleteProperty(_target, prop) {
          return sandboxGlobals.delete(prop);
        },
      },
    );
    return { mockWindow: fallbackWindow, mockDocument: {} };
  }

  const sandboxId = getSandboxDomId(extId);
  let fakeBody = document.getElementById(sandboxId);
  if (!fakeBody && typeof document.createElement === 'function' && document.body?.appendChild) {
    fakeBody = document.createElement('div');
    fakeBody.id = sandboxId;

    // Hide off-screen rather than display:none so SVG getBBox() measurements stay accurate
    fakeBody.style.position = 'absolute';
    fakeBody.style.top = '-9999px';
    fakeBody.style.visibility = 'hidden';

    document.body.appendChild(fakeBody);
  }

  const mockDocument = new Proxy(document, {
    get(target, prop) {
      if (prop === 'body' || prop === 'documentElement') return fakeBody;
      if (prop === 'head') return document.head;

      if (prop === 'getElementById') {
        return (id: string) =>
          fakeBody?.querySelector?.(`[id="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id}"]`) ||
          document.getElementById(id);
      }
      if (prop === 'querySelector') {
        return (sel: string) => {
          try {
            return fakeBody?.querySelector?.(sel) || document.querySelector?.(sel);
          } catch {
            return null;
          }
        };
      }
      if (prop === 'querySelectorAll') {
        return (sel: string) => {
          try {
            return fakeBody?.querySelectorAll?.(sel) || document.querySelectorAll?.(sel) || [];
          } catch {
            return [];
          }
        };
      }

      if (prop === 'cookie') return '';

      const value = (target as any)[prop];
      if (typeof value === 'function') return value.bind(target);
      return value;
    },
    set() {
      return true;
    },
  });

  const sandboxGlobals = new Map<PropertyKey, unknown>();

  const mockWindow = new Proxy(window, {
    get(target, prop) {
      if (prop === 'document') return mockDocument;
      if (
        prop === 'top' ||
        prop === 'parent' ||
        prop === 'frames' ||
        prop === 'self' ||
        prop === 'window' ||
        prop === 'globalThis'
      ) {
        return mockWindow;
      }
      if (prop === 'location') return { href: 'http://localhost', origin: 'http://localhost' };
      if (sandboxGlobals.has(prop)) return sandboxGlobals.get(prop);

      const value = (target as any)[prop];
      if (typeof value === 'function') {
        if (/^[A-Z]/.test(String(prop))) return value;
        return value.bind(target);
      }
      return value;
    },
    set(_target, prop, value) {
      if (BLOCKED_WINDOW_WRITES.has(prop)) return true;
      sandboxGlobals.set(prop, value);
      return true;
    },
    has(target, prop) {
      return sandboxGlobals.has(prop) || prop in target;
    },
    deleteProperty(_target, prop) {
      return sandboxGlobals.delete(prop);
    },
  });

  return { mockWindow, mockDocument };
};

export function executeSandboxed(
  code: string,
  mscodeAPI: unknown,
  baseUrl: string,
  storeDir: string,
  extId: string = 'Extension',
): SandboxResult {
  const moduleObj = { exports: {} as Record<string, unknown> };
  const mockProcess = { env: { NODE_ENV: 'production' }, cwd: () => '/', platform: 'browser' };

  const { mockWindow, mockDocument } = createProtectedDOM(extId);

  const SHADOW_MOCKS: Record<string, any> = {
    'document': mockDocument,
    'window': mockWindow,
    'globalThis': mockWindow,
    'self': mockWindow,
    'top': mockWindow,
    'parent': mockWindow,
    'frames': mockWindow,
    'opener': null,
    'XMLHttpRequest': typeof XMLHttpRequest !== 'undefined' ? XMLHttpRequest : function () {},
    'localStorage': (mockWindow as any).localStorage,
    'sessionStorage': (mockWindow as any).sessionStorage,
  };

  const SHADOWED_KEYS = Object.keys(SHADOW_MOCKS);
  const SHADOWED_VALUES = Object.values(SHADOW_MOCKS);
  const executableCode = transpileEsmForSandbox(code);

  try {
    const outerWrapper = new Function(
      'mscode',
      `return function(require, module, exports, fetch, console, __dirname, __filename, process, ${SHADOWED_KEYS.join(', ')}) {\n"use strict";\n${executableCode}\nreturn module.exports;\n};`,
    );
    const wrapper = outerWrapper(mscodeAPI);

    const exported = wrapper(
      createSafeRequire(mscodeAPI, extId),
      moduleObj,
      moduleObj.exports,
      createSafeFetch(baseUrl, storeDir),
      createScopedConsole(extId),
      storeDir,
      `${storeDir}/extension.js`,
      mockProcess,
      ...SHADOWED_VALUES,
    ) as Record<string, unknown>;

    const rawExported = (exported && typeof exported === 'object' ? exported : {}) as Record<string, unknown>;
    const defaultObj =
      rawExported.default && typeof rawExported.default === 'object'
        ? (rawExported.default as Record<string, unknown>)
        : undefined;

    const activateFn =
      typeof rawExported.activate === 'function'
        ? rawExported.activate
        : typeof defaultObj?.activate === 'function'
          ? defaultObj.activate
          : typeof rawExported.default === 'function'
            ? rawExported.default
            : undefined;

    const deactivateFn =
      typeof rawExported.deactivate === 'function'
        ? rawExported.deactivate
        : typeof defaultObj?.deactivate === 'function'
          ? defaultObj.deactivate
          : undefined;

    return {
      activate:   activateFn as SandboxResult['activate'],
      deactivate: deactivateFn as SandboxResult['deactivate'],
    };
  } catch (err: any) {
    console.error(`\n[Sandbox:Fatal] 🔴 Error evaluating extension bundle for [${extId}]:`);
    console.error(err.stack || err);
    console.error(`------------------------------------------------------\n`);
    return { activate: undefined, deactivate: undefined };
  }
}