// packages/app/src/features/templates/bundledTemplates.ts
// Bundled offline Starter Templates (`html` and `vanilla-js` ONLY) + remote catalog fetch/cache helper.

import type { TemplateCatalogPayload, TemplateDefinition } from './types';
import { normalizeRemoteCatalog } from './templateHelpers';

export const DEFAULT_REMOTE_TEMPLATES_URL =
  'https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/catalog/templates.json';

const CATALOG_CACHE_STORAGE_KEY = 'ms-template-remote-catalog-v1';

export const BUNDLED_TEMPLATES: TemplateDefinition[] = [
  {
    id: 'html',
    category: 'web',
    order: 1,
    isBundled: true,
    title: { en: 'HTML / CSS / JS' },
    description: { en: 'Clean starter website with responsive styles and interactive JavaScript.' },
    tags: ['html', 'css', 'js', 'web', 'frontend', 'starter', 'offline'],
    thumbnail: {
      gradient: ['#e44d26', '#f16529'],
      glyph: '</>',
      accent: '#ffffff',
    },
    runtimes: {
      recommended: 'alpine',
      supported: ['alpine', 'native'],
    },
    runtimePackages: {
      alpine: [],
      native: [],
    },
    extensions: [
      {
        publisher: 'sou6900',
        id: 'language-support.html',
        name: 'HTML Support',
        detail: 'Syntax highlighting, snippets, and tag completion for HTML.',
      },
      {
        publisher: 'sou6900',
        id: 'liveserver',
        name: 'Live Server',
        detail: 'Instant local preview with live reload in Mono Browser.',
      },
    ],
    files: {
      source: 'bundled',
      bundledFiles: [
        {
          path: 'index.html',
          content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>My Website</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="card">
    <span class="badge">Starter Template</span>
    <h1>Hello, Web!</h1>
    <p>Edit <code>index.html</code>, <code>style.css</code>, or <code>script.js</code> to build your site.</p>
    <button id="counterBtn" type="button">Clicks: 0</button>
  </main>
  <script src="script.js"></script>
</body>
</html>
`,
        },
        {
          path: 'style.css',
          content: `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  font-family: system-ui, -apple-system, sans-serif;
  background: #0f172a;
  color: #e2e8f0;
}

.card {
  width: 100%;
  max-width: 420px;
  padding: 28px;
  border-radius: 16px;
  background: #1e293b;
  border: 1px solid rgba(148, 163, 184, 0.25);
  text-align: center;
}

.badge {
  display: inline-block;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: #38bdf8;
  margin-bottom: 10px;
}

h1 {
  margin: 0 0 10px;
  font-size: 28px;
}

p {
  margin: 0 0 22px;
  color: #94a3b8;
  line-height: 1.5;
}

code {
  background: rgba(15, 23, 42, 0.6);
  padding: 2px 6px;
  border-radius: 4px;
  color: #f8fafc;
}

button {
  appearance: none;
  border: none;
  border-radius: 10px;
  padding: 12px 22px;
  font-size: 15px;
  font-weight: 600;
  color: #0f172a;
  background: #38bdf8;
  cursor: pointer;
}
`,
        },
        {
          path: 'script.js',
          content: `const btn = document.getElementById('counterBtn');
let count = 0;

if (btn) {
  btn.addEventListener('click', () => {
    count += 1;
    btn.textContent = \`Clicks: \${count}\`;
  });
}
`,
        },
      ],
    },
    mainFile: 'index.html',
    namePrefix: 'html',
    post: {
      run: { kind: 'liveserver', value: 'index.html' },
    },
    estimate: {
      sizeMB: 0.1,
      minutes: 1,
      needsNetwork: false,
    },
  },
  {
    id: 'vanilla-js',
    category: 'scripting',
    order: 2,
    isBundled: true,
    title: { en: 'Vanilla JavaScript' },
    description: { en: 'Lightweight JavaScript project ready to run with Node.js or Code Runner.' },
    tags: ['javascript', 'js', 'node', 'scripting', 'starter', 'offline'],
    thumbnail: {
      gradient: ['#d97706', '#facc15'],
      glyph: 'JS',
      accent: '#18181b',
    },
    runtimes: {
      recommended: 'alpine',
      supported: ['alpine', 'native'],
    },
    runtimePackages: {
      alpine: ['nodejs'],
      native: ['nodejs'],
    },
    extensions: [
      {
        publisher: 'sou6900',
        id: 'code-runner',
        name: 'Code Runner',
        detail: 'Run JavaScript files right from the editor toolbar.',
      },
      {
        publisher: 'sou6900',
        id: 'language-support.typescript',
        name: 'JavaScript / TypeScript',
        detail: 'Rich IntelliSense, syntax, and diagnostics for JS & TS.',
      },
    ],
    files: {
      source: 'bundled',
      bundledFiles: [
        {
          path: 'main.js',
          content: `// Welcome to your Vanilla JavaScript project!

function greet(name) {
  return \`Hello, \${name}! Welcome to Mono Studio.\`;
}

const items = ['HTML', 'CSS', 'JavaScript'];
console.log(greet('Developer'));
console.log('Stack:', items.join(' • '));
`,
        },
        {
          path: 'package.json',
          content: `{
  "name": "vanilla-js-starter",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node main.js"
  }
}
`,
        },
        {
          path: 'README.md',
          content: `# Vanilla JavaScript Starter

Run this project in the terminal:

\`\`\`bash
node main.js
\`\`\`
`,
        },
      ],
    },
    mainFile: 'main.js',
    namePrefix: 'js',
    post: {
      run: { kind: 'command', value: 'node main.js' },
    },
    estimate: {
      sizeMB: 0.1,
      minutes: 1,
      needsNetwork: false,
    },
  },
];

interface CachedCatalogRecord {
  url: string;
  etag?: string;
  fetchedAt: number;
  payload: TemplateCatalogPayload;
}

export function readCachedRemoteCatalog(): TemplateCatalogPayload | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CATALOG_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCatalogRecord;
    return normalizeRemoteCatalog(parsed?.payload);
  } catch {
    return null;
  }
}

export function writeCachedRemoteCatalog(
  url: string,
  payload: TemplateCatalogPayload,
  etag?: string,
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const record: CachedCatalogRecord = {
      url,
      etag,
      fetchedAt: Date.now(),
      payload,
    };
    localStorage.setItem(CATALOG_CACHE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    /* ignore quota errors */
  }
}

export async function fetchRemoteTemplateCatalog(
  url: string = DEFAULT_REMOTE_TEMPLATES_URL,
  signal?: AbortSignal,
): Promise<{ catalog: TemplateCatalogPayload | null; fromCache: boolean; error?: string }> {
  const cached = readCachedRemoteCatalog();
  const targetUrl = String(url || '').trim() || DEFAULT_REMOTE_TEMPLATES_URL;

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        catalog: cached,
        fromCache: Boolean(cached),
        error: `HTTP ${res.status}`,
      };
    }
    const json = await res.json();
    const normalized = normalizeRemoteCatalog(json);
    if (!normalized) {
      return {
        catalog: cached,
        fromCache: Boolean(cached),
        error: 'Invalid template catalog format',
      };
    }
    writeCachedRemoteCatalog(targetUrl, normalized, res.headers.get('etag') || undefined);
    return { catalog: normalized, fromCache: false };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { catalog: cached, fromCache: Boolean(cached) };
    }
    return {
      catalog: cached,
      fromCache: Boolean(cached),
      error: err?.message || 'Network unavailable',
    };
  }
}

export function mergeBundledAndRemoteTemplates(
  remote: TemplateDefinition[] | null | undefined,
): TemplateDefinition[] {
  const map = new Map<string, TemplateDefinition>();
  for (const tpl of BUNDLED_TEMPLATES) {
    map.set(tpl.id, tpl);
  }
  if (Array.isArray(remote)) {
    for (const tpl of remote) {
      // Preserve bundled offline files if remote references the same id without bundledFiles
      const existing = map.get(tpl.id);
      if (existing?.isBundled && tpl.files.source === 'zip') {
        map.set(tpl.id, { ...existing, ...tpl, files: existing.files, isBundled: true });
      } else {
        map.set(tpl.id, tpl);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}
