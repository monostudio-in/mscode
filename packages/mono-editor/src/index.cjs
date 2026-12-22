var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/index.ts
var exports_src = {};
__export(exports_src, {
  THRESHOLDS: () => THRESHOLDS,
  WEIGHTS: () => WEIGHTS,
  analyzeClipboard: () => analyzeClipboard,
  analyzeClipboardWithProviders: () => analyzeClipboardWithProviders,
  applyProjectTemplate: () => applyProjectTemplate,
  buildHeadingSlug: () => buildHeadingSlug,
  buildProseSlug: () => buildProseSlug,
  clampAtWordBoundary: () => clampAtWordBoundary,
  classifyClipboardText: () => classifyClipboardText,
  classifyFileNameCase: () => classifyFileNameCase,
  clearNameSuggestionProviders: () => clearNameSuggestionProviders,
  collectSiblingSampleNames: () => collectSiblingSampleNames,
  createDefaultLanguageCatalog: () => createDefaultLanguageCatalog,
  createEngine: () => createEngine,
  decomposeFileName: () => decomposeFileName,
  defaultScheduler: () => defaultScheduler,
  detectLanguages: () => detectLanguages,
  detectStructuralMatches: () => detectStructuralMatches,
  extractTopLevelSymbols: () => extractTopLevelSymbols,
  extractTopicTerms: () => extractTopicTerms,
  formatByCaseStyle: () => formatByCaseStyle,
  getRegisteredNameSuggestionProviders: () => getRegisteredNameSuggestionProviders,
  induceProjectTemplate: () => induceProjectTemplate,
  isKnownExtensionlessName: () => isKnownExtensionlessName,
  lightStem: () => lightStem,
  pluralize: () => pluralize,
  preprocessClipboardText: () => preprocessClipboardText,
  registerNameSuggestionProvider: () => registerNameSuggestionProvider,
  sanitizeFileName: () => sanitizeFileName,
  scanTopLevelSfcBlocks: () => scanTopLevelSfcBlocks,
  singularize: () => singularize,
  splitWords: () => splitWords,
  unregisterNameSuggestionProvider: () => unregisterNameSuggestionProvider
});
module.exports = __toCommonJS(exports_src);

// src/weights.ts
var WEIGHTS = {
  headerPath: 100,
  fenceTitle: 95,
  mandatory: 92,
  testFile: 85,
  specialFile: 85,
  documentProfile: 80,
  entryPoint: 80,
  entryExistsDelta: -40,
  sfcRule: 78,
  primarySymbol: 75,
  topicBoostOnSymbol: 4,
  secondarySymbol: 62,
  markupTitle: 68,
  topicTerm: 60,
  documentCodeSymbolMax: 30,
  repeatedSymbol: 42,
  conventionMatch: 10,
  projectTemplateBonus: 6,
  collisionVariantDelta: -25,
  fallback: 20,
  minDetectScore: 12,
  structureBoostVue: 40,
  structureBoostSvelte: 42,
  structureBoostAstro: 38,
  structureBoostMdx: 36,
  structureSuppressPenalty: 45
};
var THRESHOLDS = {
  autoFillMinConfidence: 70,
  autoFillMinMargin: 10,
  autoFillSoftLength: 64,
  autoFillHardLength: 100,
  maxCandidates: 6,
  maxFilenameLength: 260,
  maxSegmentLength: 100,
  sampleHeadBytes: 64 * 1024,
  sampleTailBytes: 4 * 1024,
  maxSymbolExtractBytes: 512 * 1024,
  maxTopicSampleBytes: 16 * 1024,
  maxStructureScanBytes: 64 * 1024,
  providerSampleBytes: 4 * 1024,
  maxSiblingSample: 300,
  conventionMinFiles: 3,
  conventionMinRatio: 0.6,
  templateMinFiles: 3,
  templateMinRatio: 0.8,
  templateTrailingWordRatio: 0.7,
  topicMinCount: 3,
  topicMinShare: 0.12,
  topicMinDominanceRatio: 1.5,
  topicBigramMinCount: 3,
  proseRejectMinTokens: 4,
  proseRejectSentenceWords: 5,
  proseRejectMaxLength: 80
};

// src/classify/classify.ts
var KNOWN_EXTENSIONLESS_FILENAMES = new Set([
  "dockerfile",
  "makefile",
  "gnumakefile",
  "cmakelists.txt",
  "license",
  "licence",
  "readme",
  "changelog",
  "procfile",
  "gemfile",
  "rakefile",
  "podfile",
  "fastfile",
  "vagrantfile",
  "brewfile",
  ".gitignore",
  ".gitattributes",
  ".gitmodules",
  ".dockerignore",
  ".npmignore",
  ".eslintignore",
  ".prettierignore",
  ".editorconfig",
  ".npmrc",
  ".yarnrc",
  ".babelrc",
  ".eslintrc",
  ".prettierrc",
  ".env",
  ".env.local",
  ".env.example",
  ".env.development",
  ".env.production"
]);
var HARD_CODE_CHARS_RE = /[;{}<>|=]|=>|->|::|\/\/|\/\*/;
var CODE_BRACKET_RE = /\[[^\]]*[\s,='"`:;][^\]]*\]/;
var COLON_SYNTAX_RE = /:(?:\s|$)/;
var KEYWORD_STATEMENT_RE = /^(?:import|export|from|const|let|var|function|class|interface|type|enum|struct|impl|def|fn|pub|package|using|namespace|return|throw|await|async|public|private|protected|void|select|insert|update|delete|create|echo|print)\b\s+/i;
var CALL_EXPR_RE = /\w\([^)]*\)\s*$/;
var INTERNAL_SENTENCE_PUNCT_RE = /[.,?!]\s+\S/;
var POSITIVE_FILE_EXT_PATH_RE = /^(?:[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+[\\/])*[a-zA-Z0-9_.\-@[\]()'$+&#!~ ]+\.[a-zA-Z0-9]{1,10}$/;
function isKnownExtensionlessName(candidate) {
  const leaf = candidate.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? candidate;
  const lower = leaf.toLowerCase();
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(lower))
    return true;
  if (lower.startsWith(".env.") && lower.length > 5 && !/\s/.test(lower))
    return true;
  return false;
}
function looksLikeProseSentence(trimmed, hasValidExt) {
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length >= THRESHOLDS.proseRejectMinTokens && INTERNAL_SENTENCE_PUNCT_RE.test(trimmed)) {
    return true;
  }
  if (!hasValidExt && tokens.length >= THRESHOLDS.proseRejectSentenceWords) {
    return true;
  }
  if (trimmed.length > THRESHOLDS.proseRejectMaxLength && (tokens.length >= 2 || INTERNAL_SENTENCE_PUNCT_RE.test(trimmed))) {
    return true;
  }
  return false;
}
function classifyClipboardText(normalizedText, wasFenced = false) {
  if (!normalizedText) {
    return { kind: "filename", reason: "empty" };
  }
  if (wasFenced) {
    return { kind: "content", reason: "newline" };
  }
  if (normalizedText.length > THRESHOLDS.maxFilenameLength && normalizedText.includes(`
`)) {
    return { kind: "content", reason: "newline" };
  }
  const trimmed = normalizedText.trim();
  if (!trimmed) {
    return { kind: "filename", reason: "empty" };
  }
  if (trimmed.includes(`
`)) {
    return { kind: "content", reason: "newline" };
  }
  if (HARD_CODE_CHARS_RE.test(trimmed) || CODE_BRACKET_RE.test(trimmed) || COLON_SYNTAX_RE.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed) || CALL_EXPR_RE.test(trimmed) || KEYWORD_STATEMENT_RE.test(trimmed)) {
    return {
      kind: "content",
      reason: KEYWORD_STATEMENT_RE.test(trimmed) ? "keyword-statement" : "coding-symbol"
    };
  }
  const hasValidExt = trimmed.length <= THRESHOLDS.maxFilenameLength && POSITIVE_FILE_EXT_PATH_RE.test(trimmed) && !/\.\.\.\s*$/.test(trimmed);
  if (looksLikeProseSentence(trimmed, hasValidExt)) {
    return { kind: "content", reason: "prose-sentence" };
  }
  if (trimmed.length <= THRESHOLDS.maxFilenameLength) {
    if (isKnownExtensionlessName(trimmed)) {
      return { kind: "filename", reason: "known-filename" };
    }
    if (hasValidExt) {
      return { kind: "filename", reason: "filename-pattern" };
    }
  }
  if (/[`"()?]/.test(trimmed)) {
    return { kind: "content", reason: "coding-symbol" };
  }
  return { kind: "filename", reason: "filename-pattern" };
}

// src/host.ts
var DEFAULT_EXT_MAP = {
  ".ts": ["typescript"],
  ".mts": ["typescript"],
  ".cts": ["typescript"],
  ".tsx": ["tsx", "typescriptreact"],
  ".js": ["javascript"],
  ".mjs": ["javascript"],
  ".cjs": ["javascript"],
  ".jsx": ["jsx", "javascriptreact"],
  ".vue": ["vue"],
  ".svelte": ["svelte"],
  ".astro": ["astro"],
  ".mdx": ["mdx"],
  ".md": ["markdown"],
  ".html": ["html"],
  ".htm": ["html"],
  ".css": ["css"],
  ".scss": ["scss"],
  ".sass": ["scss"],
  ".less": ["css"],
  ".json": ["json"],
  ".jsonc": ["json"],
  ".geojson": ["json"],
  ".xml": ["xml"],
  ".svg": ["svg", "xml"],
  ".yml": ["yaml"],
  ".yaml": ["yaml"],
  ".toml": ["toml"],
  ".ini": ["ini"],
  ".env": ["ini"],
  ".csv": ["csv"],
  ".tsv": ["csv"],
  ".log": ["log"],
  ".dart": ["dart"],
  ".java": ["java"],
  ".kt": ["kotlin"],
  ".kts": ["kotlin"],
  ".cs": ["csharp"],
  ".swift": ["swift"],
  ".go": ["go"],
  ".rs": ["rust"],
  ".py": ["python"],
  ".cpp": ["cpp"],
  ".cc": ["cpp"],
  ".cxx": ["cpp"],
  ".hpp": ["cpp"],
  ".h": ["c", "cpp"],
  ".c": ["c"],
  ".php": ["php"],
  ".rb": ["ruby"],
  ".sql": ["sql"],
  ".sh": ["shell"],
  ".bash": ["shell"],
  ".zsh": ["shell"],
  ".gradle": ["groovy"],
  ".groovy": ["groovy"],
  ".proto": ["protobuf"],
  ".graphql": ["graphql"],
  ".gql": ["graphql"],
  ".prisma": ["prisma"],
  ".tf": ["hcl"],
  ".hcl": ["hcl"],
  ".tex": ["latex"],
  ".txt": ["plaintext"]
};
var DEFAULT_ALIAS_MAP = {
  ts: "typescript",
  typescriptreact: "tsx",
  tsx: "tsx",
  js: "javascript",
  javascriptreact: "jsx",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  rs: "rust",
  kt: "kotlin",
  kts: "kotlin",
  cs: "csharp",
  "c#": "csharp",
  csharp: "csharp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  rb: "ruby",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  shellscript: "shell",
  yml: "yaml",
  md: "markdown",
  docker: "dockerfile",
  dockerfile: "dockerfile",
  gradle: "groovy",
  svg: "xml",
  htm: "html",
  gql: "graphql",
  proto: "protobuf",
  tf: "hcl",
  terraform: "hcl",
  tex: "latex"
};
var DEFAULT_FILENAMES = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  "cmakelists.txt": "cmake",
  "pubspec.yaml": "yaml",
  "package.json": "json",
  "tsconfig.json": "json",
  "androidmanifest.xml": "xml",
  "build.gradle": "groovy",
  "build.gradle.kts": "kotlin"
};
var DEFAULT_KNOWN_EXTS = new Set(Object.keys(DEFAULT_EXT_MAP));
function createDefaultLanguageCatalog() {
  return {
    byExtension: (ext) => {
      const clean = (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase();
      return DEFAULT_EXT_MAP[clean] ?? [];
    },
    byFilename: (name) => {
      return DEFAULT_FILENAMES[name.trim().toLowerCase()] ?? null;
    },
    aliasToId: (alias) => {
      const clean = alias.trim().toLowerCase();
      return DEFAULT_ALIAS_MAP[clean] ?? null;
    },
    knownExtensions: () => DEFAULT_KNOWN_EXTS
  };
}
var defaultScheduler = {
  yieldToMain: () => new Promise((resolve) => setTimeout(resolve, 0)),
  now: () => typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()
};

// src/langs/profilesData.ts
var DATA_AND_DOC_PROFILES = [
  {
    id: "mdx",
    defaultExt: ".mdx",
    fallbackBase: "document",
    isDocument: true,
    exclusiveWith: ["markdown", "tsx", "jsx"],
    customValidator: (trimmed) => /^(?:import|export)\s+\S/m.test(trimmed) && /^#{1,6}\s+\S+/m.test(trimmed) ? 22 : 0,
    strong: [],
    weak: [
      [/^#{1,6}\s+\S+/m, 8],
      [/<[A-Z][A-Za-z0-9]*[\s/>]/, 8]
    ],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "json",
    defaultExt: ".json",
    fallbackBase: "data",
    isDocument: true,
    customValidator: (trimmed) => {
      if (trimmed.startsWith("{") && trimmed.endsWith("}") || trimmed.startsWith("[") && trimmed.endsWith("]")) {
        try {
          JSON.parse(trimmed);
          return 40;
        } catch {
          return 0;
        }
      }
      return 0;
    },
    strong: [
      [/^\s*\{[\s\S]*"[^"]+"\s*:/, 14],
      [/^\s*\[\s*\{[\s\S]*"[^"]+"\s*:/, 14]
    ],
    weak: [],
    negative: [[/\/\/|\/\*|\bexport\b|\bfunction\b|;\s*$/m, 18]],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "yaml",
    defaultExt: ".yml",
    fallbackBase: "config",
    isDocument: true,
    strong: [
      [/^(?:services|version|dependencies|dev_dependencies|on|jobs|workflows|apiVersion|kind|openapi|swagger)\s*:/m, 14],
      [/^[a-zA-Z_][\w-]*:\s*(?:\n[ \t]+-?\s*\w+:|\S+)/m, 9]
    ],
    weak: [[/^[ \t]*-\s+\w+:/m, 7]],
    negative: [[/[;{}]|\b(?:def|function|const|class|import|FROM)\b/, 18]],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "toml",
    defaultExt: ".toml",
    fallbackBase: "config",
    isDocument: true,
    strong: [
      [/^\s*\[(?:package|dependencies|tool\.[\w.-]+|build-system)\]\s*$/m, 20],
      [/^\s*[a-zA-Z_][\w-]*\s*=\s*(?:"[^"]*"|\[[^\]]*\])\s*$/m, 10]
    ],
    weak: [],
    negative: [[/[;{}]|\bdef\b|\bimport\b/, 16]],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "markdown",
    defaultExt: ".md",
    fallbackBase: "notes",
    isDocument: true,
    strong: [
      [/^#{1,6}\s+\S+[\s\S]{0,1200}(?:\[[^\]]+\]\([^)]+\)|^```|^[-*]\s+\[[ xX]\])/m, 18],
      [/^\|[^|\n]+\|[^|\n]+\|\s*\n\|[-:|\s]+\|/m, 16],
      [/^#{1,3}\s+\S+[\s\S]{0,600}\n[ \t]*\n\S+/m, 14]
    ],
    weak: [
      [/^#{1,3}\s+\S+/m, 8],
      [/^[-*]\s+\S+/m, 4]
    ],
    negative: [[/#\s*(?:include|define|ifdef|pragma)\b|^\s*(?:FROM|import|const|def|class)\b/m, 16]],
    conventions: { defaultStyle: "kebab" }
  }
];

// src/langs/profilesExtra.ts
var EXTRA_PROFILES = [
  {
    id: "csv",
    defaultExt: ".csv",
    fallbackBase: "data",
    isDocument: true,
    customValidator: (trimmed) => {
      const lines = trimmed.split(`
`).filter((l) => l.trim().length > 0).slice(0, 6);
      if (lines.length < 2)
        return 0;
      const firstCols = lines[0].split(",").length;
      if (firstCols < 2 || firstCols > 40)
        return 0;
      const consistent = lines.every((l) => l.split(",").length === firstCols);
      if (!consistent)
        return 0;
      const looksLikeCode = /[;{}]/.test(lines[0]);
      return looksLikeCode ? 0 : 18;
    },
    strong: [],
    weak: [],
    negative: [[/[;{}]|\b(?:const|let|var|def|function|import)\b/, 20]],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "log",
    defaultExt: ".log",
    fallbackBase: "app",
    isDocument: true,
    strong: [
      [/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[\d.,Z+-]*\s+(?:ERROR|WARN|INFO|DEBUG|TRACE|FATAL)\b/m, 22],
      [/^\[(?:ERROR|WARN|INFO|DEBUG|TRACE|FATAL)\]\s+/m, 16]
    ],
    weak: [[/\b(?:Exception|Traceback|at\s+[A-Za-z0-9_.]+\([^)]+:\d+:\d+\))\b/, 8]],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "graphql",
    defaultExt: ".graphql",
    fallbackBase: "schema",
    strong: [
      [/^\s*(?:type|input|interface|enum|scalar)\s+[A-Z]\w*\s*(?:implements\s+[A-Z]\w*\s*)?\{/m, 18],
      [/^\s*(?:query|mutation|subscription)\s+[A-Z]\w*\s*[({]/m, 20]
    ],
    weak: [[/\b[a-z]\w*\s*:\s*(?:ID|String|Int|Float|Boolean|\[[^\]]+\])!?/, 8]],
    conventions: { defaultStyle: "camel" }
  },
  {
    id: "protobuf",
    defaultExt: ".proto",
    fallbackBase: "schema",
    strong: [
      [/^\s*syntax\s*=\s*["']proto[23]["']\s*;/m, 26],
      [/^\s*(?:message|service)\s+[A-Z]\w*\s*\{/m, 18]
    ],
    weak: [[/\b(?:rpc\s+\w+\s*\(|repeated\s+\w+\s+\w+\s*=\s*\d+;)/, 12]],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "prisma",
    defaultExt: ".prisma",
    fallbackBase: "schema",
    strong: [
      [/^\s*(?:generator\s+client|datasource\s+db)\s*\{/m, 26],
      [/^\s*model\s+[A-Z]\w*\s*\{[\s\S]{0,600}@id\b/m, 22]
    ],
    weak: [[/@(?:default|unique|relation|map)\(/, 10]],
    conventions: { defaultStyle: "camel" }
  },
  {
    id: "hcl",
    defaultExt: ".tf",
    fallbackBase: "main",
    strong: [
      [/^\s*(?:resource|data|variable|output|provider|terraform|module)\s+(?:"[^"]+"\s*)?\{/m, 22]
    ],
    weak: [[/^\s*[a-z_]\w*\s*=\s*(?:"[^"]*"|var\.\w+)/m, 8]],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "latex",
    defaultExt: ".tex",
    fallbackBase: "document",
    isDocument: true,
    strong: [
      [/\\documentclass(?:\[[^\]]*\])?\{/, 26],
      [/\\begin\{document\}|\\end\{document\}/, 24]
    ],
    weak: [[/\\(?:section|subsection|usepackage|title|author)\{/, 10]],
    conventions: { defaultStyle: "kebab" }
  }
];

// src/langs/profilesJvmMobile.ts
var JVM_AND_MOBILE_PROFILES = [
  {
    id: "dart",
    defaultExt: ".dart",
    fallbackBase: "main",
    exclusiveWith: ["java", "csharp", "kotlin", "typescript", "javascript", "tsx", "jsx"],
    shebang: [/^#!.*\bdart\b/i],
    prefersHeaderLeafFirst: true,
    strong: [
      [/\bimport\s+['"]package:[^'"]+\.dart['"]\s*;/, 22],
      [/\bimport\s+['"]dart:[^'"]+['"]\s*;/, 22],
      [/\b(?:StatelessWidget|StatefulWidget|BuildContext|Widget\s+build\s*\()/, 22],
      [/\bFuture<[^>]+>\s+\w+\s*\(/, 18],
      [/\brequired\s+this\./, 18],
      [/\bextends\s+State<[^>]+>/, 20],
      [/\bclass\s+[A-Z]\w*\s+extends\s+[A-Z]\w*\s+with\s+[A-Z]\w*/, 18],
      [/\b(?:final|var|const)\s+(?:Map|List|Set|Future|Stream|Iterable)<[^>]+>\s+_?[a-zA-Z]\w*\s*=/, 18]
    ],
    weak: [
      [/\bvoid\s+main\s*\(/, 11],
      [/\bvoid\s+[a-z_]\w*\s*\([^)]*\)\s*(?:async\s*)?\{/, 7],
      [/\b(?:final|var|const)\s+[A-Z][A-Za-z0-9_?<>]*\s+_?[a-zA-Z]\w*\s*=/, 10],
      [/\blate\s+(?:final\s+)?[A-Z]\w*/, 10],
      [/@override\b/, 8],
      [/\brunApp\s*\(/, 14]
    ],
    negative: [
      [/\bconsole\.log\b|\bfunction\s+\w+|\bexport\s+(?:default|const|function|class)\b/, 14]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: {
      pattern: /\b(?:void|Future<[^>]+>)\s+main\s*\(/,
      fileName: "main.dart"
    }
  },
  {
    id: "csharp",
    defaultExt: ".cs",
    fallbackBase: "Program",
    exclusiveWith: ["java", "kotlin", "go", "dart"],
    strong: [
      [/\busing\s+System(?:\.[A-Za-z_]\w*)*\s*;/, 22],
      [/\bnamespace\s+[A-Z][\w.]*\s*(?:\{|;)/, 20],
      [/\bConsole\.Write(?:Line)?\s*\(/, 18],
      [/\b(?:async\s+Task(?:<[^>]+>)?|IActionResult|IEnumerable<|var\s+\w+\s*=\s*new\s+)/, 14],
      [/\bpublic\s+\w+\s+[A-Z]\w*\s*\{\s*get;\s*(?:private\s+|init\s+|set\s*;)/, 18]
    ],
    weak: [
      [/\busing\s+[A-Z][\w.]*\s*;/, 10],
      [/\b(?:string|bool)\[\]\s+args\b/, 12],
      [/\bpublic\s+(?:static\s+)?class\s+[A-Z]\w*/, 7]
    ],
    negative: [
      [/\bimport\s+java\.|\bSystem\.out\.print|\bpackage\s+[a-z][\w.]*\s*;/, 18]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal", functionStyle: "pascal" },
    entry: {
      pattern: /\bstatic\s+(?:async\s+)?(?:void|Task|int)\s+Main\s*\(/,
      fileName: "Program.cs"
    }
  },
  {
    id: "java",
    defaultExt: ".java",
    fallbackBase: "Main",
    exclusiveWith: ["csharp", "kotlin", "go", "dart"],
    mandatoryClassFilename: true,
    strong: [
      [/^\s*package\s+[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*\s*;/m, 22],
      [/\bpublic\s+static\s+void\s+main\s*\(\s*String/, 24],
      [/\bSystem\.out\.print(?:ln)?\s*\(/, 20],
      [/\bimport\s+(?:java|javax|jakarta|org\.junit)\./, 20]
    ],
    weak: [
      [/\bpublic\s+class\s+[A-Z]\w*/, 8],
      [/@Override\b|@Test\b/, 7]
    ],
    negative: [
      [/\busing\s+System\b|\bnamespace\s+[A-Z]|\bfunc\s+\w+\s*\(/, 20]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal", functionStyle: "camel" },
    entry: {
      pattern: /\bpublic\s+static\s+void\s+main\s*\(/,
      fileName: "Main.java"
    },
    test: {
      detectPattern: /@Test\b/,
      formatTestName: (s, ext) => s.endsWith("Test") ? `${s}${ext}` : `${s}Test${ext}`
    }
  },
  {
    id: "kotlin",
    defaultExt: ".kt",
    fallbackBase: "Main",
    exclusiveWith: ["java", "csharp", "go", "swift"],
    strong: [
      [/\bfun\s+main\s*\(/, 18],
      [/\bdata\s+class\s+[A-Z]\w*/, 20],
      [/\bimport\s+(?:kotlin|kotlinx|androidx)\./, 18],
      [/\bfun\s+\w+\s*\([^)]*\)\s*(?::\s*[A-Z][\w<>?]*)?\s*(?:\{|=)/, 14]
    ],
    weak: [
      [/\bval\s+[a-zA-Z_]\w*\s*(?::|\s*=)/, 6],
      [/\bprintln\s*\(/, 6]
    ],
    negative: [[/;\s*$/m, 6]],
    conventions: { defaultStyle: "pascal", classStyle: "pascal", functionStyle: "camel" },
    entry: {
      pattern: /\bfun\s+main\s*\(/,
      fileName: "Main.kt"
    }
  },
  {
    id: "swift",
    defaultExt: ".swift",
    fallbackBase: "main",
    exclusiveWith: ["kotlin"],
    strong: [
      [/\bimport\s+(?:SwiftUI|UIKit|Foundation)\b/, 22],
      [/\bvar\s+body\s*:\s*some\s+View\b/, 22],
      [/\bguard\s+let\b|\bstruct\s+[A-Z]\w*\s*:\s*View\b/, 18],
      [/\bfunc\s+[a-z_]\w*\s*\([^)]*\)\s*->\s*[A-Z][\w<>?[\]]*\s*\{/, 16]
    ],
    weak: [
      [/\bfunc\s+[a-z_]\w*\s*\([^)]*\)\s*(?:->\s*[A-Z]\w*)?/, 10],
      [/\blet\s+\w+\s*:/, 6]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal", functionStyle: "camel" }
  }
];

// src/langs/profilesSystems.ts
var SYSTEMS_AND_BACKEND_PROFILES = [
  {
    id: "go",
    defaultExt: ".go",
    fallbackBase: "main",
    exclusiveWith: ["java", "csharp", "kotlin", "rust"],
    strong: [
      [/^\s*package\s+[a-z_]\w*\s*(?:\/\/.*)?$/m, 18],
      [/\bfunc\s+main\s*\(\s*\)\s*\{/, 22],
      [/\bfmt\.Print(?:ln|f)?\s*\(/, 20],
      [/\bfunc\s+(?:\([^)]+\)\s*)?[A-Za-z_]\w*\s*\([^)]*\)/, 14]
    ],
    weak: [
      [/:=/, 8],
      [/\bimport\s*\(\s*\n\s*"[^"]+"/, 14]
    ],
    negative: [
      [/^\s*package\s+[a-z_][\w.]*\s*;/m, 24],
      [/\bpublic\s+class\b|\bSystem\.out\.|\busing\s+System\b/, 22]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: {
      pattern: /^\s*package\s+main\b[\s\S]*\bfunc\s+main\s*\(/m,
      fileName: "main.go"
    },
    test: {
      detectPattern: /\bfunc\s+Test[A-Z]\w*\s*\(\s*t\s+\*testing\.T\s*\)/,
      formatTestName: (s, ext) => `${s}_test${ext}`
    }
  },
  {
    id: "rust",
    defaultExt: ".rs",
    fallbackBase: "main",
    exclusiveWith: ["go", "c", "cpp"],
    strong: [
      [/\bfn\s+main\s*\(\s*\)/, 20],
      [/\blet\s+mut\s+\w+/, 18],
      [/\bprintln!\s*\(/, 18],
      [/\buse\s+std::/, 18],
      [/\bimpl(?:<[^>]+>)?\s+[A-Z]\w*/, 16]
    ],
    weak: [
      [/\b(?:pub\s+)?fn\s+[a-z_]\w*\s*\(/, 12],
      [/\b(?:pub\s+)?struct\s+[A-Z]\w*/, 10],
      [/\bmatch\s+\w+\s*\{/, 9]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: { pattern: /\bfn\s+main\s*\(\s*\)/, fileName: "main.rs" }
  },
  {
    id: "python",
    defaultExt: ".py",
    fallbackBase: "main",
    exclusiveWith: ["javascript", "typescript", "ruby", "shell"],
    shebang: [/^#!.*\bpython[23]?\b/i],
    strong: [
      [/\bdef\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*(?:->\s*[\w[\], ]+)?\s*:/, 18],
      [/if\s+__name__\s*==\s*['"]__main__['"]\s*:/, 22],
      [/^\s*from\s+[a-zA-Z_][\w.]*\s+import\s+/m, 16],
      [/^\s*import\s+(?:os|sys|json|re|math|time|datetime|pathlib|typing|collections|asyncio|pytest|unittest|requests|numpy|pandas)(?:\s*,|\s+as\b|\s*$)/m, 18]
    ],
    weak: [
      [/^\s*import\s+[a-zA-Z_]\w*(?:\s+as\s+\w+)?\s*(?:#.*)?$/m, 11],
      [/\bprint\s*\(/, 8],
      [/\b(?:os|sys|json|pathlib|re)\.\w+\s*\(/, 10],
      [/\belif\s+.+:|@\w+(?:\([^)]*\))?\s*\n\s*def\b/, 12]
    ],
    negative: [
      [/^\s*(?:const|let|var|package|using)\s+/m, 14],
      [/;\s*$/m, 10]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: {
      pattern: /if\s+__name__\s*==\s*['"]__main__['"]\s*:/,
      fileName: "main.py",
      altFileNames: ["app.py"]
    },
    test: {
      detectPattern: /(?:^\s*import\s+pytest\b|\bdef\s+test_[a-zA-Z0-9_]+\s*\()/m,
      subjectImportPattern: /^\s*from\s+\.?([a-zA-Z0-9_]+)\s+import\b/m,
      formatTestName: (s, ext) => s.startsWith("test_") ? `${s}${ext}` : `test_${s}${ext}`
    }
  },
  {
    id: "cpp",
    defaultExt: ".cpp",
    fallbackBase: "main",
    exclusiveWith: ["c", "java", "csharp", "rust"],
    strong: [
      [/#include\s*<(?:iostream|vector|string|map|unordered_map|algorithm|memory|sstream)>/, 24],
      [/\bstd::(?:cout|cin|string|vector|unique_ptr|shared_ptr)/, 22],
      [/\busing\s+namespace\s+std\s*;/, 20]
    ],
    weak: [
      [/\btemplate\s*<[^>]+>/, 10],
      [/\bint\s+main\s*\(/, 6]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: { pattern: /\bint\s+main\s*\(/, fileName: "main.cpp" }
  },
  {
    id: "c",
    defaultExt: ".c",
    fallbackBase: "main",
    exclusiveWith: ["cpp", "rust"],
    strong: [
      [/#include\s*<(?:stdio|stdlib|string|stdint|stdbool|math|unistd)\.h>/, 22],
      [/\b(?:printf|scanf|fprintf|malloc|calloc|free)\s*\(/, 16]
    ],
    weak: [[/\bint\s+main\s*\(/, 8]],
    negative: [[/\bstd::|<(?:iostream|vector)>/, 20]],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" },
    entry: { pattern: /\bint\s+main\s*\(/, fileName: "main.c" }
  },
  {
    id: "php",
    defaultExt: ".php",
    fallbackBase: "index",
    modelines: [/<\?(?:php|=)/i],
    strong: [
      [/<\?(?:php|=)/i, 24],
      [/\$this->\w+/, 16]
    ],
    weak: [[/\$[a-zA-Z_]\w*\s*=/, 10]],
    conventions: { defaultStyle: "pascal", classStyle: "pascal", functionStyle: "camel" }
  },
  {
    id: "ruby",
    defaultExt: ".rb",
    fallbackBase: "main",
    shebang: [/^#!.*\bruby\b/i],
    strong: [
      [/\bdef\s+[a-z_]\w*(?:\([^)]*\))?\s*\n[\s\S]{0,600}\bend\b/, 16],
      [/\bclass\s+[A-Z]\w*(?:\s*<\s*[A-Z]\w*)?\s*\n[\s\S]{0,800}\bend\b/, 16],
      [/\battr_(?:accessor|reader|writer)\b/, 18]
    ],
    weak: [
      [/\bputs\s+/, 8],
      [/\brequire(?:_relative)?\s+['"]/, 8]
    ],
    conventions: { defaultStyle: "snake", classStyle: "snake", functionStyle: "snake" }
  },
  {
    id: "sql",
    defaultExt: ".sql",
    fallbackBase: "schema",
    strong: [
      [/\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?TABLE|ALTER\s+TABLE|SELECT\s+[\s\S]{1,120}\bFROM|INSERT\s+INTO)\b/i, 20],
      [/\b(?:PRIMARY\s+KEY|FOREIGN\s+KEY|NOT\s+NULL|VARCHAR|AUTOINCREMENT)\b/i, 12]
    ],
    weak: [],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "shell",
    defaultExt: ".sh",
    fallbackBase: "script",
    shebang: [/^#!.*\b(?:bash|sh|zsh|ash)\b/i],
    strong: [
      [/^#!.*\b(?:bash|sh|zsh|ash)\b/im, 24],
      [/\b(?:if\s+\[|fi\b|done\b|esac\b|\becho\s+["'$])/, 14]
    ],
    weak: [
      [/\bexport\s+[A-Z_][A-Z0-9_]*=/, 10],
      [/\bchmod\s+/, 8]
    ],
    negative: [[/^\s*FROM\s+[a-zA-Z0-9._/-]+/m, 14]],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "dockerfile",
    defaultExt: "",
    fallbackBase: "Dockerfile",
    strong: [
      [/^\s*FROM\s+(?:--platform=\S+\s+)?[a-zA-Z0-9._/${}:-]+(?:\s+AS\s+\w+)?\s*$/im, 26],
      [/^\s*(?:WORKDIR|ENTRYPOINT|CMD|EXPOSE|COPY|ADD|ENV|ARG)\s+/m, 16]
    ],
    weak: [[/^\s*RUN\s+/m, 8]],
    conventions: { defaultStyle: "raw" }
  },
  {
    id: "groovy",
    defaultExt: ".gradle",
    fallbackBase: "build",
    strong: [
      [/\bplugins\s*\{[\s\S]*\bid\s*(?:\(|['"])/, 20],
      [/\b(?:implementation|testImplementation|compileOnly)\s*(?:\(|['"])/, 18]
    ],
    weak: [[/\bdependencies\s*\{/, 10]],
    conventions: { defaultStyle: "camel" }
  }
];

// src/langs/profilesWeb.ts
var JSX_GENERIC_PENALTY_RE = /\b[A-Za-z_]\w*<[A-Z]\w*\s*(?:,\s*[A-Za-z_]\w*\s*)*>/;
var WEB_AND_DATA_PROFILES = [
  {
    id: "tsx",
    defaultExt: ".tsx",
    fallbackBase: "Component",
    exclusiveWith: ["jsx", "html", "vue", "svelte", "astro"],
    strong: [
      [/:\s*React\.(?:FC|ReactNode|ReactElement|ComponentType)\b/, 20],
      [/\buse(?:State|Ref|Callback|Memo)<[^>]+>/, 18],
      [/\bclassName\s*=[\s\S]{0,400}:\s*(?:string|number|boolean|React\.)/, 18],
      [/\b(?:return\s*\(|=>\s*\()\s*<[A-Za-z][A-Za-z0-9.]*(?:\s|>|\/>)/, 16]
    ],
    weak: [
      [/\b(?:import\s+React\b|\bfrom\s+['"]react['"]|\bclassName\s*=)/, 8],
      [/<\/[A-Za-z][A-Za-z0-9.]*>|<\/>/, 7],
      [/:\s*(?:string|number|boolean|void|unknown)\b/, 6]
    ],
    negative: [
      [JSX_GENERIC_PENALTY_RE, 10],
      [/\b(?:final|late|required\s+this\.|StatelessWidget|StatefulWidget)\b/, 16]
    ],
    conventions: { defaultStyle: "camel", classStyle: "pascal", functionStyle: "camel" },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? "spec" : "test"}${ext}`
    }
  },
  {
    id: "jsx",
    defaultExt: ".jsx",
    fallbackBase: "Component",
    exclusiveWith: ["tsx", "html", "vue", "svelte", "astro"],
    strong: [
      [/(?:\bimport\s+React\b|\bfrom\s+['"]react['"])[\s\S]{0,800}<(?:[A-Z]\w*|[a-z]+)(?:\s|>|\/>)/, 18],
      [/\bexport\s+(?:default\s+)?function\s+[A-Z]\w*\s*\([^)]*\)[\s\S]{0,500}return\s*\([\s\S]{0,300}</, 18],
      [/\bclassName\s*=\s*(?:\{|["'])/, 14]
    ],
    weak: [
      [/<\/[A-Za-z][A-Za-z0-9.]*>|<\/>/, 7],
      [/\b(?:useState|useEffect|useCallback|useMemo)\s*\(/, 8],
      [/\bconst\s+[A-Z]\w*\s*=\s*\([^)]*\)\s*=>/, 5]
    ],
    negative: [
      [/:\s*(?:string|number|boolean|React\.FC)\b|\binterface\s+[A-Z]/, 14],
      [JSX_GENERIC_PENALTY_RE, 10]
    ],
    conventions: { defaultStyle: "camel", classStyle: "pascal", functionStyle: "camel" },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? "spec" : "test"}${ext}`
    }
  },
  {
    id: "typescript",
    defaultExt: ".ts",
    fallbackBase: "index",
    exclusiveWith: ["javascript", "java", "csharp", "dart", "vue", "svelte", "astro"],
    strong: [
      [/\b(?:export\s+)?interface\s+[A-Z]\w*\s*(?:<[^>]+>)?\s*\{/, 16],
      [/\b(?:export\s+)?type\s+[A-Z]\w*\s*(?:<[^>]+>)?\s*=/, 15],
      [/\bimport\s+type\s+/, 16],
      [/:\s*(?:string|number|boolean|void|unknown|never|any|Record<|Promise<)\b/, 12],
      [/\bas\s+const\b|\benum\s+[A-Z]\w*\s*\{/, 12]
    ],
    weak: [
      [/\b(?:export\s+(?:default|const|function|class|async)|import\s+.+\s+from\s+['"])/, 5],
      [/\b(?:const|let)\s+\w+\s*:/, 6]
    ],
    negative: [
      [/\b(?:final|late)\s+[A-Z][\w<>, ]*\s+\w+\s*=|\brequired\s+this\./, 16]
    ],
    conventions: { defaultStyle: "camel", classStyle: "pascal", functionStyle: "camel" },
    entry: { pattern: /\b(?:app|server)\.listen\s*\(/, fileName: "server.ts" },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`]/,
      subjectImportPattern: /import\s+(?:[^'"]+\s+from\s+)?['"]\.\/([^/'"]+)['"]/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? "spec" : "test"}${ext}`
    }
  },
  {
    id: "javascript",
    defaultExt: ".js",
    fallbackBase: "index",
    exclusiveWith: ["typescript", "python", "vue", "svelte", "astro"],
    shebang: [/^#!.*\bnode\b/i],
    strong: [
      [/\b(?:module\.exports|exports\.\w+\s*=|require\s*\(\s*['"])/, 16],
      [/\bexport\s+(?:default\s+|const\s+|function\s+|class\s+)/, 10],
      [/\bconsole\.(?:log|error|warn)\s*\(/, 9],
      [/\b(?:document|window)\.(?:querySelector|getElementById|addEventListener)/, 12],
      [/\b(?:describe|it|test)\s*\(\s*['"`][\s\S]{0,400}\bexpect\s*\(/, 16]
    ],
    weak: [
      [/\b(?:const|let|var)\s+[a-zA-Z_$]\w*\s*=/, 7],
      [/\bfunction\s+[a-zA-Z_$]\w*\s*\(/, 7],
      [/=>\s*\{/, 6]
    ],
    negative: [
      [/\binterface\s+[A-Z]\w*|\bimport\s+type\b|:\s*(?:string|number|boolean)\b/, 14]
    ],
    conventions: { defaultStyle: "camel", classStyle: "pascal", functionStyle: "camel" },
    entry: {
      pattern: /\b(?:app|server|http)\.createServer|\b(?:app|server)\.listen\s*\(/,
      fileName: "server.js"
    },
    test: {
      detectPattern: /\b(?:describe|it|test)\s*\(\s*['"`][\s\S]{0,600}\bexpect\s*\(/,
      subjectImportPattern: /(?:require\s*\(\s*['"]\.\/([^/'"]+)['"]|from\s+['"]\.\/([^/'"]+)['"])/,
      formatTestName: (s, ext, useSpec) => `${s}.${useSpec ? "spec" : "test"}${ext}`
    }
  },
  {
    id: "vue",
    defaultExt: ".vue",
    fallbackBase: "AppView",
    isSfc: true,
    exclusiveWith: ["html", "svelte", "astro"],
    strong: [
      [/<template\b[^>]*>/i, 18],
      [/<script\b[^>]*>/i, 14],
      [/\b(?:defineProps|defineEmits|defineOptions|defineExpose)\b/, 18]
    ],
    weak: [
      [/\b(?:ref|computed|reactive|watch)\s*\(/, 8],
      [/\bv-(?:for|if|else|model|show|bind|on)\b/, 10],
      [/<style\b[^>]*scoped[^>]*>/i, 12]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal" }
  },
  {
    id: "svelte",
    defaultExt: ".svelte",
    fallbackBase: "AppView",
    isSfc: true,
    exclusiveWith: ["html", "vue", "astro"],
    strong: [
      [/\{#(?:if|each|await|key)\b/, 20],
      [/\{@html\b|\$state\s*\(/, 18],
      [/^\s*\$:\s+/m, 14]
    ],
    weak: [
      [/\b(?:on:[a-z]+|bind:[a-z]+)=/, 10],
      [/<script\b[^>]*>[\s\S]*<\/script>[\s\S]*<style\b/i, 8]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal" }
  },
  {
    id: "astro",
    defaultExt: ".astro",
    fallbackBase: "PageView",
    isSfc: true,
    exclusiveWith: ["html", "vue", "svelte", "markdown"],
    strong: [
      [/^---\s*\r?\n[\s\S]{1,3000}?\b(?:const|let|import|export|interface|type)\b[\s\S]{0,3000}?\r?\n---\s*\r?\n[\s\S]*<[a-zA-Z]/, 26],
      [/\bAstro\.(?:props|glob|params|url|redirect)\b/, 22]
    ],
    weak: [
      [/<style\s+is:global\b|<script\s+is:inline\b/i, 12]
    ],
    conventions: { defaultStyle: "pascal", classStyle: "pascal" }
  },
  {
    id: "html",
    defaultExt: ".html",
    fallbackBase: "index",
    isDocument: true,
    exclusiveWith: ["tsx", "jsx", "xml", "vue", "svelte", "astro"],
    strong: [
      [/<!DOCTYPE\s+html/i, 26],
      [/<html\b[\s\S]*<\/html>/i, 22],
      [/<(?:head|body|title|meta|link)\b[^>]*>/i, 12]
    ],
    weak: [
      [/<\/(?:div|span|p|h[1-6]|ul|li|section|header|footer|main|button|form|a)\s*>/i, 8]
    ],
    negative: [
      [/\bclassName\s*=|\bfrom\s+['"]react['"]/, 18],
      [/^<template(?:\s|>)/im, 16],
      [/\{#(?:if|each|await)\b/, 16]
    ],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "xml",
    defaultExt: ".xml",
    fallbackBase: "layout",
    isDocument: true,
    exclusiveWith: ["html"],
    modelines: [/^<\?xml\b/im],
    strong: [
      [/^<\?xml\b/im, 20],
      [/xmlns:android=["']http:\/\/schemas\.android\.com/, 24],
      [/<(?:manifest|application|LinearLayout|ConstraintLayout|RelativeLayout|FrameLayout|ScrollView|androidx\.\w+)\b/, 20],
      [/^<svg\b[^>]*xmlns=/im, 18]
    ],
    weak: [[/android:(?:layout_width|layout_height|id|text)=/, 12]],
    conventions: { defaultStyle: "snake" }
  },
  {
    id: "scss",
    defaultExt: ".scss",
    fallbackBase: "styles",
    exclusiveWith: ["css"],
    strong: [
      [/\$[a-zA-Z_-][\w-]*\s*:/, 16],
      [/@(?:mixin|include|extend|use|forward)\b/, 18],
      [/&\s*[:.[\w-]/, 14]
    ],
    weak: [[/(?:display|color|margin|padding|font-size|background)\s*:\s*[^;]+;/, 6]],
    conventions: { defaultStyle: "kebab" }
  },
  {
    id: "css",
    defaultExt: ".css",
    fallbackBase: "styles",
    exclusiveWith: ["scss"],
    strong: [
      [/(?:^|\n)\s*(?::root|[.#@a-zA-Z][\w\-*, >:()[\].]*)\s*\{[^}]*(?:display|color|margin|padding|font-size|background|flex|grid|border|position)\s*:[^;]+;/m, 18],
      [/@media\s*\([^)]+\)\s*\{/, 16]
    ],
    weak: [[/--[a-zA-Z0-9_-]+\s*:\s*[^;]+;/, 10]],
    negative: [[/\$[a-zA-Z_-][\w-]*\s*:|@mixin\b|@include\b/, 15]],
    conventions: { defaultStyle: "kebab" }
  }
];

// src/langs/index.ts
var ALL_PROFILES = [
  ...WEB_AND_DATA_PROFILES,
  ...DATA_AND_DOC_PROFILES,
  ...JVM_AND_MOBILE_PROFILES,
  ...SYSTEMS_AND_BACKEND_PROFILES,
  ...EXTRA_PROFILES
];
var PROFILE_BY_ID = new Map(ALL_PROFILES.map((p) => [p.id.toLowerCase(), p]));
var DEFAULT_CATALOG = createDefaultLanguageCatalog();
function getAllLanguageProfiles() {
  return ALL_PROFILES;
}
function getLanguageProfileById(langId, catalog = DEFAULT_CATALOG) {
  if (!langId)
    return;
  const resolved = resolveProfileIdFromHint(langId, catalog);
  return resolved ? PROFILE_BY_ID.get(resolved) : undefined;
}
function resolveProfileIdFromHint(hint, catalog = DEFAULT_CATALOG) {
  if (!hint)
    return null;
  const lower = hint.trim().toLowerCase().replace(/^\./, "");
  if (!lower)
    return null;
  if (PROFILE_BY_ID.has(lower))
    return lower;
  const aliasId = catalog.aliasToId(lower);
  if (aliasId && PROFILE_BY_ID.has(aliasId))
    return aliasId;
  const fallbackAlias = DEFAULT_CATALOG.aliasToId(lower);
  if (fallbackAlias && PROFILE_BY_ID.has(fallbackAlias))
    return fallbackAlias;
  const byExt = catalog.byExtension(`.${lower}`);
  for (const id of byExt) {
    if (PROFILE_BY_ID.has(id))
      return id;
  }
  return null;
}
function resolveExtensionForProfile(profile) {
  return profile.defaultExt;
}
function getProfileByExtension(ext, catalog = DEFAULT_CATALOG) {
  if (!ext)
    return;
  const clean = (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase();
  if (clean === ".tsx")
    return PROFILE_BY_ID.get("tsx");
  if (clean === ".jsx")
    return PROFILE_BY_ID.get("jsx");
  if (clean === ".gradle")
    return PROFILE_BY_ID.get("groovy");
  const langs = catalog.byExtension(clean);
  for (const id of langs) {
    const p = PROFILE_BY_ID.get(id);
    if (p)
      return p;
  }
  return ALL_PROFILES.find((p) => p.defaultExt === clean);
}
function mergeKnownExtensions(catalog) {
  const merged = new Set(DEFAULT_CATALOG.knownExtensions());
  for (const ext of catalog.knownExtensions()) {
    merged.add(ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`);
  }
  return merged;
}

// src/detect/structure.ts
var KNOWN_SFC_TAGS = new Set(["template", "script", "style"]);
function skipQuoted(text, idx) {
  const quote = text[idx];
  let i = idx + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote)
      return i + 1;
    i += 1;
  }
  return text.length;
}
function scanTopLevelSfcBlocks(rawSample) {
  const sample = rawSample.slice(0, THRESHOLDS.maxStructureScanBytes);
  const blocks = [];
  let i = 0;
  while (i < sample.length && blocks.length < 16) {
    if (sample.startsWith("<!--", i)) {
      const endComment = sample.indexOf("-->", i + 4);
      if (endComment < 0)
        break;
      i = endComment + 3;
      continue;
    }
    if (sample[i] !== "<") {
      i += 1;
      continue;
    }
    const openMatch = /^<(template|script|style)\b/i.exec(sample.slice(i, i + 24));
    if (!openMatch) {
      i += 1;
      continue;
    }
    const tag = openMatch[1].toLowerCase();
    if (!KNOWN_SFC_TAGS.has(tag)) {
      i += 1;
      continue;
    }
    let j = i + openMatch[0].length;
    while (j < sample.length) {
      const ch = sample[j];
      if (ch === '"' || ch === "'") {
        j = skipQuoted(sample, j);
        continue;
      }
      if (ch === ">")
        break;
      j += 1;
    }
    if (j >= sample.length)
      break;
    const attrs = sample.slice(i + openMatch[0].length, j).trim();
    const contentStart = j + 1;
    const closeToken = `</${tag}`;
    const lowerSample = sample.toLowerCase();
    let depth = 1;
    let cursor = contentStart;
    let closeStart = -1;
    let closeEnd = -1;
    while (cursor < sample.length && depth > 0) {
      const nextOpen = lowerSample.indexOf(`<${tag}`, cursor);
      const nextClose = lowerSample.indexOf(closeToken, cursor);
      if (nextClose < 0)
        break;
      if (nextOpen >= 0 && nextOpen < nextClose && /[\s>/]/.test(sample[nextOpen + tag.length + 1] ?? "")) {
        depth += 1;
        cursor = nextOpen + tag.length + 1;
        continue;
      }
      const afterClose = sample.indexOf(">", nextClose + closeToken.length);
      if (afterClose < 0)
        break;
      depth -= 1;
      if (depth === 0) {
        closeStart = nextClose;
        closeEnd = afterClose + 1;
        break;
      }
      cursor = afterClose + 1;
    }
    if (closeStart < 0) {
      i = contentStart;
      continue;
    }
    blocks.push({
      tag,
      attrs,
      start: i,
      end: closeEnd,
      content: sample.slice(contentStart, closeStart)
    });
    i = closeEnd;
  }
  return blocks;
}
function parseTagAttrs(rawAttrs) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(rawAttrs)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4];
    attrs[key] = val !== undefined ? val : true;
  }
  return attrs;
}
function detectStructuralMatches(rawSample) {
  const sample = rawSample.slice(0, THRESHOLDS.maxStructureScanBytes);
  const matches = [];
  const blocks = scanTopLevelSfcBlocks(sample);
  const distinctTags = new Set(blocks.map((b) => b.tag));
  const hasSvelteSyntax = /\{#(?:if|each|await|key)\b/.test(sample) || /\{@html\b/.test(sample) || /\b(?:on:[a-z]+|bind:[a-z]+)=/.test(sample) || /^\s*\$:\s+/m.test(sample) || /\$state\s*\(/.test(sample);
  const hasVueSyntax = /\bv-(?:for|if|else|else-if|model|show|bind|on|slot)\b/.test(sample) || /\b(?:defineProps|defineEmits|defineOptions|defineExpose)\b/.test(sample) || blocks.some((b) => b.tag === "script" && /\bsetup\b/i.test(b.attrs)) || blocks.some((b) => b.tag === "style" && /\bscoped\b/i.test(b.attrs));
  if (distinctTags.size >= 2 && (distinctTags.has("template") || hasVueSyntax && !hasSvelteSyntax)) {
    const scriptBlock = blocks.find((b) => b.tag === "script");
    matches.push({
      langId: "vue",
      boost: WEIGHTS.structureBoostVue,
      suppress: ["typescript", "javascript", "tsx", "jsx", "html", "xml", "svelte"],
      detail: `sfc:${Array.from(distinctTags).join("+")}`,
      attrs: scriptBlock ? parseTagAttrs(scriptBlock.attrs) : undefined
    });
  } else if (hasSvelteSyntax && (distinctTags.has("script") || distinctTags.has("style") || /<[a-zA-Z]/.test(sample)) && !distinctTags.has("template")) {
    matches.push({
      langId: "svelte",
      boost: WEIGHTS.structureBoostSvelte,
      suppress: ["typescript", "javascript", "tsx", "jsx", "html", "xml", "vue"],
      detail: "sfc:svelte"
    });
  }
  const astroMatch = /^---\r?\n[\s\S]{1,4000}?\r?\n---\s*\r?\n([\s\S]+)/.exec(sample.trimStart());
  if (astroMatch && /<[A-Za-z][A-Za-z0-9-]*[\s>/]/.test(astroMatch[1])) {
    const frontmatter = sample.trimStart().slice(0, sample.trimStart().indexOf("---", 3));
    const looksLikeYamlFrontmatter = !/\b(?:const|let|import|export|interface|type)\b/.test(frontmatter);
    if (!looksLikeYamlFrontmatter) {
      matches.push({
        langId: "astro",
        boost: WEIGHTS.structureBoostAstro,
        suppress: ["typescript", "javascript", "tsx", "jsx", "html", "markdown", "yaml"],
        detail: "frontmatter+markup"
      });
    }
  }
  const hasImportExport = /^(?:import|export)\s+.+/m.test(sample);
  const hasMdHeading = /^#{1,6}\s+\S+/m.test(sample);
  const hasJsxTag = /<[A-Z][A-Za-z0-9]*[\s>/]/.test(sample);
  if (hasImportExport && hasMdHeading && (hasJsxTag || !/\{/.test(sample.replace(/import\s*\{[^}]*\}/g, "")))) {
    matches.push({
      langId: "mdx",
      boost: WEIGHTS.structureBoostMdx,
      suppress: ["markdown", "tsx", "jsx", "typescript", "javascript"],
      detail: "import+markdown"
    });
  }
  return matches;
}

// src/detect/detect.ts
function detectLanguages(input) {
  const { preprocess, headerExtHint, projectDominantExt } = input;
  const catalog = input.catalog ?? createDefaultLanguageCatalog();
  const sample = preprocess.analysisSample;
  const firstLine = sample.split(`
`)[0]?.trim() ?? "";
  const trimmed = sample.trim();
  const headerProfile = getProfileByExtension(headerExtHint, catalog);
  const fenceProfileId = resolveProfileIdFromHint(preprocess.fenceLangHint, catalog);
  const projectProfile = getProfileByExtension(projectDominantExt, catalog);
  const structureMatches = preprocess.documentShape === "mixed" ? [] : detectStructuralMatches(sample);
  const structureBoostByLang = new Map;
  const structurePenaltyByLang = new Map;
  for (const sm of structureMatches) {
    structureBoostByLang.set(sm.langId, { boost: sm.boost, detail: sm.detail });
    for (const target of sm.suppress ?? []) {
      structurePenaltyByLang.set(target, (structurePenaltyByLang.get(target) ?? 0) + WEIGHTS.structureSuppressPenalty);
    }
  }
  const scored = [];
  for (const profile of getAllLanguageProfiles()) {
    let score = 0;
    let hasStrongEvidence = false;
    const evidence = [];
    const sm = structureBoostByLang.get(profile.id);
    if (sm) {
      score += sm.boost;
      hasStrongEvidence = true;
      evidence.push(`structure:${sm.detail}`);
    }
    for (const re of profile.shebang ?? []) {
      if (re.test(firstLine)) {
        score += 24;
        hasStrongEvidence = true;
        evidence.push(`shebang:${re.source.slice(0, 28)}`);
        break;
      }
    }
    for (const re of profile.modelines ?? []) {
      if (re.test(sample)) {
        score += 22;
        hasStrongEvidence = true;
        evidence.push(`modeline:${re.source.slice(0, 28)}`);
        break;
      }
    }
    if (profile.customValidator && trimmed) {
      const bonus = profile.customValidator(trimmed);
      if (bonus > 0) {
        score += bonus;
        hasStrongEvidence = true;
        evidence.push("structural-validator");
      }
    }
    for (const [re, pts] of profile.strong) {
      if (re.test(sample)) {
        score += pts;
        hasStrongEvidence = true;
        evidence.push(`strong:${re.source.slice(0, 32)}`);
      }
    }
    for (const [re, pts] of profile.weak) {
      if (re.test(sample)) {
        score += pts;
        evidence.push(`weak:${re.source.slice(0, 32)}`);
      }
    }
    for (const [re, penalty] of profile.negative ?? []) {
      if (re.test(sample)) {
        score -= penalty;
      }
    }
    const structPenalty = structurePenaltyByLang.get(profile.id) ?? 0;
    if (structPenalty > 0) {
      score -= structPenalty;
    }
    if (preprocess.documentShape === "mixed") {
      if (profile.id === "markdown") {
        score += 36;
        hasStrongEvidence = true;
        evidence.push("document-shape:mixed");
      } else if (!profile.isDocument) {
        score -= 30;
      }
    }
    if (headerProfile?.id === profile.id) {
      score += 26;
      hasStrongEvidence = true;
      evidence.push("header-ext-hint");
    } else if (fenceProfileId === profile.id) {
      score += 24;
      hasStrongEvidence = true;
      evidence.push("fence-lang-hint");
    } else if (projectProfile?.id === profile.id && score > 0) {
      score += 5;
      evidence.push("project-ext-hint");
    }
    if (score > 0) {
      scored.push({
        id: profile.id,
        ext: resolveExtensionForProfile(profile),
        score,
        confidence: 0,
        evidence,
        hasStrongEvidence
      });
    }
  }
  if (scored.length === 0) {
    if (headerProfile) {
      const fallbackDetected = {
        id: headerProfile.id,
        ext: resolveExtensionForProfile(headerProfile),
        score: 20,
        confidence: 72,
        evidence: ["header-ext-hint"],
        hasStrongEvidence: true
      };
      return { primary: fallbackDetected, topLanguages: [fallbackDetected] };
    }
    return { primary: null, topLanguages: [] };
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const second = scored[1];
  const calcConfidence = (target, runnerUp) => {
    const rival = runnerUp ? runnerUp.score : 0;
    const dominance = target.score / (target.score + rival);
    const strengthCap = Math.min(98, 52 + target.score * 1.4);
    if (rival === 0) {
      return Math.min(98, Math.round(strengthCap));
    }
    return Math.max(15, Math.min(98, Math.round(dominance * strengthCap)));
  };
  top.confidence = calcConfidence(top, second);
  if (second) {
    second.confidence = Math.max(5, Math.min(90, 100 - top.confidence));
  }
  if (top.score < WEIGHTS.minDetectScore && !top.hasStrongEvidence) {
    return { primary: null, topLanguages: scored.slice(0, 2) };
  }
  return {
    primary: top,
    topLanguages: scored.slice(0, 2)
  };
}

// src/text/case.ts
var NON_WORD_UNICODE_RE = /[^\p{L}\p{M}\p{N}]+/gu;
var HAS_NON_ASCII_LETTER_RE = /[^\x00-\x7F]/;
function splitWords(raw) {
  return raw.trim().replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(NON_WORD_UNICODE_RE, " ").trim().split(/\s+/).filter(Boolean);
}
function formatByCaseStyle(rawName, style) {
  const clean = rawName.trim();
  if (!clean || style === "raw")
    return clean;
  const words = splitWords(clean);
  if (words.length === 0)
    return clean;
  const hasUnicode = HAS_NON_ASCII_LETTER_RE.test(clean);
  switch (style) {
    case "pascal":
      if (hasUnicode)
        return words.join("");
      return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join("");
    case "camel":
      if (hasUnicode)
        return words.join("");
      return words.map((w, idx) => idx === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join("");
    case "snake":
      return words.map((w) => hasUnicode ? w : w.toLowerCase()).join("_");
    case "kebab":
      return words.map((w) => hasUnicode ? w : w.toLowerCase()).join("-");
    case "lower":
      return words.map((w) => hasUnicode ? w : w.toLowerCase()).join("");
    default:
      return clean;
  }
}
function classifyFileNameCase(stem) {
  if (!stem || stem.startsWith("."))
    return null;
  if (stem.includes("-"))
    return "kebab";
  if (stem.includes("_"))
    return "snake";
  if (/^[A-Z][A-Za-z0-9]*$/.test(stem))
    return "pascal";
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(stem))
    return "camel";
  if (/^[a-z0-9]+$/.test(stem))
    return "lower";
  return null;
}
function isNonLatinToken(token) {
  return /[^\x00-\x7F]/.test(token);
}

// src/naming/templateApply.ts
var SPECIAL_STEMS = new Set([
  "main",
  "index",
  "app",
  "readme",
  "changelog",
  "contributing",
  "license",
  "package",
  "tsconfig",
  "dockerfile",
  "makefile",
  "pubspec"
]);
function applyProjectTemplate(fileName, template, contentSample = "") {
  const slash = fileName.lastIndexOf("/");
  const dir = slash >= 0 ? fileName.slice(0, slash + 1) : "";
  const leaf = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0)
    return null;
  let stem = leaf.slice(0, dot);
  const ext = leaf.slice(dot);
  const baseLower = stem.toLowerCase();
  if (SPECIAL_STEMS.has(baseLower) || stem.startsWith("."))
    return null;
  const applied = [];
  let changed = false;
  if (template.dotSuffix && !stem.toLowerCase().endsWith(template.dotSuffix.value)) {
    const dotSuffixVal = template.dotSuffix.value;
    const suffixWord = dotSuffixVal.slice(1).toLowerCase();
    const stemWords = splitWords(stem);
    const lastWord = stemWords[stemWords.length - 1]?.toLowerCase();
    const matchesSymbolSuffix = lastWord === suffixWord && stemWords.length >= 2;
    const matchesDecorator = suffixWord === "service" ? /@Injectable\b/.test(contentSample) : suffixWord === "controller" ? /@Controller\b/.test(contentSample) : suffixWord === "module" ? /@Module\b/.test(contentSample) : false;
    if (matchesSymbolSuffix || matchesDecorator) {
      const coreWords = matchesSymbolSuffix ? stemWords.slice(0, -1) : stemWords;
      const style = template.caseStyle ?? "kebab";
      stem = `${formatByCaseStyle(coreWords.join(" "), style)}${dotSuffixVal}`;
      applied.push(`dotSuffix:${dotSuffixVal} ${template.dotSuffix.support}/${template.dotSuffix.total}`);
      changed = true;
    }
  }
  if (template.leadingAffix && !stem.startsWith(template.leadingAffix.value)) {
    stem = `${template.leadingAffix.value}${stem}`;
    applied.push(`leading:${template.leadingAffix.value} ${template.leadingAffix.support}/${template.leadingAffix.total}`);
    changed = true;
  }
  if (template.numericPrefix && !/^\d+[-_.]/.test(stem)) {
    const padded = String(template.numericPrefix.nextNumber).padStart(template.numericPrefix.padWidth, "0");
    stem = `${padded}${template.numericPrefix.sep}${stem}`;
    applied.push(`numeric:${padded}${template.numericPrefix.sep} ${template.numericPrefix.support}/${template.numericPrefix.total}`);
    changed = true;
  } else if (template.datePrefix && !/^\d{4}-\d{2}-\d{2}[-_]/.test(stem)) {
    const now = new Date;
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    stem = `${yyyy}-${mm}-${dd}${template.datePrefix.sep}${stem}`;
    applied.push(`date:${yyyy}-${mm}-${dd}${template.datePrefix.sep}`);
    changed = true;
  }
  if (!changed)
    return null;
  return { name: `${dir}${stem}${ext}`, detail: applied.join(", ") };
}

// src/naming/template.ts
var SKIP_DIRS = /(?:^|\/)(?:node_modules|\.git|dist|build)(?:\/|$)/i;
var LEADING_AFFIX_RE = /^(__|_|[$@+(\[])(?=[a-zA-Z0-9])/;
var NUMERIC_PREFIX_RE = /^(\d+)([-_.])(.+)$/;
var DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})([-_])(.+)$/;
var KNOWN_DOT_SUFFIXES = [
  ".service",
  ".module",
  ".controller",
  ".repository",
  ".resolver",
  ".guard",
  ".interceptor",
  ".filter",
  ".pipe",
  ".middleware",
  ".test",
  ".spec",
  ".stories",
  ".config",
  ".d"
];
var KNOWN_TRAILING_WORDS = new Set([
  "test",
  "spec",
  "controller",
  "service",
  "repository",
  "repo",
  "screen",
  "page",
  "view",
  "bloc",
  "provider",
  "props",
  "widget",
  "card",
  "list",
  "form",
  "modal",
  "dialog",
  "hook",
  "store",
  "handler",
  "manager",
  "client"
]);
var SPECIAL_STEMS2 = new Set([
  "main",
  "index",
  "app",
  "readme",
  "changelog",
  "contributing",
  "license",
  "package",
  "tsconfig",
  "dockerfile",
  "makefile",
  "pubspec"
]);
function decomposeFileName(leaf) {
  if (!leaf || leaf.startsWith(".env") || leaf.toLowerCase() === ".gitignore")
    return null;
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0 || dot === leaf.length - 1)
    return null;
  const ext = leaf.slice(dot).toLowerCase();
  let stem = leaf.slice(0, dot);
  let dotSuffix = null;
  const lowerStem = stem.toLowerCase();
  for (const suffix of KNOWN_DOT_SUFFIXES) {
    if (lowerStem.endsWith(suffix) && lowerStem.length > suffix.length + 1) {
      dotSuffix = suffix;
      stem = stem.slice(0, stem.length - suffix.length);
      break;
    }
  }
  let leadingAffix = null;
  const affixMatch = LEADING_AFFIX_RE.exec(stem);
  if (affixMatch?.[1]) {
    leadingAffix = affixMatch[1];
    stem = stem.slice(affixMatch[1].length);
  }
  let numericPrefix = null;
  let datePrefix = null;
  const dateMatch = DATE_PREFIX_RE.exec(stem);
  if (dateMatch) {
    datePrefix = { sep: dateMatch[2] };
    stem = dateMatch[3];
  } else {
    const numMatch = NUMERIC_PREFIX_RE.exec(stem);
    if (numMatch) {
      numericPrefix = {
        num: Number.parseInt(numMatch[1], 10),
        padWidth: numMatch[1].length,
        sep: numMatch[2]
      };
      stem = numMatch[3];
    }
  }
  const words = splitWords(stem);
  const lastWord = words.length >= 2 ? words[words.length - 1].toLowerCase() : null;
  const trailingWord = lastWord && KNOWN_TRAILING_WORDS.has(lastWord) ? lastWord : lastWord;
  const caseStyle = classifyFileNameCase(stem);
  return {
    ext,
    dotSuffix,
    leadingAffix,
    numericPrefix,
    datePrefix,
    coreStem: stem,
    trailingWord,
    caseStyle
  };
}
function getExtFamily(ext) {
  const clean = ext.toLowerCase();
  if ([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"].includes(clean)) {
    return new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"]);
  }
  if ([".css", ".scss", ".sass", ".less"].includes(clean)) {
    return new Set([".css", ".scss", ".sass", ".less"]);
  }
  return new Set([clean]);
}
function collectSiblingSampleNames(ctx) {
  const names = [];
  const seen = new Set;
  const pushName = (raw) => {
    if (names.length >= THRESHOLDS.maxSiblingSample)
      return;
    if (SKIP_DIRS.test(raw))
      return;
    const leaf = raw.split("/").filter(Boolean).pop() ?? raw;
    if (!leaf)
      return;
    const key = leaf.toLowerCase();
    if (seen.has(key))
      return;
    seen.add(key);
    names.push(leaf);
  };
  if (ctx?.siblings) {
    for (const s of ctx.siblings)
      pushName(s);
  }
  if (ctx?.loadedDirEntries) {
    const cleanTarget = ctx.targetDir?.replace(/\\/g, "/").replace(/\/+$/, "") || "";
    const direct = cleanTarget ? ctx.loadedDirEntries[cleanTarget] || ctx.loadedDirEntries[`${cleanTarget}/`] : undefined;
    if (direct) {
      for (const e of direct) {
        if (!e.isDirectory)
          pushName(e.path);
      }
    }
    if (names.length < THRESHOLDS.templateMinFiles) {
      for (const entries of Object.values(ctx.loadedDirEntries)) {
        for (const e of entries) {
          if (!e.isDirectory)
            pushName(e.path);
        }
      }
    }
  }
  return names;
}
function pickMajority(counts, total, minRatio) {
  if (total < THRESHOLDS.templateMinFiles)
    return null;
  let bestVal = "";
  let bestCount = 0;
  for (const [val, count] of counts.entries()) {
    if (count > bestCount) {
      bestVal = val;
      bestCount = count;
    }
  }
  if (bestVal && bestCount / total >= minRatio) {
    return { value: bestVal, support: bestCount, total };
  }
  return null;
}
function induceProjectTemplate(siblings, targetExt) {
  if (!siblings.length || !targetExt)
    return null;
  const family = getExtFamily(targetExt);
  const decomposed = siblings.map((s) => decomposeFileName(s.split("/").filter(Boolean).pop() ?? s)).filter((d) => Boolean(d && family.has(d.ext)));
  const total = decomposed.length;
  if (total < THRESHOLDS.templateMinFiles)
    return null;
  const affixCounts = new Map;
  const dotSuffixCounts = new Map;
  const trailingCounts = new Map;
  const caseCounts = new Map;
  let numCount = 0;
  let maxNum = 0;
  let padWidth = 2;
  let numSep = "-";
  let dateCount = 0;
  let dateSep = "-";
  let caseTotal = 0;
  for (const d of decomposed) {
    if (d.leadingAffix) {
      affixCounts.set(d.leadingAffix, (affixCounts.get(d.leadingAffix) ?? 0) + 1);
    }
    if (d.dotSuffix) {
      dotSuffixCounts.set(d.dotSuffix, (dotSuffixCounts.get(d.dotSuffix) ?? 0) + 1);
    }
    if (d.trailingWord) {
      trailingCounts.set(d.trailingWord, (trailingCounts.get(d.trailingWord) ?? 0) + 1);
    }
    if (d.numericPrefix) {
      numCount += 1;
      if (d.numericPrefix.num > maxNum)
        maxNum = d.numericPrefix.num;
      padWidth = d.numericPrefix.padWidth;
      numSep = d.numericPrefix.sep;
    }
    if (d.datePrefix) {
      dateCount += 1;
      dateSep = d.datePrefix.sep;
    }
    if (d.caseStyle && d.caseStyle !== "lower") {
      caseCounts.set(d.caseStyle, (caseCounts.get(d.caseStyle) ?? 0) + 1);
      caseTotal += 1;
    }
  }
  let caseStyle = null;
  if (caseTotal >= THRESHOLDS.conventionMinFiles) {
    for (const [style, count] of caseCounts.entries()) {
      if (count / caseTotal >= THRESHOLDS.conventionMinRatio) {
        caseStyle = style;
        break;
      }
    }
  }
  const leadingAffix = pickMajority(affixCounts, total, THRESHOLDS.templateMinRatio);
  const dotSuffix = pickMajority(dotSuffixCounts, total, THRESHOLDS.templateMinRatio);
  const trailingCandidate = pickMajority(trailingCounts, total, THRESHOLDS.templateTrailingWordRatio);
  const numericPrefix = numCount >= THRESHOLDS.templateMinFiles && numCount / total >= THRESHOLDS.templateMinRatio ? { padWidth, sep: numSep, nextNumber: maxNum + 1, support: numCount, total } : null;
  const datePrefix = dateCount >= THRESHOLDS.templateMinFiles && dateCount / total >= THRESHOLDS.templateMinRatio ? { sep: dateSep, support: dateCount, total } : null;
  if (!leadingAffix && !numericPrefix && !datePrefix && !dotSuffix && !trailingCandidate && !caseStyle) {
    return null;
  }
  return {
    sampleSize: total,
    leadingAffix,
    numericPrefix,
    datePrefix,
    trailingWord: trailingCandidate,
    dotSuffix,
    caseStyle
  };
}
// src/naming/conventions.ts
function detectProjectDominantExtension(ctx) {
  const names = collectSiblingSampleNames(ctx);
  const extCounts = new Map;
  for (const name of names) {
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot === name.length - 1)
      continue;
    const ext = name.slice(dot).toLowerCase();
    extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
  }
  let bestExt = null;
  let bestCount = 0;
  for (const [ext, count] of extCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestExt = ext;
    }
  }
  return bestCount >= 2 ? bestExt : null;
}
function detectPrefersSpecTests(ctx) {
  const names = collectSiblingSampleNames(ctx);
  let specCount = 0;
  let testCount = 0;
  for (const name of names) {
    const lower = name.toLowerCase();
    if (/\.spec\.[a-z0-9]+$/.test(lower))
      specCount += 1;
    else if (/\.test\.[a-z0-9]+$/.test(lower))
      testCount += 1;
  }
  return specCount > testCount;
}
function resolveCaseStyleForSymbol(profile, symbolKind, projectDominant) {
  if (!profile)
    return projectDominant ?? "raw";
  if (symbolKind === "component") {
    if (profile.isSfc && projectDominant === "kebab")
      return "kebab";
    return "pascal";
  }
  if (profile.mandatoryClassFilename)
    return profile.conventions.classStyle ?? "pascal";
  if (projectDominant && (symbolKind === "function" || profile.conventions.defaultStyle === "camel" || profile.conventions.defaultStyle === "kebab")) {
    return projectDominant;
  }
  if (symbolKind === "class" && profile.conventions.classStyle) {
    return profile.conventions.classStyle;
  }
  if (symbolKind === "function" && profile.conventions.functionStyle) {
    return profile.conventions.functionStyle;
  }
  return profile.conventions.defaultStyle;
}

// src/sanitize/sanitize.ts
var ILLEGAL_FILENAME_CHARS_RE = /[:*?"<>|]/g;
var WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
function replaceControlChars(input) {
  let out = "";
  for (let i = 0;i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code <= 31 ? "_" : input[i];
  }
  return out;
}
function clampAtWordBoundary(name, maxLen) {
  if (name.length <= maxLen)
    return name;
  const dot = name.lastIndexOf(".");
  const hasExt = dot > 0 && dot < name.length - 1 && name.length - dot <= 12;
  const ext = hasExt ? name.slice(dot) : "";
  const stem = hasExt ? name.slice(0, dot) : name;
  const budget = Math.max(8, maxLen - ext.length);
  if (stem.length <= budget)
    return `${stem}${ext}`;
  const sliced = stem.slice(0, budget);
  const sepIdx = Math.max(sliced.lastIndexOf("-"), sliced.lastIndexOf("_"), sliced.lastIndexOf(" "));
  const cleanStem = sepIdx >= Math.floor(budget * 0.4) ? sliced.slice(0, sepIdx) : sliced;
  return `${cleanStem.replace(/[-_\s.]+$/, "")}${ext}`;
}
function clampSegmentLength(segment, maxLen) {
  if (segment.length <= maxLen)
    return segment;
  return clampAtWordBoundary(segment, maxLen);
}
function sanitizeSegment(rawSegment) {
  let seg = rawSegment.trim();
  if (!seg || seg === "." || seg === "..")
    return "";
  const leadingDotsMatch = /^\.+/.exec(seg);
  const leadingDots = leadingDotsMatch ? leadingDotsMatch[0] : "";
  const body = seg.slice(leadingDots.length).replace(/[\s.]+$/, "");
  seg = `${leadingDots}${body}`;
  if (!seg || seg === "." || seg === "..")
    return "";
  seg = replaceControlChars(seg).replace(ILLEGAL_FILENAME_CHARS_RE, "_");
  const dotIdx = seg.indexOf(".");
  const stem = dotIdx > 0 ? seg.slice(0, dotIdx) : seg;
  if (WINDOWS_RESERVED_RE.test(stem)) {
    seg = `_${seg}`;
  }
  return clampSegmentLength(seg, THRESHOLDS.maxSegmentLength);
}
function sanitizeFileName(raw) {
  if (!raw)
    return "";
  let cleaned = raw.trim().replace(/\\/g, "/");
  cleaned = cleaned.replace(/^[a-zA-Z]:\/?/, "");
  cleaned = cleaned.replace(/^\/+/, "");
  const safeSegments = cleaned.split("/").map(sanitizeSegment).filter((s) => s.length > 0);
  return safeSegments.join("/");
}

// src/naming/rank.ts
function makeCollisionVariant(fileName, siblingsLower) {
  const slash = fileName.lastIndexOf("/");
  const dir = slash >= 0 ? fileName.slice(0, slash + 1) : "";
  const leaf = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = leaf.lastIndexOf(".");
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  const ext = dot > 0 ? leaf.slice(dot) : "";
  for (let n = 2;n <= 9; n++) {
    const candidateLeaf = `${stem}_${n}${ext}`;
    if (!siblingsLower.has(candidateLeaf.toLowerCase())) {
      return `${dir}${candidateLeaf}`;
    }
  }
  return null;
}
function rankCandidates(input) {
  const {
    rawCandidates,
    siblings,
    primaryLanguage,
    topLanguages,
    dominantCaseStyle,
    template,
    hasExplicitHint,
    contentSample = ""
  } = input;
  const siblingsLower = new Set(siblings.map((s) => (s.split("/").filter(Boolean).pop() || s).toLowerCase()));
  const confidenceFactor = primaryLanguage ? Math.max(0.55, Math.min(1.05, primaryLanguage.confidence / 100 + 0.12)) : 0.72;
  const deduped = new Map;
  const register = (cand) => {
    const key = cand.name.toLowerCase();
    const prev = deduped.get(key);
    if (!prev || cand.score > prev.score) {
      deduped.set(key, cand);
    }
  };
  for (const raw of rawCandidates) {
    const sanitized = clampAtWordBoundary(sanitizeFileName(raw.fileName), THRESHOLDS.autoFillHardLength);
    if (!sanitized)
      continue;
    const leaf = sanitized.split("/").filter(Boolean).pop() || sanitized;
    const exists = siblingsLower.has(leaf.toLowerCase());
    const dot = leaf.lastIndexOf(".");
    const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
    const detectedCase = classifyFileNameCase(stem);
    let scoreRaw = raw.weight;
    const evidence = [...raw.evidence];
    if (dominantCaseStyle && detectedCase === dominantCaseStyle && raw.reasonCode !== "fallback") {
      scoreRaw += WEIGHTS.conventionMatch;
      evidence.push({ reasonCode: "convention-match", weight: WEIGHTS.conventionMatch, detail: dominantCaseStyle });
    }
    const multiplier = raw.fromHeaderOrFence || raw.reasonCode === "special-file" || raw.reasonCode === "document-profile" || raw.reasonCode === "markup-title" ? 1 : confidenceFactor;
    const finalScore = Math.max(1, Math.min(100, Math.round(scoreRaw * multiplier)));
    let appliedTemplate = null;
    if (template && !raw.skipTemplateAffix && !raw.fromHeaderOrFence && raw.reasonCode !== "special-file" && raw.reasonCode !== "entry-point" && raw.reasonCode !== "fallback") {
      appliedTemplate = applyProjectTemplate(sanitized, template, contentSample);
    }
    if (appliedTemplate) {
      const templatedLeaf = appliedTemplate.name.split("/").filter(Boolean).pop() || appliedTemplate.name;
      const templatedExists = siblingsLower.has(templatedLeaf.toLowerCase());
      register({
        name: clampAtWordBoundary(appliedTemplate.name, THRESHOLDS.autoFillHardLength),
        reasonCode: "project-template",
        score: Math.min(100, finalScore + WEIGHTS.projectTemplateBonus),
        exists: templatedExists,
        evidence: [
          ...evidence,
          {
            reasonCode: "project-template",
            weight: WEIGHTS.projectTemplateBonus,
            detail: appliedTemplate.detail
          }
        ]
      });
      register({
        name: sanitized,
        reasonCode: raw.reasonCode,
        score: Math.max(1, finalScore - 2),
        exists,
        evidence
      });
    } else {
      register({
        name: sanitized,
        reasonCode: raw.reasonCode,
        score: finalScore,
        exists,
        evidence
      });
    }
    if (exists && raw.weight >= 55 && raw.reasonCode !== "entry-point" && raw.reasonCode !== "fallback") {
      const variant = makeCollisionVariant(sanitized, siblingsLower);
      if (variant) {
        register({
          name: variant,
          reasonCode: "collision-variant",
          score: Math.max(1, finalScore + WEIGHTS.collisionVariantDelta),
          exists: false,
          evidence: [
            ...evidence,
            { reasonCode: "collision-variant", weight: WEIGHTS.collisionVariantDelta, detail: variant }
          ]
        });
      }
    }
  }
  const sorted = Array.from(deduped.values()).sort((a, b) => {
    if (b.score !== a.score)
      return b.score - a.score;
    if (a.exists !== b.exists)
      return a.exists ? 1 : -1;
    return a.name.localeCompare(b.name);
  }).slice(0, THRESHOLDS.maxCandidates);
  const top = sorted[0];
  let autoFillName = null;
  if (top && !top.exists) {
    const langConf = primaryLanguage?.confidence ?? 0;
    const runnerConf = topLanguages[1]?.confidence ?? 0;
    const margin = topLanguages.length > 1 ? langConf - runnerConf : langConf;
    if (hasExplicitHint || top.reasonCode === "special-file" || top.reasonCode === "document-profile" || top.reasonCode === "sfc-rule" || top.reasonCode === "markup-title" && top.score >= 58) {
      autoFillName = top.name;
    } else if (langConf >= THRESHOLDS.autoFillMinConfidence && margin >= THRESHOLDS.autoFillMinMargin && top.reasonCode !== "fallback") {
      autoFillName = top.name;
    }
  }
  if (autoFillName && autoFillName.length > THRESHOLDS.autoFillSoftLength) {
    autoFillName = clampAtWordBoundary(autoFillName, THRESHOLDS.autoFillSoftLength);
  }
  return { candidates: sorted, autoFillName };
}

// src/text/grammar.ts
var ENGLISH_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "shall",
  "should",
  "can",
  "could",
  "may",
  "might",
  "must",
  "my",
  "your",
  "our",
  "their",
  "his",
  "her",
  "its",
  "some",
  "any",
  "all",
  "this",
  "that",
  "these",
  "those",
  "it",
  "we",
  "you",
  "they",
  "he",
  "she",
  "i",
  "and",
  "or",
  "but",
  "if",
  "then",
  "else",
  "when",
  "where",
  "while",
  "about",
  "into",
  "over",
  "after",
  "before",
  "between",
  "under",
  "also",
  "just",
  "only",
  "very",
  "more",
  "most",
  "need",
  "needs",
  "want",
  "please",
  "here",
  "there",
  "such",
  "each",
  "every",
  "other",
  "both",
  "no",
  "not",
  "so",
  "up",
  "out",
  "down",
  "off",
  "than",
  "too",
  "via",
  "using",
  "used",
  "make"
]);
var TECH_ACRONYMS = new Set([
  "api",
  "app",
  "auth",
  "aws",
  "cdn",
  "ci",
  "cd",
  "cli",
  "cpu",
  "css",
  "csv",
  "db",
  "dns",
  "dom",
  "dto",
  "env",
  "eof",
  "erp",
  "faq",
  "ftp",
  "gcp",
  "git",
  "gpu",
  "gui",
  "hcl",
  "html",
  "http",
  "https",
  "id",
  "ide",
  "io",
  "ip",
  "js",
  "json",
  "jwt",
  "k8s",
  "lan",
  "llm",
  "lsp",
  "md",
  "mvc",
  "npm",
  "oauth",
  "orm",
  "os",
  "pdf",
  "php",
  "png",
  "pr",
  "qa",
  "ram",
  "rest",
  "rpc",
  "sdk",
  "seo",
  "sql",
  "ssh",
  "ssl",
  "sso",
  "svg",
  "tcp",
  "tls",
  "ts",
  "tsx",
  "jsx",
  "ui",
  "uri",
  "url",
  "utf",
  "ux",
  "vm",
  "vpn",
  "vue",
  "ws",
  "xml",
  "yaml",
  "yml"
]);
var LEADING_VERBS = new Set([
  "create",
  "add",
  "build",
  "write",
  "implement",
  "fix",
  "update",
  "refactor",
  "handle",
  "setup",
  "configure",
  "generate",
  "draft",
  "prepare",
  "explain"
]);
var IRREGULAR_SINGULAR = {
  people: "person",
  children: "child",
  men: "man",
  women: "woman",
  mice: "mouse",
  indices: "index",
  matrices: "matrix",
  entries: "entry",
  queries: "query",
  categories: "category",
  companies: "company",
  stories: "story",
  replies: "reply",
  tasks: "task",
  users: "user",
  items: "item",
  orders: "order",
  todos: "todo",
  notes: "note"
};
var IRREGULAR_PLURAL = {
  person: "people",
  child: "children",
  man: "men",
  woman: "women",
  index: "indices",
  entry: "entries",
  category: "categories",
  company: "companies",
  story: "stories",
  query: "queries"
};
var GRAMMAR_RULES = [
  {
    id: "how-to-guide",
    pattern: /^how\s+to\s+(.{2,60})$/i,
    transform: (m) => `${m[1]} guide`
  },
  {
    id: "doctype-about-phrase",
    pattern: /^(notes?|guide|plan|spec|docs?|summary|report|checklist|draft|proposal|rfc|adr|overview|memo|faq)\s+(?:about|on|for|of|regarding)\s+(.{2,80})$/i,
    transform: (m) => `${m[2]} ${m[1]}`
  },
  {
    id: "todo-list",
    pattern: /^(?:todo|to-do)\s+(?:list|items?|for)\s+(.{2,60})$/i,
    transform: (m) => `${m[1]} todo`
  },
  {
    id: "meeting-notes",
    pattern: /^meeting\s+notes?\s+(?:for|on|about|with)?\s*(.{2,60})$/i,
    transform: (m) => `${m[1]} meeting notes`
  }
];
function lightStem(word) {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower) || lower.length <= 3)
    return lower;
  if (IRREGULAR_SINGULAR[lower])
    return IRREGULAR_SINGULAR[lower];
  if (lower.endsWith("ies") && lower.length > 4)
    return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("ing") && lower.length > 5)
    return lower.slice(0, -3);
  if (lower.endsWith("ed") && lower.length > 4)
    return lower.slice(0, -2);
  if (lower.endsWith("es") && lower.length > 4 && /(?:sh|ch|x|z|s)es$/.test(lower)) {
    return lower.slice(0, -2);
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) {
    return lower.slice(0, -1);
  }
  return lower;
}
function singularize(word) {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower))
    return word;
  if (IRREGULAR_SINGULAR[lower])
    return IRREGULAR_SINGULAR[lower];
  if (lower.endsWith("ies") && lower.length > 4)
    return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) {
    return lower.slice(0, -1);
  }
  return lower;
}
function pluralize(word) {
  const lower = word.toLowerCase();
  if (isNonLatinToken(lower))
    return word;
  if (IRREGULAR_PLURAL[lower])
    return IRREGULAR_PLURAL[lower];
  if (lower.endsWith("s") || lower.endsWith("x") || lower.endsWith("z") || lower.endsWith("ch") || lower.endsWith("sh")) {
    return lower.endsWith("s") ? lower : `${lower}es`;
  }
  if (/[bcdfghjklmnpqrstvwxyz]y$/.test(lower)) {
    return `${lower.slice(0, -1)}ies`;
  }
  return `${lower}s`;
}
function collapseDuplicateWords(words) {
  const out = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (prev && prev.toLowerCase() === w.toLowerCase())
      continue;
    out.push(w);
  }
  return out;
}
function buildProseSlug(rawInput, maxWords = 4) {
  const firstClause = rawInput.replace(/[`*_~#]+/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").split(/[.!?;:\n]/)[0]?.trim() ?? "";
  if (!firstClause)
    return "";
  let rewritten = firstClause;
  let preservedSuffix = null;
  for (const rule of GRAMMAR_RULES) {
    const match = rule.pattern.exec(rewritten);
    if (match) {
      rewritten = rule.transform(match).trim();
      const tailWords = rewritten.split(/\s+/);
      if (tailWords.length >= 2) {
        preservedSuffix = tailWords[tailWords.length - 1].toLowerCase();
      }
      break;
    }
  }
  const rawWords = splitWords(rewritten);
  const filtered = [];
  for (let i = 0;i < rawWords.length; i++) {
    const w = rawWords[i];
    const lower = w.toLowerCase();
    const isUnicode = isNonLatinToken(w);
    if (!isUnicode && i === 0 && LEADING_VERBS.has(lower) && rawWords.length > 2) {
      continue;
    }
    if (!isUnicode && ENGLISH_STOPWORDS.has(lower)) {
      continue;
    }
    if (!isUnicode && w.length < 2 && !/^\d+$/.test(w)) {
      continue;
    }
    filtered.push(isUnicode ? w : lower);
  }
  const collapsed = collapseDuplicateWords(filtered.length > 0 ? filtered : rawWords.slice(0, maxWords));
  let chosen = collapsed;
  if (collapsed.length > maxWords) {
    if (preservedSuffix && collapsed[collapsed.length - 1]?.toLowerCase() === preservedSuffix) {
      chosen = [...collapsed.slice(0, maxWords - 1), collapsed[collapsed.length - 1]];
    } else {
      chosen = collapsed.slice(0, maxWords);
    }
  }
  return formatByCaseStyle(chosen.join(" "), "kebab");
}
function buildHeadingSlug(rawHeading, maxWords = 6) {
  const cleaned = rawHeading.replace(/[`*_~]+/g, "").trim();
  if (!cleaned)
    return "";
  const words = collapseDuplicateWords(splitWords(cleaned)).slice(0, maxWords);
  return formatByCaseStyle(words.join(" "), "kebab");
}

// src/naming/topicTerms.ts
var GENERIC_CODE_WORDS = new Set([
  "get",
  "set",
  "data",
  "value",
  "values",
  "item",
  "items",
  "list",
  "result",
  "results",
  "error",
  "errors",
  "index",
  "temp",
  "tmp",
  "util",
  "utils",
  "helper",
  "helpers",
  "main",
  "test",
  "tests",
  "const",
  "let",
  "var",
  "function",
  "class",
  "interface",
  "type",
  "enum",
  "return",
  "export",
  "import",
  "default",
  "async",
  "await",
  "void",
  "string",
  "number",
  "bool",
  "boolean",
  "null",
  "undefined",
  "true",
  "false",
  "public",
  "private",
  "protected",
  "static",
  "final",
  "abstract",
  "extends",
  "implements",
  "override",
  "props",
  "state",
  "self",
  "this",
  "super",
  "new",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "def",
  "func",
  "pub",
  "impl",
  "struct",
  "record",
  "package",
  "using",
  "namespace",
  "print",
  "println",
  "console",
  "log",
  "div",
  "span",
  "button",
  "input",
  "form",
  "header",
  "footer",
  "section",
  "label",
  "text",
  "title",
  "name",
  "key",
  "val",
  "arg",
  "args",
  "param",
  "params",
  "obj",
  "map",
  "array",
  "set",
  "count",
  "size",
  "len",
  "length",
  "code",
  "todo",
  "note",
  "notes",
  "file",
  "path",
  "line",
  "lines",
  "example",
  "demo"
]);
var IMPORT_LINE_RE = /^\s*(?:import|from\s+[\w.]+\s+import|using|#include)\b/;
var HEADING_LINE_RE = /^\s*#{1,6}\s+(.+)$/;
var COMMENT_LINE_RE = /^\s*(?:\/\/+|\/\*+|\*+|#+|--+)\s*(.+)$/;
var CAMEL_IDENT_RE = /\b([A-Z][a-z]+[A-Z][A-Za-z0-9]*)\b/g;
function isKeepableWord(word) {
  const lower = word.toLowerCase();
  if (lower.length < 3 && !TECH_ACRONYMS.has(lower))
    return false;
  if (ENGLISH_STOPWORDS.has(lower))
    return false;
  if (GENERIC_CODE_WORDS.has(lower))
    return false;
  if (/^\d+$/.test(lower))
    return false;
  return true;
}
function extractTopicTerms(rawSample, symbols, options) {
  if (!rawSample)
    return [];
  const sample = rawSample.slice(0, THRESHOLDS.maxTopicSampleBytes);
  const lines = sample.split(`
`);
  const unigramStats = new Map;
  const bigramStats = new Map;
  const phraseStats = new Map;
  let totalWeight = 0;
  const addWord = (raw, weight) => {
    const stem = lightStem(raw);
    if (!isKeepableWord(stem) && !isKeepableWord(raw))
      return;
    totalWeight += weight;
    const prev = unigramStats.get(stem);
    if (prev) {
      prev.score += weight;
      prev.count += 1;
    } else {
      unigramStats.set(stem, { score: weight, count: 1, display: raw.toLowerCase() });
    }
  };
  const addPhrase = (raw, weight) => {
    const key = raw.toLowerCase();
    const prev = phraseStats.get(key);
    if (prev) {
      prev.score += weight;
      prev.count += 1;
    } else {
      phraseStats.set(key, { score: weight, count: 1, display: raw });
    }
  };
  for (const sym of symbols.all.slice(0, 6)) {
    const words = splitWords(sym.name).filter(isKeepableWord);
    for (const w of words)
      addWord(w, 3);
    if (words.length >= 2)
      addPhrase(sym.name, 3);
  }
  for (const line of lines) {
    if (IMPORT_LINE_RE.test(line))
      continue;
    let weight = 1;
    let text = line;
    const headingMatch = HEADING_LINE_RE.exec(line);
    if (headingMatch?.[1]) {
      weight = 4;
      text = headingMatch[1];
    } else {
      const commentMatch = COMMENT_LINE_RE.exec(line);
      if (commentMatch?.[1]) {
        weight = 2;
        text = commentMatch[1];
      }
    }
    CAMEL_IDENT_RE.lastIndex = 0;
    let cm;
    while ((cm = CAMEL_IDENT_RE.exec(text)) !== null) {
      const ident = cm[1];
      const parts = splitWords(ident).filter(isKeepableWord);
      if (parts.length >= 2) {
        addPhrase(ident, weight);
      }
    }
    const words = splitWords(text).filter(isKeepableWord);
    for (let i = 0;i < words.length; i++) {
      addWord(words[i], weight);
      if (i + 1 < words.length) {
        const a = lightStem(words[i]);
        const b = lightStem(words[i + 1]);
        if (a !== b) {
          const key = `${a} ${b}`;
          const prev = bigramStats.get(key);
          if (prev) {
            prev.score += weight;
            prev.count += 1;
          } else {
            bigramStats.set(key, {
              score: weight,
              count: 1,
              display: `${words[i].toLowerCase()}-${words[i + 1].toLowerCase()}`
            });
          }
        }
      }
    }
  }
  const results = [];
  for (const [key, st] of phraseStats.entries()) {
    if (st.count >= THRESHOLDS.topicMinCount) {
      const share = totalWeight > 0 ? st.score / totalWeight : 0;
      results.push({
        term: key,
        display: st.display,
        count: st.count,
        score: st.score,
        share,
        isBigram: true
      });
    }
  }
  for (const [key, st] of bigramStats.entries()) {
    if (st.count >= THRESHOLDS.topicBigramMinCount) {
      const share = totalWeight > 0 ? st.score / totalWeight : 0;
      results.push({
        term: key,
        display: st.display,
        count: st.count,
        score: st.score,
        share,
        isBigram: true
      });
    }
  }
  const sortedUni = Array.from(unigramStats.entries()).sort((a, b) => b[1].score - a[1].score);
  if (sortedUni.length > 0) {
    const [topKey, top] = sortedUni[0];
    const secondScore = sortedUni[1]?.[1].score ?? 0;
    const share = totalWeight > 0 ? top.score / totalWeight : 0;
    const dominantEnough = top.count >= THRESHOLDS.topicMinCount && (share >= THRESHOLDS.topicMinShare || Boolean(options?.isDocument)) && (secondScore === 0 || top.score / secondScore >= THRESHOLDS.topicMinDominanceRatio);
    if (dominantEnough) {
      results.push({
        term: topKey,
        display: top.display,
        count: top.count,
        score: top.score,
        share,
        isBigram: false
      });
    }
  }
  return results.sort((a, b) => {
    if (b.score !== a.score)
      return b.score - a.score;
    return b.count - a.count;
  }).slice(0, 4);
}

// src/preprocess/preprocess.ts
var FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;
var PRECEDING_FILE_HINT_RE = /^(?:#{1,6}\s+|\*\*\s*|__|(?:\/\/+|#|<!--+|--+)\s*|(?:file(?:path|name)?|path)\s*:\s*)?(?:`([^`\n]+)`|\*\*([^*\n]+)\*\*|([a-zA-Z0-9_.\-@[\]()/ ]+\.[a-zA-Z0-9]{1,10}))(?:\s*(?:\*\*|__|-->|\*\/))?\s*:?$/i;
var MARKDOWN_HEADING_RE = /^#{1,6}\s+\S+/m;
function parseFenceMeta(rawInfo) {
  const info = rawInfo.trim();
  if (!info)
    return { lang: null, fileHint: null };
  const attrMatch = /\b(?:title|filename|file|path)\s*=\s*["']([^"']+)["']/i.exec(info);
  const attrHint = attrMatch?.[1]?.trim() || null;
  const colonTokenMatch = /^([a-zA-Z0-9_+#.-]+):([^\s]+)$/.exec(info.split(/\s+/)[0] || "");
  if (colonTokenMatch) {
    return {
      lang: colonTokenMatch[1].toLowerCase(),
      fileHint: attrHint || colonTokenMatch[2].trim()
    };
  }
  const firstToken = info.split(/\s+/)[0].toLowerCase();
  if (/^[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,10}$/.test(firstToken) && !firstToken.startsWith(".")) {
    return {
      lang: firstToken.split(".").pop() || null,
      fileHint: attrHint || info.split(/\s+/)[0]
    };
  }
  return { lang: firstToken, fileHint: attrHint };
}
function extractPrecedingLineHint(lines, fenceLineIndex) {
  for (let i = fenceLineIndex - 1;i >= Math.max(0, fenceLineIndex - 3); i--) {
    const line = lines[i]?.trim() ?? "";
    if (!line)
      continue;
    const match = PRECEDING_FILE_HINT_RE.exec(line);
    const candidate = (match?.[1] || match?.[2] || match?.[3] || "").trim();
    if (candidate && !candidate.startsWith("http://") && !candidate.startsWith("https://") && /\.[a-zA-Z0-9]{1,10}$/.test(candidate)) {
      return candidate;
    }
    break;
  }
  return null;
}
function buildAnalysisSample(text) {
  if (text.length <= THRESHOLDS.sampleHeadBytes) {
    return { head: text, tail: text.slice(-THRESHOLDS.sampleTailBytes) };
  }
  return {
    head: text.slice(0, THRESHOLDS.sampleHeadBytes),
    tail: text.slice(-THRESHOLDS.sampleTailBytes)
  };
}
function countNonEmptyOutsideFences(lines, blocks) {
  const inFence = new Uint8Array(lines.length);
  for (const b of blocks) {
    for (let k = b.startIdx;k <= b.endIdx && k < lines.length; k++) {
      inFence[k] = 1;
    }
  }
  let count = 0;
  let hasHeading = false;
  let nonHintLines = 0;
  for (let i = 0;i < lines.length; i++) {
    if (inFence[i])
      continue;
    const t = lines[i].trim();
    if (!t)
      continue;
    count += 1;
    if (MARKDOWN_HEADING_RE.test(t))
      hasHeading = true;
    if (!PRECEDING_FILE_HINT_RE.test(t))
      nonHintLines += 1;
  }
  return { count, hasHeading, hasFileHintOnlyPrefix: nonHintLines === 0 && count <= 2 };
}
function preprocessClipboardText(rawText) {
  const raw = rawText ?? "";
  const withoutBom = raw.charCodeAt(0) === 65279 ? raw.slice(1) : raw;
  const hasBinaryNull = withoutBom.includes("\x00");
  const normalized = withoutBom.includes("\r") ? withoutBom.replace(/\r\n/g, `
`).replace(/\r/g, `
`) : withoutBom;
  let pushContent = normalized;
  let wasFenced = false;
  let documentShape = "prose";
  let fenceLangHint = null;
  let fenceFilenameHint = null;
  let filenameLineHint = null;
  const hasFenceMarker = normalized.includes("```") || normalized.includes("~~~");
  if (hasFenceMarker) {
    const lines = normalized.split(`
`);
    const fenceBlocks = [];
    let i = 0;
    while (i < lines.length && fenceBlocks.length < 20) {
      const line = lines[i];
      const openMatch = FENCE_OPEN_RE.exec(line);
      if (openMatch) {
        const markerChar = openMatch[2][0];
        const markerLen = openMatch[2].length;
        const meta = parseFenceMeta(openMatch[3] || "");
        const lineHint = extractPrecedingLineHint(lines, i);
        const closeRe = new RegExp(`^[ \\t]*${markerChar}{${markerLen},}[ \\t]*$`);
        let closeIdx = -1;
        for (let j = i + 1;j < lines.length; j++) {
          if (closeRe.test(lines[j])) {
            closeIdx = j;
            break;
          }
        }
        if (closeIdx > i) {
          fenceBlocks.push({
            startIdx: i,
            endIdx: closeIdx,
            langHint: meta.lang,
            filenameHint: meta.fileHint,
            lineHint
          });
          i = closeIdx + 1;
          continue;
        }
      }
      i += 1;
    }
    if (fenceBlocks.length > 0) {
      const first = fenceBlocks[0];
      const outside = countNonEmptyOutsideFences(lines, fenceBlocks);
      const prefixText = lines.slice(0, first.startIdx).join(`
`).trim();
      const suffixText = lines.slice(first.endIdx + 1).join(`
`).trim();
      const prefixLinesCount = prefixText ? prefixText.split(`
`).length : 0;
      const isMixedDoc = outside.hasHeading && (outside.count >= 2 || suffixText.length > 0) || outside.count >= 3 || fenceBlocks.length > 1 && outside.count >= 2;
      if (isMixedDoc) {
        documentShape = "mixed";
        wasFenced = false;
      } else if (fenceBlocks.length === 1 && prefixLinesCount <= 3 && suffixText.length === 0 || fenceBlocks.length === 1 && outside.hasFileHintOnlyPrefix || fenceBlocks.length === 1 && prefixLinesCount <= 2 && first.endIdx - first.startIdx >= 1) {
        documentShape = "wholeFence";
        wasFenced = true;
        pushContent = lines.slice(first.startIdx + 1, first.endIdx).join(`
`);
        fenceLangHint = first.langHint;
        fenceFilenameHint = first.filenameHint;
        filenameLineHint = first.lineHint;
      } else {
        documentShape = "mixed";
      }
    }
    const { head, tail } = buildAnalysisSample(pushContent);
    return {
      pushContent,
      analysisSample: head,
      tailSample: tail,
      hasBinaryNull,
      wasFenced,
      documentShape,
      fenceCount: fenceBlocks.length,
      fenceLangHint,
      fenceFilenameHint,
      filenameLineHint
    };
  }
  const { head, tail } = buildAnalysisSample(pushContent);
  return {
    pushContent,
    analysisSample: head,
    tailSample: tail,
    hasBinaryNull,
    wasFenced,
    documentShape,
    fenceCount: 0,
    fenceLangHint,
    fenceFilenameHint,
    filenameLineHint
  };
}

// src/providers/providers.ts
var registry = new Map;
function registerNameSuggestionProvider(provider) {
  registry.set(provider.id, provider);
  return () => {
    registry.delete(provider.id);
  };
}
function unregisterNameSuggestionProvider(id) {
  registry.delete(id);
}
function getRegisteredNameSuggestionProviders() {
  return Array.from(registry.values()).sort((a, b) => b.priority - a.priority);
}
function clearNameSuggestionProviders() {
  registry.clear();
}
function withTimeout(promise, timeoutMs) {
  if (timeoutMs <= 0)
    return promise.catch(() => null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    promise.then((res) => {
      clearTimeout(timer);
      resolve(res);
    }).catch(() => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}
async function resolveProviderCandidates(rawText, langId, siblings) {
  const providers = getRegisteredNameSuggestionProviders();
  if (providers.length === 0)
    return [];
  const boundedSample = rawText.slice(0, THRESHOLDS.providerSampleBytes);
  const siblingsLower = new Set(siblings.map((s) => (s.split("/").filter(Boolean).pop() || s).toLowerCase()));
  const settled = await Promise.all(providers.map(async (p) => {
    const items = await withTimeout(p.suggest({ sample: boundedSample, lang: langId, siblings }), p.timeoutMs || 1500);
    if (!items || !Array.isArray(items))
      return [];
    const out = [];
    for (const item of items) {
      const clean = sanitizeFileName(item.fileName);
      if (!clean)
        continue;
      const leaf = clean.split("/").filter(Boolean).pop() || clean;
      out.push({
        name: clean,
        reasonCode: item.reasonCode || "provider",
        score: Math.max(1, Math.min(99, Math.round(item.weight || p.priority || 70))),
        exists: siblingsLower.has(leaf.toLowerCase()),
        evidence: item.evidence?.length ? item.evidence : [{ reasonCode: "provider", weight: item.weight || p.priority, detail: p.label }]
      });
    }
    return out;
  }));
  return settled.flat();
}
function mergeProviderCandidates(offlineCandidates, providerCandidates) {
  if (providerCandidates.length === 0)
    return offlineCandidates;
  const merged = new Map;
  for (const cand of offlineCandidates) {
    merged.set(cand.name.toLowerCase(), cand);
  }
  for (const cand of providerCandidates) {
    const key = cand.name.toLowerCase();
    const prev = merged.get(key);
    if (!prev || cand.score > prev.score) {
      merged.set(key, cand);
    }
  }
  return Array.from(merged.values()).sort((a, b) => b.score - a.score).slice(0, THRESHOLDS.maxCandidates);
}

// src/rules/documents.ts
var KNOWN_LOCALE_EXT_NAMES = new Set(["en", "bn", "es", "fr", "de", "it", "pt", "ja", "ko", "zh", "hi", "ar", "ru"]);
function inferLocaleFromSiblings(siblings) {
  const existing = new Set(siblings.map((s) => s.toLowerCase()));
  if (!existing.has("en.json"))
    return "en.json";
  for (const code of KNOWN_LOCALE_EXT_NAMES) {
    if (!existing.has(`${code}.json`))
      return `${code}.json`;
  }
  return "en.json";
}
function isFlatStringMap(obj) {
  const entries = Object.entries(obj);
  if (entries.length < 2)
    return false;
  let dottedOrSnake = 0;
  for (const [k, v] of entries) {
    if (typeof v !== "string")
      return false;
    if (/[._-]/.test(k) || /^[a-z][a-zA-Z0-9]*$/.test(k))
      dottedOrSnake += 1;
  }
  return dottedOrSnake / entries.length >= 0.7;
}
function inferEntityNameFromObjectArray(arr) {
  if (arr.length === 0)
    return null;
  const first = arr[0];
  if (!first || typeof first !== "object" || Array.isArray(first))
    return null;
  const keys = Object.keys(first).map((k) => k.toLowerCase());
  if (keys.includes("email") && (keys.includes("name") || keys.includes("username")))
    return "users";
  if (keys.includes("price") && keys.includes("sku"))
    return "products";
  if (keys.includes("title") && keys.includes("done"))
    return "tasks";
  if (keys.includes("lat") && keys.includes("lng"))
    return "locations";
  return null;
}
var DOCUMENT_PROFILES = [
  {
    id: "manifest-json",
    langs: ["json"],
    skipTemplateAffix: true,
    match: (_s, json) => json && typeof json === "object" && !Array.isArray(json) && ("manifest_version" in json) ? "manifest.json" : null
  },
  {
    id: "json-schema",
    langs: ["json"],
    skipTemplateAffix: true,
    match: (_s, json) => {
      if (!json || typeof json !== "object" || Array.isArray(json))
        return null;
      const obj = json;
      if (!("$schema" in obj) || !("properties" in obj) && obj.type !== "object")
        return null;
      const title = typeof obj.title === "string" ? formatByCaseStyle(obj.title, "kebab") : "schema";
      return title && title !== "schema" ? `${title}.schema.json` : "schema.json";
    }
  },
  {
    id: "openapi-json",
    langs: ["json"],
    skipTemplateAffix: true,
    match: (_s, json) => json && typeof json === "object" && !Array.isArray(json) && (("openapi" in json) || ("swagger" in json)) ? "openapi.json" : null
  },
  {
    id: "geojson",
    langs: ["json"],
    match: (_s, json) => {
      if (!json || typeof json !== "object" || Array.isArray(json))
        return null;
      const obj = json;
      if (obj.type !== "FeatureCollection" || !Array.isArray(obj.features))
        return null;
      const rawName = typeof obj.name === "string" ? formatByCaseStyle(obj.name, "kebab") : "map";
      return `${rawName || "map"}.geojson`;
    }
  },
  {
    id: "json-array-key",
    langs: ["json"],
    match: (_s, json) => {
      if (!json || typeof json !== "object" || Array.isArray(json))
        return null;
      const obj = json;
      const arrayKeys = Object.entries(obj).filter(([, v]) => Array.isArray(v) && v.length > 0);
      if (arrayKeys.length === 1) {
        const key = formatByCaseStyle(arrayKeys[0][0], "kebab");
        if (key && key.length >= 2 && key !== "data")
          return `${key}.json`;
      }
      const preferred = ["users", "items", "products", "tasks", "orders", "posts", "records", "events", "messages"];
      for (const pk of preferred) {
        if (Array.isArray(obj[pk]))
          return `${pk}.json`;
      }
      return null;
    },
    weight: WEIGHTS.documentProfile - 2
  },
  {
    id: "json-root-array",
    langs: ["json"],
    match: (_s, json) => {
      if (!Array.isArray(json))
        return null;
      const entity = inferEntityNameFromObjectArray(json);
      return entity ? `${entity}.json` : null;
    },
    weight: WEIGHTS.documentProfile - 4
  },
  {
    id: "json-i18n-locale",
    langs: ["json"],
    match: (_s, json, ctx) => {
      if (!json || typeof json !== "object" || Array.isArray(json))
        return null;
      if (!isFlatStringMap(json))
        return null;
      const obj = json;
      const hasI18nHint = /(?:^|\/)(?:i18n|locales?|lang|translations?)(?:\/|$)/i.test(ctx.targetDir ?? "") || Object.keys(obj).some((k) => /[._]/.test(k));
      if (!hasI18nHint)
        return null;
      return inferLocaleFromSiblings(ctx.siblings);
    },
    weight: WEIGHTS.documentProfile - 6
  },
  {
    id: "openapi-yaml",
    langs: ["yaml"],
    skipTemplateAffix: true,
    match: (s) => /^(?:openapi|swagger)\s*:/m.test(s) ? "openapi.yaml" : null
  },
  {
    id: "k8s-manifest",
    langs: ["yaml"],
    match: (s) => {
      if (!/^apiVersion\s*:/m.test(s))
        return null;
      const kindMatch = /^kind\s*:\s*([A-Za-z0-9]+)/m.exec(s);
      const nameMatch = /^metadata\s*:[\s\S]{0,300}?\n[ \t]+name\s*:\s*([a-zA-Z0-9._-]+)/m.exec(s);
      if (!kindMatch?.[1] || !nameMatch?.[1])
        return null;
      return `${formatByCaseStyle(nameMatch[1], "kebab")}-${formatByCaseStyle(kindMatch[1], "kebab")}.yaml`;
    }
  },
  {
    id: "github-actions",
    langs: ["yaml"],
    skipTemplateAffix: true,
    match: (s) => {
      if (!/^on\s*:/m.test(s) || !/^jobs\s*:/m.test(s))
        return null;
      const nameMatch = /^name\s*:\s*["']?([^"'\n]+)["']?$/m.exec(s);
      if (nameMatch?.[1]) {
        const slug = formatByCaseStyle(nameMatch[1], "kebab");
        if (slug && slug.length >= 2)
          return `${slug}.yml`;
      }
      return "ci.yml";
    }
  },
  {
    id: "csv-header",
    langs: ["csv"],
    match: (s) => {
      const header = s.split(`
`)[0]?.toLowerCase() ?? "";
      if (!header)
        return null;
      if (header.includes("email") && header.includes("name"))
        return "users.csv";
      if (header.includes("price") && header.includes("sku"))
        return "products.csv";
      const firstCol = header.split(",")[0]?.trim().replace(/_?id$/, "") ?? "";
      if (firstCol && /^[a-z]{3,20}$/.test(firstCol))
        return `${pluralize(firstCol)}.csv`;
      return null;
    },
    weight: WEIGHTS.topicTerm - 5
  },
  {
    id: "log-error",
    langs: ["log"],
    match: (s) => /\b(?:ERROR|FATAL|Exception|Traceback)\b/.test(s) ? "error.log" : "app.log",
    weight: WEIGHTS.topicTerm - 8
  }
];
var documentProfileRule = {
  id: "document-profile",
  applies: (ctx) => ctx.language?.id === "json" || ctx.language?.id === "yaml" || ctx.language?.id === "csv" || ctx.language?.id === "log",
  produce: (ctx) => {
    const langId = ctx.language.id;
    const sample = ctx.preprocess.analysisSample.trim();
    let parsedJson = null;
    if (langId === "json") {
      try {
        parsedJson = JSON.parse(sample);
      } catch {
        parsedJson = null;
      }
    }
    const out = [];
    for (const profile of DOCUMENT_PROFILES) {
      if (!profile.langs.includes(langId))
        continue;
      const result = profile.match(sample, parsedJson, ctx);
      if (!result)
        continue;
      const w = profile.weight ?? WEIGHTS.documentProfile;
      out.push({
        fileName: result,
        explicitName: true,
        reasonCode: "document-profile",
        weight: w,
        skipTemplateAffix: profile.skipTemplateAffix,
        evidence: [{ reasonCode: "document-profile", weight: w, detail: profile.id }]
      });
    }
    return out;
  }
};

// src/rules/headerAndFenceRules.ts
var HEADER_COMMENT_PATH_RE = /(?:^|[\s:'"`(])((?:[a-zA-Z0-9_.@[\]-]+\/)*[a-zA-Z0-9_.@[\]-]+\.[a-zA-Z0-9]{1,10})(?=$|[\s*'")\]`])/;
var DEFAULT_KNOWN_EXTS2 = createDefaultLanguageCatalog().knownExtensions();
function extractHeaderCommentPaths(sample, knownExtensions = DEFAULT_KNOWN_EXTS2) {
  const lines = sample.split(`
`).slice(0, 12);
  const results = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line)
      continue;
    const isCommentLine = line.startsWith("//") || line.startsWith("/*") || line.startsWith("*") || line.startsWith("<!--") || line.startsWith("--") || line.startsWith("#") && !/^#(?:!|include\b|define\b|ifdef\b|ifndef\b|pragma\b)/i.test(line);
    if (!isCommentLine)
      continue;
    const uncommented = line.replace(/^(?:\/\/+|\/\*+|\*+|#+|<!--+|--+)\s*/, "").replace(/\s*(?:\*\/|-->)$/, "").replace(/^(?:file(?:path|name)?|path)\s*:\s*/i, "").trim();
    if (!uncommented || /^https?:\/\//i.test(uncommented) || /^(?:copyright|eslint-|prettier-|@ts-|nosec|nolint)/i.test(uncommented)) {
      continue;
    }
    const match = HEADER_COMMENT_PATH_RE.exec(uncommented);
    if (!match?.[1])
      continue;
    const fullPath = match[1].replace(/^\.\//, "");
    const leafName = fullPath.split("/").filter(Boolean).pop() || fullPath;
    const dot = leafName.lastIndexOf(".");
    const ext = dot > 0 ? leafName.slice(dot).toLowerCase() : "";
    if (!ext)
      continue;
    if (knownExtensions.has(ext) || DEFAULT_KNOWN_EXTS2.has(ext) || /^\.(?:tsx|jsx|mjs|cjs|gradle|vue|svelte|astro|mdx|proto|prisma)$/.test(ext)) {
      results.push({ fullPath, leafName, ext });
    }
  }
  return results;
}
var headerPathRule = {
  id: "header-path",
  applies: (ctx) => extractHeaderCommentPaths(ctx.preprocess.analysisSample, ctx.knownExtensions).length > 0,
  produce: (ctx) => {
    const paths = extractHeaderCommentPaths(ctx.preprocess.analysisSample, ctx.knownExtensions);
    const out = [];
    paths.slice(0, 2).forEach((item, idx) => {
      const leafWeight = WEIGHTS.headerPath - idx * 6;
      out.push({
        fileName: item.leafName,
        explicitName: true,
        reasonCode: "header-path-leaf",
        weight: leafWeight,
        fromHeaderOrFence: true,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: "header-path-leaf", weight: leafWeight, detail: item.leafName }]
      });
      if (item.fullPath !== item.leafName) {
        const pathWeight = leafWeight - 2;
        out.push({
          fileName: item.fullPath,
          explicitName: true,
          reasonCode: "header-path",
          weight: pathWeight,
          fromHeaderOrFence: true,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: "header-path", weight: pathWeight, detail: item.fullPath }]
        });
      }
    });
    return out;
  }
};
var fenceTitleRule = {
  id: "fence-title",
  applies: (ctx) => Boolean(ctx.preprocess.fenceFilenameHint || ctx.preprocess.filenameLineHint),
  produce: (ctx) => {
    const out = [];
    const hints = [
      { raw: ctx.preprocess.fenceFilenameHint, reason: "fence-title", weight: WEIGHTS.fenceTitle },
      { raw: ctx.preprocess.filenameLineHint, reason: "filename-line", weight: WEIGHTS.fenceTitle }
    ];
    for (const h of hints) {
      if (!h.raw)
        continue;
      const cleanPath = h.raw.trim().replace(/^\.\//, "");
      const leaf = cleanPath.split("/").filter(Boolean).pop() || cleanPath;
      out.push({
        fileName: leaf,
        explicitName: true,
        reasonCode: h.reason,
        weight: h.weight,
        fromHeaderOrFence: true,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: h.reason, weight: h.weight, detail: leaf }]
      });
      if (cleanPath !== leaf) {
        out.push({
          fileName: cleanPath,
          explicitName: true,
          reasonCode: h.reason,
          weight: h.weight - 2,
          fromHeaderOrFence: true,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: h.reason, weight: h.weight - 2, detail: cleanPath }]
        });
      }
    }
    return out;
  }
};

// src/rules/languageRules.ts
var mandatoryClassRule = {
  id: "mandatory-class",
  applies: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(profile?.mandatoryClassFilename && ctx.symbols.primary);
  },
  produce: (ctx) => {
    const classSym = ctx.symbols.all.find((s) => s.kind === "class" && s.exported) ?? ctx.symbols.primary;
    if (!classSym)
      return [];
    const ext = ctx.language?.ext ?? "";
    return [
      {
        fileName: `${classSym.name}${ext}`,
        explicitName: true,
        reasonCode: "mandatory-class",
        weight: WEIGHTS.mandatory,
        evidence: [
          { reasonCode: "mandatory-class", weight: WEIGHTS.mandatory, detail: classSym.name }
        ]
      }
    ];
  }
};
var entryPointRule = {
  id: "entry-point",
  applies: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(profile?.entry && profile.entry.pattern.test(ctx.preprocess.analysisSample));
  },
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    if (!profile?.entry)
      return [];
    const candidates = [];
    const lowerSiblings = new Set(ctx.siblings.map((s) => s.toLowerCase()));
    const names = [profile.entry.fileName, ...profile.entry.altFileNames ?? []];
    names.forEach((name, idx) => {
      const existsInSiblings = lowerSiblings.has(name.toLowerCase());
      const baseWeight = WEIGHTS.entryPoint - idx * 6;
      const weight = existsInSiblings ? baseWeight + WEIGHTS.entryExistsDelta : baseWeight;
      const evidence = [
        { reasonCode: "entry-point", weight: baseWeight, detail: name }
      ];
      if (existsInSiblings) {
        evidence.push({
          reasonCode: "collision-variant",
          weight: WEIGHTS.entryExistsDelta,
          detail: name
        });
      }
      candidates.push({
        fileName: name,
        explicitName: true,
        reasonCode: "entry-point",
        weight,
        skipTemplateAffix: true,
        evidence
      });
    });
    return candidates;
  }
};
var testFileRule = {
  id: "test-file",
  applies: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return Boolean(profile?.test && profile.test.detectPattern.test(ctx.preprocess.analysisSample));
  },
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    if (!profile?.test)
      return [];
    const sample = ctx.preprocess.analysisSample;
    const ext = ctx.language?.ext || profile.defaultExt;
    let subject = null;
    if (profile.test.subjectImportPattern) {
      const m = profile.test.subjectImportPattern.exec(sample);
      const rawImport = (m?.[1] || m?.[2] || "").trim();
      if (rawImport)
        subject = rawImport.replace(/\.[a-zA-Z0-9]+$/, "");
    }
    if (!subject) {
      const suiteMatch = /\b(?:describe|it|test)\s*\(\s*['"`]([A-Za-z0-9_.\- ]+)['"`]/.exec(sample);
      if (suiteMatch?.[1])
        subject = suiteMatch[1].trim().split(/\s+/)[0];
    }
    if (!subject && ctx.symbols.primary)
      subject = ctx.symbols.primary.name;
    if (!subject) {
      const pyDefMatch = /\bdef\s+test_([a-zA-Z0-9_]+)/.exec(sample);
      if (pyDefMatch?.[1])
        subject = pyDefMatch[1];
    }
    if (!subject) {
      const goTestMatch = /\bfunc\s+Test([A-Za-z0-9_]+)/.exec(sample);
      if (goTestMatch?.[1])
        subject = goTestMatch[1].toLowerCase();
    }
    const baseSubject = (subject || profile.fallbackBase || "app").replace(/^test_/i, "");
    const fileName = profile.test.formatTestName(baseSubject, ext, ctx.prefersSpecTests);
    return [
      {
        fileName,
        explicitName: true,
        reasonCode: "test-file",
        weight: WEIGHTS.testFile,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: "test-file", weight: WEIGHTS.testFile, detail: fileName }]
      }
    ];
  }
};

// src/rules/sfc.ts
function toPascalWord(raw) {
  const clean = raw.replace(/[^a-zA-Z0-9]/g, "");
  if (!clean)
    return "";
  return clean[0].toUpperCase() + clean.slice(1);
}
function extractEntityInterfaces(script) {
  const out = [];
  const re = /\b(?:interface|type)\s+([A-Z][A-Za-z0-9]*)\b/g;
  let m;
  while ((m = re.exec(script)) !== null) {
    const name = m[1];
    if (!/^(?:Props|Emits|State|Options|Config)$/.test(name)) {
      out.push(name);
    }
  }
  return out;
}
var SFC_HEURISTICS = [
  {
    id: "v-for-list",
    extract: (template, script) => {
      const m = /\bv-for\s*=\s*["']\s*\(?([a-zA-Z_]\w*)(?:\s*,\s*\w+)?\)?\s+in\s+([a-zA-Z_]\w*)/i.exec(template);
      if (!m?.[1] || !m?.[2])
        return null;
      const itemVar = m[1];
      const listVar = m[2];
      const hasRefArray = new RegExp(`\\b${listVar}\\s*=\\s*(?:ref|reactive)\\s*(?:<[^>]+>)?\\s*\\(\\s*\\[`).test(script) || listVar.toLowerCase().endsWith("s");
      if (!hasRefArray)
        return null;
      return `${toPascalWord(singularize(itemVar))}List`;
    },
    weightDelta: 4
  },
  {
    id: "svelte-each-list",
    extract: (template) => {
      const m = /\{#each\s+([a-zA-Z_]\w*)\s+as\s+([a-zA-Z_]\w*)/.exec(template);
      if (!m?.[2])
        return null;
      return `${toPascalWord(singularize(m[2]))}List`;
    },
    weightDelta: 4
  },
  {
    id: "form-submit",
    extract: (template, script, entities) => {
      if (!/<form\b/i.test(template) && !/@submit(?:\.prevent)?=/.test(template))
        return null;
      if (entities[0])
        return `${toPascalWord(entities[0])}Form`;
      const fnMatch = /\bfunction\s+(?:add|create|submit|save)([A-Z][A-Za-z0-9]*)\b/.exec(script);
      if (fnMatch?.[1])
        return `${toPascalWord(fnMatch[1])}Form`;
      return null;
    },
    weightDelta: 0
  },
  {
    id: "props-entity-card",
    extract: (_template, script, entities) => {
      if (!/\bdefineProps\b/.test(script))
        return null;
      if (entities.length === 1)
        return `${toPascalWord(entities[0])}Card`;
      return null;
    },
    weightDelta: -6
  },
  {
    id: "script-entity-manager",
    extract: (_template, script, entities) => {
      if (entities[0] && /\b(?:add|remove|delete|toggle|update)[A-Z]/.test(script)) {
        return `${toPascalWord(entities[0])}Manager`;
      }
      return null;
    },
    weightDelta: -8
  }
];
function ensureMultiWordComponent(name) {
  const words = formatByCaseStyle(name, "kebab").split("-").filter(Boolean);
  if (words.length >= 2 || name.toLowerCase() === "app")
    return name;
  return `${toPascalWord(name)}Item`;
}
var sfcRule = {
  id: "sfc-naming",
  applies: (ctx) => ctx.language?.id === "vue" || ctx.language?.id === "svelte" || ctx.language?.id === "astro",
  produce: (ctx) => {
    const langId = ctx.language.id;
    const ext = ctx.language.ext || `.${langId}`;
    const sample = ctx.preprocess.analysisSample;
    const blocks = scanTopLevelSfcBlocks(sample);
    const template = blocks.find((b) => b.tag === "template")?.content ?? sample;
    const script = blocks.filter((b) => b.tag === "script").map((b) => b.content).join(`
`) || sample;
    const entities = extractEntityInterfaces(script);
    const style = ctx.dominantCaseStyle === "kebab" ? "kebab" : "pascal";
    const out = [];
    const seen = new Set;
    const pushComp = (rawName, weight, detail) => {
      const multi = ensureMultiWordComponent(rawName);
      const formatted = formatByCaseStyle(multi, style);
      if (!formatted || seen.has(formatted.toLowerCase()))
        return;
      seen.add(formatted.toLowerCase());
      out.push({
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: "sfc-rule",
        weight,
        evidence: [{ reasonCode: "sfc-rule", weight, detail }]
      });
    };
    if (ctx.symbols.primary && (ctx.symbols.primary.kind === "component" || ctx.symbols.primary.kind === "default-export")) {
      pushComp(ctx.symbols.primary.name, WEIGHTS.sfcRule + 6, `symbol:${ctx.symbols.primary.name}`);
    }
    for (const row of SFC_HEURISTICS) {
      const result = row.extract(template, script, entities);
      if (result) {
        pushComp(result, WEIGHTS.sfcRule + row.weightDelta, row.id);
      }
    }
    if (out.length === 0 && ctx.topicTerms[0]) {
      const topicPascal = formatByCaseStyle(ctx.topicTerms[0].display, "pascal");
      if (topicPascal) {
        pushComp(`${topicPascal}View`, WEIGHTS.sfcRule - 12, `topic:${ctx.topicTerms[0].display}`);
      }
    }
    return out;
  }
};

// src/rules/specialAndMarkupRules.ts
function isAtWorkspaceRoot(ctx) {
  if (!ctx.targetDir || !ctx.workspacePath)
    return true;
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  return norm(ctx.targetDir) === norm(ctx.workspacePath);
}
function countReadmeSections(sample) {
  const sections = sample.match(/^#{1,3}\s+(?:install(?:ation)?|usage|getting\s+started|license|contributing|features|quick\s*start|api|configuration)\b/gim);
  return sections ? new Set(sections.map((s) => s.toLowerCase())).size : 0;
}
function matchesProjectName(heading, workspacePath) {
  if (!workspacePath)
    return false;
  const folder = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";
  if (!folder)
    return false;
  const hSlug = formatByCaseStyle(heading, "kebab");
  const fSlug = formatByCaseStyle(folder, "kebab");
  return Boolean(hSlug && fSlug && (hSlug === fSlug || hSlug.includes(fSlug) || fSlug.includes(hSlug)));
}
function extractTitleMatches(sample, regexes) {
  const titles = [];
  for (const re of regexes) {
    const m = re.exec(sample);
    if (m?.[1])
      titles.push(m[1].replace(/[`*_~]/g, "").trim());
  }
  return titles;
}
var markupRule = {
  id: "markup-and-layout",
  applies: (ctx) => ctx.language?.id === "html" || ctx.language?.id === "markdown" || ctx.language?.id === "mdx" || ctx.language?.id === "xml" || ctx.preprocess.documentShape === "mixed" || !ctx.language,
  produce: (ctx) => {
    const sample = ctx.preprocess.analysisSample;
    const langId = ctx.language?.id;
    const out = [];
    const lowerSiblings = new Set(ctx.siblings.map((s) => s.toLowerCase()));
    if (langId === "html") {
      const titles = extractTitleMatches(sample, [
        /<title[^>]*>([^<]{2,80})<\/title>/i,
        /<h1[^>]*>([^<]{2,80})<\/h1>/i
      ]);
      const indexExists = lowerSiblings.has("index.html");
      const indexWeight = indexExists ? WEIGHTS.entryPoint + WEIGHTS.entryExistsDelta : WEIGHTS.entryPoint;
      out.push({
        fileName: "index.html",
        explicitName: true,
        reasonCode: "entry-point",
        weight: indexWeight,
        skipTemplateAffix: true,
        evidence: [
          { reasonCode: "entry-point", weight: WEIGHTS.entryPoint, detail: "index.html" },
          ...indexExists ? [{ reasonCode: "collision-variant", weight: WEIGHTS.entryExistsDelta }] : []
        ]
      });
      titles.forEach((title, idx) => {
        const slug = buildHeadingSlug(title);
        if (slug && slug.length >= 2) {
          const w = WEIGHTS.markupTitle + (indexExists ? 12 : 0) - idx * 6;
          out.push({
            fileName: `${slug}.html`,
            explicitName: true,
            reasonCode: "markup-title",
            weight: w,
            evidence: [{ reasonCode: "markup-title", weight: w, detail: title }]
          });
        }
      });
    } else if (langId === "markdown" || langId === "mdx" || ctx.preprocess.documentShape === "mixed") {
      const ext = langId === "mdx" ? ".mdx" : ".md";
      const titles = extractTitleMatches(sample, [
        /^#\s+(.{2,100})$/m,
        /^(.{2,80})\n={3,}\s*$/m
      ]);
      const primaryHeading = titles[0] ?? "";
      titles.forEach((title, idx) => {
        const slug = buildHeadingSlug(title);
        if (slug && slug.length >= 2) {
          const w = WEIGHTS.markupTitle + 8 - idx * 6;
          out.push({
            fileName: `${slug}${ext}`,
            explicitName: true,
            reasonCode: "markup-title",
            weight: w,
            evidence: [{ reasonCode: "markup-title", weight: w, detail: title }]
          });
        }
      });
      if (ext === ".md" && isAtWorkspaceRoot(ctx)) {
        const hasReadme = Array.from(lowerSiblings).some((s) => /^readme(?:\.md)?$/.test(s));
        const looksLikeReadme = countReadmeSections(sample) >= 2 || matchesProjectName(primaryHeading, ctx.workspacePath);
        if (!hasReadme && looksLikeReadme) {
          out.push({
            fileName: "README.md",
            explicitName: true,
            reasonCode: "special-file",
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: "special-file", weight: WEIGHTS.specialFile, detail: "README.md" }]
          });
        }
        if (!lowerSiblings.has("changelog.md") && /^#\s*changelog\b/im.test(sample) && /^##\s+\[?\d+\.\d+/m.test(sample)) {
          out.push({
            fileName: "CHANGELOG.md",
            explicitName: true,
            reasonCode: "special-file",
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: "special-file", weight: WEIGHTS.specialFile, detail: "CHANGELOG.md" }]
          });
        }
        if (!lowerSiblings.has("contributing.md") && /^#\s*contributing\b/im.test(sample)) {
          out.push({
            fileName: "CONTRIBUTING.md",
            explicitName: true,
            reasonCode: "special-file",
            weight: WEIGHTS.specialFile,
            skipTemplateAffix: true,
            evidence: [{ reasonCode: "special-file", weight: WEIGHTS.specialFile, detail: "CONTRIBUTING.md" }]
          });
        }
      }
      if (titles.length === 0) {
        const proseSlug = buildProseSlug(sample);
        if (proseSlug && proseSlug.length >= 2) {
          out.push({
            fileName: `${proseSlug}${ext}`,
            explicitName: true,
            reasonCode: "markup-title",
            weight: WEIGHTS.topicTerm,
            evidence: [{ reasonCode: "markup-title", weight: WEIGHTS.topicTerm, detail: proseSlug }]
          });
        }
      }
    } else if (langId === "xml") {
      if (/<manifest\b/i.test(sample)) {
        out.push({
          fileName: "AndroidManifest.xml",
          explicitName: true,
          reasonCode: "special-file",
          weight: WEIGHTS.specialFile,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: "special-file", weight: WEIGHTS.specialFile }]
        });
      } else if (/^<svg\b/im.test(sample)) {
        const svgTitle = extractTitleMatches(sample, [/<title[^>]*>([^<]{2,60})<\/title>/i])[0];
        const slug = svgTitle ? buildHeadingSlug(svgTitle) : "icon";
        out.push({
          fileName: `${slug || "icon"}.svg`,
          explicitName: true,
          reasonCode: "markup-title",
          weight: WEIGHTS.markupTitle,
          evidence: [{ reasonCode: "markup-title", weight: WEIGHTS.markupTitle, detail: svgTitle || "svg" }]
        });
      } else if (/xmlns:android=["']http:\/\/schemas\.android\.com/.test(sample)) {
        const toolsCtx = /tools:context=["']\.?([A-Za-z0-9_]+)["']/.exec(sample);
        const hintName = toolsCtx?.[1] ? formatByCaseStyle(toolsCtx[1].replace(/Activity$|Fragment$/, ""), "snake") : "main";
        const prefix = /Fragment/i.test(toolsCtx?.[1] ?? "") ? "fragment" : "activity";
        const layoutName = `${prefix}_${hintName || "main"}.xml`;
        out.push({
          fileName: layoutName,
          explicitName: true,
          reasonCode: "special-file",
          weight: WEIGHTS.entryPoint,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: "special-file", weight: WEIGHTS.entryPoint, detail: layoutName }]
        });
      }
    } else if (!langId) {
      const proseSlug = buildProseSlug(sample);
      if (proseSlug && proseSlug.length >= 2) {
        const ext = ".md";
        out.push({
          fileName: `${proseSlug}${ext}`,
          explicitName: true,
          reasonCode: "markup-title",
          weight: WEIGHTS.topicTerm,
          evidence: [{ reasonCode: "markup-title", weight: WEIGHTS.topicTerm, detail: proseSlug }]
        });
      }
    }
    return out;
  }
};

// src/rules/specialFiles.ts
var SPECIAL_FILE_TABLE = [
  {
    fileName: "package.json",
    test: (s) => /^\s*\{/.test(s) && /"(?:scripts|dependencies|devDependencies|peerDependencies)"\s*:/.test(s)
  },
  {
    fileName: "tsconfig.json",
    test: (s) => /^\s*\{/.test(s) && /"compilerOptions"\s*:/.test(s)
  },
  {
    fileName: "pubspec.yaml",
    test: (s) => /^\s*name\s*:\s*[a-z_]\w*/m.test(s) && /^\s*(?:flutter|dependencies|environment|dev_dependencies)\s*:/m.test(s)
  },
  {
    fileName: "Dockerfile",
    test: (s) => /^\s*FROM\s+(?:--platform=\S+\s+)?[a-zA-Z0-9._/${}:-]+/im.test(s) && /^\s*(?:WORKDIR|RUN|COPY|CMD|ENTRYPOINT|EXPOSE)\s+/im.test(s)
  },
  {
    fileName: "docker-compose.yml",
    test: (s) => /^\s*services\s*:/m.test(s) && /^\s*(?:image|build|ports|volumes)\s*:/m.test(s)
  },
  {
    fileName: "AndroidManifest.xml",
    test: (s) => /<manifest\b[\s\S]*xmlns:android=/i.test(s)
  },
  {
    fileName: "CMakeLists.txt",
    test: (s) => /\bcmake_minimum_required\s*\(|\badd_executable\s*\(/i.test(s)
  },
  {
    fileName: "build.gradle.kts",
    test: (s) => /\bplugins\s*\{[\s\S]*\bid\s*\(/.test(s) || /\bimplementation\s*\(/.test(s)
  },
  {
    fileName: "build.gradle",
    test: (s) => (/\bplugins\s*\{[\s\S]*\bid\s+['"]/.test(s) || /\bimplementation\s+['"]/.test(s)) && !/\bid\s*\(/.test(s)
  },
  {
    fileName: "vite.config.ts",
    test: (s) => /\bdefineConfig\s*\(/.test(s) && /\bfrom\s+['"]vite['"]/.test(s)
  },
  {
    fileName: "tailwind.config.js",
    test: (s) => /\bcontent\s*:\s*\[[\s\S]*\btheme\s*:/.test(s)
  },
  {
    fileName: ".eslintrc.json",
    test: (s) => /^\s*\{/.test(s) && /"(?:extends|rules|env|parserOptions)"\s*:/.test(s)
  },
  {
    fileName: "Makefile",
    test: (s) => /^[a-zA-Z0-9_.-]+\s*:[^\n=]*\n\t/m.test(s) || /^\.PHONY\s*:/m.test(s)
  },
  {
    fileName: "requirements.txt",
    test: (s) => {
      const lines = s.trim().split(`
`).filter((l) => l.trim() && !l.trim().startsWith("#"));
      return lines.length >= 2 && lines.every((l) => /^[a-zA-Z0-9_.-]+(?:\[[^\]]+\])?(?:[=<>!~]=?[0-9a-zA-Z.*+-]+)?$/.test(l.trim()));
    }
  },
  {
    fileName: ".gitignore",
    test: (s) => {
      const lines = s.trim().split(`
`).filter((l) => l.trim() && !l.trim().startsWith("#"));
      return lines.length >= 2 && lines.some((l) => /^(?:node_modules\/?|\.env|dist\/?|build\/?|\*\.log|\.DS_Store)$/.test(l.trim()));
    }
  }
];
var specialFileRule = {
  id: "special-file",
  applies: () => true,
  produce: (ctx) => {
    const sample = ctx.preprocess.analysisSample;
    const out = [];
    for (const spec of SPECIAL_FILE_TABLE) {
      if (spec.test(sample)) {
        out.push({
          fileName: spec.fileName,
          explicitName: true,
          reasonCode: "special-file",
          weight: WEIGHTS.specialFile,
          skipTemplateAffix: true,
          evidence: [{ reasonCode: "special-file", weight: WEIGHTS.specialFile, detail: spec.fileName }]
        });
      }
    }
    return out;
  }
};

// src/rules/symbolAndFallbackRules.ts
var primarySymbolRule = {
  id: "primary-symbol",
  applies: (ctx) => ctx.symbols.all.length > 0,
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? ".txt";
    const isDocumentMode = ctx.preprocess.documentShape === "mixed" || Boolean(profile?.isDocument);
    const out = [];
    const topTopic = ctx.topicTerms[0]?.term.toLowerCase();
    ctx.symbols.all.slice(0, 4).forEach((sym, idx) => {
      const style = resolveCaseStyleForSymbol(profile, sym.kind, ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(sym.name, style) || sym.name;
      if (sym.kind === "table") {
        out.push({
          fileName: `${formatted}.sql`,
          explicitName: true,
          reasonCode: "primary-symbol",
          weight: isDocumentMode ? WEIGHTS.documentCodeSymbolMax : WEIGHTS.primarySymbol + 5 - idx * 6,
          evidence: [{ reasonCode: "primary-symbol", weight: WEIGHTS.primarySymbol + 5, detail: sym.name }]
        });
        out.push({
          fileName: `create_${formatted}_table.sql`,
          explicitName: true,
          reasonCode: "secondary-symbol",
          weight: isDocumentMode ? WEIGHTS.documentCodeSymbolMax - 4 : WEIGHTS.secondarySymbol - idx * 6,
          evidence: [{ reasonCode: "secondary-symbol", weight: WEIGHTS.secondarySymbol, detail: sym.name }]
        });
        return;
      }
      const isPrimary = idx === 0;
      let baseWeight = isPrimary ? WEIGHTS.primarySymbol : Math.max(40, WEIGHTS.secondarySymbol - (idx - 1) * 8);
      if (isDocumentMode) {
        baseWeight = Math.min(baseWeight, WEIGHTS.documentCodeSymbolMax - idx * 4);
      }
      const evidence = [
        { reasonCode: isPrimary ? "primary-symbol" : "secondary-symbol", weight: baseWeight, detail: sym.name }
      ];
      if (!isDocumentMode && topTopic && sym.name.toLowerCase().includes(topTopic)) {
        baseWeight += WEIGHTS.topicBoostOnSymbol;
        evidence.push({ reasonCode: "topic-term", weight: WEIGHTS.topicBoostOnSymbol, detail: `symbol+topic:${topTopic}` });
      }
      out.push({
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: isPrimary ? "primary-symbol" : "secondary-symbol",
        weight: baseWeight,
        evidence
      });
    });
    return out;
  }
};
var topicTermRule = {
  id: "topic-term",
  applies: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    return ctx.topicTerms.length > 0 && ctx.preprocess.documentShape !== "mixed" && !profile?.isSfc;
  },
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? ".txt";
    const isDoc = Boolean(profile?.isDocument);
    return ctx.topicTerms.slice(0, 2).map((item, idx) => {
      const style = isDoc ? "kebab" : resolveCaseStyleForSymbol(profile, "class", ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(item.display, style) || item.display;
      const weight = WEIGHTS.topicTerm - idx * 5;
      return {
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: "topic-term",
        weight,
        evidence: [{ reasonCode: "topic-term", weight, detail: `${item.display} (${item.count}x)` }]
      };
    });
  }
};
var repeatedFallbackRule = {
  id: "repeated-fallback",
  applies: (ctx) => ctx.symbols.all.length === 0 && ctx.symbols.repeatedFallback.length > 0,
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const ext = ctx.language?.ext ?? ".txt";
    return ctx.symbols.repeatedFallback.slice(0, 2).map((item, idx) => {
      const style = resolveCaseStyleForSymbol(profile, "function", ctx.dominantCaseStyle);
      const formatted = formatByCaseStyle(item.name, style) || item.name;
      const weight = WEIGHTS.repeatedSymbol - idx * 5;
      return {
        fileName: `${formatted}${ext}`,
        explicitName: true,
        reasonCode: "repeated-symbol",
        weight,
        evidence: [{ reasonCode: "repeated-symbol", weight, detail: `${item.name} (${item.count}x)` }]
      };
    });
  }
};
var fallbackRule = {
  id: "fallback",
  applies: () => true,
  produce: (ctx) => {
    const profile = getLanguageProfileById(ctx.language?.id);
    const base = profile?.fallbackBase ?? "untitled";
    const ext = profile ? ctx.language?.ext ?? profile.defaultExt : ".txt";
    const name = `${base}${ext}`;
    return [
      {
        fileName: name,
        explicitName: true,
        reasonCode: "fallback",
        weight: WEIGHTS.fallback,
        skipTemplateAffix: true,
        evidence: [{ reasonCode: "fallback", weight: WEIGHTS.fallback, detail: name }]
      }
    ];
  }
};

// src/rules/index.ts
var NAMING_RULES = [
  headerPathRule,
  fenceTitleRule,
  mandatoryClassRule,
  testFileRule,
  specialFileRule,
  documentProfileRule,
  entryPointRule,
  sfcRule,
  markupRule,
  primarySymbolRule,
  topicTermRule,
  repeatedFallbackRule,
  fallbackRule
];
function collectRuleCandidates(ctx) {
  const all = [];
  for (const rule of NAMING_RULES) {
    try {
      if (!rule.applies(ctx))
        continue;
      all.push(...rule.produce(ctx));
    } catch {}
  }
  return all;
}

// src/symbols/extractSymbols.ts
var KEYWORDS_AND_BUILTINS = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "base",
  "bool",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "data",
  "default",
  "def",
  "deferred",
  "delegate",
  "do",
  "double",
  "dynamic",
  "elif",
  "else",
  "enum",
  "export",
  "extends",
  "extension",
  "extern",
  "factory",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "foreach",
  "from",
  "fun",
  "func",
  "function",
  "get",
  "global",
  "go",
  "goto",
  "guard",
  "hide",
  "if",
  "impl",
  "implements",
  "implicit",
  "import",
  "in",
  "init",
  "int",
  "interface",
  "internal",
  "is",
  "late",
  "let",
  "library",
  "lock",
  "long",
  "main",
  "match",
  "mixin",
  "mod",
  "namespace",
  "new",
  "nil",
  "none",
  "notnull",
  "null",
  "object",
  "of",
  "on",
  "operator",
  "out",
  "override",
  "package",
  "params",
  "part",
  "partial",
  "private",
  "protected",
  "pub",
  "public",
  "readonly",
  "record",
  "ref",
  "required",
  "rethrow",
  "return",
  "sbyte",
  "sealed",
  "select",
  "self",
  "set",
  "short",
  "show",
  "sizeof",
  "stackalloc",
  "static",
  "string",
  "struct",
  "super",
  "switch",
  "sync",
  "this",
  "throw",
  "true",
  "try",
  "typedef",
  "typeof",
  "uint",
  "ulong",
  "undefined",
  "unless",
  "unsafe",
  "ushort",
  "using",
  "val",
  "var",
  "virtual",
  "void",
  "volatile",
  "when",
  "where",
  "while",
  "with",
  "yield",
  "console",
  "log",
  "print",
  "println",
  "printf",
  "fmt",
  "std",
  "window",
  "document",
  "math",
  "json",
  "array",
  "list",
  "map",
  "promise",
  "error",
  "result",
  "item",
  "items",
  "value",
  "values",
  "index",
  "props",
  "state",
  "widget",
  "buildcontext",
  "build",
  "runapp",
  "expect",
  "describe",
  "test",
  "it",
  "div",
  "span",
  "body",
  "head",
  "html",
  "title",
  "meta",
  "script",
  "style",
  "node",
  "react",
  "vue",
  "component",
  "app",
  "module",
  "exports",
  "require",
  "args",
  "argv",
  "env"
]);
function collectImportedNames(lines) {
  const importNames = new Set;
  const bodyLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const isImportLine = /^(?:import|from\s+[\w.]+\s+import|using|#include)\b/.test(trimmed) || /\brequire\s*\(\s*['"][^'"]+['"]\s*\)/.test(trimmed);
    if (isImportLine) {
      const tokens = trimmed.match(/\b[A-Za-z_][A-Za-z0-9_]{1,40}\b/g) ?? [];
      for (const tok of tokens)
        importNames.add(tok);
      continue;
    }
    bodyLines.push(line);
  }
  return { importNames, bodyLines };
}
function isUsableSymbolName(name, imported) {
  if (!name || name.length < 3)
    return false;
  if (KEYWORDS_AND_BUILTINS.has(name.toLowerCase()))
    return false;
  if (imported.has(name))
    return false;
  if (/^[A-Z0-9_]+$/.test(name))
    return false;
  return true;
}
function countIdentifierRefs(name, bodyText) {
  let count = 0;
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
  while (re.exec(bodyText) !== null) {
    count += 1;
    if (count >= 50)
      break;
  }
  return count;
}
function computeTopLevelLines(lines) {
  let braceDepth = 0;
  const result = [];
  for (let i = 0;i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const startsWithComment = trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("#") || trimmed.startsWith("--");
    const indent = line.length - line.trimStart().length;
    const isTopLevel = !startsWithComment && (braceDepth === 0 || braceDepth <= 1 && indent <= 4);
    result.push({ line, lineNum: i + 1, isTopLevel });
    for (let c = 0;c < line.length; c++) {
      const ch = line[c];
      if (ch === "{")
        braceDepth += 1;
      else if (ch === "}" && braceDepth > 0)
        braceDepth -= 1;
    }
  }
  return result;
}
function kindWeight(k) {
  switch (k) {
    case "default-export":
      return 4;
    case "component":
      return 3;
    case "class":
      return 2;
    case "table":
      return 2;
    case "interface":
    case "type":
    case "enum":
      return 1;
    default:
      return 1;
  }
}
function extractTopLevelSymbols(rawCode, options) {
  if (!rawCode || rawCode.length > THRESHOLDS.maxSymbolExtractBytes) {
    return { primary: null, all: [], repeatedFallback: [], importsExcluded: [] };
  }
  const isSfc = Boolean(options?.isSfc);
  const lines = rawCode.split(`
`);
  const { importNames, bodyLines } = collectImportedNames(lines);
  const bodyText = bodyLines.join(`
`);
  const trackedLines = computeTopLevelLines(lines);
  const symbolsByName = new Map;
  const registerSymbol = (kind, name, exported, lineNum) => {
    if (!isUsableSymbolName(name, importNames))
      return;
    if (name.toLowerCase() === "main")
      return;
    const key = name.toLowerCase();
    const prev = symbolsByName.get(key);
    if (!prev || kindWeight(kind) > kindWeight(prev.kind) || exported && !prev.exported) {
      symbolsByName.set(key, {
        kind,
        name,
        exported,
        line: lineNum,
        refCount: countIdentifierRefs(name, bodyText)
      });
    }
  };
  if (isSfc) {
    const sfcNameMatch = /\bdefineOptions\s*\(\s*\{[^}]{0,200}\bname\s*:\s*['"]([A-Za-z][A-Za-z0-9_-]*)['"]/.exec(rawCode) || /\bexport\s+default\s*\{[^}]{0,200}\bname\s*:\s*['"]([A-Za-z][A-Za-z0-9_-]*)['"]/.exec(rawCode);
    if (sfcNameMatch?.[1]) {
      registerSymbol("component", sfcNameMatch[1], true, 1);
    }
  }
  for (const { line, lineNum, isTopLevel } of trackedLines) {
    if (!isTopLevel)
      continue;
    const trimmed = line.trim();
    let m = /^\s*export\s+default\s+(?:async\s+)?(?:function|class|abstract\s+class)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed);
    if (m?.[1]) {
      registerSymbol("default-export", m[1], true, lineNum);
      continue;
    }
    m = /^\s*(export\s+)?(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(/.exec(trimmed) || /^\s*(export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/.exec(trimmed);
    if (m?.[2]) {
      registerSymbol("component", m[2], Boolean(m[1]), lineNum);
      continue;
    }
    m = /^\s*(export\s+|public\s+|internal\s+|private\s+)?(?:abstract\s+|sealed\s+|final\s+|data\s+|pub\s+)?(class|struct|record)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed);
    if (m?.[3]) {
      registerSymbol("class", m[3], Boolean(m[1]), lineNum);
      continue;
    }
    m = /^\s*(export\s+)?(interface|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed);
    if (m?.[3]) {
      registerSymbol(m[2] === "enum" ? "enum" : "interface", m[3], Boolean(m[1]), lineNum);
      continue;
    }
    m = /^\s*(export\s+)?type\s+([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]+>)?\s*=/.exec(trimmed);
    if (m?.[2]) {
      registerSymbol("type", m[2], Boolean(m[1]), lineNum);
      continue;
    }
    m = /^\s*(export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) || /^\s*(export\s+)?(?:const|let)\s+([a-z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\([^)]*\)\s*=>/.exec(trimmed) || /^\s*def\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) || /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed) || /^\s*fun\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/.exec(trimmed) || /^\s*func\s+(?:\([^)]+\)\s*)?([a-zA-Z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed);
    if (m) {
      const fnName = m[2] || m[1];
      if (fnName) {
        registerSymbol("function", fnName, Boolean(m[1] && m[2]), lineNum);
      }
      continue;
    }
    m = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/i.exec(trimmed);
    if (m?.[1]) {
      registerSymbol("table", m[1], true, lineNum);
    }
  }
  const all = Array.from(symbolsByName.values()).sort((a, b) => {
    const scoreOf = (s) => {
      const base = s.kind === "default-export" ? 400 : s.kind === "component" ? 300 : s.kind === "class" ? 240 : s.kind === "table" ? 220 : s.kind === "interface" || s.kind === "type" || s.kind === "enum" ? 180 : 160;
      return base + (s.exported ? 60 : 0) + Math.min(40, s.refCount * 4) - s.line * 0.1;
    };
    return scoreOf(b) - scoreOf(a);
  });
  const nonTypeSymbols = isSfc ? all.filter((s) => s.kind !== "interface" && s.kind !== "type" && s.kind !== "enum") : all;
  const primary = nonTypeSymbols[0] ?? null;
  let repeatedFallback = [];
  if (all.length === 0) {
    const counts = new Map;
    const tokens = bodyText.slice(0, 16000).match(/\b[A-Za-z_][A-Za-z0-9_]{2,32}\b/g) ?? [];
    for (const tok of tokens) {
      if (!isUsableSymbolName(tok, importNames))
        continue;
      const key = tok.toLowerCase();
      const prev = counts.get(key);
      if (prev) {
        prev.count += 1;
        if (/[A-Z]/.test(tok) && !/[A-Z]/.test(prev.raw))
          prev.raw = tok;
      } else {
        counts.set(key, { raw: tok, count: 1 });
      }
    }
    repeatedFallback = Array.from(counts.values()).filter((entry) => entry.count >= 3).sort((a, b) => b.count - a.count).slice(0, 4).map((entry) => ({ name: entry.raw, count: entry.count }));
  }
  return {
    primary,
    all: isSfc ? nonTypeSymbols : all,
    repeatedFallback,
    importsExcluded: Array.from(importNames)
  };
}

// src/engine/helpers.ts
function emptyPreprocess(text) {
  return {
    pushContent: text,
    analysisSample: text.slice(0, THRESHOLDS.sampleHeadBytes),
    tailSample: text.slice(-THRESHOLDS.sampleTailBytes),
    hasBinaryNull: false,
    wasFenced: false,
    documentShape: "prose",
    fenceCount: 0,
    fenceLangHint: null,
    fenceFilenameHint: null,
    filenameLineHint: null
  };
}
function buildBinaryResult(preprocess) {
  return {
    classification: { kind: "content", reason: "coding-symbol" },
    preprocess,
    pushable: false,
    isBinary: true,
    contentToPush: "",
    language: null,
    topLanguages: [],
    symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
    topicTerms: [],
    template: null,
    candidates: [],
    autoFillName: null,
    reasonCodes: []
  };
}
function buildFilenameOnlyResult(preprocess, classification, siblings) {
  const trimmed = preprocess.pushContent.trim();
  const sanitizedFull = clampAtWordBoundary(sanitizeFileName(trimmed), THRESHOLDS.autoFillHardLength);
  const leaf = sanitizedFull.split("/").filter(Boolean).pop() || sanitizedFull;
  const siblingsLower = new Set(siblings.map((s) => s.toLowerCase()));
  const candidates = [];
  if (sanitizedFull) {
    candidates.push({
      name: sanitizedFull,
      reasonCode: "filename-input",
      score: 100,
      exists: siblingsLower.has(leaf.toLowerCase()),
      evidence: [{ reasonCode: "filename-input", weight: 100, detail: sanitizedFull }]
    });
    if (leaf && leaf !== sanitizedFull) {
      candidates.push({
        name: leaf,
        reasonCode: "filename-input",
        score: 95,
        exists: siblingsLower.has(leaf.toLowerCase()),
        evidence: [{ reasonCode: "filename-input", weight: 95, detail: leaf }]
      });
    }
  }
  const rawAuto = candidates[0]?.exists ? null : candidates[0]?.name ?? null;
  return {
    classification,
    preprocess,
    pushable: false,
    isBinary: false,
    contentToPush: "",
    language: null,
    topLanguages: [],
    symbols: { primary: null, all: [], repeatedFallback: [], importsExcluded: [] },
    topicTerms: [],
    template: null,
    candidates,
    autoFillName: rawAuto ? clampAtWordBoundary(rawAuto, THRESHOLDS.autoFillSoftLength) : null,
    reasonCodes: candidates.length > 0 ? ["filename-input"] : []
  };
}

// src/engine/pipeline.ts
function toLegacyContext(input) {
  return {
    targetDir: input.targetDir,
    workspacePath: input.workspaceRoot,
    siblings: input.siblings,
    loadedDirEntries: input.loadedDirEntries
  };
}
function createEngine(opts) {
  const catalog = opts?.catalog ?? createDefaultLanguageCatalog();
  const knownExtensions = mergeKnownExtensions(catalog);
  const stageEnabled = (id) => opts?.stages?.[id] !== false;
  const analyzeSync = (input) => {
    const rawText = input?.text ?? "";
    const ctx = toLegacyContext(input);
    let preprocess = emptyPreprocess(rawText);
    if (stageEnabled("preprocess")) {
      try {
        preprocess = preprocessClipboardText(rawText);
      } catch {
        preprocess = emptyPreprocess(rawText);
      }
    }
    if (preprocess.hasBinaryNull) {
      return buildBinaryResult(preprocess);
    }
    let classification = { kind: "content", reason: "coding-symbol" };
    if (stageEnabled("classify")) {
      try {
        classification = classifyClipboardText(preprocess.pushContent, preprocess.wasFenced);
      } catch {}
    }
    const siblings = collectSiblingSampleNames(ctx);
    if (classification.kind === "filename") {
      return buildFilenameOnlyResult(preprocess, classification, siblings);
    }
    let headerPaths = [];
    try {
      headerPaths = extractHeaderCommentPaths(preprocess.analysisSample, knownExtensions);
    } catch {
      headerPaths = [];
    }
    const hintExtFromLineOrFence = (() => {
      const hint = preprocess.fenceFilenameHint || preprocess.filenameLineHint || headerPaths[0]?.ext;
      if (!hint)
        return null;
      const dot = hint.lastIndexOf(".");
      return dot >= 0 ? hint.slice(dot).toLowerCase() : null;
    })();
    const projectDominantExt = detectProjectDominantExtension(ctx);
    let primaryLang = null;
    let topLanguages = [];
    if (stageEnabled("detect")) {
      try {
        const det = detectLanguages({
          preprocess,
          headerExtHint: hintExtFromLineOrFence,
          projectDominantExt,
          catalog
        });
        primaryLang = det.primary;
        topLanguages = det.topLanguages;
      } catch {
        primaryLang = null;
        topLanguages = [];
      }
    }
    const primaryProfile = getLanguageProfileById(primaryLang?.id, catalog);
    let symbols = {
      primary: null,
      all: [],
      repeatedFallback: [],
      importsExcluded: []
    };
    if (stageEnabled("symbols")) {
      try {
        symbols = extractTopLevelSymbols(preprocess.analysisSample, {
          isSfc: Boolean(primaryProfile?.isSfc)
        });
      } catch {}
    }
    let topicTerms = [];
    if (stageEnabled("topic")) {
      try {
        topicTerms = extractTopicTerms(preprocess.analysisSample, symbols, {
          isDocument: Boolean(primaryProfile?.isDocument) || preprocess.documentShape === "mixed"
        });
      } catch {
        topicTerms = [];
      }
    }
    const targetExt = primaryLang?.ext ?? ".txt";
    let template = null;
    if (stageEnabled("template")) {
      try {
        template = induceProjectTemplate(siblings, targetExt);
      } catch {
        template = null;
      }
    }
    const dominantCaseStyle = template?.caseStyle ?? null;
    const prefersSpecTests = detectPrefersSpecTests(ctx);
    const ruleContext = {
      preprocess,
      language: primaryLang,
      topLanguages,
      symbols,
      topicTerms,
      siblings,
      loadedDirEntries: ctx.loadedDirEntries,
      targetDir: ctx.targetDir,
      workspacePath: ctx.workspacePath,
      dominantCaseStyle,
      template,
      prefersSpecTests,
      knownExtensions
    };
    const rawCandidates = stageEnabled("rules") ? collectRuleCandidates(ruleContext) : [];
    const hasExplicitHint = Boolean(headerPaths.length > 0 || preprocess.fenceFilenameHint || preprocess.filenameLineHint);
    let candidates = [];
    let autoFillName = null;
    if (stageEnabled("rank")) {
      try {
        const ranked = rankCandidates({
          rawCandidates,
          siblings,
          primaryLanguage: primaryLang,
          topLanguages,
          dominantCaseStyle,
          template,
          hasExplicitHint,
          contentSample: preprocess.analysisSample
        });
        candidates = ranked.candidates;
        autoFillName = ranked.autoFillName;
      } catch {
        candidates = [];
        autoFillName = null;
      }
    }
    const reasonSet = new Set;
    for (const c of candidates) {
      reasonSet.add(c.reasonCode);
      for (const ev of c.evidence)
        reasonSet.add(ev.reasonCode);
    }
    return {
      classification,
      preprocess,
      pushable: true,
      isBinary: false,
      contentToPush: preprocess.pushContent,
      language: primaryLang,
      topLanguages,
      symbols,
      topicTerms,
      template,
      candidates,
      autoFillName,
      reasonCodes: Array.from(reasonSet)
    };
  };
  const analyze = async (input, signal) => {
    let siblings = input.siblings ?? [];
    if (opts?.listing && input.targetDir && siblings.length === 0 && !signal?.aborted) {
      try {
        const listed = await opts.listing.listNames(input.targetDir, {
          signal,
          limit: THRESHOLDS.maxSiblingSample
        });
        if (Array.isArray(listed) && listed.length > 0) {
          siblings = listed;
        }
      } catch {}
    }
    const base = analyzeSync({ ...input, siblings });
    if (!base.pushable || base.isBinary || signal?.aborted)
      return base;
    try {
      const extra = await resolveProviderCandidates(base.contentToPush, base.language?.id, siblings);
      if (extra.length === 0 || signal?.aborted)
        return base;
      return {
        ...base,
        candidates: mergeProviderCandidates(base.candidates, extra)
      };
    } catch {
      return base;
    }
  };
  return { analyzeSync, analyze };
}

// src/index.ts
var defaultEngine = createEngine();
function analyzeClipboard(rawText, ctx) {
  return defaultEngine.analyzeSync({
    text: rawText,
    targetDir: ctx?.targetDir,
    siblings: ctx?.siblings,
    workspaceRoot: ctx?.workspacePath,
    loadedDirEntries: ctx?.loadedDirEntries
  });
}
async function analyzeClipboardWithProviders(rawText, ctx) {
  return defaultEngine.analyze({
    text: rawText,
    targetDir: ctx?.targetDir,
    siblings: ctx?.siblings,
    workspaceRoot: ctx?.workspacePath,
    loadedDirEntries: ctx?.loadedDirEntries
  });
}

//# debugId=F5578D2D33108C4764756E2164756E21
//# sourceMappingURL=index.cjs.map
