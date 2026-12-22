// src/features/settings/config/branchs/lsp/parts/generalSettings.ts
// Global core Language Features (LSP) controls — never per-language.
// Per-language settings live inside each language extension's own section.
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const generalLspProperties: IConfigurationSection['properties'] = {
  // ── General ───────────────────────────────────────────────────────────────
  'lsp.enabled': {
    title: 'Enable Language Servers',
    type: 'boolean',
    subCategory: 'General',
    defaultValue: true,
    order: 1,
    tags: [
      'lsp',
      'languageServer',
      'intellisense',
      'autocomplete',
      'diagnostics',
      'errors',
      'problems',
      'hover',
      'navigation',
      'formatting',
    ],
    markdownDescription:
      'Master switch for all Language Servers (LSP). When turned off, running language servers are stopped to save RAM and battery, and IntelliSense, diagnostics, hover, navigation, hints, code actions, and formatting are disabled.\n\n' +
      'Per-language options (TypeScript, Python, HTML, etc.) remain inside each extension\'s own settings section.',
  },
  'lsp.statusBar.showToggle': {
    title: 'Show LSP Toggle in Status Bar',
    type: 'boolean',
    subCategory: 'General',
    defaultValue: false,
    order: 2,
    tags: ['lsp', 'languageServer', 'statusBar', 'toggle'],
    markdownDescription:
      'Show a one-tap **LSP** on/off button in the status bar to toggle #lsp.enabled#.\n\n' +
      'Note: #workbench.statusBar.items.lsp# controls visibility of individual extension server status items.',
  },

  // ── Features (live group toggles; server stays running) ───────────────────
  'lsp.diagnostics.enabled': {
    title: 'Diagnostics (Errors & Warnings)',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 10,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'diagnostics', 'errors', 'warnings', 'problems', 'squiggle'],
    markdownDescription:
      'Receive `textDocument/publishDiagnostics` from language servers (Problems panel, editor squiggles, and in-editor popups). Turning off clears LSP-owned markers without stopping the server.',
  },
  'lsp.intellisense.enabled': {
    title: 'IntelliSense (Completion & Signatures)',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 11,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'intellisense', 'autocomplete', 'completion', 'signatureHelp'],
    markdownDescription:
      'Enable language server completions and parameter signature help.',
  },
  'lsp.hover.enabled': {
    title: 'Hover Documentation',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 12,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'hover', 'docs', 'tooltip'],
    markdownDescription:
      'Enable symbol hover documentation and type information from language servers.',
  },
  'lsp.navigation.enabled': {
    title: 'Navigation & Symbols',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 13,
    dependsOn: 'lsp.enabled',
    tags: [
      'lsp',
      'navigation',
      'go to definition',
      'references',
      'rename',
      'symbols',
      'outline',
      'folding',
    ],
    markdownDescription:
      'Enable Go to Definition, Type Definition, Implementation, Find References, Rename, Document Symbols, Highlights, Document Links, Folding Ranges, and Selection Ranges.',
  },
  'lsp.hints.enabled': {
    title: 'Hints, CodeLens & Semantic Colors',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 14,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'inlay', 'inlayHints', 'codeLens', 'semanticTokens', 'colors'],
    markdownDescription:
      'Enable inlay hints, CodeLens, semantic token highlighting, and document color previews provided by language servers.',
  },
  'lsp.formatting.enabled': {
    title: 'Formatting',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 15,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'format', 'formatting', 'formatOnSave', 'formatOnType'],
    markdownDescription:
      'Enable document formatting and format-on-type providers from language servers. When disabled, #editor.formatOnSave# skips LSP formatting.',
  },
  'lsp.codeActions.enabled': {
    title: 'Code Actions (Quick Fixes)',
    type: 'boolean',
    subCategory: 'Features',
    defaultValue: true,
    order: 16,
    dependsOn: 'lsp.enabled',
    tags: ['lsp', 'codeAction', 'quickFix', 'lightbulb', 'organizeImports'],
    markdownDescription:
      'Enable quick fixes, refactorings, and source actions (lightbulb menu) from language servers.',
  },

  // ── Servers ───────────────────────────────────────────────────────────────
  'lsp.action.restartAll': {
    title: 'Restart All Language Servers',
    type: 'button',
    subCategory: 'Servers',
    defaultValue: null,
    order: 30,
    buttonLabel: 'Restart all',
    buttonAction: 'lsp.restartAll',
    tags: ['lsp', 'languageServer', 'restart'],
    description: 'Restart active language server connections and clear manual stop flags.',
  },
  'lsp.action.stopAll': {
    title: 'Stop All Language Servers',
    type: 'button',
    subCategory: 'Servers',
    defaultValue: null,
    order: 31,
    buttonLabel: 'Stop all',
    buttonAction: 'lsp.stopAll',
    tags: ['lsp', 'languageServer', 'stop'],
    description: 'Stop all running language servers immediately to free RAM and battery.',
  },
  'lsp.action.browseExtensions': {
    title: 'Browse Language Extensions',
    type: 'button',
    subCategory: 'Servers',
    defaultValue: null,
    order: 32,
    buttonLabel: 'Browse extensions',
    buttonAction: 'lsp.browseExtensions',
    tags: ['lsp', 'extensions', 'language'],
    description: 'Open Extensions search to install language support (TypeScript, Python, HTML, CSS, Rust, PHP, etc.).',
  },
  'lsp.action.openLog': {
    title: 'Show Language Server Log',
    type: 'button',
    subCategory: 'Servers',
    defaultValue: null,
    order: 33,
    buttonLabel: 'Open output log',
    buttonAction: 'lsp.openLog',
    tags: ['lsp', 'log', 'output', 'debug'],
    description: 'Open the Output panel focused on the active language server log channel.',
  },
};
