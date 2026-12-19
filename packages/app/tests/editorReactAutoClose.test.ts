import { describe, expect, it } from 'bun:test';
import {
  getLanguageConfiguration,
  registerDefaultLanguageConfigurations,
} from '../../mono-editor/src/common/languages/languageConfigurationRegistry';

describe('React JSX/TSX auto-closing pairs & surrounding pairs', () => {
  it('registers autoClosingPairs and surroundingPairs for javascriptreact and typescriptreact', () => {
    registerDefaultLanguageConfigurations();

    for (const langId of ['javascriptreact', 'typescriptreact']) {
      const cfg = getLanguageConfiguration(langId);
      expect(cfg).toBeDefined();

      const autoPairs = cfg!.autoClosingPairs ?? [];
      for (const [open, close] of [
        ['[', ']'],
        ['{', '}'],
        ['(', ')'],
        ['"', '"'],
        ["'", "'"],
        ['`', '`'],
      ]) {
        expect(autoPairs.some((p) => p.open === open && p.close === close)).toBe(true);
      }

      const surrPairs = cfg!.surroundingPairs ?? [];
      for (const [open, close] of [
        ['[', ']'],
        ['{', '}'],
        ['(', ')'],
        ['"', '"'],
        ["'", "'"],
        ['`', '`'],
      ]) {
        expect(surrPairs.some((p) => p.open === open && p.close === close)).toBe(true);
      }
    }
  });
});
