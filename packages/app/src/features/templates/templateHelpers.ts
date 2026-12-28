// packages/app/src/features/templates/templateHelpers.ts
// Pure helper utilities for Starter Templates — kept free of `@/` path aliases so `bun test` runs directly.

import type {
  TemplateCatalogPayload,
  TemplateCategoryId,
  TemplateDefinition,
  TemplateLocalizedText,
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

export const DEFAULT_MS_PROJECTS_PATH = '/data/data/com.editor.mscode/files/projects';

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
 * Computes the destination project directory path:
 * - Default (no custom folder selected): `<msProjectsRoot>/<category>/<name>`
 * - Custom folder selected: `<selectedFolder>/<name>` (no category subfolder)
 */
export function resolveProjectFolderPath(
  msProjectsRoot: string,
  customFolderPath: string | null | undefined,
  category: string,
  projectName: string,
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
  const displayPath = safeName ? `MS Projects/${safeCat}/${safeName}` : `MS Projects/${safeCat}`;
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
