import { describe, expect, test } from 'bun:test';
import {
  LSP_GROUPS,
  getLspProviderOptionsSignature,
  groupOptionsFromSettings,
  isLspGroupEnabled,
  isLspMasterEnabled,
} from '../lspPolicy';
import { lspSection } from '@/features/settings/config/branchs/lsp/lspSettings';

describe('lspPolicy', () => {
  test('master switch defaults to enabled and only false disables it', () => {
    expect(isLspMasterEnabled(undefined)).toBe(true);
    expect(isLspMasterEnabled({})).toBe(true);
    expect(isLspMasterEnabled({ 'lsp.enabled': true })).toBe(true);
    expect(isLspMasterEnabled({ 'lsp.enabled': false })).toBe(false);
  });

  test('group toggle respects master × group truth table', () => {
    for (const group of LSP_GROUPS) {
      const key = `lsp.${group}.enabled`;
      expect(isLspGroupEnabled({}, group)).toBe(true);
      expect(isLspGroupEnabled({ 'lsp.enabled': true, [key]: true }, group)).toBe(true);
      expect(isLspGroupEnabled({ 'lsp.enabled': true, [key]: false }, group)).toBe(false);
      expect(isLspGroupEnabled({ 'lsp.enabled': false, [key]: true }, group)).toBe(false);
      expect(isLspGroupEnabled({ 'lsp.enabled': false, [key]: false }, group)).toBe(false);
    }
  });

  test('groupOptionsFromSettings maps every group cleanly and disables all when master is off', () => {
    const allOn = groupOptionsFromSettings({});
    expect(allOn.diagnostics).toBe(true);
    expect(allOn.linting).toBe(true);
    expect(allOn.completion).toBe(true);
    expect(allOn.signatureHelp).toBe(true);
    expect(allOn.hover).toBe(true);
    expect(allOn.definition).toBe(true);
    expect(allOn.references).toBe(true);
    expect(allOn.rename).toBe(true);
    expect(allOn.documentSymbol).toBe(true);
    expect(allOn.documentHighlight).toBe(true);
    expect(allOn.documentLink).toBe(true);
    expect(allOn.foldingRange).toBe(true);
    expect(allOn.selectionRange).toBe(true);
    expect(allOn.inlayHints).toBe(true);
    expect(allOn.codeLens).toBe(true);
    expect(allOn.semanticTokens).toBe(true);
    expect(allOn.colorProvider).toBe(true);
    expect(allOn.formatting).toBe(true);
    expect(allOn.onTypeFormatting).toBe(true);
    expect(allOn.codeActions).toBe(true);

    const onlyHoverOff = groupOptionsFromSettings({ 'lsp.hover.enabled': false });
    expect(onlyHoverOff.hover).toBe(false);
    expect(onlyHoverOff.completion).toBe(true);
    expect(onlyHoverOff.diagnostics).toBe(true);

    const masterOff = groupOptionsFromSettings({
      'lsp.enabled': false,
      'lsp.hover.enabled': true,
      'lsp.diagnostics.enabled': true,
    });
    for (const val of Object.values(masterOff)) {
      expect(val).toBe(false);
    }
  });

  test('getLspProviderOptionsSignature is stable and changes when any gated option flips', () => {
    const base = groupOptionsFromSettings({});
    const sig1 = getLspProviderOptionsSignature(base);
    const sig2 = getLspProviderOptionsSignature({ ...base });
    expect(sig1).toBe(sig2);

    const flipped = getLspProviderOptionsSignature({ ...base, formatting: false });
    expect(flipped).not.toBe(sig1);

    const flippedDiag = getLspProviderOptionsSignature({ ...base, diagnostics: false });
    expect(flippedDiag).not.toBe(sig1);
  });
});

describe('lspSection schema', () => {
  test('contains master, status bar toggle, all 7 group toggles, and no dead Monaco keys', () => {
    const props = lspSection.properties;
    expect(props['lsp.enabled']?.defaultValue).toBe(true);
    expect(props['lsp.statusBar.showToggle']?.defaultValue).toBe(false);

    for (const group of LSP_GROUPS) {
      const key = `lsp.${group}.enabled`;
      expect(props[key]).toBeDefined();
      expect(props[key]?.defaultValue).toBe(true);
      expect(props[key]?.dependsOn).toBe('lsp.enabled');
    }

    expect(props['lsp.diagnostics.displayStyle']?.dependsOn).toBe('lsp.enabled');
    expect(props['lsp.javascript.ignoreCodes']).toBeUndefined();
    expect(props['lsp.json.schemaValidation']).toBeUndefined();
    expect(props['lsp.css.lint.unknownProperties']).toBeUndefined();
  });

  test('has no duplicate buttonAction commands and defines server actions', () => {
    const props = lspSection.properties;
    expect(props['lsp.action.restartAll']?.buttonAction).toBe('lsp.restartAll');
    expect(props['lsp.action.stopAll']?.buttonAction).toBe('lsp.stopAll');
    expect(props['lsp.action.browseExtensions']?.buttonAction).toBe('lsp.browseExtensions');
    expect(props['lsp.action.openLog']?.buttonAction).toBe('lsp.openLog');
  });
});
