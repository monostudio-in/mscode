// src/utils/jsoncUtils.ts
import {
  applyEdits,
  modify,
  parse as jsoncParse,
  parseTree,
  printParseErrorCode,
  type ParseError,
} from 'jsonc-parser';
import type { SettingDefinition } from '@/core/extensionAPI/registry/configurationRegistry';
import { settingsRegistry } from '@/features/settings/config/settingsSchema';

export const EMPTY_SETTINGS_JSONC_TEMPLATE =
  '// Place your settings in this file to overwrite the default settings\n{\n}\n';

export interface SettingsParseError {
  code: number;
  message: string;
  offset: number;
  length: number;
}

export type SettingsParseResult =
  | {
      ok: true;
      value: Record<string, any>;
      isEmpty: boolean;
      errors: [];
    }
  | {
      ok: false;
      errors: SettingsParseError[];
    };

/**
 * Strictly parses settings JSONC using Microsoft's `jsonc-parser`.
 * Distinguishes valid empty objects / comment-only files from syntax errors,
 * and rejects non-object roots (arrays, primitives) so broken files never overwrite disk.
 */
export function parseSettingsText(rawInput: string): SettingsParseResult {
  const input = rawInput.charCodeAt(0) === 0xfeff ? rawInput.slice(1) : rawInput;
  const parseErrors: ParseError[] = [];
  const parsed = jsoncParse(input, parseErrors, {
    allowTrailingComma: true,
    disallowComments: false,
    allowEmptyContent: true,
  });

  const formattedErrors: SettingsParseError[] = parseErrors.map((err) => ({
    code: err.error,
    message: printParseErrorCode(err.error),
    offset: err.offset,
    length: err.length,
  }));

  if (formattedErrors.length > 0) {
    return { ok: false, errors: formattedErrors };
  }

  // Empty file or comments-only buffer is a valid empty configuration object
  if (parsed === undefined) {
    const trimmed = input.trim();
    if (!trimmed) {
      return { ok: true, value: {}, isEmpty: true, errors: [] };
    }
    const tree = parseTree(input, parseErrors, {
      allowTrailingComma: true,
      disallowComments: false,
      allowEmptyContent: true,
    });
    if (!tree && parseErrors.length === 0) {
      return { ok: true, value: {}, isEmpty: true, errors: [] };
    }
    return {
      ok: false,
      errors: [
        {
          code: 1,
          message: 'Settings root must be a JSON object',
          offset: 0,
          length: Math.min(input.length, 32),
        },
      ],
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: [
        {
          code: 1,
          message: 'Settings root must be a JSON object',
          offset: 0,
          length: Math.min(input.length, 32),
        },
      ],
    };
  }

  const obj = parsed as Record<string, any>;
  return {
    ok: true,
    value: obj,
    isEmpty: Object.keys(obj).length === 0,
    errors: [],
  };
}

/**
 * Surgically modifies or removes a JSONC key path using `jsonc-parser`,
 * preserving user comments, custom key ordering, formatting, and unknown keys.
 */
export function modifyJsoncText(
  rawText: string | null | undefined,
  jsonPath: Array<string | number>,
  value: unknown,
): string {
  const baseText =
    rawText && rawText.trim().length > 0 ? rawText : EMPTY_SETTINGS_JSONC_TEMPLATE;

  // Ensure comments-only files still receive a root `{}` object before applying edits
  const tree = parseTree(baseText, [], {
    allowTrailingComma: true,
    disallowComments: false,
    allowEmptyContent: true,
  });
  const source =
    tree && tree.type === 'object'
      ? baseText
      : `${baseText.trimEnd()}\n{\n}\n`;

  const edits = modify(source, jsonPath, value, {
    formattingOptions: {
      tabSize: 2,
      insertSpaces: true,
      eol: '\n',
    },
  });
  const updated = applyEdits(source, edits);
  return updated.endsWith('\n') ? updated : `${updated}\n`;
}

/**
 * Generates a read-only Default Settings JSONC representation from configuration definitions.
 */
export function generateDefaultSettingsJSONC(
  definitions: SettingDefinition[] = settingsRegistry,
): string {
  const effectiveDefs = definitions.filter((def) => def.type !== 'button');
  const lines: string[] = [
    '// Default Application Settings (Read-Only)',
    '// Override any setting in User Settings or Workspace Settings (.mscode/settings.json)',
    '{',
  ];

  let lastCategory = '';
  effectiveDefs.forEach((def, idx) => {
    const categoryHeading = def.subCategory
      ? `${def.category} › ${def.subCategory}`
      : def.category;
    if (categoryHeading && categoryHeading !== lastCategory) {
      if (idx > 0) lines.push('');
      lines.push(`  // ── ${categoryHeading} ───────────────────────────────────────`);
      lastCategory = categoryHeading;
    }

    const descText = def.description || def.markdownDescription || def.title || '';
    if (descText) {
      descText
        .replace(/\r?\n/g, '\n')
        .split('\n')
        .forEach((line) => {
          lines.push(`  // ${line.trim()}`);
        });
    }

    if (def.options && def.options.length > 0) {
      def.options.forEach((opt) => {
        const label = opt.label ? `: ${opt.label}` : '';
        lines.push(`  //  - ${String(opt.value)}${label}`);
      });
    } else if (def.enum && def.enum.length > 0) {
      def.enum.forEach((val, i) => {
        const label = def.enumItemLabels?.[i] ? `: ${def.enumItemLabels[i]}` : '';
        lines.push(`  //  - ${String(val)}${label}`);
      });
    }

    const serializedValue =
      def.defaultValue === undefined ? 'null' : JSON.stringify(def.defaultValue, null, 2);
    const indentedValue = serializedValue.includes('\n')
      ? serializedValue.replace(/\n/g, '\n  ')
      : serializedValue;

    const comma = idx < effectiveDefs.length - 1 ? ',' : '';
    lines.push(`  ${JSON.stringify(def.id)}: ${indentedValue}${comma}`);
    if (idx < effectiveDefs.length - 1) lines.push('');
  });

  lines.push('}', '');
  return lines.join('\n');
}

/**
 * Generates a JSON Schema Draft-07 document from registered setting definitions
 * for consumption by JSONC language tooling (`mscode://internal/settings.schema.json`).
 */
export function generateSettingsJsonSchema(
  definitions: SettingDefinition[] = settingsRegistry,
): Record<string, any> {
  const properties: Record<string, any> = {};

  for (const def of definitions) {
    if (def.type === 'button') continue;
    let jsonType: string = 'string';
    if (def.type === 'number') jsonType = 'number';
    else if (def.type === 'boolean') jsonType = 'boolean';
    else if (def.type === 'object') jsonType = 'object';
    else if (def.type === 'array') jsonType = 'array';
    else if (def.type === 'null') jsonType = 'null';

    const prop: Record<string, any> = {
      type: jsonType,
      description: def.description || def.title,
    };
    if (def.defaultValue !== undefined) prop.default = def.defaultValue;
    if (def.enum && def.enum.length > 0) prop.enum = def.enum;
    else if (def.options && def.options.length > 0) {
      prop.enum = def.options.map((o) => o.value);
    }
    if (typeof def.minimum === 'number') prop.minimum = def.minimum;
    if (typeof def.maximum === 'number') prop.maximum = def.maximum;
    if (def.pattern) prop.pattern = def.pattern;
    if (def.deprecationMessage) prop.deprecationMessage = def.deprecationMessage;

    properties[def.id] = prop;
  }

  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Mono Studio Settings',
    type: 'object',
    additionalProperties: true,
    properties,
  };
}

/**
 * Legacy helper kept for compatibility with external callers/tests.
 */
export const generateSettingsJSONC = (userSettings: Record<string, any>): string => {
  let jsonc = '{\n';
  const keys = Object.keys(userSettings);

  keys.forEach((key, index) => {
    const schema = settingsRegistry.find((s) => s.id === key);

    if (schema) {
      const descText = schema.markdownDescription || schema.description || '';
      if (descText) {
        jsonc += `  // ${descText.replace(/\n/g, '\n  // ')}\n`;
      }
      if (schema.options && schema.options.length > 0) {
        schema.options.forEach((opt) => {
          jsonc += `  //  - ${opt.value}: ${opt.label}\n`;
        });
      }
    } else {
      jsonc += '  // Unknown configuration setting\n';
    }

    jsonc += `  "${key}": ${JSON.stringify(userSettings[key])}`;
    if (index < keys.length - 1) jsonc += ',';
    jsonc += '\n\n';
  });

  jsonc += '}\n';
  return jsonc;
};

/**
 * Parses generic JSONC strings (extension manifests, snippets, etc.) safely into records.
 * Settings files should use `parseSettingsText` instead so parse errors are never swallowed.
 */
export const parseJSONC = (jsoncString: string): Record<string, any> => {
  const result = parseSettingsText(jsoncString);
  if (result.ok) return result.value;
  console.error('JSONC Parse Error:', result.errors);
  return {};
};
