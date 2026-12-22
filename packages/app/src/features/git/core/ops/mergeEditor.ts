// src/features/git/core/ops/mergeEditor.ts
// P3: 3-way Merge Editor data loader & pure conflict-block parser/applier.

import { getSafeCwd, shellQuote, validateRepoPath } from '../exec/env';
import { git } from '../exec/gitCommand';
import { runShellOutput } from '../exec/shell';

export interface ConflictBlock {
  id: number;
  startLine: number;
  endLine: number;
  oursLabel: string;
  theirsLabel: string;
  base: string;
  ours: string;
  theirs: string;
}

export type ConflictChoice = 'ours' | 'theirs' | 'both' | 'both-reversed' | 'ignore';

export interface MergeStageContents {
  base: string;
  ours: string;
  theirs: string;
  working: string;
}

export function parseConflictBlocks(text: string): ConflictBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: ConflictBlock[] = [];
  let i = 0;
  let id = 1;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('<<<<<<<')) {
      const startLine = i;
      const oursLabel = line.slice(7).trim() || 'HEAD';
      i += 1;
      const oursLines: string[] = [];
      const baseLines: string[] = [];
      const theirsLines: string[] = [];
      let section: 'ours' | 'base' | 'theirs' = 'ours';
      let theirsLabel = 'Incoming';
      while (i < lines.length) {
        const cur = lines[i]!;
        if (cur.startsWith('|||||||')) {
          section = 'base';
          i += 1;
          continue;
        }
        if (cur.startsWith('=======')) {
          section = 'theirs';
          i += 1;
          continue;
        }
        if (cur.startsWith('>>>>>>>')) {
          theirsLabel = cur.slice(7).trim() || 'Incoming';
          blocks.push({
            id: id++,
            startLine,
            endLine: i,
            oursLabel,
            theirsLabel,
            base: baseLines.join('\n'),
            ours: oursLines.join('\n'),
            theirs: theirsLines.join('\n'),
          });
          break;
        }
        if (section === 'ours') oursLines.push(cur);
        else if (section === 'base') baseLines.push(cur);
        else theirsLines.push(cur);
        i += 1;
      }
    }
    i += 1;
  }
  return blocks;
}

export function resolveConflictBlockText(block: ConflictBlock, choice: ConflictChoice): string {
  switch (choice) {
    case 'ours':
      return block.ours;
    case 'theirs':
      return block.theirs;
    case 'both':
      return [block.ours, block.theirs].filter(Boolean).join('\n');
    case 'both-reversed':
      return [block.theirs, block.ours].filter(Boolean).join('\n');
    case 'ignore':
      return '';
  }
}

export function applyMergeBlockChoice(
  text: string,
  blockId: number,
  choice: ConflictChoice,
): string {
  const blocks = parseConflictBlocks(text);
  const target = blocks.find((b) => b.id === blockId);
  if (!target) return text;
  const lines = text.split(/\r?\n/);
  const replacement = resolveConflictBlockText(target, choice);
  const replacementLines = replacement ? replacement.split('\n') : [];
  lines.splice(target.startLine, target.endLine - target.startLine + 1, ...replacementLines);
  return lines.join('\n');
}

export async function getConflictStages(cwd: string, filePath: string): Promise<MergeStageContents> {
  const rel = validateRepoPath(cwd, filePath);
  const readStage = async (stage: 1 | 2 | 3) => {
    const res = await git(['show', `:${stage}:${rel}`], { cwd, readonly: true, allowNonZero: true });
    return res.exitCode === 0 ? res.stdout : '';
  };
  const safeCwd = getSafeCwd(cwd);
  const abs = `${safeCwd}/${rel}`;
  const [base, ours, theirs, workingRes] = await Promise.all([
    readStage(1),
    readStage(2),
    readStage(3),
    runShellOutput(`if [ -f ${shellQuote(abs)} ]; then cat ${shellQuote(abs)}; fi`, safeCwd),
  ]);
  return { base, ours, theirs, working: workingRes.output };
}
