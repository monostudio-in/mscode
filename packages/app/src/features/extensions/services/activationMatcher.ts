// src/features/extensions/services/activationMatcher.ts
// Pure activation-event matching utilities shared between ExtensionHost and tests.

import type { ExtensionContributions } from '../types';

export const LANGUAGE_ALIASES: Record<string, string> = {
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  htm: 'html',
  xhtml: 'html',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  h: 'c',
  rs: 'rust',
  rb: 'ruby',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  shell: 'shellscript',
  yml: 'yaml',
  md: 'markdown',
  cs: 'csharp',
  fs: 'fsharp',
  kt: 'kotlin',
  kts: 'kotlin',
  pl: 'perl',
  ps1: 'powershell',
  phtml: 'php',
  php3: 'php',
  php4: 'php',
  php5: 'php',
  phps: 'php',
  ex: 'elixir',
  exs: 'elixir',
  hs: 'haskell',
  jl: 'julia',
  clj: 'clojure',
  ml: 'ocaml',
  erl: 'erlang',
  m: 'objective-c',
  mm: 'objective-c',
};

export function normalizeLanguageId(lang: string): string {
  const clean = lang.trim().toLowerCase().replace(/^\./, '');
  return LANGUAGE_ALIASES[clean] ?? clean;
}

export function shouldActivateOnStartup(activates?: string[]): boolean {
  if (!Array.isArray(activates) || activates.length === 0) {
    return true;
  }
  return activates.some((rule) => {
    const trimmed = typeof rule === 'string' ? rule.trim() : '';
    return trimmed === '*' || trimmed === 'onStartupFinished' || trimmed === 'onStartup';
  });
}

export function matchesActivationEvent(
  activates: string[] | undefined,
  event: string,
  contributes?: ExtensionContributions | Record<string, any>,
): boolean {
  const target = event.trim();
  if (!target) return false;

  const isLangEvent = target.startsWith('onLanguage:');
  const isBareLangEvent = !target.includes(':');
  const targetLang = isLangEvent
    ? target.slice('onLanguage:'.length).trim()
    : isBareLangEvent
      ? target
      : '';
  const canonicalTargetLang = targetLang ? normalizeLanguageId(targetLang) : '';

  if (Array.isArray(activates) && activates.length > 0) {
    const explicitMatch = activates.some((rawRule) => {
      const rule = typeof rawRule === 'string' ? rawRule.trim() : '';
      if (!rule) return false;
      if (rule === '*' || rule === target) return true;

      if (rule.endsWith('*')) {
        const prefix = rule.slice(0, -1);
        if (target.startsWith(prefix)) return true;
        if (canonicalTargetLang && `onLanguage:${canonicalTargetLang}`.startsWith(prefix)) {
          return true;
        }
      }

      if (canonicalTargetLang) {
        const ruleLang = rule.startsWith('onLanguage:')
          ? rule.slice('onLanguage:'.length).trim()
          : !rule.includes(':')
            ? rule
            : '';
        if (ruleLang && normalizeLanguageId(ruleLang) === canonicalTargetLang) {
          return true;
        }
      }

      return false;
    });

    if (explicitMatch) return true;
  }

  if (target.startsWith('onCommand:') && contributes) {
    const cmdId = target.slice('onCommand:'.length).trim();
    const contributedCommands = Array.isArray(contributes.commands) ? contributes.commands : [];
    if (
      cmdId &&
      contributedCommands.some(
        (cmd: any) => cmd && (cmd.id === cmdId || cmd.command === cmdId),
      )
    ) {
      return true;
    }
  }

  if (canonicalTargetLang && contributes) {
    const contributedLanguages = Array.isArray(contributes.languages) ? contributes.languages : [];
    const langMatch = contributedLanguages.some((lang: any) => {
      if (!lang || typeof lang !== 'object') return false;
      if (typeof lang.id === 'string' && normalizeLanguageId(lang.id) === canonicalTargetLang) {
        return true;
      }
      if (
        Array.isArray(lang.aliases) &&
        lang.aliases.some(
          (alias: unknown) =>
            typeof alias === 'string' && normalizeLanguageId(alias) === canonicalTargetLang,
        )
      ) {
        return true;
      }
      if (
        Array.isArray(lang.extensions) &&
        lang.extensions.some(
          (ext: unknown) =>
            typeof ext === 'string' && normalizeLanguageId(ext) === canonicalTargetLang,
        )
      ) {
        return true;
      }
      return false;
    });
    if (langMatch) return true;
  }

  if (target.startsWith('onView:') && contributes) {
    const viewId = target.slice('onView:'.length).trim();
    const contributedViews = Array.isArray((contributes as any).activityBar)
      ? (contributes as any).activityBar
      : [];
    if (viewId && contributedViews.some((view: any) => view && view.id === viewId)) {
      return true;
    }
  }

  if (
    target === 'onDebug' ||
    target === 'onDebugInitialConfigurations' ||
    target.startsWith('onDebug:') ||
    target.startsWith('onDebugResolve:') ||
    target.startsWith('onDebugAdapterProtocolTracker:')
  ) {
    const debugType = target.includes(':') ? target.slice(target.indexOf(':') + 1).trim() : '';

    if (
      Array.isArray(activates) &&
      activates.some((r) => typeof r === 'string' && r.trim() === 'onDebug')
    ) {
      return true;
    }

    if (contributes && Array.isArray((contributes as any).debuggers)) {
      const contributedDebuggers = (contributes as any).debuggers as Array<{ type?: string }>;
      if (!debugType && contributedDebuggers.length > 0) {
        return true;
      }
      if (debugType && contributedDebuggers.some((d) => d && d.type === debugType)) {
        return true;
      }
    }
  }

  return false;
}
