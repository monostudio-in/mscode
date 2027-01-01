import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetL10nForTest, setLocale, t } from '../src/core/l10n';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const LOCALES_DIR = path.join(APP_ROOT, 'src/core/l10n/locales');
const BROWSER_DIR = path.join(APP_ROOT, 'src/features/browser');
const BROWSER_SETTINGS_DIR = path.join(APP_ROOT, 'src/features/settings/config/branchs/browser');

const ALL_TARGET_LOCALES = [
  'bn',
  'hi',
  'ar',
  'ur',
  'es',
  'fr',
  'de',
  'pt-BR',
  'ru',
  'zh-CN',
  'ja',
  'it',
  'pl',
] as const;

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function collectBrowserUiKeys(): string[] {
  const keys = new Set<string>();
  const files = walkFiles(BROWSER_DIR).filter((f) => /\.(ts|tsx)$/.test(f));
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) {
      keys.add(match[2]!.replace(/\\'/g, "'").replace(/\\"/g, '"'));
    }
  }
  return [...keys];
}

function collectBrowserSettingKeys(): string[] {
  const keys = new Set<string>();
  const files = walkFiles(BROWSER_SETTINGS_DIR).filter((f) => f.endsWith('.ts'));
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/\b(?:title|subCategory|markdownDescription|description)\s*:\s*'((?:\\.|[^'])*)'/g)) {
      keys.add(match[1]!.replace(/\\'/g, "'"));
    }
    for (const match of src.matchAll(/\benumItemLabels\s*:\s*\[([^\]]*)\]/g)) {
      for (const s of match[1]!.matchAll(/'((?:\\.|[^'])*)'/g)) {
        keys.add(s[1]!.replace(/\\'/g, "'"));
      }
    }
  }
  return [...keys];
}

function loadMergedLocale(locale: string): Record<string, string> {
  const core = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));
  const settingsPath = path.join(LOCALES_DIR, 'settings', `${locale}.json`);
  const wbPath = path.join(LOCALES_DIR, 'workbench', `${locale}.json`);
  const settings = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, 'utf8')) : {};
  const wb = fs.existsSync(wbPath) ? JSON.parse(fs.readFileSync(wbPath, 'utf8')) : {};
  return { ...core, ...settings, ...wb };
}

describe('Mono Browser l10n coverage & live switching', () => {
  it('covers 100% of Mono Browser UI and Settings keys across all 13 locales', () => {
    const uiKeys = collectBrowserUiKeys();
    const settingKeys = collectBrowserSettingKeys();
    assert.ok(uiKeys.length >= 120, `expected >= 120 browser UI keys, got ${uiKeys.length}`);
    assert.ok(settingKeys.length >= 250, `expected >= 250 browser setting keys, got ${settingKeys.length}`);

    for (const locale of ALL_TARGET_LOCALES) {
      const merged = loadMergedLocale(locale);
      const missingUi = uiKeys.filter((k) => !(k in merged));
      const missingSettings = settingKeys.filter((k) => !(k in merged));
      assert.deepEqual(missingUi, [], `[${locale}] missing Mono Browser UI keys`);
      assert.deepEqual(missingSettings, [], `[${locale}] missing Mono Browser settings keys`);

      // Verify placeholder integrity on all checked keys
      for (const key of [...uiKeys, ...settingKeys]) {
        const val = merged[key]!;
        assert.equal(typeof val, 'string', `[${locale}] translation for "${key}" must be string`);
        assert.ok(val.trim().length > 0, `[${locale}] translation for "${key}" must not be blank`);
        for (const ph of key.matchAll(/\{[^}]+\}/g)) {
          assert.ok(val.includes(ph[0]), `[${locale}] missing placeholder ${ph[0]} in "${key}" -> "${val}"`);
        }
      }
    }
  });

  it('subscribes every Mono Browser React component calling t() to useLocale()', () => {
    const files = walkFiles(path.join(BROWSER_DIR, 'components')).filter((f) => f.endsWith('.tsx'));
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      if (/\bt\(/.test(src)) {
        assert.match(src, /\buseLocale\s*\(\s*\)/, `${path.basename(file)} must call useLocale()`);
      }
    }
  });

  it('translates Mono Browser options and menu strings live via setLocale()', async () => {
    try {
      for (const locale of ['bn', 'hi', 'ar', 'ur', 'es', 'fr', 'de', 'pt-BR', 'ru', 'zh-CN', 'ja']) {
        await setLocale(locale);
        if (locale !== 'de') {
          assert.notEqual(t('Browser'), 'Browser', `[${locale}] Browser category should translate`);
        }
        assert.notEqual(t('Browser Engine'), 'Browser Engine', `[${locale}] Browser Engine should translate`);
        assert.notEqual(t('Enable Mono Browser'), 'Enable Mono Browser', `[${locale}] Enable Mono Browser should translate`);
        assert.notEqual(t('Browser menu'), 'Browser menu', `[${locale}] Browser menu should translate`);
        assert.notEqual(t('Preview as overlay'), 'Preview as overlay', `[${locale}] Preview as overlay should translate`);
        assert.notEqual(t('Bookmarks'), 'Bookmarks', `[${locale}] Bookmarks should translate`);
      }
      await setLocale('en');
      assert.equal(t('Enable Mono Browser'), 'Enable Mono Browser');
      assert.equal(t('Preview as overlay'), 'Preview as overlay');
    } finally {
      resetL10nForTest();
    }
  });
});
