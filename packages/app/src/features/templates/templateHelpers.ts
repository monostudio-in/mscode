// packages/app/src/features/templates/templateHelpers.ts
// Pure helper utilities for Starter Templates — kept free of `@/` path aliases so `bun test` runs directly.

import type {
  TemplateBackgroundConfig,
  TemplateCatalogPayload,
  TemplateCategoryId,
  TemplateDefinition,
  TemplateLocalizedText,
  TemplateRuntime,
  TemplateThumbnailConfig,
} from './types';

export interface TemplateCategoryMeta {
  id: TemplateCategoryId;
  label: string;
}

export const TEMPLATE_CATEGORIES: TemplateCategoryMeta[] = [
  { id: 'all', label: 'All' },
  { id: 'web', label: 'Web Development' },
  { id: 'scripting', label: 'Scripting' },
  { id: 'programming', label: 'Programming' },
  { id: 'mobile', label: 'Mobile/App' },
  { id: 'database', label: 'Data (SQL)' },
  { id: 'tools', label: 'Tools' },
];

export const DEFAULT_MS_PROJECTS_PATH = '/data/data/com.editor.monostudio/files/projects';

const VALID_PROJECT_NAME_RE = /^[A-Za-z0-9._-]+$/;

const RESERVED_PROJECT_NAMES = new Set([
  '.',
  '..',
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
  'node_modules',
  '.git',
]);

export interface ProjectNameValidationResult {
  valid: boolean;
  reason?: 'empty' | 'too-long' | 'leading-dot' | 'invalid-chars' | 'reserved' | 'exists';
  message?: string;
}

export function validateProjectName(
  rawName: string,
  existingNames: Iterable<string> = [],
): ProjectNameValidationResult {
  const name = rawName.trim();
  if (!name) {
    return { valid: false, reason: 'empty', message: 'Project name cannot be empty.' };
  }
  if (name.length > 64) {
    return { valid: false, reason: 'too-long', message: 'Project name must be 64 characters or fewer.' };
  }
  if (name.startsWith('.')) {
    return { valid: false, reason: 'leading-dot', message: 'Project name cannot start with a dot.' };
  }
  if (!VALID_PROJECT_NAME_RE.test(name)) {
    return {
      valid: false,
      reason: 'invalid-chars',
      message: 'Use only letters, numbers, dots, hyphens, or underscores.',
    };
  }
  const lower = name.toLowerCase();
  if (RESERVED_PROJECT_NAMES.has(lower)) {
    return { valid: false, reason: 'reserved', message: 'This folder name is reserved.' };
  }
  for (const existing of existingNames) {
    if (String(existing).trim().toLowerCase() === lower) {
      return { valid: false, reason: 'exists', message: 'Folder already exists' };
    }
  }
  return { valid: true };
}

export function suggestNextProjectName(
  prefix: string,
  existingNames: Iterable<string> = [],
): string {
  const cleanPrefix = (prefix || 'project').trim().replace(/[^A-Za-z0-9._-]/g, '_') || 'project';
  const taken = new Set<string>();
  for (const existing of existingNames) {
    taken.add(String(existing).trim().toLowerCase());
  }
  for (let i = 1; i <= 9999; i++) {
    const candidate = `${cleanPrefix}_${i}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${cleanPrefix}_${Date.now().toString(36)}`;
}

export function trimTrailingSlash(p: string): string {
  if (!p) return '';
  if (p === '/') return '/';
  return p.replace(/\/+$/, '');
}

/**
 * Resolves the effective root directory for template creation.
 * Uses the user-configured `templates.defaultSaveFolder` when non-empty, otherwise falls back
 * to the platform MS Projects directory.
 */
export function resolveEffectiveTemplatesRoot(
  configuredFolder: unknown,
  fallbackRoot: string,
): { root: string; isCustom: boolean } {
  const custom =
    typeof configuredFolder === 'string' ? trimTrailingSlash(configuredFolder.trim()) : '';
  if (custom) {
    return { root: custom, isCustom: true };
  }
  return {
    root: trimTrailingSlash(fallbackRoot.trim()) || DEFAULT_MS_PROJECTS_PATH,
    isCustom: false,
  };
}

/**
 * Computes the destination project directory path:
 * - Default (no custom folder selected): `<msProjectsRoot>/<category>/<name>`
 * - Custom folder selected: `<selectedFolder>/<name>` (no category subfolder)
 */
export function resolveProjectFolderPath(
  msProjectsRoot: string,
  customFolderPath: string | null | undefined,
  category: string,
  projectName: string,
  opts?: { rawDisplayPath?: boolean },
): { parentDir: string; fullPath: string; displayPath: string } {
  const safeName = projectName.trim();
  const cleanCustom = customFolderPath ? trimTrailingSlash(customFolderPath.trim()) : '';

  if (cleanCustom) {
    const fullPath = safeName ? `${cleanCustom}/${safeName}` : cleanCustom;
    return {
      parentDir: cleanCustom,
      fullPath,
      displayPath: fullPath,
    };
  }

  const root = trimTrailingSlash(msProjectsRoot.trim()) || DEFAULT_MS_PROJECTS_PATH;
  const safeCat = (category || 'tools').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'tools';
  const parentDir = `${root}/${safeCat}`;
  const fullPath = safeName ? `${parentDir}/${safeName}` : parentDir;
  const displayPath = opts?.rawDisplayPath
    ? fullPath
    : safeName
      ? `MS Projects/${safeCat}/${safeName}`
      : `MS Projects/${safeCat}`;
  return {
    parentDir,
    fullPath,
    displayPath,
  };
}

export function getLocalizedTemplateText(
  value: TemplateLocalizedText | undefined,
  locale = 'en',
): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const lower = locale.toLowerCase();
  const base = lower.split('-')[0] || 'en';
  return value[locale] || value[lower] || value[base] || value.en || Object.values(value)[0] || '';
}

export function filterTemplates(
  templates: TemplateDefinition[],
  category: TemplateCategoryId,
  query: string,
  locale = 'en',
): TemplateDefinition[] {
  const q = query.trim().toLowerCase();
  return templates
    .filter((tpl) => {
      if (category !== 'all' && tpl.category !== category) return false;
      if (!q) return true;
      const title = getLocalizedTemplateText(tpl.title, locale).toLowerCase();
      const desc = getLocalizedTemplateText(tpl.description, locale).toLowerCase();
      const tags = (tpl.tags || []).join(' ').toLowerCase();
      const extNames = (tpl.extensions || [])
        .map((e) => `${e.name || ''} ${e.id || ''} ${e.publisher || ''}`)
        .join(' ')
        .toLowerCase();
      return (
        title.includes(q) ||
        desc.includes(q) ||
        tags.includes(q) ||
        extNames.includes(q) ||
        tpl.id.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}

export function parseExtensionIdentifier(input: string): { publisher?: string; id: string } {
  const trimmed = String(input || '').trim();
  if (!trimmed) return { id: '' };
  const firstDot = trimmed.indexOf('.');
  // Avoid splitting bare ids like `language-support.html` unless formatted as `<publisher>.<rest>`
  // We return both publisher & id candidates cleanly so store lookup checks full string first.
  if (firstDot > 0 && firstDot < trimmed.length - 1) {
    return {
      publisher: trimmed.slice(0, firstDot),
      id: trimmed.slice(firstDot + 1),
    };
  }
  return { id: trimmed };
}

export function formatExtensionKey(ref: { publisher?: string; id: string }): string {
  if (ref.publisher && !ref.id.startsWith(`${ref.publisher}.`)) {
    return `${ref.publisher}.${ref.id}`;
  }
  return ref.id;
}

export function isValidTemplateDefinition(raw: unknown): raw is TemplateDefinition {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return false;
  if (typeof obj.category !== 'string' || !obj.category.trim()) return false;
  if (!obj.title || (typeof obj.title !== 'string' && typeof obj.title !== 'object')) return false;
  if (obj.kind !== 'blank' && (typeof obj.mainFile !== 'string' || !obj.mainFile.trim())) return false;
  if (!obj.runtimes || typeof obj.runtimes !== 'object') return false;
  return true;
}

export function normalizeRemoteCatalog(payload: unknown): TemplateCatalogPayload | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const list = Array.isArray(obj.templates) ? obj.templates : null;
  if (!list) return null;
  const templates = list.filter(isValidTemplateDefinition);
  if (templates.length === 0) return null;
  return {
    version: typeof obj.version === 'string' ? obj.version : '1.0.0',
    templates,
  };
}

export function appendLogLine(logs: string[], line: string, maxLines = 6): string[] {
  const clean = String(line ?? '').trim();
  if (!clean) return logs;
  const next = [...logs, clean];
  return next.length > maxLines ? next.slice(next.length - maxLines) : next;
}

export function normalizeBlankExtension(raw: string | undefined, fallback = '.txt'): string {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!clean) return fallback;
  return clean.startsWith('.') ? clean : `.${clean}`;
}

export function buildBlankFileName(rawName: string, rawExt: string): string {
  const ext = normalizeBlankExtension(rawExt, '.txt');
  const trimmed = String(rawName ?? '').trim() || 'untitled';
  if (trimmed.toLowerCase().endsWith(ext)) return trimmed;
  return `${trimmed}${ext}`;
}

export function getDefaultChoiceSelections(template: TemplateDefinition): Record<string, string> {
  const result: Record<string, string> = {};
  if (!Array.isArray(template.choices)) return result;
  for (const group of template.choices) {
    if (group.defaultValue && group.options.some((o) => o.value === group.defaultValue)) {
      result[group.id] = group.defaultValue;
    } else if (group.options.length > 0) {
      result[group.id] = group.options[0]!.value;
    }
  }
  return result;
}

export function interpolateTemplatePlaceholders(
  input: string,
  vars: { projectName?: string; choices?: Record<string, string>; ext?: string },
): string {
  let out = String(input ?? '');
  if (vars.projectName !== undefined) {
    out = out.split('{{projectName}}').join(vars.projectName);
  }
  if (vars.ext !== undefined) {
    out = out.split('{{ext}}').join(vars.ext);
  }
  if (vars.choices) {
    for (const [k, v] of Object.entries(vars.choices)) {
      out = out.split(`{{choice:${k}}}`).join(v);
    }
  }
  return out;
}

export function resolveTemplateScaffoldCommand(
  template: TemplateDefinition,
  projectName: string,
  selectedChoices: Record<string, string> = {},
): string | null {
  let rawCmd = template.scaffoldCommand || '';
  if (Array.isArray(template.choices)) {
    for (const group of template.choices) {
      const picked = selectedChoices[group.id];
      const opt = group.options.find((o) => o.value === picked);
      if (opt?.scaffoldCommand) {
        rawCmd = opt.scaffoldCommand;
      }
    }
  }
  const trimmed = rawCmd.trim();
  if (!trimmed) return null;
  return interpolateTemplatePlaceholders(trimmed, { projectName, choices: selectedChoices });
}

/**
 * Curated default thumbnail backgrounds for all built-in templates.
 * Transparent PNG icons sit cleanly on crisp white fading into a subtle language-matched tint.
 */
export const DEFAULT_TEMPLATE_BACKGROUNDS: Readonly<Record<string, string>> = {
  java: 'linear-gradient(180deg, #ffffff 0%, #fff6f5 58%, #f8d2ce 100%)',
  python: 'linear-gradient(180deg, #ffffff 0%, #f4f8fc 56%, #dceafb 100%)',
  rust: 'linear-gradient(180deg, #ffffff 0%, #fff7f2 56%, #fbdcc9 100%)',
  cpp: 'linear-gradient(180deg, #ffffff 0%, #f2f7fd 58%, #d4e4f8 100%)',
  kotlin: 'linear-gradient(180deg, #ffffff 0%, #f7f3ff 56%, #e4d8fc 100%)',
  dart: 'linear-gradient(180deg, #ffffff 0%, #f0faff 56%, #cceefb 100%)',
  html: 'linear-gradient(180deg, #ffffff 0%, #fff5f0 56%, #fbd8c6 100%)',
  'vanilla-js': 'linear-gradient(180deg, #ffffff 0%, #fffdf0 56%, #fbf0be 100%)',
  typescript: 'linear-gradient(180deg, #ffffff 0%, #f2f7fe 56%, #d0e4fb 100%)',
  'react-vite': 'linear-gradient(180deg, #ffffff 0%, #f1fbff 56%, #cdeefb 100%)',
  'vue-vite': 'linear-gradient(180deg, #ffffff 0%, #f2fcf7 56%, #ccefe0 100%)',
  'node-express': 'linear-gradient(180deg, #ffffff 0%, #f4fbf3 56%, #d4efd1 100%)',
  'php-lamp': 'linear-gradient(180deg, #ffffff 0%, #f5f5fc 56%, #dadcf5 100%)',
  'bash-script': 'linear-gradient(180deg, #f8fafc 0%, #eef2f6 58%, #dbe3ec 100%)',
  'sql-sqlite': 'linear-gradient(180deg, #ffffff 0%, #f2f9fd 56%, #cfe8f6 100%)',
  'json-config': 'linear-gradient(180deg, #ffffff 0%, #f8fafc 58%, #e2e8f0 100%)',
  'markdown-docs': 'linear-gradient(180deg, #ffffff 0%, #f4f6fa 58%, #dce3ee 100%)',
  'expo-web': 'linear-gradient(180deg, #ffffff 0%, #f2f8fe 56%, #cfe5fa 100%)',
  'mono-extension': 'linear-gradient(180deg, #ffffff 0%, #f4f5ff 56%, #d8dcfa 100%)',
  'blank-file': 'linear-gradient(180deg, #ffffff 0%, #f6f8fa 58%, #e3e8ee 100%)',
};

export interface ResolvedTemplateBackground {
  background?: string;
  backgroundColor?: string;
  backgroundImage?: string;
  backgroundSize?: string;
  backgroundPosition?: string;
  backgroundRepeat?: string;
}

function isCssImageOrUrl(value: string): boolean {
  return /^(https?:\/\/|data:image\/|\/|\.\/|\.\.\/|file:\/\/)/i.test(value);
}

function isCssGradient(value: string): boolean {
  return /^(linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient)\(/i.test(value);
}

/**
 * Resolves thumbnail background CSS properties from explicit `thumbnail.background`
 * (color, gradient, or image URL), falling back to `thumbnail.gradient`, then the
 * built-in per-template default background.
 */
export function resolveTemplateBackgroundStyle(
  tpl: Pick<TemplateDefinition, 'id' | 'thumbnail'>,
): ResolvedTemplateBackground {
  const cfg =
    tpl.thumbnail && typeof tpl.thumbnail === 'object'
      ? (tpl.thumbnail as TemplateThumbnailConfig)
      : undefined;
  const rawBg = cfg?.background;

  if (typeof rawBg === 'string' && rawBg.trim()) {
    const trimmed = rawBg.trim();
    if (isCssImageOrUrl(trimmed)) {
      return {
        backgroundImage: `url("${trimmed.replace(/"/g, '\\"')}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      };
    }
    if (isCssGradient(trimmed)) {
      return { background: trimmed };
    }
    return { backgroundColor: trimmed };
  }

  if (rawBg && typeof rawBg === 'object') {
    const obj = rawBg as TemplateBackgroundConfig;
    const type = obj.type ?? (obj.image ? 'image' : Array.isArray(obj.colors) && obj.colors.length >= 2 ? 'gradient' : 'color');
    if (type === 'image' && obj.image) {
      const imgLayer = `url("${obj.image.replace(/"/g, '\\"')}")`;
      return {
        backgroundImage: obj.overlay ? `${obj.overlay}, ${imgLayer}` : imgLayer,
        backgroundSize: obj.size || 'cover',
        backgroundPosition: obj.position || 'center',
        backgroundRepeat: 'no-repeat',
        ...(obj.color ? { backgroundColor: obj.color } : {}),
      };
    }
    if (type === 'gradient' && Array.isArray(obj.colors) && obj.colors.length >= 2) {
      const angle = typeof obj.angle === 'number' && Number.isFinite(obj.angle) ? obj.angle : 180;
      return {
        background: `linear-gradient(${angle}deg, ${obj.colors.join(', ')})`,
      };
    }
    if (obj.color) {
      return { backgroundColor: obj.color };
    }
  }

  const hasImageUrl =
    (typeof tpl.thumbnail === 'string' && tpl.thumbnail.trim().length > 0) ||
    Boolean(cfg?.urls?.[0]);
  if (hasImageUrl) {
    const def = DEFAULT_TEMPLATE_BACKGROUNDS[tpl.id];
    if (def) return { background: def };
    if (Array.isArray(cfg?.gradient) && cfg.gradient.length >= 2) {
      return { background: `linear-gradient(135deg, ${cfg.gradient[0]}, ${cfg.gradient[1]})` };
    }
    return { background: 'linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%)' };
  }

  if (Array.isArray(cfg?.gradient) && cfg.gradient.length >= 2) {
    return { background: `linear-gradient(135deg, ${cfg.gradient[0]}, ${cfg.gradient[1]})` };
  }
  const def = DEFAULT_TEMPLATE_BACKGROUNDS[tpl.id];
  if (def) return { background: def };
  return { background: 'linear-gradient(135deg, #334155, #0f172a)' };
}

export function isCreateExpoAppCommand(cmd?: string | null): boolean {
  return Boolean(cmd && /\bcreate-expo-app\b/i.test(cmd));
}

export function isExpoScaffoldCommand(cmd?: string | null): boolean {
  return Boolean(cmd && /\b(create-expo-app|npx\s+expo)\b/i.test(cmd));
}

/**
 * Returns true when pre-writing bundled placeholder files (like `README.md`) would
 * cause the terminal scaffold CLI (e.g. `create-expo-app@latest .`) to abort.
 */
export function shouldSkipPreScaffoldFiles(cmd?: string | null): boolean {
  return isCreateExpoAppCommand(cmd);
}

/**
 * Prepares a terminal scaffold command so:
 * 1) `create-expo-app@latest .` never aborts because `.mscode` or `README.md` already exists.
 * 2) On Alpine (proot/musl), Node gets the `os.networkInterfaces()` EACCES workaround and
 *    `lightningcss-linux-arm64-musl` is auto-installed when missing on arm64 musl.
 */
export function prepareScaffoldCommand(
  scaffoldCommand: string,
  runtime: 'alpine' | 'native',
): string {
  const trimmed = scaffoldCommand.trim();
  if (!trimmed) return '';

  const isCreateExpo = isCreateExpoAppCommand(trimmed);
  const isExpo = isExpoScaffoldCommand(trimmed);
  if (!isCreateExpo && !(runtime === 'alpine' && isExpo)) {
    return trimmed;
  }

  const parts: string[] = [];

  if (runtime === 'alpine' && isExpo) {
    parts.push(
      `[ -f /root/.mscode-fix-net.js ] || printf "const os=require('os');const _o=os.networkInterfaces;os.networkInterfaces=function(){try{return _o.call(os);}catch(e){return{lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]};}};\\n" > /root/.mscode-fix-net.js`,
    );
    parts.push(
      `case " \${NODE_OPTIONS:-} " in *'--require /root/.mscode-fix-net.js'*) ;; *) export NODE_OPTIONS="\${NODE_OPTIONS:+\$NODE_OPTIONS }--require /root/.mscode-fix-net.js" ;; esac`,
    );
  }

  if (isCreateExpo) {
    const tmpVars = `_ms_tmp="../.mscode_scaffold_tmp_$$"; _ms_readme="../.mscode_scaffold_readme_$$"`;
    const preMove = `${tmpVars}; if [ -d .mscode ]; then mv .mscode "$_ms_tmp"; fi; if [ -f README.md ]; then mv README.md "$_ms_readme"; fi`;
    const postRestore = `if [ -d "$_ms_tmp" ]; then mv "$_ms_tmp" .mscode; fi; if [ -f "$_ms_readme" ]; then if [ ! -f README.md ]; then mv "$_ms_readme" README.md; else rm -f "$_ms_readme"; fi; fi`;
    const lightningFix =
      runtime === 'alpine'
        ? `; if [ -d node_modules/lightningcss ] && [ ! -e node_modules/lightningcss-linux-arm64-musl/lightningcss.linux-arm64-musl.node ] && [ "$(uname -m)" = "aarch64" ] && { [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; }; then npm install lightningcss-linux-arm64-musl --save-optional --force; fi`
        : '';
    parts.push(
      `{ ${preMove}; (${trimmed}); _ms_rc=$?; ${postRestore}${lightningFix}; (exit $_ms_rc); }`,
    );
  } else {
    parts.push(trimmed);
    if (runtime === 'alpine' && isExpo) {
      parts.push(
        `if [ -d node_modules/lightningcss ] && [ ! -e node_modules/lightningcss-linux-arm64-musl/lightningcss.linux-arm64-musl.node ] && [ "$(uname -m)" = "aarch64" ] && { [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; }; then npm install lightningcss-linux-arm64-musl --save-optional --force; fi`,
      );
    }
  }

  return parts.join(' && ');
}

export interface TemplateRuntimeState {
  effectiveRuntime: TemplateRuntime;
  disabledRuntimes: TemplateRuntime[];
  enabledRuntimes: TemplateRuntime[];
  isRuntimeDisabled: (rt: TemplateRuntime) => boolean;
}

const ALL_TEMPLATE_RUNTIMES: readonly TemplateRuntime[] = ['alpine', 'native'];

/**
 * Resolves which terminal runtimes are enabled/disabled for a template and selects
 * a safe default runtime. If a template disables `alpine` (e.g. Flutter), `native`
 * is selected automatically even when the user's global terminal default is `proot`.
 */
export function resolveTemplateRuntimeState(
  template: Pick<TemplateDefinition, 'runtimes'>,
  settingsDefaultExecMode?: string | null,
  userOverride?: TemplateRuntime | null,
): TemplateRuntimeState {
  const rawDisabled = Array.isArray(template.runtimes?.disabled)
    ? template.runtimes.disabled
    : [];
  const disabledSet = new Set<TemplateRuntime>();
  for (const rt of rawDisabled) {
    if (rt === 'alpine' || rt === 'native') {
      disabledSet.add(rt);
    }
  }
  // Safety: never allow a template to disable every runtime at once.
  if (disabledSet.size >= ALL_TEMPLATE_RUNTIMES.length) {
    disabledSet.clear();
  }

  const disabledRuntimes = ALL_TEMPLATE_RUNTIMES.filter((rt) => disabledSet.has(rt));
  const enabledRuntimes = ALL_TEMPLATE_RUNTIMES.filter((rt) => !disabledSet.has(rt));
  const recommended: TemplateRuntime =
    template.runtimes?.recommended === 'native' || template.runtimes?.recommended === 'alpine'
      ? template.runtimes.recommended
      : 'alpine';
  const fromSettings: TemplateRuntime =
    settingsDefaultExecMode === 'native'
      ? 'native'
      : settingsDefaultExecMode === 'proot' || settingsDefaultExecMode === 'alpine'
        ? 'alpine'
        : recommended;

  let effectiveRuntime: TemplateRuntime;
  if (userOverride && !disabledSet.has(userOverride)) {
    effectiveRuntime = userOverride;
  } else if (!disabledSet.has(fromSettings)) {
    effectiveRuntime = fromSettings;
  } else if (!disabledSet.has(recommended)) {
    effectiveRuntime = recommended;
  } else {
    effectiveRuntime = enabledRuntimes[0] ?? 'native';
  }

  return {
    effectiveRuntime,
    disabledRuntimes,
    enabledRuntimes,
    isRuntimeDisabled: (rt: TemplateRuntime) => disabledSet.has(rt),
  };
}
