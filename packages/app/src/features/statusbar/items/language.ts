// src/features/statusbar/items/language.ts

import * as monaco from '@/core/mono';
import { usePaletteStore, type QuickPickItem } from '@/store/paletteStore';
import { fileIconRegistry } from '@/core/extensionAPI/registry/FileIconRegistry';
import { useLanguageStore } from '@/store/languageStore';

import { useTabStore } from '@/store/tabStore';
import { isUntitledPath } from '@/core/services/fileSaveService';
import {
  createInitialUntitledAutoDetectState,
  evaluateUntitledLanguageStep,
  lockUntitledLanguageDetection,
  unlockUntitledLanguageDetection,
} from '@/features/editor/utils/untitledLanguageAutoDetect';
import { useStatusBarStore } from '../store/statusBarStore';
import { t } from '@/core/l10n';

/**
 * Handles the status bar language selection action, presenting an interactive list of
 * available language configurations to map over the active Mono editor model.
 */
export const handleLanguageClick = (editor: monaco.editor.IStandaloneCodeEditor): void => {
  const model = editor.getModel?.();
  if (!model) return;
  
  const activeTabId = useTabStore.getState().activeTabId;
  const activeTab = useTabStore.getState().tabs.find((t) => t.id === activeTabId);
  const pathForExt = activeTab?.filePath || model.uri?.path || activeTabId || '';
  const isUntitled = isUntitledPath(activeTab?.filePath);

  const currentLangId = editor.getLanguageId?.() || model.getLanguageId?.() || 'plaintext';
  const applyLang = (langId: string, lockAutoDetect = true) => {
    if (activeTabId && isUntitled) {
      if (lockAutoDetect) lockUntitledLanguageDetection(activeTabId);
      else unlockUntitledLanguageDetection(activeTabId);
    }
    editor.setLanguageId?.(langId);
    monaco.editor.setModelLanguage(model, langId);
    useStatusBarStore.getState().updateItem('lang-mode', { label: langId });
    editor.focus?.();
  };

  const items: QuickPickItem[] = [
    { 
      id: 'auto-detect', 
      label: t('Auto Detect'), 
      leftIcon: 'wand', 
      onSelect: () => {
        if (isUntitled) {
          const text = model.getValue?.() || '';
          const step = evaluateUntitledLanguageStep(text, createInitialUntitledAutoDetectState());
          applyLang(step.nextLanguage || 'plaintext', false);
          return;
        }
        const ext = '.' + pathForExt.split('.').pop()?.toLowerCase();
        const langs = useLanguageStore.getState().languages; 
        
        const detectedLang = langs.find(l => l.extensions?.includes(ext));
        const targetLang = detectedLang ? detectedLang.id : 'plaintext';
        applyLang(targetLang, false);
      } 
    },
    { id: 'sep-lang', type: 'separator', label: '' }
  ];

  const availableLangs = useLanguageStore.getState().getAvailableLanguages();

  const SAMPLE_FILENAME_BY_LANG: Record<string, string> = {
    plaintext: 'notes.txt',
    javascript: 'index.js',
    javascriptreact: 'App.jsx',
    typescript: 'index.ts',
    typescriptreact: 'App.tsx',
    json: 'package.json',
    jsonc: 'tsconfig.jsonc',
    css: 'styles.css',
    scss: 'styles.scss',
    less: 'styles.less',
    html: 'index.html',
    xml: 'config.xml',
    markdown: 'README.md',
    yaml: 'config.yaml',
    toml: 'Cargo.toml',
    shell: 'script.sh',
    shellscript: 'script.sh',
    dockerfile: 'Dockerfile',
    makefile: 'Makefile',
    cmake: 'CMakeLists.txt',
    nginx: 'nginx.conf',
    ini: '.env',
    sql: 'schema.sql',
    python: 'main.py',
    java: 'Main.java',
    kotlin: 'Main.kt',
    swift: 'App.swift',
    c: 'main.c',
    cpp: 'main.cpp',
    csharp: 'Program.cs',
    rust: 'main.rs',
    go: 'main.go',
    php: 'index.php',
    ruby: 'app.rb',
    dart: 'main.dart',
    scala: 'Main.scala',
    lua: 'init.lua',
    perl: 'script.pl',
    r: 'analysis.r',
    elixir: 'app.ex',
    haskell: 'Main.hs',
    clojure: 'core.clj',
    zig: 'main.zig',
    nim: 'main.nim',
    ocaml: 'main.ml',
    fsharp: 'Program.fs',
    erlang: 'server.erl',
    julia: 'model.jl',
    groovy: 'build.gradle',
    'objective-c': 'AppDelegate.m',
    solidity: 'Token.sol',
    graphql: 'schema.graphql',
    protobuf: 'service.proto',
    prisma: 'schema.prisma',
    hcl: 'main.tf',
    vue: 'App.vue',
    svelte: 'App.svelte',
    astro: 'index.astro',
    powershell: 'deploy.ps1',
    bat: 'build.bat',
    glsl: 'shader.glsl',
    latex: 'paper.tex',
    asm: 'boot.asm',
  };

  availableLangs.forEach(lang => {
    const langName = lang.aliases?.[0] || lang.id;
    const sampleFileName =
      SAMPLE_FILENAME_BY_LANG[lang.id.toLowerCase()] ||
      lang.filenames?.[0] ||
      (lang.extensions?.[0] ? `file${lang.extensions[0]}` : `${lang.id}.txt`);

    items.push({
      id: lang.id,
      label: langName,
      inlineDetail: `(${lang.id})`,
      suffix: lang.id === currentLangId ? t(' - configured language') : undefined,
      languageIconId: lang.id,
      fileIconName: sampleFileName,
      indent: true,
      data: { sampleFileName },
      onSelect: () => applyLang(lang.id)
    });
  });

  usePaletteStore.getState().openQuickPick(t('Select Language Mode'), items, (sel) => {
    if (sel.onSelect) sel.onSelect();
  });
};
