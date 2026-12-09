import type { MonoTokenTheme, MonoTokenType } from '../../common/languages/tokenization/tokenTypes';
import { DEFAULT_LIGHT_TOKEN_COLORS, DEFAULT_TOKEN_COLORS } from '../../common/languages/tokenization/tokenTypes';
import type { MonoThemeRule } from './types';

export interface RulesToTokenColorsOptions {
  type?: 'dark' | 'light' | 'high-contrast';
  foreground?: string;
}

/**
 * Map Monaco/TextMate scope strings -> MonoTokenType.
 * Order matters: more specific scopes precede generic prefixes.
 */
const SCOPE_TO_MONO: Array<{ match: RegExp | string; type: MonoTokenType }> = [
  { match: /^comment/, type: 'comment' },
  { match: /^punctuation\.definition\.comment\b/, type: 'comment' },
  { match: /^constant\.character\.escape/, type: 'stringEscape' },
  { match: /^punctuation\.definition\.template-expression|^punctuation\.section\.embedded/, type: 'templateDelimiter' },
  { match: /^string\.regexp|^constant\.regexp|^keyword\.operator\.or\.regexp|^punctuation\.definition\.group\.regexp/, type: 'regexp' },
  { match: /^string|^punctuation\.definition\.string\b/, type: 'string' },
  { match: /^constant\.numeric|^constant\.language\.numeric/, type: 'number' },
  { match: /^constant\.language\.boolean/, type: 'boolean' },
  { match: /^keyword\.control\.directive|^meta\.preprocessor/, type: 'macro' },
  { match: /^keyword\.control/, type: 'keywordControl' },
  { match: /^keyword\.operator\.(?:new|delete|typeof|void|instanceof|in|of)\b|^storage\.type|^storage\.modifier/, type: 'keyword' },
  { match: /^keyword\.operator/, type: 'operator' },
  { match: /^keyword\.other\.unit/, type: 'unit' },
  { match: /^keyword/, type: 'keyword' },
  { match: /^meta\.decorator|^punctuation\.decorator|^entity\.name\.function\.decorator/, type: 'decorator' },
  { match: /^entity\.name\.function|^support\.function|^meta\.function-call\.generic/, type: 'function' },
  { match: /^entity\.name\.class|^entity\.name\.type\.class|^support\.class/, type: 'class' },
  {
    match: /^(?:support\.type\.property-name|variable\.other\.(?:object\.)?property|support\.variable\.property|meta\.property-name|entity\.name\.label)\b/,
    type: 'property',
  },
  { match: /^entity\.name\.type|^support\.type|^meta\.type|^entity\.name\.namespace/, type: 'type' },
  { match: /^entity\.other\.attribute-name\.(?:class|id|pseudo-class|pseudo-element)\.css/, type: 'selector' },
  { match: /^variable\.language\.(?:this|self|super)\b/, type: 'keyword' },
  { match: /^variable\.other\.constant\b/, type: 'constant' },
  { match: /^variable|^support\.variable/, type: 'variable' },
  { match: /^entity\.other\.attribute-name|^meta\.attribute/, type: 'attribute' },
  { match: /^entity\.name\.tag\.css\b/, type: 'property' },
  { match: /^entity\.name\.tag|^meta\.tag/, type: 'tag' },
  { match: /^support\.constant|^constant\.language|^constant\.other/, type: 'constant' },
  { match: /^markup\.heading/, type: 'heading' },
  { match: /^markup\.italic/, type: 'emphasis' },
  { match: /^markup\.bold/, type: 'strong' },
  { match: /^markup\.underline\.link/, type: 'link' },
  { match: /^markup\.inline\.raw/, type: 'codeInline' },
  { match: /^markup\.math/, type: 'math' },
  { match: /^invalid/, type: 'invalid' },
  { match: /^punctuation(?:\.(?:separator|terminator|accessor|brackets?|paren|brace|section))?/, type: 'punctuation' },
  // Direct mono type names
  { match: 'plain', type: 'plain' },
  { match: 'comment', type: 'comment' },
  { match: 'string', type: 'string' },
  { match: 'stringEscape', type: 'stringEscape' },
  { match: 'templateDelimiter', type: 'templateDelimiter' },
  { match: 'keyword', type: 'keyword' },
  { match: 'keywordControl', type: 'keywordControl' },
  { match: 'number', type: 'number' },
  { match: 'boolean', type: 'boolean' },
  { match: 'regexp', type: 'regexp' },
  { match: 'operator', type: 'operator' },
  { match: 'punctuation', type: 'punctuation' },
  { match: 'variable', type: 'variable' },
  { match: 'function', type: 'function' },
  { match: 'type', type: 'type' },
  { match: 'class', type: 'class' },
  { match: 'property', type: 'property' },
  { match: 'decorator', type: 'decorator' },
  { match: 'tag', type: 'tag' },
  { match: 'attribute', type: 'attribute' },
  { match: 'selector', type: 'selector' },
  { match: 'unit', type: 'unit' },
  { match: 'constant', type: 'constant' },
  { match: 'macro', type: 'macro' },
  { match: 'heading', type: 'heading' },
  { match: 'emphasis', type: 'emphasis' },
  { match: 'strong', type: 'strong' },
  { match: 'link', type: 'link' },
  { match: 'math', type: 'math' },
  { match: 'codeInline', type: 'codeInline' },
  { match: 'invalid', type: 'invalid' },
];

function normalizeHex(c?: string): string | undefined {
  if (!c) return undefined;
  const s = c.trim();
  if (s.startsWith('#')) return s.length === 4
    ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
    : s.slice(0, 7);
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s}`;
  if (/^[0-9a-fA-F]{3}$/.test(s)) return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
  return s.startsWith('#') ? s : `#${s}`;
}

function scopeToType(scope: string): MonoTokenType | null {
  for (const { match, type } of SCOPE_TO_MONO) {
    if (typeof match === 'string') {
      if (scope === match || scope.startsWith(match + '.')) return type;
    } else if (match.test(scope)) {
      return type;
    }
  }
  return null;
}

/** Convert Monaco rules -> MonoTokenTheme (first match wins per type). */
export function rulesToTokenColors(
  rules: MonoThemeRule[] | undefined,
  options?: RulesToTokenColorsOptions,
): MonoTokenTheme {
  const baseDefaults = options?.type === 'light' ? DEFAULT_LIGHT_TOKEN_COLORS : DEFAULT_TOKEN_COLORS;
  const out: MonoTokenTheme = { ...baseDefaults };
  const fg = normalizeHex(options?.foreground);
  if (fg) out.plain = fg;

  const filled = new Set<MonoTokenType>();
  if (rules?.length) {
    for (const rule of rules) {
      // Skip sub-definition punctuation from clobbering general punctuation if general rule appears later
      if (rule.token === 'punctuation.definition.tag') continue;
      const ruleFg = normalizeHex(rule.foreground);
      if (!ruleFg) continue;
      const type = scopeToType(rule.token);
      if (!type || filled.has(type)) continue;
      out[type] = ruleFg;
      filled.add(type);
    }
  }

  // Derive unmapped roles from this theme's palette rather than leaving Dark+ defaults
  if (!filled.has('plain') && fg) out.plain = fg;
  if (!filled.has('operator') && out.plain) out.operator = out.plain;
  if (!filled.has('punctuation') && out.plain) out.punctuation = out.plain;
  if (!filled.has('variable') && out.plain) out.variable = out.plain;
  if (!filled.has('property')) {
    out.property = filled.has('variable')
      ? out.variable
      : filled.has('attribute')
        ? out.attribute
        : (out.plain ?? baseDefaults.property);
  }
  if (!filled.has('attribute') && filled.has('property')) out.attribute = out.property;
  if (!filled.has('unit') && filled.has('number')) out.unit = out.number;
  if (!filled.has('boolean') && filled.has('constant')) out.boolean = out.constant;
  if (!filled.has('templateDelimiter') && filled.has('keywordControl')) out.templateDelimiter = out.keywordControl;
  if (!filled.has('decorator') && filled.has('function')) out.decorator = out.function;
  if (!filled.has('class') && filled.has('type')) out.class = out.type;
  return out;
}

export function mergeTokenColors(
  base: MonoTokenTheme | undefined,
  extra: MonoTokenTheme | undefined,
  themeType?: 'dark' | 'light' | 'high-contrast',
): MonoTokenTheme {
  const defaults = themeType === 'light' ? DEFAULT_LIGHT_TOKEN_COLORS : DEFAULT_TOKEN_COLORS;
  return { ...defaults, ...base, ...extra };
}
