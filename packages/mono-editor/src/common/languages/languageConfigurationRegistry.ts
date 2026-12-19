import type { ILanguageExtensionPoint, LanguageConfiguration } from './languageConfigurationTypes';
import { JS_TS_CONFIG, JSX_CONFIG } from './configurations/javascript';
import { JSON_CONFIG } from './configurations/json';
import { CSS_CONFIG } from './configurations/css';
import { HTML_CONFIG } from './configurations/html';
import { VUE_CONFIG } from './configurations/vue';
import { JAVA_CONFIG } from './configurations/java';
import { PYTHON_CONFIG } from './configurations/python';
import { MARKDOWN_CONFIG } from './configurations/markdown';
import { YAML_CONFIG } from './configurations/yaml';
import { SHELL_CONFIG } from './configurations/shell';
import { SQL_CONFIG } from './configurations/sql';
import { C_CPP_CONFIG } from './configurations/cpp';
import { PLAINTEXT_CONFIG } from './configurations/plaintext';

const extensionPoints = new Map<string, ILanguageExtensionPoint>();
const aliasToCanonical = new Map<string, string>();
const configs = new Map<string, LanguageConfiguration>();
let defaultsRegistered = false;

function norm(id: string): string {
  return (id || '').trim().toLowerCase();
}

export function registerLanguage(language: ILanguageExtensionPoint): void {
  const key = norm(language.id);
  if (!key) return;
  extensionPoints.set(key, { ...language, id: key });
  if (language.aliases) {
    for (const a of language.aliases) {
      const ak = norm(a);
      if (ak && ak !== key) aliasToCanonical.set(ak, key);
    }
  }
}

export function getLanguages(): ILanguageExtensionPoint[] {
  return [...extensionPoints.values()].map((l) => ({
    ...l,
    extensions: l.extensions ? [...l.extensions] : undefined,
    filenames: l.filenames ? [...l.filenames] : undefined,
    aliases: l.aliases ? [...l.aliases] : undefined,
    mimetypes: l.mimetypes ? [...l.mimetypes] : undefined,
  }));
}

export function setLanguageConfiguration(
  languageId: string,
  configuration: LanguageConfiguration,
): { dispose(): void } {
  const key = norm(languageId);
  configs.set(key, configuration);
  return {
    dispose: () => {
      if (configs.get(key) === configuration) configs.delete(key);
    },
  };
}

export function getLanguageConfiguration(languageId: string): LanguageConfiguration | undefined {
  const key = norm(languageId);
  const direct = configs.get(key);
  if (direct) return direct;
  const canonical = aliasToCanonical.get(key);
  if (canonical) return configs.get(canonical);
  return undefined;
}

export function clearLanguageConfigurations(): void {
  configs.clear();
  extensionPoints.clear();
  aliasToCanonical.clear();
  defaultsRegistered = false;
}

/**
 * Registers Monaco-compatible language extension points and LanguageConfigurations
 * for all 11 built-in language families (plus plaintext). Idempotent.
 */
export function registerDefaultLanguageConfigurations(): void {
  if (defaultsRegistered) return;
  defaultsRegistered = true;

  registerLanguage({ id: 'plaintext', extensions: ['.txt'], aliases: ['Plain Text', 'text'] });
  setLanguageConfiguration('plaintext', PLAINTEXT_CONFIG);

  registerLanguage({
    id: 'javascript',
    extensions: ['.js', '.mjs', '.cjs'],
    aliases: ['JavaScript', 'js'],
  });
  registerLanguage({
    id: 'typescript',
    extensions: ['.ts', '.mts', '.cts'],
    aliases: ['TypeScript', 'ts'],
  });
  registerLanguage({
    id: 'javascriptreact',
    extensions: ['.jsx'],
    aliases: ['JavaScript React', 'jsx'],
  });
  registerLanguage({
    id: 'typescriptreact',
    extensions: ['.tsx'],
    aliases: ['TypeScript React', 'tsx'],
  });
  setLanguageConfiguration('javascript', JS_TS_CONFIG);
  setLanguageConfiguration('typescript', JS_TS_CONFIG);
  setLanguageConfiguration('javascriptreact', JSX_CONFIG);
  setLanguageConfiguration('typescriptreact', JSX_CONFIG);

  registerLanguage({ id: 'json', extensions: ['.json'], aliases: ['JSON'] });
  setLanguageConfiguration('json', JSON_CONFIG);
  registerLanguage({ id: 'jsonc', extensions: ['.jsonc'], aliases: ['JSON with Comments', 'jsonc'] });
  setLanguageConfiguration('jsonc', JSON_CONFIG);

  registerLanguage({ id: 'css', extensions: ['.css'], aliases: ['CSS'] });
  setLanguageConfiguration('css', CSS_CONFIG);
  registerLanguage({ id: 'scss', extensions: ['.scss', '.sass'], aliases: ['SCSS', 'Sass', 'scss'] });
  setLanguageConfiguration('scss', CSS_CONFIG);
  registerLanguage({ id: 'less', extensions: ['.less'], aliases: ['Less', 'less'] });
  setLanguageConfiguration('less', CSS_CONFIG);

  registerLanguage({ id: 'html', extensions: ['.html', '.htm'], aliases: ['HTML', 'htm'] });
  setLanguageConfiguration('html', HTML_CONFIG);

  registerLanguage({ id: 'java', extensions: ['.java'], aliases: ['Java'] });
  setLanguageConfiguration('java', JAVA_CONFIG);

  registerLanguage({ id: 'python', extensions: ['.py', '.pyw'], aliases: ['Python', 'py'] });
  setLanguageConfiguration('python', PYTHON_CONFIG);

  registerLanguage({ id: 'markdown', extensions: ['.md', '.markdown'], aliases: ['Markdown', 'md'] });
  setLanguageConfiguration('markdown', MARKDOWN_CONFIG);

  registerLanguage({ id: 'yaml', extensions: ['.yaml', '.yml'], aliases: ['YAML', 'yml'] });
  setLanguageConfiguration('yaml', YAML_CONFIG);

  registerLanguage({
    id: 'shell',
    extensions: ['.sh', '.bash', '.zsh'],
    aliases: ['Shell Script', 'Shell', 'bash', 'sh', 'zsh', 'shellscript'],
  });
  setLanguageConfiguration('shell', SHELL_CONFIG);

  registerLanguage({ id: 'sql', extensions: ['.sql'], aliases: ['SQL'] });
  setLanguageConfiguration('sql', SQL_CONFIG);

  registerLanguage({ id: 'c', extensions: ['.c', '.h'], aliases: ['C'] });
  registerLanguage({
    id: 'cpp',
    extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'],
    aliases: ['C++', 'c++', 'cc', 'cxx'],
  });
  setLanguageConfiguration('c', C_CPP_CONFIG);
  setLanguageConfiguration('cpp', C_CPP_CONFIG);

  // Phase 8 extra built-in languages
  registerLanguage({ id: 'rust', extensions: ['.rs'], aliases: ['Rust', 'rs'] });
  setLanguageConfiguration('rust', C_CPP_CONFIG);

  registerLanguage({ id: 'go', extensions: ['.go'], aliases: ['Go', 'golang'] });
  setLanguageConfiguration('go', C_CPP_CONFIG);

  registerLanguage({ id: 'kotlin', extensions: ['.kt', '.kts'], aliases: ['Kotlin', 'kt'] });
  setLanguageConfiguration('kotlin', JAVA_CONFIG);

  registerLanguage({ id: 'swift', extensions: ['.swift'], aliases: ['Swift'] });
  setLanguageConfiguration('swift', JAVA_CONFIG);

  registerLanguage({ id: 'php', extensions: ['.php', '.phtml'], aliases: ['PHP'] });
  setLanguageConfiguration('php', JAVA_CONFIG);

  registerLanguage({ id: 'ruby', extensions: ['.rb', '.rake'], aliases: ['Ruby', 'rb'] });
  setLanguageConfiguration('ruby', PYTHON_CONFIG);

  registerLanguage({ id: 'xml', extensions: ['.xml', '.svg', '.plist'], aliases: ['XML'] });
  setLanguageConfiguration('xml', HTML_CONFIG);

  registerLanguage({ id: 'toml', extensions: ['.toml'], aliases: ['TOML'] });
  setLanguageConfiguration('toml', YAML_CONFIG);

  registerLanguage({
    id: 'dockerfile',
    extensions: ['.dockerfile'],
    filenames: ['Dockerfile'],
    aliases: ['Dockerfile', 'docker'],
  });
  setLanguageConfiguration('dockerfile', SHELL_CONFIG);

  // Extended 30+ languages pack
  registerLanguage({ id: 'csharp', extensions: ['.cs', '.csx'], aliases: ['C#', 'csharp', 'cs'] });
  setLanguageConfiguration('csharp', JAVA_CONFIG);

  registerLanguage({ id: 'dart', extensions: ['.dart'], aliases: ['Dart'] });
  setLanguageConfiguration('dart', JAVA_CONFIG);

  registerLanguage({ id: 'scala', extensions: ['.scala', '.sc', '.sbt'], aliases: ['Scala'] });
  setLanguageConfiguration('scala', JAVA_CONFIG);

  registerLanguage({ id: 'lua', extensions: ['.lua'], aliases: ['Lua'] });
  setLanguageConfiguration('lua', {
    ...PYTHON_CONFIG,
    comments: { lineComment: '--', blockComment: ['--[[', ']]'] },
  });

  registerLanguage({ id: 'perl', extensions: ['.pl', '.pm', '.t'], aliases: ['Perl'] });
  setLanguageConfiguration('perl', { ...C_CPP_CONFIG, comments: { lineComment: '#' } });

  registerLanguage({ id: 'r', extensions: ['.r', '.R', '.rmd'], aliases: ['R'] });
  setLanguageConfiguration('r', { ...C_CPP_CONFIG, comments: { lineComment: '#' } });

  registerLanguage({ id: 'elixir', extensions: ['.ex', '.exs'], aliases: ['Elixir'] });
  setLanguageConfiguration('elixir', PYTHON_CONFIG);

  registerLanguage({ id: 'haskell', extensions: ['.hs', '.lhs'], aliases: ['Haskell'] });
  setLanguageConfiguration('haskell', {
    ...PYTHON_CONFIG,
    comments: { lineComment: '--', blockComment: ['{-', '-}'] },
  });

  registerLanguage({ id: 'clojure', extensions: ['.clj', '.cljs', '.cljc', '.edn'], aliases: ['Clojure'] });
  setLanguageConfiguration('clojure', { ...JS_TS_CONFIG, comments: { lineComment: ';' } });

  registerLanguage({ id: 'zig', extensions: ['.zig'], aliases: ['Zig'] });
  setLanguageConfiguration('zig', C_CPP_CONFIG);

  registerLanguage({ id: 'nim', extensions: ['.nim', '.nims'], aliases: ['Nim'] });
  setLanguageConfiguration('nim', PYTHON_CONFIG);

  registerLanguage({ id: 'ocaml', extensions: ['.ml', '.mli'], aliases: ['OCaml'] });
  setLanguageConfiguration('ocaml', {
    ...PYTHON_CONFIG,
    comments: { blockComment: ['(*', '*)'] },
  });

  registerLanguage({ id: 'fsharp', extensions: ['.fs', '.fsi', '.fsx'], aliases: ['F#', 'fsharp'] });
  setLanguageConfiguration('fsharp', {
    ...PYTHON_CONFIG,
    comments: { lineComment: '//', blockComment: ['(*', '*)'] },
  });

  registerLanguage({ id: 'erlang', extensions: ['.erl', '.hrl'], aliases: ['Erlang'] });
  setLanguageConfiguration('erlang', { ...C_CPP_CONFIG, comments: { lineComment: '%' } });

  registerLanguage({ id: 'julia', extensions: ['.jl'], aliases: ['Julia'] });
  setLanguageConfiguration('julia', {
    ...PYTHON_CONFIG,
    comments: { lineComment: '#', blockComment: ['#=', '=#'] },
  });

  registerLanguage({ id: 'groovy', extensions: ['.groovy', '.gradle'], aliases: ['Groovy'] });
  setLanguageConfiguration('groovy', JAVA_CONFIG);

  registerLanguage({ id: 'objective-c', extensions: ['.m', '.mm'], aliases: ['Objective-C', 'objc'] });
  setLanguageConfiguration('objective-c', C_CPP_CONFIG);

  registerLanguage({ id: 'solidity', extensions: ['.sol'], aliases: ['Solidity'] });
  setLanguageConfiguration('solidity', JAVA_CONFIG);

  registerLanguage({ id: 'graphql', extensions: ['.graphql', '.gql'], aliases: ['GraphQL'] });
  setLanguageConfiguration('graphql', { ...C_CPP_CONFIG, comments: { lineComment: '#' } });

  registerLanguage({ id: 'protobuf', extensions: ['.proto'], aliases: ['Protocol Buffers', 'Protobuf', 'proto'] });
  setLanguageConfiguration('protobuf', C_CPP_CONFIG);

  registerLanguage({ id: 'prisma', extensions: ['.prisma'], aliases: ['Prisma'] });
  setLanguageConfiguration('prisma', C_CPP_CONFIG);

  registerLanguage({ id: 'hcl', extensions: ['.tf', '.tfvars', '.hcl'], aliases: ['Terraform / HCL', 'Terraform', 'HCL'] });
  setLanguageConfiguration('hcl', { ...C_CPP_CONFIG, comments: { lineComment: '#', blockComment: ['/*', '*/'] } });

  registerLanguage({ id: 'vue', extensions: ['.vue'], aliases: ['Vue'] });
  setLanguageConfiguration('vue', VUE_CONFIG);

  registerLanguage({ id: 'svelte', extensions: ['.svelte'], aliases: ['Svelte'] });
  setLanguageConfiguration('svelte', HTML_CONFIG);

  registerLanguage({ id: 'astro', extensions: ['.astro'], aliases: ['Astro'] });
  setLanguageConfiguration('astro', HTML_CONFIG);

  registerLanguage({
    id: 'makefile',
    extensions: ['.mk', '.mak'],
    filenames: ['Makefile', 'GNUmakefile', 'makefile'],
    aliases: ['Makefile', 'Make'],
  });
  setLanguageConfiguration('makefile', SHELL_CONFIG);

  registerLanguage({
    id: 'cmake',
    extensions: ['.cmake'],
    filenames: ['CMakeLists.txt'],
    aliases: ['CMake'],
  });
  setLanguageConfiguration('cmake', SHELL_CONFIG);

  registerLanguage({
    id: 'ini',
    extensions: ['.ini', '.cfg', '.conf', '.properties', '.env'],
    filenames: ['.env', '.env.local', '.env.example'],
    aliases: ['INI / Properties', 'INI', 'Properties', 'dotenv'],
  });
  setLanguageConfiguration('ini', YAML_CONFIG);

  registerLanguage({ id: 'powershell', extensions: ['.ps1', '.psm1', '.psd1'], aliases: ['PowerShell', 'ps1'] });
  setLanguageConfiguration('powershell', { ...C_CPP_CONFIG, comments: { lineComment: '#', blockComment: ['<#', '#>'] } });

  registerLanguage({ id: 'bat', extensions: ['.bat', '.cmd'], aliases: ['Batch', 'bat', 'cmd'] });
  setLanguageConfiguration('bat', { ...SHELL_CONFIG, comments: { lineComment: 'REM ' } });

  registerLanguage({
    id: 'glsl',
    extensions: ['.glsl', '.vert', '.frag', '.comp', '.geom', '.tesc', '.tese', '.wgsl'],
    aliases: ['GLSL', 'Shader'],
  });
  setLanguageConfiguration('glsl', C_CPP_CONFIG);

  registerLanguage({ id: 'latex', extensions: ['.tex', '.sty', '.cls', '.bib'], aliases: ['LaTeX', 'TeX', 'tex'] });
  setLanguageConfiguration('latex', { ...C_CPP_CONFIG, comments: { lineComment: '%' } });

  registerLanguage({
    id: 'nginx',
    extensions: ['.nginx'],
    filenames: ['nginx.conf'],
    aliases: ['Nginx'],
  });
  setLanguageConfiguration('nginx', { ...C_CPP_CONFIG, comments: { lineComment: '#' } });

  registerLanguage({ id: 'asm', extensions: ['.asm', '.s', '.S', '.nasm'], aliases: ['Assembly', 'ASM'] });
  setLanguageConfiguration('asm', { ...SHELL_CONFIG, comments: { lineComment: ';' } });
}
