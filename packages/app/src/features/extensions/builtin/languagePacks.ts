// packages/app/src/features/extensions/builtin/languagePacks.ts
// First-party Bengali (bn) and Hindi (hi) Language Pack built-in extensions.
// Scope (per plan): Command Palette + Menu + Settings labels + Status Bar strings.

import type { BuiltinExtensionEntry } from './types';

const LANG_PACK_ICON_SVG =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<rect width="64" height="64" rx="14" fill="#1f6feb"/>' +
      '<circle cx="32" cy="32" r="18" fill="none" stroke="#ffffff" stroke-width="3"/>' +
      '<ellipse cx="32" cy="32" rx="9" ry="18" fill="none" stroke="#ffffff" stroke-width="2.5"/>' +
      '<line x1="14" y1="32" x2="50" y2="32" stroke="#ffffff" stroke-width="2.5"/>' +
      '<line x1="17" y1="22" x2="47" y2="22" stroke="#ffffff" stroke-width="2"/>' +
      '<line x1="17" y1="42" x2="47" y2="42" stroke="#ffffff" stroke-width="2"/>' +
      '</svg>',
  );

const BENGALI_CORE_PACK: Record<string, string> = {
  // Command Palette
  "Search files by name (type '>' commands, '/' recent, ':' line, '@' symbols, '?' help)": "নাম দিয়ে ফাইল খুঁজুন ('>' কমান্ড, '/' সাম্প্রতিক, ':' লাইন, '@' প্রতীক, '?' সাহায্য)",
  'Loading operations…': 'কার্যক্রম লোড হচ্ছে…',
  'Press': 'চাপুন',
  'to confirm input or': 'নিশ্চিত করতে অথবা',
  'to dismiss.': 'বাতিল করতে।',
  'No matching results found': 'কোনো মিল খুঁজে পাওয়া যায়নি',
  'Go to File': 'ফাইলে যান',
  'Recently Opened': 'সম্প্রতি খোলা',
  'Quick Actions': 'দ্রুত অ্যাকশন',
  'Recently Opened Files': 'সম্প্রতি খোলা ফাইলসমূহ',
  'Recently Opened Files ({0})': 'সম্প্রতি খোলা ফাইল ({0})',
  'Show and Run Commands': 'কমান্ড দেখান এবং চালান',
  'Go to Line/Column': 'লাইন/কলামে যান',
  'Go to Symbol in Editor': 'এডিটরে প্রতীকে যান',
  'Go to Symbol in Workspace': 'ওয়ার্কস্পেসে প্রতীকে যান',
  'Search Lines in Active File': 'সক্রিয় ফাইলে লাইন খুঁজুন',
  'Show Open Editors': 'খোলা এডিটর দেখান',
  'Open View': 'ভিউ খুলুন',
  'Run Task': 'টাস্ক চালান',
  'Terminals': 'টার্মিনাল',
  'Help': 'সাহায্য',
  // Menus
  'Refresh Window': 'উইন্ডো রিফ্রেশ করুন',
  'Reload window': 'উইন্ডো রিলোড করুন',
  'Notifications': 'বিজ্ঞপ্তি',
  'Close All Tabs': 'সব ট্যাব বন্ধ করুন',
  'Exit': 'প্রস্থান',
  'Command Palette': 'কমান্ড প্যালেট',
  'Settings': 'সেটিংস',
  'Keyboard Shortcuts': 'কীবোর্ড শর্টকাট',
  'User Snippets': 'ইউজার স্নিপেট',
  'Menu Inspector': 'মেনু ইনস্পেক্টর',
  'Themes': 'থিম',
  'Color Theme': 'কালার থিম',
  'File Icon Theme': 'ফাইল আইকন থিম',
  'Product Icon Theme': 'প্রোডাক্ট আইকন থিম',
  'Quick Setting': 'দ্রুত সেটিং',
  // Settings Labels & Categories
  'Search settings...': 'সেটিংস খুঁজুন...',
  'Settings Scope': 'সেটিংসের পরিধি',
  'User': 'ব্যবহারকারী',
  'Workspace': 'ওয়ার্কস্পেস',
  'General': 'সাধারণ',
  'Workbench': 'ওয়ার্কবেঞ্চ',
  'Editor': 'এডিটর',
  'Text Editor': 'টেক্সট এডিটর',
  'Features': 'বৈশিষ্ট্যসমূহ',
  'Application': 'অ্যাপ্লিকেশন',
  'Extensions': 'এক্সটেনশন',
  'Display Language': 'প্রদর্শনের ভাষা',
  'Language': 'ভাষা',
  'Auto (System Language)': 'স্বয়ংক্রিয় (সিস্টেম ভাষা)',
  'Reset Setting': 'সেটিং রিসেট করুন',
  'Copy Setting ID': 'সেটিং আইডি কপি করুন',
  'Copy Setting as JSON': 'JSON হিসেবে সেটিং কপি করুন',
  // Status Bar
  'Toggle Action Bar': 'অ্যাকশন বার টগল করুন',
  'Show Problems': 'সমস্যা দেখান',
  'Select Indentation': 'ইন্ডেন্টেশন নির্বাচন করুন',
  'Select Encoding': 'এনকোডিং নির্বাচন করুন',
  'Select End of Line Sequence': 'লাইনের শেষ সিকোয়েন্স নির্বাচন করুন',
  'Select Language Mode': 'ভাষার ধরন নির্বাচন করুন',
  'Ln {0}, Col {1}': 'লাইন {0}, কলাম {1}',
  'Ln {0}, Col {1} ({2} selected)': 'লাইন {0}, কলাম {1} ({2} নির্বাচিত)',
  'Spc: {0}': 'স্পেস: {0}',
  'Tab: {0}': 'ট্যাব: {0}',
  'Auto Detect': 'স্বয়ংক্রিয় শনাক্তকরণ',
};

const HINDI_CORE_PACK: Record<string, string> = {
  // Command Palette
  "Search files by name (type '>' commands, '/' recent, ':' line, '@' symbols, '?' help)": "नाम से फ़ाइलें खोजें ('>' कमांड, '/' हालिया, ':' पंक्ति, '@' प्रतीक, '?' मदद)",
  'Loading operations…': 'लोड हो रहा है…',
  'Press': 'दबाएं',
  'to confirm input or': 'पुष्टि करने के लिए या',
  'to dismiss.': 'बंद करने के लिए।',
  'No matching results found': 'कोई मेल नहीं मिला',
  'Go to File': 'फ़ाइल पर जाएं',
  'Recently Opened': 'हाल ही में खोली गई',
  'Quick Actions': 'त्वरित क्रियाएं',
  'Recently Opened Files': 'हाल ही में खोली गई फ़ाइलें',
  'Recently Opened Files ({0})': 'हाल ही में खोली गई फ़ाइलें ({0})',
  'Show and Run Commands': 'कमांड दिखाएं और चलाएं',
  'Go to Line/Column': 'पंक्ति/स्तंभ पर जाएं',
  'Go to Symbol in Editor': 'एडिटर में प्रतीक पर जाएं',
  'Go to Symbol in Workspace': 'वर्कस्पेस में प्रतीक पर जाएं',
  'Search Lines in Active File': 'सक्रिय फ़ाइल में पंक्तियां खोजें',
  'Show Open Editors': 'खुले एडिटर दिखाएं',
  'Open View': 'व्यू खोलें',
  'Run Task': 'टास्क चलाएं',
  'Terminals': 'टर्मिनल',
  'Help': 'मदद',
  // Menus
  'Refresh Window': 'विंडो रीफ़्रेश करें',
  'Reload window': 'विंडो रीलोड करें',
  'Notifications': 'सूचनाएं',
  'Close All Tabs': 'सभी टैब बंद करें',
  'Exit': 'बाहर निकलें',
  'Command Palette': 'कमांड पैलेट',
  'Settings': 'सेटिंग्स',
  'Keyboard Shortcuts': 'कीबोर्ड शॉर्टकट',
  'User Snippets': 'उपयोगकर्ता स्निपेट',
  'Menu Inspector': 'मेनू इंस्पেক्टर',
  'Themes': 'थीम',
  'Color Theme': 'रंग थीम',
  'File Icon Theme': 'फ़ाइल आइकन थीम',
  'Product Icon Theme': 'उत्पाद आइकन थीम',
  'Quick Setting': 'त्वरित सेटिंग',
  // Settings Labels & Categories
  'Search settings...': 'सेटिंग्स खोजें...',
  'Settings Scope': 'सेटिंग्स दायरा',
  'User': 'उपयोगकर्ता',
  'Workspace': 'वर्कस्पेस',
  'General': 'सामान्य',
  'Workbench': 'वर्कबेंच',
  'Editor': 'एडिटर',
  'Text Editor': 'टेक्स्ट एडिटर',
  'Features': 'सुविधाएं',
  'Application': 'एप्लिकेशन',
  'Extensions': 'एक्सटेंशन',
  'Display Language': 'प्रदर्शन भाषा',
  'Language': 'भाषा',
  'Auto (System Language)': 'स्वतः (सिस्टम भाषा)',
  'Reset Setting': 'सेटिंग रीसेट करें',
  'Copy Setting ID': 'सेटिंग ID कॉपी करें',
  'Copy Setting as JSON': 'JSON के रूप में कॉपी करें',
  // Status Bar
  'Toggle Action Bar': 'एक्शन बार टॉगल करें',
  'Show Problems': 'समस्याएं दिखाएं',
  'Select Indentation': 'इंडेंटेशन चुनें',
  'Select Encoding': 'एन्कोडिंग चुनें',
  'Select End of Line Sequence': 'लाइन समाप्ति क्रम चुनें',
  'Select Language Mode': 'भाषा मोड चुनें',
  'Ln {0}, Col {1}': 'पंक्ति {0}, स्तंभ {1}',
  'Ln {0}, Col {1} ({2} selected)': 'पंक्ति {0}, स्तंभ {1} ({2} चयनित)',
  'Spc: {0}': 'स्पेस: {0}',
  'Tab: {0}': 'टैब: {0}',
  'Auto Detect': 'स्वतः पहचानें',
};

function createLanguagePackBuiltin(opts: {
  id: string;
  languageId: string;
  languageName: string;
  localizedLanguageName: string;
  defaultNls: Record<string, string>;
  localizedNls: Record<string, string>;
  coreBundle: Record<string, string>;
  readmeTitle: string;
}): BuiltinExtensionEntry {
  const translationPath = `translations/core.${opts.languageId}.json`;
  const manifest = {
    id: opts.id,
    name: '%ext.name%',
    publisher: 'MS Code',
    version: '1.0.0',
    description: '%ext.description%',
    category: 'Language Support',
    tags: ['lp', opts.languageId, opts.languageName.toLowerCase(), 'localization'],
    iconColor: '#1f6feb',
    iconLetter: opts.languageId.toUpperCase().slice(0, 2),
    activates: [],
    readme: 'README.md',
    contributes: {
      localizations: [
        {
          languageId: opts.languageId,
          languageName: opts.languageName,
          localizedLanguageName: opts.localizedLanguageName,
          translations: [{ id: 'core', path: `./${translationPath}` }],
        },
      ],
    },
  };

  return {
    id: opts.id,
    storeDir: `builtin://${opts.id}`,
    manifest,
    iconUrl: LANG_PACK_ICON_SVG,
    jsonFiles: {
      'manifest.json': manifest,
      'manifest.nls.json': opts.defaultNls,
      [`manifest.nls.${opts.languageId}.json`]: opts.localizedNls,
      [translationPath]: opts.coreBundle,
    },
    textFiles: {
      'README.md': `# ${opts.readmeTitle}\n\nFirst-party language pack contributing localized Command Palette, menu, Settings, and Status Bar strings for \`${opts.languageId}\`.`,
    },
    activate() {
      // Declarative localization contribution only
    },
    deactivate() {
      // Handled by extensionConfigSync
    },
  };
}

export const BUILTIN_LANGUAGE_PACKS: BuiltinExtensionEntry[] = [
  createLanguagePackBuiltin({
    id: 'mscode.language-pack-bn',
    languageId: 'bn',
    languageName: 'Bengali',
    localizedLanguageName: 'বাংলা',
    defaultNls: {
      'ext.name': 'Bengali Language Pack for Mono Studio',
      'ext.description':
        'Provides Bengali (বাংলা) localization for Mono Studio Command Palette, menus, settings, and status bar.',
    },
    localizedNls: {
      'ext.name': 'Mono Studio বাংলা ভাষা প্যাক',
      'ext.description':
        'Mono Studio-এর কমান্ড প্যালেট, মেনু, সেটিংস এবং স্ট্যাটাস বারের জন্য বাংলা অনুবাদ প্রদান করে।',
    },
    coreBundle: BENGALI_CORE_PACK,
    readmeTitle: 'Bengali Language Pack (বাংলা)',
  }),
  createLanguagePackBuiltin({
    id: 'mscode.language-pack-hi',
    languageId: 'hi',
    languageName: 'Hindi',
    localizedLanguageName: 'हिन्दी',
    defaultNls: {
      'ext.name': 'Hindi Language Pack for Mono Studio',
      'ext.description':
        'Provides Hindi (हिन्दी) localization for Mono Studio Command Palette, menus, settings, and status bar.',
    },
    localizedNls: {
      'ext.name': 'Mono Studio हिन्दी भाषा पैक',
      'ext.description':
        'Mono Studio के कमांड पैलेट, मेनू, सेटिंग्स और स्टेटस बार के लिए हिन्दी अनुवाद प्रदान करता है।',
    },
    coreBundle: HINDI_CORE_PACK,
    readmeTitle: 'Hindi Language Pack (हिन्दी)',
  }),
];
