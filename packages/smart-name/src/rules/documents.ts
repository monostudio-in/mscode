// packages/smart-name/src/rules/documents.ts
// Table-driven JSON/YAML/CSV/Log DocumentProfile naming rules (B4 & §D.2).

import { formatByCaseStyle } from '../text/case';
import { pluralize } from '../text/grammar';
import type { NamingRule, RawCandidate, RuleContext } from '../types';
import { WEIGHTS } from '../weights';

interface DocumentProfile {
  id: string;
  langs: string[];
  match: (sample: string, parsedJson: unknown, ctx: RuleContext) => string | null;
  weight?: number;
  skipTemplateAffix?: boolean;
}

const KNOWN_LOCALE_EXT_NAMES = new Set(['en', 'bn', 'es', 'fr', 'de', 'it', 'pt', 'ja', 'ko', 'zh', 'hi', 'ar', 'ru']);

function inferLocaleFromSiblings(siblings: string[]): string {
  const existing = new Set(siblings.map((s) => s.toLowerCase()));
  if (!existing.has('en.json')) return 'en.json';
  for (const code of KNOWN_LOCALE_EXT_NAMES) {
    if (!existing.has(`${code}.json`)) return `${code}.json`;
  }
  return 'en.json';
}

function isFlatStringMap(obj: Record<string, unknown>): boolean {
  const entries = Object.entries(obj);
  if (entries.length < 2) return false;
  let dottedOrSnake = 0;
  for (const [k, v] of entries) {
    if (typeof v !== 'string') return false;
    if (/[._-]/.test(k) || /^[a-z][a-zA-Z0-9]*$/.test(k)) dottedOrSnake += 1;
  }
  return dottedOrSnake / entries.length >= 0.7;
}

function inferEntityNameFromObjectArray(arr: unknown[]): string | null {
  if (arr.length === 0) return null;
  const first = arr[0];
  if (!first || typeof first !== 'object' || Array.isArray(first)) return null;
  const keys = Object.keys(first as Record<string, unknown>).map((k) => k.toLowerCase());
  if (keys.includes('email') && (keys.includes('name') || keys.includes('username'))) return 'users';
  if (keys.includes('price') && keys.includes('sku')) return 'products';
  if (keys.includes('title') && keys.includes('done')) return 'tasks';
  if (keys.includes('lat') && keys.includes('lng')) return 'locations';
  return null;
}

const DOCUMENT_PROFILES: readonly DocumentProfile[] = [
  {
    id: 'manifest-json',
    langs: ['json'],
    skipTemplateAffix: true,
    match: (_s, json) =>
      json && typeof json === 'object' && !Array.isArray(json) && 'manifest_version' in json
        ? 'manifest.json'
        : null,
  },
  {
    id: 'json-schema',
    langs: ['json'],
    skipTemplateAffix: true,
    match: (_s, json) => {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
      const obj = json as Record<string, unknown>;
      if (!('$schema' in obj) || (!('properties' in obj) && obj.type !== 'object')) return null;
      const title = typeof obj.title === 'string' ? formatByCaseStyle(obj.title, 'kebab') : 'schema';
      return title && title !== 'schema' ? `${title}.schema.json` : 'schema.json';
    },
  },
  {
    id: 'openapi-json',
    langs: ['json'],
    skipTemplateAffix: true,
    match: (_s, json) =>
      json && typeof json === 'object' && !Array.isArray(json) && ('openapi' in json || 'swagger' in json)
        ? 'openapi.json'
        : null,
  },
  {
    id: 'geojson',
    langs: ['json'],
    match: (_s, json) => {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
      const obj = json as Record<string, unknown>;
      if (obj.type !== 'FeatureCollection' || !Array.isArray(obj.features)) return null;
      const rawName = typeof obj.name === 'string' ? formatByCaseStyle(obj.name, 'kebab') : 'map';
      return `${rawName || 'map'}.geojson`;
    },
  },
  {
    id: 'json-array-key',
    langs: ['json'],
    match: (_s, json) => {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
      const obj = json as Record<string, unknown>;
      const arrayKeys = Object.entries(obj).filter(([, v]) => Array.isArray(v) && (v as unknown[]).length > 0);
      if (arrayKeys.length === 1) {
        const key = formatByCaseStyle(arrayKeys[0]![0], 'kebab');
        if (key && key.length >= 2 && key !== 'data') return `${key}.json`;
      }
      const preferred = ['users', 'items', 'products', 'tasks', 'orders', 'posts', 'records', 'events', 'messages'];
      for (const pk of preferred) {
        if (Array.isArray(obj[pk])) return `${pk}.json`;
      }
      return null;
    },
    weight: WEIGHTS.documentProfile - 2,
  },
  {
    id: 'json-root-array',
    langs: ['json'],
    match: (_s, json) => {
      if (!Array.isArray(json)) return null;
      const entity = inferEntityNameFromObjectArray(json);
      return entity ? `${entity}.json` : null;
    },
    weight: WEIGHTS.documentProfile - 4,
  },
  {
    id: 'json-i18n-locale',
    langs: ['json'],
    match: (_s, json, ctx) => {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
      if (!isFlatStringMap(json as Record<string, unknown>)) return null;
      const obj = json as Record<string, unknown>;
      const hasI18nHint =
        /(?:^|\/)(?:i18n|locales?|lang|translations?)(?:\/|$)/i.test(ctx.targetDir ?? '') ||
        Object.keys(obj).some((k) => /[._]/.test(k));
      if (!hasI18nHint) return null;
      return inferLocaleFromSiblings(ctx.siblings);
    },
    weight: WEIGHTS.documentProfile - 6,
  },
  {
    id: 'openapi-yaml',
    langs: ['yaml'],
    skipTemplateAffix: true,
    match: (s) => (/^(?:openapi|swagger)\s*:/m.test(s) ? 'openapi.yaml' : null),
  },
  {
    id: 'k8s-manifest',
    langs: ['yaml'],
    match: (s) => {
      if (!/^apiVersion\s*:/m.test(s)) return null;
      const kindMatch = /^kind\s*:\s*([A-Za-z0-9]+)/m.exec(s);
      const nameMatch = /^metadata\s*:[\s\S]{0,300}?\n[ \t]+name\s*:\s*([a-zA-Z0-9._-]+)/m.exec(s);
      if (!kindMatch?.[1] || !nameMatch?.[1]) return null;
      return `${formatByCaseStyle(nameMatch[1], 'kebab')}-${formatByCaseStyle(kindMatch[1], 'kebab')}.yaml`;
    },
  },
  {
    id: 'github-actions',
    langs: ['yaml'],
    skipTemplateAffix: true,
    match: (s) => {
      if (!/^on\s*:/m.test(s) || !/^jobs\s*:/m.test(s)) return null;
      const nameMatch = /^name\s*:\s*["']?([^"'\n]+)["']?$/m.exec(s);
      if (nameMatch?.[1]) {
        const slug = formatByCaseStyle(nameMatch[1], 'kebab');
        if (slug && slug.length >= 2) return `${slug}.yml`;
      }
      return 'ci.yml';
    },
  },
  {
    id: 'csv-header',
    langs: ['csv'],
    match: (s) => {
      const header = s.split('\n')[0]?.toLowerCase() ?? '';
      if (!header) return null;
      if (header.includes('email') && header.includes('name')) return 'users.csv';
      if (header.includes('price') && header.includes('sku')) return 'products.csv';
      const firstCol = header.split(',')[0]?.trim().replace(/_?id$/, '') ?? '';
      if (firstCol && /^[a-z]{3,20}$/.test(firstCol)) return `${pluralize(firstCol)}.csv`;
      return null;
    },
    weight: WEIGHTS.topicTerm - 5,
  },
  {
    id: 'log-error',
    langs: ['log'],
    match: (s) => (/\b(?:ERROR|FATAL|Exception|Traceback)\b/.test(s) ? 'error.log' : 'app.log'),
    weight: WEIGHTS.topicTerm - 8,
  },
];

export const documentProfileRule: NamingRule = {
  id: 'document-profile',
  applies: (ctx: RuleContext) =>
    ctx.language?.id === 'json' ||
    ctx.language?.id === 'yaml' ||
    ctx.language?.id === 'csv' ||
    ctx.language?.id === 'log',
  produce: (ctx: RuleContext): RawCandidate[] => {
    const langId = ctx.language!.id;
    const sample = ctx.preprocess.analysisSample.trim();
    let parsedJson: unknown = null;

    if (langId === 'json') {
      try {
        parsedJson = JSON.parse(sample);
      } catch {
        parsedJson = null;
      }
    }

    const out: RawCandidate[] = [];
    for (const profile of DOCUMENT_PROFILES) {
      if (!profile.langs.includes(langId)) continue;
      const result = profile.match(sample, parsedJson, ctx);
      if (!result) continue;
      const w = profile.weight ?? WEIGHTS.documentProfile;
      out.push({
        fileName: result,
        explicitName: true,
        reasonCode: 'document-profile',
        weight: w,
        skipTemplateAffix: profile.skipTemplateAffix,
        evidence: [{ reasonCode: 'document-profile', weight: w, detail: profile.id }],
      });
    }

    return out;
  },
};
