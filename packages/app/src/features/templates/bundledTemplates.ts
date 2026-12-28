// packages/app/src/features/templates/bundledTemplates.ts
// Optional built-in offline Starter Templates + remote catalog fetch/cache helper.
// Starter templates (`html`, `vanilla-js`, etc.) are served externally from `template-registry`.
// To bundle an offline built-in template in the future, see `packages/templates/README.md`.

import type { TemplateCatalogPayload, TemplateDefinition } from './types';
import { normalizeRemoteCatalog } from './templateHelpers';

export const DEFAULT_REMOTE_TEMPLATES_URL =
  'https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/catalog/templates.json';

const CATALOG_CACHE_STORAGE_KEY = 'ms-template-remote-catalog-v1';

export const BUNDLED_TEMPLATES: TemplateDefinition[] = [
  {
    id: 'blank-file',
    kind: 'blank',
    category: 'tools',
    order: 0,
    isBundled: true,
    title: { en: 'Blank File' },
    description: { en: 'Create a single empty file with any file extension.' },
    tags: ['blank', 'empty', 'untitled', 'file', 'txt'],
    thumbnail: {
      gradient: ['#1e293b', '#0f172a'],
      glyph: '.TXT',
      accent: '#e2e8f0',
    },
    runtimes: {
      recommended: 'alpine',
      supported: ['alpine', 'native'],
    },
    extensions: [],
    files: {
      source: 'bundled',
      bundledFiles: [],
    },
    defaultBlankExtension: '.txt',
    blankExtensions: [
      { ext: '.txt', label: 'Plain Text' },
      { ext: '.md', label: 'Markdown' },
      { ext: '.js', label: 'JavaScript' },
      { ext: '.mjs', label: 'ES Module JS' },
      { ext: '.ts', label: 'TypeScript' },
      { ext: '.tsx', label: 'React TSX' },
      { ext: '.jsx', label: 'React JSX' },
      { ext: '.py', label: 'Python' },
      { ext: '.html', label: 'HTML' },
      { ext: '.css', label: 'CSS' },
      { ext: '.json', label: 'JSON' },
      { ext: '.sql', label: 'SQL' },
      { ext: '.php', label: 'PHP' },
      { ext: '.java', label: 'Java' },
      { ext: '.kt', label: 'Kotlin' },
      { ext: '.dart', label: 'Dart' },
      { ext: '.rs', label: 'Rust' },
      { ext: '.cpp', label: 'C++' },
      { ext: '.c', label: 'C' },
      { ext: '.h', label: 'C/C++ Header' },
      { ext: '.sh', label: 'Bash / Shell' },
      { ext: '.vue', label: 'Vue SFC' },
      { ext: '.xml', label: 'XML' },
      { ext: '.yaml', label: 'YAML' },
      { ext: '.svg', label: 'SVG' },
      { ext: '.csv', label: 'CSV' },
    ],
    mainFile: '',
    namePrefix: 'untitled',
    estimate: {
      sizeMB: 0,
      minutes: 0,
      needsNetwork: false,
    },
  },
  {
    id: 'mono-extension',
    kind: 'terminal-scaffold',
    category: 'tools',
    order: 1,
    isBundled: true,
    title: { en: 'Mono Studio Extension' },
    description: { en: 'Scaffold a Mono Studio extension via @monostudio/msce in Terminal.' },
    tags: ['extension', 'msce', 'msxt', 'plugin', 'mono-studio', 'theme', 'lsp'],
    thumbnail: {
      gradient: ['#312e81', '#0f172a'],
      glyph: 'MSCE',
      accent: '#a5b4fc',
    },
    runtimes: {
      recommended: 'alpine',
      supported: ['alpine', 'native'],
    },
    runtimePackages: {
      alpine: ['nodejs', 'npm'],
      native: ['nodejs'],
    },
    extensions: [
      {
        publisher: 'sou6900',
        id: 'language-support.typescript',
        name: 'TypeScript Language Support',
        detail: 'IntelliSense, types, and completion for extension code.',
      },
      {
        publisher: 'sou6900',
        id: 'language-support.json',
        name: 'JSON Language Support',
        detail: 'Schema help and validation for manifest.json.',
      },
      {
        publisher: 'sou6900',
        id: 'code-formatter.prettier',
        name: 'Prettier Code Formatter',
        detail: 'Format extension TypeScript and JSON files.',
      },
    ],
    choices: [
      {
        id: 'template',
        title: { en: 'Extension template' },
        description: { en: 'Choose an @monostudio/msce starter template to scaffold in Terminal.' },
        defaultValue: 'basic',
        display: 'radio',
        options: [
          {
            value: 'basic',
            label: { en: 'Basic Extension (Command + Settings)' },
            description: { en: 'Starter extension with a command and configuration contribution.' },
            scaffoldCommand: 'npx -y @monostudio/msce --basic --yes --here',
          },
          {
            value: 'sidebar',
            label: { en: 'Sidebar Panel Extension (React UI)' },
            description: { en: 'Custom sidebar view rendered with React and @mscode/ui.' },
            scaffoldCommand: 'npx -y @monostudio/msce --sidebar --yes --here',
          },
          {
            value: 'menu',
            label: { en: 'Menu Option Extension' },
            description: { en: 'Adds static and dynamic menu actions to the editor title bar.' },
            scaffoldCommand: 'npx -y @monostudio/msce --menu --yes --here',
          },
          {
            value: 'formatter',
            label: { en: 'Code Formatter Extension' },
            description: { en: 'Document & range formatting provider with status bar indicator.' },
            scaffoldCommand: 'npx -y @monostudio/msce --formatter --yes --here',
          },
          {
            value: 'lsp',
            label: { en: 'LSP Language Client Extension' },
            description: { en: 'Connects a Language Server via mscode.lsp.' },
            scaffoldCommand: 'npx -y @monostudio/msce --lsp --yes --here',
          },
          {
            value: 'color-theme',
            label: { en: 'Color Theme Extension' },
            description: { en: 'Dark and light color themes for Mono Studio.' },
            scaffoldCommand: 'npx -y @monostudio/msce --color-theme --yes --here',
          },
          {
            value: 'file-icon-theme',
            label: { en: 'File Icon Theme Extension' },
            description: { en: 'Custom file and folder icons for the explorer.' },
            scaffoldCommand: 'npx -y @monostudio/msce --file-icon-theme --yes --here',
          },
          {
            value: 'product-icon-theme',
            label: { en: 'Product Icon Theme Extension' },
            description: { en: 'Custom UI product icons (activity bar, commands, badges).' },
            scaffoldCommand: 'npx -y @monostudio/msce --product-icon-theme --yes --here',
          },
          {
            value: 'snippets',
            label: { en: 'Code Snippets Extension' },
            description: { en: 'Reusable code snippets for one or more languages.' },
            scaffoldCommand: 'npx -y @monostudio/msce --snippets --yes --here',
          },
          {
            value: 'lang-pack',
            label: { en: 'Localization / Language Pack Extension' },
            description: { en: 'Translates Mono Studio UI strings and includes l10n bundles.' },
            scaffoldCommand: 'npx -y @monostudio/msce --lang-pack --yes --here',
          },
          {
            value: 'modal',
            label: { en: 'Modal UI Extension (React Dialog)' },
            description: { en: 'Sidebar trigger opening a settings Modal with Collapsible sections & InputBox.' },
            scaffoldCommand: 'npx -y @monostudio/msce --modal --yes --here',
          },
          {
            value: 'status-bar',
            label: { en: 'Status Bar & Quick Pick Extension' },
            description: { en: 'Interactive bottom status bar item with Quick Pick menu & input prompt.' },
            scaffoldCommand: 'npx -y @monostudio/msce --status-bar --yes --here',
          },
          {
            value: 'custom-tab',
            label: { en: 'Custom Tab Extension (React Panel)' },
            description: { en: 'Registers and opens a custom React editor tab with RichText & controls.' },
            scaffoldCommand: 'npx -y @monostudio/msce --custom-tab --yes --here',
          },
          {
            value: 'tasks',
            label: { en: 'Tasks & Terminal Runner Extension' },
            description: { en: 'Runs shell commands on Android native or Alpine proot with live Output logs.' },
            scaffoldCommand: 'npx -y @monostudio/msce --tasks --yes --here',
          },
          {
            value: 'browser',
            label: { en: 'Browser Preview Extension' },
            description: { en: 'Opens preview URLs inside Mono Browser and registers a home shortcut.' },
            scaffoldCommand: 'npx -y @monostudio/msce --browser --yes --here',
          },
          {
            value: 'secrets',
            label: { en: 'Secrets & Settings Extension' },
            description: { en: 'Stores API tokens via mscode.secrets alongside workspace configuration.' },
            scaffoldCommand: 'npx -y @monostudio/msce --secrets --yes --here',
          },
          {
            value: 'mix',
            label: { en: 'Advanced Mix API Extension (Modular Showcase)' },
            description: { en: 'Modular example mixing Sidebar, Modal, Custom Tab, Status Bar, Secrets & Output.' },
            scaffoldCommand: 'npx -y @monostudio/msce --mix --yes --here',
          },
        ],
      },
    ],
    scaffoldCommand: 'npx -y @monostudio/msce --{{choice:template}} --yes --here',
    files: {
      source: 'bundled',
      bundledFiles: [
        {
          path: 'README.md',
          content:
            '# {{projectName}}\n\nMono Studio Extension created with `@monostudio/msce`.\n\n- Selected template: `{{choice:template}}`\n\n## Commands\n\n```bash\nnpx -y @monostudio/msce --{{choice:template}} --yes --here\nnpx msce build\nnpx msce package\n```\n',
        },
      ],
    },
    mainFile: 'README.md',
    namePrefix: 'ms_ext',
    post: {
      run: {
        kind: 'command',
        value: 'npx -y @monostudio/msce --{{choice:template}} --yes --here',
      },
    },
    estimate: {
      sizeMB: 25,
      minutes: 1,
      needsNetwork: true,
    },
  },
  {
    id: 'expo-web',
    kind: 'terminal-scaffold',
    category: 'mobile',
    order: 2,
    isBundled: true,
    title: { en: 'Expo Web (React Native)' },
    description: { en: 'Build cross-platform Expo & React Native apps with instant Web preview and Expo Go support.' },
    tags: ['expo', 'expo-web', 'react-native', 'mobile', 'web', 'ios', 'android', 'router'],
    thumbnail: {
      gradient: ['#111827', '#1e3a8a'],
      glyph: 'EXPO',
      accent: '#93c5fd',
    },
    runtimes: {
      recommended: 'alpine',
      supported: ['alpine', 'native'],
    },
    runtimePackages: {
      alpine: ['nodejs', 'npm'],
      native: ['nodejs'],
    },
    extensions: [
      {
        publisher: 'monostudio',
        id: 'expo-web',
        name: 'Expo Web',
        detail: 'Preview toolbar, Expo Go QR launcher, package manager, logs, snippets & JSX tools.',
      },
      {
        publisher: 'sou6900',
        id: 'language-support.react',
        name: 'React Language Support',
        detail: 'JSX/TSX editing support for Expo components.',
      },
      {
        publisher: 'sou6900',
        id: 'language-support.typescript',
        name: 'TypeScript Language Support',
        detail: 'Type checking, IntelliSense, and dot completion.',
      },
      {
        publisher: 'sou6900',
        id: 'language-support.json',
        name: 'JSON Language Support',
        detail: 'Editing support for app.json and package.json.',
      },
      {
        publisher: 'sou6900',
        id: 'code-formatter.prettier',
        name: 'Prettier Code Formatter',
        detail: 'Format React Native TypeScript/JS files cleanly.',
      },
    ],
    choices: [
      {
        id: 'template',
        title: { en: 'Expo template' },
        description: { en: 'Choose a starter template to scaffold in Terminal.' },
        defaultValue: 'blank-typescript',
        display: 'radio',
        options: [
          {
            value: 'blank',
            label: { en: 'Blank (JavaScript)' },
            description: { en: 'Clean Expo JavaScript project with minimal setup.' },
            scaffoldCommand: 'npx -y create-expo-app@latest . --template blank --yes && npx expo install react-dom react-native-web @expo/metro-runtime',
          },
          {
            value: 'blank-typescript',
            label: { en: 'Blank (TypeScript)' },
            description: { en: 'Recommended TypeScript starter ready for Expo Web & Expo Go.' },
            scaffoldCommand: 'npx -y create-expo-app@latest . --template blank-typescript --yes && npx expo install react-dom react-native-web @expo/metro-runtime',
          },
          {
            value: 'tabs',
            label: { en: 'Tabs (Expo Router)' },
            description: { en: 'Multi-screen file-based navigation with Expo Router tabs.' },
            scaffoldCommand: 'npx -y create-expo-app@latest . --template tabs --yes',
          },
          {
            value: 'single-screen',
            label: { en: 'Single Screen Demo' },
            description: { en: 'Quick interactive counter & theme demo configured for Web preview.' },
            scaffoldCommand: 'npx -y create-expo-app@latest . --template blank-typescript --yes && npx expo install react-dom react-native-web @expo/metro-runtime lucide-react-native',
          },
        ],
      },
    ],
    scaffoldCommand: 'npx -y create-expo-app@latest . --template {{choice:template}} --yes && npx expo install react-dom react-native-web @expo/metro-runtime',
    files: {
      source: 'bundled',
      bundledFiles: [
        {
          path: 'README.md',
          content:
            '# {{projectName}}\n\nExpo Web / React Native project created in Mono Studio.\n\n- Selected template: `{{choice:template}}`\n\n## Run\n\n```bash\nnpx expo start --web\n```\n\n> Native APIs like `expo-camera` and `expo-haptics` require **Expo Go** on Android/iOS.\n',
        },
      ],
    },
    mainFile: 'README.md',
    namePrefix: 'expo_app',
    post: {
      run: {
        kind: 'command',
        value: 'npx expo start --web',
      },
    },
    estimate: {
      sizeMB: 140,
      minutes: 3,
      needsNetwork: true,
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

/** Converts a jsDelivr GitHub URL to raw.githubusercontent.com so refreshes see new commits immediately. */
function toGitHubRawUrl(url: string): string | null {
  const m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/);
  if (!m) return null;
  const [, owner, repo, ref, filePath] = m;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filePath}`;
}

export function appendCacheBustParam(url: string, nonce: number): string {
  if (!url || !nonce || !/^https?:\/\//i.test(url)) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_t=${nonce}`;
}

export async function fetchRemoteTemplateCatalog(
  url: string = DEFAULT_REMOTE_TEMPLATES_URL,
  signal?: AbortSignal,
  force: boolean = false,
): Promise<{ catalog: TemplateCatalogPayload | null; fromCache: boolean; error?: string }> {
  const cached = readCachedRemoteCatalog();
  const targetUrl = String(url || '').trim() || DEFAULT_REMOTE_TEMPLATES_URL;
  const nonce = Date.now();

  const candidateUrls: string[] = [];
  if (force) {
    const rawUrl = toGitHubRawUrl(targetUrl);
    if (rawUrl) candidateUrls.push(appendCacheBustParam(rawUrl, nonce));
    candidateUrls.push(appendCacheBustParam(targetUrl, nonce));
  } else {
    candidateUrls.push(targetUrl);
  }

  let lastError = 'Network unavailable';
  for (const candidate of candidateUrls) {
    try {
      const res = await fetch(candidate, {
        method: 'GET',
        signal,
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const json = await res.json();
      const normalized = normalizeRemoteCatalog(json);
      if (!normalized) {
        lastError = 'Invalid template catalog format';
        continue;
      }
      writeCachedRemoteCatalog(targetUrl, normalized, res.headers.get('etag') || undefined);
      return { catalog: normalized, fromCache: false };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { catalog: cached, fromCache: Boolean(cached) };
      }
      lastError = err?.message || 'Network unavailable';
    }
  }

  return {
    catalog: cached,
    fromCache: Boolean(cached),
    error: lastError,
  };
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
