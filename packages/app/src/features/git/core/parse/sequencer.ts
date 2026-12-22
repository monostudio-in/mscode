// src/features/git/core/parse/sequencer.ts
// Pure parser for git sequencer markers (`rebase-merge`, `rebase-apply`, `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`).

import type { GitSequencerKind, GitSequencerState } from '../../types';

export interface SequencerProbeInput {
  hasMergeHead: boolean;
  hasRebaseMerge: boolean;
  hasRebaseApply: boolean;
  hasCherryPickHead: boolean;
  hasRevertHead: boolean;
  headName?: string;
  onto?: string;
  step?: string;
  total?: string;
  conflicts?: number;
}

function cleanRefName(raw?: string): string | undefined {
  const val = (raw ?? '').trim();
  if (!val) return undefined;
  return val.replace(/^refs\/heads\//, '');
}

function parsePositiveInt(raw?: string): number | undefined {
  const n = parseInt((raw ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function parseSequencerState(probe: SequencerProbeInput): GitSequencerState {
  let kind: GitSequencerKind = null;
  if (probe.hasRebaseMerge || probe.hasRebaseApply) {
    kind = 'rebase';
  } else if (probe.hasMergeHead) {
    kind = 'merge';
  } else if (probe.hasCherryPickHead) {
    kind = 'cherry-pick';
  } else if (probe.hasRevertHead) {
    kind = 'revert';
  }

  if (!kind) {
    return { kind: null, conflicts: probe.conflicts ?? 0 };
  }

  const ontoRaw = (probe.onto ?? '').trim();
  const onto = ontoRaw && /^[0-9a-f]{40}$/i.test(ontoRaw) ? ontoRaw.slice(0, 7) : cleanRefName(ontoRaw);

  return {
    kind,
    headName: cleanRefName(probe.headName),
    onto,
    step: parsePositiveInt(probe.step),
    total: parsePositiveInt(probe.total),
    conflicts: probe.conflicts ?? 0,
  };
}

/** Parses tagged lines returned by our shell sequencer probe script. */
export function parseSequencerProbeOutput(output: string, conflicts = 0): GitSequencerState {
  const map = new Map<string, string>();
  for (const line of (output || '').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    map.set(key, val);
  }
  return parseSequencerState({
    hasMergeHead: map.get('MERGE') === '1',
    hasRebaseMerge: map.get('REBASE_MERGE') === '1',
    hasRebaseApply: map.get('REBASE_APPLY') === '1',
    hasCherryPickHead: map.get('CHERRY_PICK') === '1',
    hasRevertHead: map.get('REVERT') === '1',
    headName: map.get('HEAD_NAME'),
    onto: map.get('ONTO'),
    step: map.get('STEP'),
    total: map.get('TOTAL'),
    conflicts,
  });
}

export function createIdleSequencerState(): GitSequencerState {
  return { kind: null, conflicts: 0 };
}
