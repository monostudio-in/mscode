// src/utils/jsoncUtils.ts
import { settingsRegistry } from '@/features/settings/config/settingsSchema';

/**
 * Generates a JSONC string containing settings with VS Code style documentation comments.
 */
export const generateSettingsJSONC = (userSettings: Record<string, any>): string => {
  let jsonc = '{\n';
  const keys = Object.keys(userSettings);

  keys.forEach((key, index) => {
    // Extract metadata descriptions from the registry configuration schema
    const schema = settingsRegistry.find(s => s.id === key);
    
    if (schema) {
      // Prioritize markdown description fallback to regular description strings safely
      const descText = schema.markdownDescription || schema.description || '';
      
      if (descText) {
        jsonc += `  // ${descText.replace(/\n/g, '\n  // ')}\n`;
      }
      
      // Inject list of all available enum or predefined selection values if present
      if (schema.options && schema.options.length > 0) {
        schema.options.forEach(opt => {
          jsonc += `  //  - ${opt.value}: ${opt.label}\n`;
        });
      }
    } else {
      jsonc += `  // Unknown configuration setting\n`;
    }

    // Append key-value configurations
    jsonc += `  "${key}": ${JSON.stringify(userSettings[key])}`;
    
    // Append trailing comma unless processing the final item sequence boundary
    if (index < keys.length - 1) jsonc += ',';
    jsonc += '\n\n';
  });

  jsonc += '}\n';
  return jsonc;
};

function stripJsonCommentsAndTrailingCommas(rawInput: string): string {
  const input = rawInput.charCodeAt(0) === 0xfeff ? rawInput.slice(1) : rawInput;
  const len = input.length;
  let out = '';
  let i = 0;

  while (i < len) {
    const ch = input[i];

    // String literal — copy verbatim while tracking escapes accurately (handles `"foo\\"`)
    if (ch === '"') {
      out += '"';
      i++;
      while (i < len) {
        const c = input[i];
        out += c;
        if (c === '\\' && i + 1 < len) {
          out += input[i + 1];
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Line comment `//...`
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < len && input[i] !== '\n' && input[i] !== '\r') {
        i++;
      }
      continue;
    }

    // Block comment `/*...*/`
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) {
        if (input[i] === '\n') out += '\n';
        i++;
      }
      if (i < len) i += 2;
      continue;
    }

    // Trailing comma before `}` or `]` (skipping any whitespace/comments ahead)
    if (ch === ',') {
      let j = i + 1;
      while (j < len) {
        const next = input[j];
        if (next === ' ' || next === '\t' || next === '\n' || next === '\r') {
          j++;
          continue;
        }
        if (next === '/' && input[j + 1] === '/') {
          j += 2;
          while (j < len && input[j] !== '\n' && input[j] !== '\r') j++;
          continue;
        }
        if (next === '/' && input[j + 1] === '*') {
          j += 2;
          while (j < len && !(input[j] === '*' && input[j + 1] === '/')) j++;
          if (j < len) j += 2;
          continue;
        }
        break;
      }
      if (input[j] === '}' || input[j] === ']') {
        i++;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Parses JSONC strings into safe records by stripping block/inline comments and trailing commas.
 */
export const parseJSONC = (jsoncString: string): Record<string, any> => {
  try {
    const cleanJson = stripJsonCommentsAndTrailingCommas(jsoncString);
    const parsed = JSON.parse(cleanJson);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    console.error("JSONC Parse Error:", e);
    return {};
  }
};
