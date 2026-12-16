// src/core/security/commandDocsService.ts
import rawDocs from './command_docs.json';
import { t } from '@/core/l10n';

export type CommandRiskLevel = 'safe' | 'moderate' | 'critical';

export interface CommandDocEntry {
  risk: CommandRiskLevel;
  summary: string;
  flags: Record<string, string>;
}

export interface LocalizedCommandDoc {
  command: string;
  risk: CommandRiskLevel;
  summary: string;
  matchedFlags: Array<{ flag: string; description: string }>;
  isDocumented: boolean;
}

const DOCS_MAP = rawDocs as Record<string, CommandDocEntry>;

/**
 * Looks up localized command & flag documentation from offline `command_docs.json`.
 * Uses MS Code `t()` so explanations adapt to the currently active workbench language.
 */
export function getLocalizedCommandDoc(
  baseCommand: string,
  tokens: string[] = [],
): LocalizedCommandDoc {
  const key = baseCommand.trim().toLowerCase();
  const entry = DOCS_MAP[key];
  if (!entry) {
    return {
      command: baseCommand || 'unknown',
      risk: 'moderate',
      summary: t('No built-in documentation found for "{0}".', baseCommand || 'command'),
      matchedFlags: [],
      isDocumented: false,
    };
  }

  const matchedFlags: Array<{ flag: string; description: string }> = [];
  const seenFlags = new Set<string>();

  for (const tok of tokens) {
    if (!tok) continue;
    // Exact token / flag / subcommand match (e.g. "-rf", "install", "777")
    if (entry.flags[tok] && !seenFlags.has(tok)) {
      seenFlags.add(tok);
      matchedFlags.push({ flag: tok, description: t(entry.flags[tok]!) });
      continue;
    }
    // Check `key=` prefix entries like `if=` / `of=`
    for (const [docFlag, desc] of Object.entries(entry.flags)) {
      if (docFlag.endsWith('=') && tok.startsWith(docFlag) && !seenFlags.has(docFlag)) {
        seenFlags.add(docFlag);
        matchedFlags.push({ flag: docFlag, description: t(desc) });
      }
    }
    // Split bundled short flags (e.g., `-rf` when only `-r` / `-f` exist)
    if (tok.startsWith('-') && !tok.startsWith('--') && tok.length > 2) {
      for (let i = 1; i < tok.length; i++) {
        const single = `-${tok[i]}`;
        if (entry.flags[single] && !seenFlags.has(single)) {
          seenFlags.add(single);
          matchedFlags.push({ flag: single, description: t(entry.flags[single]!) });
        }
      }
    }
  }

  return {
    command: key,
    risk: entry.risk,
    summary: t(entry.summary),
    matchedFlags,
    isDocumented: true,
  };
}

export function isKnownCommand(baseCommand: string): boolean {
  return Boolean(DOCS_MAP[baseCommand.trim().toLowerCase()]);
}
