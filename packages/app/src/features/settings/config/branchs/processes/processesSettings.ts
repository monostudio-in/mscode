// src/features/settings/config/branchs/processes/processesSettings.ts
// Process & Resource Manager settings schema (mscode.processes.*).

import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const processesSection: IConfigurationSection = {
  id: 'processes',
  title: 'Processes',
  order: 58,
  properties: {
    'mscode.processes.confirmBeforeKill': {
      title: 'Confirm Before Killing Terminals or LSPs',
      subCategory: 'Safety',
      type: 'boolean',
      defaultValue: true,
      order: 1,
      tags: ['processes', 'safety', 'kill'],
      markdownDescription:
        'Prompt for confirmation before Kill All includes open terminal sessions or active Language Servers.',
    },
    'mscode.processes.idleLspTimeoutMinutes': {
      title: 'Idle LSP Timeout (Minutes)',
      subCategory: 'Memory',
      type: 'number',
      defaultValue: 0,
      minimum: 0,
      maximum: 180,
      order: 2,
      tags: ['processes', 'lsp', 'memory'],
      markdownDescription:
        'Automatically stop idle Language Servers after this many minutes of inactivity to save RAM (`0` = off).',
    },
    'mscode.processes.ramWarningPercent': {
      title: 'RAM Warning Threshold (%)',
      subCategory: 'Memory',
      type: 'number',
      defaultValue: 85,
      minimum: 50,
      maximum: 98,
      order: 3,
      tags: ['processes', 'ram', 'memory'],
      markdownDescription:
        'Show a low-memory warning chip and reduce pressure tier when device RAM usage reaches this percentage.',
    },
    'mscode.processes.showStatusBarRam': {
      title: 'Show RAM Usage in Status Bar',
      subCategory: 'Workbench',
      type: 'boolean',
      defaultValue: false,
      order: 4,
      tags: ['processes', 'statusbar', 'ram'],
      markdownDescription:
        'Display a compact `~App RAM` item in the Status Bar that opens the Process Manager when tapped.',
    },
    'mscode.processes.logBufferMB': {
      title: 'Process Log Buffer Size (MB)',
      subCategory: 'Diagnostics',
      type: 'number',
      defaultValue: 2,
      minimum: 1,
      maximum: 16,
      order: 5,
      tags: ['processes', 'logs', 'buffer'],
      markdownDescription:
        'Maximum memory ring buffer retained per supervised process for stdout/stderr logs.',
    },
    'mscode.processes.autoCleanupOrphans': {
      title: 'Leftover Orphan Process Handling',
      subCategory: 'Safety',
      type: 'select',
      defaultValue: 'ask',
      order: 6,
      tags: ['processes', 'orphans', 'startup'],
      enum: ['ask', 'never'],
      enumItemLabels: ['Ask on Startup', 'Never Scan'],
      markdownDescription:
        'Controls whether Mono Studio scans for leftover background processes from a previous session and prompts to clean them up.',
    },
  },
};
