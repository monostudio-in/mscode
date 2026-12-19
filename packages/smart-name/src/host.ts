// packages/smart-name/src/host.ts
// Host dependency injection interfaces and standalone default fallback catalog.

export type StageId =
  | 'classify'
  | 'preprocess'
  | 'detect'
  | 'symbols'
  | 'topic'
  | 'template'
  | 'rules'
  | 'rank';

export interface LanguageCatalog {
  byExtension(ext: string): string[];
  byFilename(name: string): string | null;
  aliasToId(alias: string): string | null;
  knownExtensions(): ReadonlySet<string>;
}

export interface FileListing {
  listNames(dir: string, opts?: { signal?: AbortSignal; limit?: number }): Promise<string[]>;
}

export interface Scheduler {
  yieldToMain(): Promise<void>;
  now(): number;
}

export interface DictLoader {
  load(name: 'words' | 'tech' | 'freq'): Promise<ArrayBuffer | string[]>;
}

export interface Budgets {
  maxSyncSampleBytes?: number;
  listingTimeoutMs?: number;
}

export interface EngineOptions {
  catalog?: LanguageCatalog;
  listing?: FileListing;
  scheduler?: Scheduler;
  dict?: DictLoader;
  stages?: Partial<Record<StageId, boolean>>;
  budgets?: Budgets;
  locale?: string;
}

export interface AnalyzeInput {
  text: string;
  targetDir?: string;
  siblings?: string[];
  workspaceRoot?: string | null;
  loadedDirEntries?: Record<string, Array<{ path: string; isDirectory: boolean }>>;
}

const DEFAULT_EXT_MAP: Record<string, string[]> = {
  '.ts': ['typescript'],
  '.mts': ['typescript'],
  '.cts': ['typescript'],
  '.tsx': ['tsx', 'typescriptreact'],
  '.js': ['javascript'],
  '.mjs': ['javascript'],
  '.cjs': ['javascript'],
  '.jsx': ['jsx', 'javascriptreact'],
  '.vue': ['vue'],
  '.svelte': ['svelte'],
  '.astro': ['astro'],
  '.mdx': ['mdx'],
  '.md': ['markdown'],
  '.html': ['html'],
  '.htm': ['html'],
  '.css': ['css'],
  '.scss': ['scss'],
  '.sass': ['scss'],
  '.less': ['css'],
  '.json': ['json'],
  '.jsonc': ['json'],
  '.geojson': ['json'],
  '.xml': ['xml'],
  '.svg': ['svg', 'xml'],
  '.yml': ['yaml'],
  '.yaml': ['yaml'],
  '.toml': ['toml'],
  '.ini': ['ini'],
  '.env': ['ini'],
  '.csv': ['csv'],
  '.tsv': ['csv'],
  '.log': ['log'],
  '.dart': ['dart'],
  '.java': ['java'],
  '.kt': ['kotlin'],
  '.kts': ['kotlin'],
  '.cs': ['csharp'],
  '.swift': ['swift'],
  '.go': ['go'],
  '.rs': ['rust'],
  '.py': ['python'],
  '.cpp': ['cpp'],
  '.cc': ['cpp'],
  '.cxx': ['cpp'],
  '.hpp': ['cpp'],
  '.h': ['c', 'cpp'],
  '.c': ['c'],
  '.php': ['php'],
  '.rb': ['ruby'],
  '.sql': ['sql'],
  '.sh': ['shell'],
  '.bash': ['shell'],
  '.zsh': ['shell'],
  '.gradle': ['groovy'],
  '.groovy': ['groovy'],
  '.proto': ['protobuf'],
  '.graphql': ['graphql'],
  '.gql': ['graphql'],
  '.prisma': ['prisma'],
  '.tf': ['hcl'],
  '.hcl': ['hcl'],
  '.tex': ['latex'],
  '.txt': ['plaintext'],
};

const DEFAULT_ALIAS_MAP: Record<string, string> = {
  ts: 'typescript',
  typescriptreact: 'tsx',
  tsx: 'tsx',
  js: 'javascript',
  javascriptreact: 'jsx',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  'c#': 'csharp',
  csharp: 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  shellscript: 'shell',
  yml: 'yaml',
  md: 'markdown',
  docker: 'dockerfile',
  dockerfile: 'dockerfile',
  gradle: 'groovy',
  svg: 'xml',
  htm: 'html',
  gql: 'graphql',
  proto: 'protobuf',
  tf: 'hcl',
  terraform: 'hcl',
  tex: 'latex',
};

const DEFAULT_FILENAMES: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  'pubspec.yaml': 'yaml',
  'package.json': 'json',
  'tsconfig.json': 'json',
  'androidmanifest.xml': 'xml',
  'build.gradle': 'groovy',
  'build.gradle.kts': 'kotlin',
};

const DEFAULT_KNOWN_EXTS: ReadonlySet<string> = new Set(Object.keys(DEFAULT_EXT_MAP));

export function createDefaultLanguageCatalog(): LanguageCatalog {
  return {
    byExtension: (ext: string) => {
      const clean = (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase();
      return DEFAULT_EXT_MAP[clean] ?? [];
    },
    byFilename: (name: string) => {
      return DEFAULT_FILENAMES[name.trim().toLowerCase()] ?? null;
    },
    aliasToId: (alias: string) => {
      const clean = alias.trim().toLowerCase();
      return DEFAULT_ALIAS_MAP[clean] ?? null;
    },
    knownExtensions: () => DEFAULT_KNOWN_EXTS,
  };
}

export const defaultScheduler: Scheduler = {
  yieldToMain: () => new Promise((resolve) => setTimeout(resolve, 0)),
  now: () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()),
};
