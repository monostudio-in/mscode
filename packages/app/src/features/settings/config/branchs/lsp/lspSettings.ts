// src/features/settings/config/branchs/lsp/lspSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';
import { diagnosticsLspProperties } from './parts/diagnosticsSettings';

export const lspSection: IConfigurationSection = {
  id: 'lsp',
  title: 'Language Features',
  order: 15,
  properties: {
    // Core diagnostic UI (popup / shadow / off) — not extension-scoped
    ...diagnosticsLspProperties,
  },
};
