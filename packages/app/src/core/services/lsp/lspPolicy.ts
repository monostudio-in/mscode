// src/core/services/lsp/lspPolicy.ts
// Pure policy helpers for global Language Features (LSP) master and group toggles.
// Precedence: lsp.enabled (master) AND lsp.<group>.enabled AND extension per-language key.

import type { LspOptions } from './types';

export type LspGroup =
  | 'diagnostics'
  | 'intellisense'
  | 'hover'
  | 'navigation'
  | 'hints'
  | 'formatting'
  | 'codeActions';

export const LSP_GROUPS: readonly LspGroup[] = [
  'diagnostics',
  'intellisense',
  'hover',
  'navigation',
  'hints',
  'formatting',
  'codeActions',
] as const;

export type LspSettingsMap = Record<string, unknown>;

export function isLspMasterEnabled(settings: LspSettingsMap | undefined | null): boolean {
  return settings?.['lsp.enabled'] !== false;
}

export function isLspGroupEnabled(
  settings: LspSettingsMap | undefined | null,
  group: LspGroup,
): boolean {
  if (!isLspMasterEnabled(settings)) return false;
  return settings?.[`lsp.${group}.enabled`] !== false;
}

/**
 * Computes provider option caps imposed by global Language Features group toggles.
 * Per-language extension options MUST be ANDed with these flags so global group
 * toggles can disable a feature without overriding an extension's explicit `false`.
 */
export function groupOptionsFromSettings(
  settings: LspSettingsMap | undefined | null,
): Partial<LspOptions> {
  const diagnostics = isLspGroupEnabled(settings, 'diagnostics');
  const intellisense = isLspGroupEnabled(settings, 'intellisense');
  const hover = isLspGroupEnabled(settings, 'hover');
  const navigation = isLspGroupEnabled(settings, 'navigation');
  const hints = isLspGroupEnabled(settings, 'hints');
  const formatting = isLspGroupEnabled(settings, 'formatting');
  const codeActions = isLspGroupEnabled(settings, 'codeActions');

  return {
    diagnostics,
    linting: diagnostics,
    completion: intellisense,
    signatureHelp: intellisense,
    hover,
    definition: navigation,
    references: navigation,
    rename: navigation,
    documentSymbol: navigation,
    documentHighlight: navigation,
    documentLink: navigation,
    foldingRange: navigation,
    selectionRange: navigation,
    inlayHints: hints,
    codeLens: hints,
    semanticTokens: hints,
    colorProvider: hints,
    formatting,
    onTypeFormatting: formatting,
    codeActions,
  };
}

/**
 * Builds a stable signature string for provider-gating options so useLspSync can
 * re-register LSP providers live (without restarting the language server) only
 * when a toggle actually changed.
 */
export function getLspProviderOptionsSignature(options: LspOptions): string {
  const keys: Array<keyof LspOptions> = [
    'diagnostics',
    'completion',
    'signatureHelp',
    'hover',
    'definition',
    'references',
    'rename',
    'documentSymbol',
    'documentHighlight',
    'documentLink',
    'foldingRange',
    'selectionRange',
    'inlayHints',
    'codeLens',
    'semanticTokens',
    'colorProvider',
    'formatting',
    'onTypeFormatting',
    'codeActions',
  ];
  return keys.map((k) => `${String(k)}:${options[k] === false ? 0 : options[k] === true ? 1 : 'd'}`).join('|');
}
