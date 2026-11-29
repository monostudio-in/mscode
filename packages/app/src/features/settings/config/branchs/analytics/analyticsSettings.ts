// src/features/settings/config/branchs/analytics/analyticsSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const analyticsSection: IConfigurationSection = {
  id: 'analytics',
  title: 'Project Analytics',
  order: 65,
  properties: {
    'analytics.enabled': {
      title: 'Enable Local Project Analytics',
      subCategory: 'General',
      type: 'boolean',
      defaultValue: false,
      order: 1,
      tags: ['analytics', 'indexeddb', 'metrics', 'privacy', 'reports'],
      markdownDescription:
        'Master switch for per-project IndexedDB analytics (OFF by default). When enabled, MS Code records local coding activity, project metrics, diagnostics trends, Git velocity, and sanitized terminal usage per project for future visual graphs and extensions. Data never leaves your device.',
    },

    'analytics.signals.codingActivity': {
      title: 'Track Coding Activity (Time, Edits & Saves)',
      subCategory: 'Signals',
      type: 'boolean',
      defaultValue: true,
      order: 10,
      tags: ['analytics', 'coding', 'activity', 'time'],
      markdownDescription:
        'Tracks active editing time, edit counts, save counts, hourly distribution, and per-language activity for each project (requires `#analytics.enabled#`).',
    },

    'analytics.signals.projectMetrics': {
      title: 'Track Project Structure, LOC & Language Breakdown',
      subCategory: 'Signals',
      type: 'boolean',
      defaultValue: true,
      order: 11,
      tags: ['analytics', 'loc', 'languages', 'metrics'],
      markdownDescription:
        'Periodically snapshots project file count, directory count, lines of code (LOC), and language breakdown per project (requires `#analytics.enabled#`).',
    },

    'analytics.signals.diagnostics': {
      title: 'Track Diagnostics History (Errors & Warnings)',
      subCategory: 'Signals',
      type: 'boolean',
      defaultValue: true,
      order: 12,
      tags: ['analytics', 'diagnostics', 'errors', 'warnings'],
      markdownDescription:
        'Logs error, warning, and info marker counts over time to visualize code health trends (requires `#analytics.enabled#`).',
    },

    'analytics.signals.git': {
      title: 'Track Git Commit Activity',
      subCategory: 'Signals',
      type: 'boolean',
      defaultValue: true,
      order: 13,
      tags: ['analytics', 'git', 'commits'],
      markdownDescription:
        'Tracks commit hash, timestamp, branch, files changed, and added/deleted line counts per project. Commit messages and author emails are excluded unless opted in below (requires `#analytics.enabled#`).',
    },

    'analytics.signals.terminal': {
      title: 'Track Terminal Command Activity',
      subCategory: 'Signals',
      type: 'boolean',
      defaultValue: true,
      order: 14,
      tags: ['analytics', 'terminal', 'commands'],
      markdownDescription:
        'Tracks which command binaries (e.g. `npm`, `git`, `python`) are run and how often, without storing arguments, passwords, tokens, or command output by default (requires `#analytics.enabled#`).',
    },

    'analytics.git.includeCommitDetails': {
      title: 'Git: Store Commit Message & Author Email (Opt-in)',
      subCategory: 'Privacy',
      type: 'boolean',
      defaultValue: false,
      order: 20,
      tags: ['analytics', 'git', 'privacy'],
      markdownDescription:
        'Optional opt-in: also include commit message text and author email in local Git commit analytics records. Keep OFF for minimal metadata only.',
    },

    'analytics.terminal.includeCommandText': {
      title: 'Terminal: Store Full Command Text (Opt-in)',
      subCategory: 'Privacy',
      type: 'boolean',
      defaultValue: false,
      order: 21,
      tags: ['analytics', 'terminal', 'privacy'],
      markdownDescription:
        'Optional opt-in: store the full entered terminal command line instead of only the sanitized binary/subcommand name. **Caution:** command lines may contain tokens, passwords, or API keys — keep OFF unless explicitly needed.',
    },

    'analytics.storageManagement': {
      title: 'Analytics Storage & Data Cleanup',
      subCategory: 'Storage',
      type: 'button',
      defaultValue: '',
      order: 30,
      tags: ['analytics', 'storage', 'indexeddb', 'clear', 'size'],
      markdownDescription:
        'Inspect local IndexedDB storage used by project analytics (total and signal-wise) and clear records from the last 1/7/30 days, the current project, or all projects.',
    },
  },
};
