import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  formatDate,
  formatNumber,
  formatTime,
  getAvailableLocaleOptions,
  getLocale,
  isRtl,
  onDidChangeLocale,
  resetL10nForTest,
  setLocale,
  setLocaleForTestSync,
  t,
  tn,
  useL10nStore,
} from '../src/core/l10n';
import { resolveSupportedLocale } from '../src/core/l10n/locales';
import {
  clearExtensionNlsState,
  clearSyncedLocalizationPacks,
  createExtensionRuntimeL10n,
  loadNlsChain,
  loadRuntimeBundlesForExtension,
  reResolveExtensionsForLocale,
  resolveManifestNls,
  syncExtensionLocalizationPacks,
} from '../src/features/extensions/services/extensionNls';
import { BUILTIN_LANGUAGE_PACKS } from '../src/features/extensions/builtin/languagePacks';

function createMockDocument() {
  const attrs: Record<string, string> = {};
  const dataset: Record<string, string> = {};
  return {
    attrs,
    dataset,
    doc: {
      documentElement: {
        setAttribute(k: string, v: string) {
          attrs[k] = v;
        },
        getAttribute(k: string) {
          return attrs[k];
        },
        dataset,
      },
    },
  };
}

function parseSimpleJsonc(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(
    /\\"|"(?:\\"|[^"])*"|(\/\/.*|\/\*[\s\S]*?\*\/)/g,
    (m, comment) => (comment ? '' : m),
  );
  return JSON.parse(cleaned) as Record<string, unknown>;
}

async function runTests() {
  const prevDoc = (globalThis as any).document;
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const mockDom = createMockDocument();
  (globalThis as any).document = mockDom.doc;

  try {
    resetL10nForTest();

    // 0. Auto locale resolution (device locale -> base -> 'en')
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: 'bn-BD', languages: ['bn-BD'] },
    });
    assert.equal(resolveSupportedLocale('auto'), 'bn');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: 'pt-BR', languages: ['pt-BR'] },
    });
    assert.equal(resolveSupportedLocale('auto'), 'pt-BR');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: 'zz-ZZ', languages: ['zz-ZZ'] },
    });
    assert.equal(resolveSupportedLocale('auto'), 'en');
    // zh-CN is built-in; unlisted zh-TW falls back to zh-CN
    assert.equal(resolveSupportedLocale('zh-CN'), 'zh-CN');
    assert.equal(resolveSupportedLocale('zh-TW'), 'zh-CN');

    // 1. Interpolation & descriptor fallback when English (default)
    assert.equal(t('Save All'), 'Save All');
    assert.equal(t('Saved {0} files', 5), 'Saved 5 files');
    assert.equal(t('Hello {name}', { name: 'Mono' }), 'Hello Mono');
    assert.equal(t({ key: 'workbench.saveAll', message: 'Save All' }), 'Save All');
    assert.equal(t('Completely Unknown Key 123'), 'Completely Unknown Key 123');

    // 2. Live locale switch via lazy dynamic import + Zustand + onDidChangeLocale + fallback chain (`bn-BD` -> `bn` -> English)
    const events: string[] = [];
    const sub = onDidChangeLocale((loc) => events.push(loc));

    const resolvedBn = await setLocale('bn-BD');
    assert.equal(resolvedBn, 'bn');
    assert.equal(getLocale(), 'bn');
    assert.equal(isRtl(), false);
    assert.equal(mockDom.attrs.dir, 'ltr');
    assert.equal(mockDom.attrs.lang, 'bn');
    assert.equal(useL10nStore.getState().locale, 'bn');
    assert.deepEqual(events, ['bn']);

    // Falls back `bn-BD` -> `bn` bundle
    assert.equal(t('Settings'), 'সেটিংস');
    assert.equal(t('Recently Opened Files ({0})', 3), 'সম্প্রতি খোলা ফাইল (3)');
    // Missing key always falls back to English text verbatim (never blank or key ID)
    assert.equal(t('Unregistered Fallback Phrase'), 'Unregistered Fallback Phrase');
    assert.equal(t({ key: 'nonexistent.key', message: 'Fallback Descriptor Message' }), 'Fallback Descriptor Message');

    // 3. Plural rules (`tn`) via Intl.PluralRules across locales
    await setLocale('en');
    assert.equal(tn('{0} file', '{0} files', 1), '1 file');
    assert.equal(tn('{0} file', '{0} files', 4), '4 files');

    await setLocale('bn');
    assert.equal(tn('{0} setting', '{0} settings', 1), '1টি সেটিং');
    assert.equal(tn('{0} setting', '{0} settings', 7), '7টি সেটিং');

    // Custom plural-form keys `#one`, `#few`, `#many`, `#=0` (Russian / Arabic)
    setLocaleForTestSync('ru', {
      '{0} item': '{0} элемент',
      '{0} items': '{0} элементов',
      '{0} items#=0': 'нет элементов',
      '{0} items#one': '{0} элемент',
      '{0} items#few': '{0} элемента',
      '{0} items#many': '{0} элементов',
    });
    assert.equal(tn('{0} item', '{0} items', 0), 'нет элементов');
    assert.equal(tn('{0} item', '{0} items', 1), '1 элемент');
    assert.equal(tn('{0} item', '{0} items', 3), '3 элемента');
    assert.equal(tn('{0} item', '{0} items', 5), '5 элементов');

    // 4. RTL detection (`ar`, `ur`) and LTR restore (`fr`), plus Intl date/time/number formatting
    await setLocale('ar');
    assert.equal(isRtl(), true);
    assert.equal(mockDom.attrs.dir, 'rtl');
    assert.equal(t('Settings'), 'الإعدادات');

    await setLocale('ur');
    assert.equal(isRtl(), true);
    assert.equal(mockDom.attrs.dir, 'rtl');

    await setLocale('fr');
    assert.equal(isRtl(), false);
    assert.equal(mockDom.attrs.dir, 'ltr');
    assert.equal(t('Settings'), 'Paramètres');
    const formattedNum = formatNumber(1234.5, undefined, 'en-US');
    assert.ok(formattedNum.includes('1,234'));
    assert.ok(formatDate('2026-01-15T12:00:00Z').length > 0);
    assert.ok(formatTime('2026-01-15T12:30:00Z').length > 0);

    sub.dispose();

    // 5. All 10 primary built-in languages listed in picker (`auto` + 10 primary locales)
    const baseOptions = getAvailableLocaleOptions();
    assert.ok(baseOptions.some((o) => o.value === 'auto'));
    assert.ok(baseOptions.some((o) => o.value === 'en'));
    assert.ok(baseOptions.some((o) => o.value === 'bn' && o.label.includes('বাংলা')));
    assert.ok(baseOptions.some((o) => o.value === 'hi' && o.label.includes('हिन्दी')));
    assert.ok(baseOptions.some((o) => o.value === 'ar' && o.label.includes('العربية')));
    assert.ok(baseOptions.some((o) => o.value === 'ur' && o.label.includes('اردو')));
    assert.ok(baseOptions.some((o) => o.value === 'es'));
    assert.ok(baseOptions.some((o) => o.value === 'fr'));
    assert.ok(baseOptions.some((o) => o.value === 'de'));
    assert.ok(baseOptions.some((o) => o.value === 'pt-BR'));
    assert.ok(baseOptions.some((o) => o.value === 'ru'));
    assert.ok(baseOptions.some((o) => o.value === 'zh-CN' && o.label.includes('中文')));
    assert.ok(baseOptions.some((o) => o.value === 'ja' && o.label.includes('日本語')));
    assert.equal(baseOptions.length, 13); // auto + 12 built-in languages

    // 5b. Full settings bundle lazy-loads and translates settings metadata, markdown links, and preview/analytics UI
    resetL10nForTest();
    const primaryNonEnglish = ['bn', 'hi', 'ar', 'ur', 'es', 'fr', 'de', 'pt-BR', 'ru', 'zh-CN', 'ja'] as const;
    const autoSaveDescKey =
      'Controls auto save of dirty editors. \n\n- `off`: A dirty editor is never automatically saved.\n- `afterDelay`: A dirty editor is automatically saved after the configured `#files.autoSaveDelay#`.\n- `onFocusChange`: A dirty editor is automatically saved when the editor loses focus.\n- `onWindowChange`: A dirty editor is automatically saved when the window loses focus.';
    for (const loc of primaryNonEnglish) {
      await setLocale(loc);
      assert.equal(getLocale(), loc);
      assert.notEqual(t('Auto Save'), 'Auto Save', `[${loc}] Auto Save should translate`);
      assert.notEqual(t('Font Size'), 'Font Size', `[${loc}] Font Size should translate`);
      assert.notEqual(t('Cursor Style'), 'Cursor Style', `[${loc}] Cursor Style should translate`);
      assert.notEqual(t('Project Analytics'), 'Project Analytics', `[${loc}] Project Analytics should translate`);
      assert.notEqual(t('Clear All Analytics'), 'Clear All Analytics', `[${loc}] Clear All Analytics should translate`);
      assert.notEqual(t('Effective line height'), 'Effective line height', `[${loc}] Effective line height should translate`);
      const translatedAutoSaveDesc = t(autoSaveDescKey);
      assert.notEqual(translatedAutoSaveDesc, autoSaveDescKey, `[${loc}] Auto Save description should translate`);
      assert.ok(
        translatedAutoSaveDesc.includes('#files.autoSaveDelay#'),
        `[${loc}] Auto Save description must preserve #files.autoSaveDelay# reference`,
      );
      assert.ok(
        t('Inlay hint chips ({0})', t('Padded')).includes(t('Padded')),
        `[${loc}] Inlay hint chips placeholder should interpolate`,
      );
    }
    await setLocale('en');
    assert.equal(t('Auto Save'), 'Auto Save');
    assert.equal(t('Clear All Analytics'), 'Clear All Analytics');
    assert.equal(t('Effective line height'), 'Effective line height');

    // 5c. Workbench (Sidebar, Account, Explorer, Search, Git, Extensions, File Picker) translations across all 9 non-English locales
    for (const loc of primaryNonEnglish) {
      await setLocale(loc);
      assert.equal(getLocale(), loc);
      assert.notEqual(t('Sign In to GitHub'), 'Sign In to GitHub', `[${loc}] Account Sign In to GitHub should translate`);
      assert.notEqual(t('Filter explorer files'), 'Filter explorer files', `[${loc}] Explorer filter label should translate`);
      const copiedText = t('Copied {0} item.', 2);
      assert.notEqual(copiedText, 'Copied 2 item.', `[${loc}] Explorer copied item should translate`);
      assert.ok(copiedText.includes('2'), `[${loc}] Explorer copied item must preserve {0}`);
      assert.notEqual(t('Match Whole Word'), 'Match Whole Word', `[${loc}] Search Match Whole Word should translate`);
      assert.notEqual(t('files to include'), 'files to include', `[${loc}] Search files to include should translate`);
      assert.notEqual(t('Initialize Repository'), 'Initialize Repository', `[${loc}] Git Initialize Repository should translate`);
      assert.notEqual(t('Staged Changes'), 'Staged Changes', `[${loc}] Git Staged Changes should translate`);
      assert.notEqual(
        t('Search Extensions in Marketplace'),
        'Search Extensions in Marketplace',
        `[${loc}] Extensions search placeholder should translate`,
      );
      assert.notEqual(t('INSTALLED'), 'INSTALLED', `[${loc}] Extensions INSTALLED heading should translate`);
      assert.notEqual(t('Storage Locations'), 'Storage Locations', `[${loc}] File Picker Storage Locations should translate`);
      assert.notEqual(t('Select Folder'), 'Select Folder', `[${loc}] File Picker Select Folder should translate`);
      assert.notEqual(t('Compress…'), 'Compress…', `[${loc}] File Picker Compress… should translate`);
      const folderCountText = tn('{0} folder', '{0} folders', 3, 3);
      assert.notEqual(folderCountText, '3 folders', `[${loc}] File Picker folder plural should translate`);
      assert.ok(folderCountText.includes('3'), `[${loc}] File Picker folder plural must preserve {0}`);
    }
    await setLocale('en');
    assert.equal(t('Sign In to GitHub'), 'Sign In to GitHub');
    assert.equal(t('Storage Locations'), 'Storage Locations');
    assert.equal(tn('{0} folder', '{0} folders', 3, 3), '3 folders');

    // 6. Extension manifest `%key%` resolution & fallback (`bn-BD` -> `bn` -> `manifest.nls.json(c)` -> bare key)
    //    plus `.msxt` JSZip extraction and `mscode.l10n` runtime API
    const zip = new JSZip();
    zip.file(
      'manifest.jsonc',
      `{
        // Demo localized extension manifest
        "id": "acme.demo-ext",
        "name": "%ext.name%",
        "description": "%ext.desc%",
        "category": "%ext.cat%",
        "contributes": {
          "commands": [
            { "command": "acme.hello", "title": "%cmd.hello%" },
            { "command": "acme.missing", "title": "%missing.only.key%" }
          ],
          "configuration": {
            "properties": {
              "acme.greeting": {
                "type": "string",
                "description": "%cfg.greeting%"
              }
            }
          }
        }
      }`,
    );
    zip.file(
      'manifest.nls.jsonc',
      `{
        // Default English NLS
        "ext.name": "Acme Demo",
        "ext.desc": "English Description",
        "ext.cat": "Utilities",
        "cmd.hello": "Say Hello",
        "cfg.greeting": "Greeting phrase"
      }`,
    );
    zip.file(
      'manifest.nls.bn.json',
      JSON.stringify({
        'ext.name': 'একমি ডেমো',
        'cmd.hello': 'হ্যালো বলুন',
      }),
    );
    zip.file(
      'manifest.nls.bn-BD.json',
      JSON.stringify({
        'cmd.hello': 'বাংলাদেশ থেকে হ্যালো বলুন',
      }),
    );
    zip.file(
      'l10n/bundle.l10n.json',
      JSON.stringify({
        'Build finished in {0}ms': 'Build finished in {0}ms',
        onlyDefault: 'Default English Runtime Text',
      }),
    );
    zip.file(
      'l10n/bundle.l10n.bn.json',
      JSON.stringify({
        'Build finished in {0}ms': 'বিল্ড {0}ms-এ সম্পন্ন হয়েছে',
      }),
    );

    // Roundtrip `.msxt` binary buffer just like installer zip ingestion
    const msxtBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    const loadedZip = await JSZip.loadAsync(msxtBuffer);

    // Ensure zip contains manifest.nls*.json(c) and l10n/bundle.l10n*.json
    assert.ok(loadedZip.file('manifest.nls.jsonc'));
    assert.ok(loadedZip.file('manifest.nls.bn.json'));
    assert.ok(loadedZip.file('l10n/bundle.l10n.json'));
    assert.ok(loadedZip.file('l10n/bundle.l10n.bn.json'));

    const zipJsonReader = async (fileName: string) => {
      const entry = loadedZip.file(fileName.replace(/^\.\//, ''));
      if (!entry) return null;
      return parseSimpleJsonc(await entry.async('string'));
    };

    const rawManifest = (await zipJsonReader('manifest.jsonc'))!;
    const bnBdChain = await loadNlsChain(zipJsonReader, 'bn-BD');
    const resolvedManifest = resolveManifestNls(rawManifest, bnBdChain);

    assert.equal(resolvedManifest.name, 'একমি ডেমো'); // bn base fallback
    assert.equal(resolvedManifest.description, 'English Description'); // manifest.nls.jsonc fallback
    assert.equal(resolvedManifest.category, 'Utilities'); // manifest.nls.jsonc fallback
    assert.equal(resolvedManifest.contributes.commands[0].title, 'বাংলাদেশ থেকে হ্যালো বলুন'); // bn-BD exact match
    assert.equal(resolvedManifest.contributes.commands[1].title, 'missing.only.key'); // strips `%...%` final fallback
    assert.equal(
      resolvedManifest.contributes.configuration.properties['acme.greeting'].description,
      'Greeting phrase',
    );

    // Backward-compatible: manifest without `%key%` stays unchanged
    const legacyManifest = { id: 'legacy.ext', name: 'Plain Title', description: 'No tokens here' };
    assert.deepEqual(resolveManifestNls(legacyManifest, bnBdChain), legacyManifest);

    // Runtime `mscode.l10n` API isolated per extension
    await loadRuntimeBundlesForExtension('acme.demo-ext', 'l10n', zipJsonReader, 'bn-BD');
    const extL10n = createExtensionRuntimeL10n('acme.demo-ext');
    await setLocale('bn-BD');
    assert.equal(extL10n.locale, 'bn');
    assert.equal(extL10n.t('Build finished in {0}ms', 42), 'বিল্ড 42ms-এ সম্পন্ন হয়েছে');
    assert.equal(extL10n.t('onlyDefault'), 'Default English Runtime Text');
    assert.equal(extL10n.t('Untranslated {name}', { name: 'World' }), 'Untranslated World');
    assert.equal(
      extL10n.t({ message: 'Build finished in {0}ms', args: [99] }),
      'বিল্ড 99ms-এ সম্পন্ন হয়েছে',
    );

    // Live re-resolution of extensions on locale switch (without reload)
    const reResolvedFr = await reResolveExtensionsForLocale(
      [{ id: 'acme.demo-ext', storeDir: 'extensions/acme.demo-ext', name: resolvedManifest.name }],
      async () => {
        const ch = await loadNlsChain(zipJsonReader, 'en');
        return resolveManifestNls(rawManifest, ch);
      },
    );
    assert.equal(reResolvedFr[0].name, 'Acme Demo');

    // 7. First-party Bengali (bn) and Hindi (hi) language packs + third-party `contributes.localizations`
    assert.equal(BUILTIN_LANGUAGE_PACKS.length, 2);
    assert.deepEqual(
      BUILTIN_LANGUAGE_PACKS.map((p) => p.id).sort(),
      ['mscode.language-pack-bn', 'mscode.language-pack-hi'],
    );

    // Register first-party language packs and verify manifest resolution + core contribution
    for (const pack of BUILTIN_LANGUAGE_PACKS) {
      const packReader = async (fileName: string) => {
        const clean = fileName.replace(/^\.\//, '');
        return (pack.jsonFiles?.[clean] as Record<string, unknown>) ?? null;
      };
      await syncExtensionLocalizationPacks(
        pack.id,
        pack.manifest.contributes?.localizations,
        packReader,
        true,
      );
    }

    await setLocale('hi');
    assert.equal(t('Command Palette'), 'कमांड पैलेट');
    assert.equal(t('Display Language'), 'प्रदर्शन भाषा');

    // Install a custom third-party language pack (`xx-Custom`) and confirm it shows in dropdown
    await syncExtensionLocalizationPacks(
      'community.language-pack-tok',
      [
        {
          languageId: 'tok',
          languageName: 'Toki Pona',
          localizedLanguageName: 'toki pona',
          translations: [{ id: 'core', path: './translations/core.tok.json' }],
        },
      ],
      async () => ({
        Settings: 'nasin ilo',
        'Save All': 'awen ale',
      }),
      false,
    );

    assert.ok(
      getAvailableLocaleOptions().some(
        (o) => o.value === 'tok' && o.label.includes('toki pona'),
      ),
    );
    await setLocale('tok');
    assert.equal(t('Settings'), 'nasin ilo');

    clearSyncedLocalizationPacks(true);
    clearExtensionNlsState('acme.demo-ext');

    console.log('✓ All l10n tests passed!');
  } finally {
    resetL10nForTest();
    (globalThis as any).document = prevDoc;
    if (navDesc) {
      Object.defineProperty(globalThis, 'navigator', navDesc);
    }
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
