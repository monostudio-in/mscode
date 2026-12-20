// Append-only JSONL-compatible session store with tree parentIds, search, rename, delete, export & compaction.

import type { NeutralMessage, SessionRecord } from '../types';
import { estimateTokens } from '../providers/catalog';

const STORAGE_KEY = 'ms-mono-ai-sessions-v1';

export function serializeSessionJsonl(session: SessionRecord): string {
  const header = JSON.stringify({
    type: 'session',
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    workspaceKey: session.workspaceKey,
    mode: session.mode,
    usage: session.usage,
  });
  const lines = session.messages.map((m) => JSON.stringify({ type: 'message', ...m }));
  return [header, ...lines].join('\n');
}

export function exportSessionMarkdown(session: SessionRecord): string {
  const parts: string[] = [`# ${session.title}\n`];
  for (const m of session.messages) {
    if (m.role === 'user') {
      const txt = m.parts.filter((p) => p.type === 'text').map((p) => (p as any).text).join('\n');
      parts.push(`## User\n\n${txt}\n`);
    } else if (m.role === 'assistant') {
      const txt = m.parts.filter((p) => p.type === 'text').map((p) => (p as any).text).join('\n');
      if (txt) parts.push(`## Mono AI\n\n${txt}\n`);
    }
  }
  return parts.join('\n');
}

export function loadSessionsFromStorage(): SessionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSessionsToStorage(sessions: SessionRecord[], maxSessions = 50): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const trimmed = [...sessions]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, maxSessions);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function createEmptySession(workspaceKey = 'global', mode: SessionRecord['mode'] = 'agent'): SessionRecord {
  const now = Date.now();
  return {
    id: `sess_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    workspaceKey,
    mode,
    messages: [],
    plan: null,
    todos: [],
    usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, estimatedCostUsd: 0 },
  };
}

/**
 * Deterministic lightweight compaction preserving recent turns & pinned goal/files/constraints
 * when no fast LLM summary call is used (or as immediate fallback).
 */
export function compactMessages(
  messages: NeutralMessage[],
  keepRecentCount = 6,
): { messages: NeutralMessage[]; compactedCount: number; summary: string } {
  if (messages.length <= keepRecentCount + 2) {
    return { messages, compactedCount: 0, summary: '' };
  }
  const cutoff = messages.length - keepRecentCount;
  const older = messages.slice(0, cutoff);
  const recent = messages.slice(cutoff);

  const userGoals = older
    .filter((m) => m.role === 'user')
    .map((m) => m.parts.filter((p) => p.type === 'text').map((p) => (p as any).text).join(' ').slice(0, 120))
    .slice(0, 5);
  const filesTouched = new Set<string>();
  for (const m of older) {
    for (const p of m.parts) {
      if (p.type === 'toolCall' && typeof p.args?.path === 'string') {
        filesTouched.add(p.args.path);
      }
    }
  }

  const summary = [
    `[Compacted summary of ${older.length} earlier messages]`,
    userGoals.length > 0 ? `Goals: ${userGoals.join(' | ')}` : '',
    filesTouched.size > 0 ? `Files touched: ${Array.from(filesTouched).slice(0, 12).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const summaryMsg: NeutralMessage = {
    id: `compact_${Date.now().toString(36)}`,
    role: 'user',
    parts: [{ type: 'text', text: summary }],
    meta: { ts: Date.now() },
  };

  return {
    messages: [summaryMsg, ...recent],
    compactedCount: older.length,
    summary,
  };
}

export function estimateSessionTokens(messages: NeutralMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += estimateTokens(JSON.stringify(m.parts));
  }
  return total;
}
