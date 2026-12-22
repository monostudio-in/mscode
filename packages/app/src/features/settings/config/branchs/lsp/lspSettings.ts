// src/features/settings/config/branchs/lsp/lspSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';
import { generalLspProperties } from './parts/generalSettings';
import { diagnosticsLspProperties } from './parts/diagnosticsSettings';

export const lspSection: IConfigurationSection = {
  id: 'lsp',
  title: 'Language Features',
  order: 15,
  properties: {
    // Global core LSP controls & server actions — per-language options stay in extensions
    ...generalLspProperties,
    // Core diagnostic UI (popup / shadow / off) — not extension-scoped
    ...diagnosticsLspProperties,
  },
};
