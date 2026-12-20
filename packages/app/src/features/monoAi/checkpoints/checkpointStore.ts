// Lazy copy-on-first-write per-turn checkpoints for Mono AI.
// Supports per-file Keep/Undo, inline diff stats (+N -M), and Restore-to-this-point.

import type { FileDiffSnapshot, TurnCheckpoint } from '../types';

export interface DiffLine {
  kind: 'context' | 'add' | 'remove';
  text: string;
}

export function computeSimpleDiff(before: string, after: string): {
  lines: DiffLine[];
  added: number;
  removed: number;
} {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'context', text: a[i]! });
      i++;
      j++;
    } else {
      // Find short lookahead resync
      let foundInB = -1;
      let foundInA = -1;
      for (let k = 1; k <= 6; k++) {
        if (foundInB < 0 && j + k < b.length && a[i] === b[j + k]) foundInB = j + k;
        if (foundInA < 0 && i + k < a.length && a[i + k] === b[j]) foundInA = i + k;
      }
      if (foundInB >= 0 && (foundInA < 0 || foundInB - j <= foundInA - i)) {
        while (j < foundInB) {
          lines.push({ kind: 'add', text: b[j]! });
          added++;
          j++;
        }
      } else if (foundInA >= 0) {
        while (i < foundInA) {
          lines.push({ kind: 'remove', text: a[i]! });
          removed++;
          i++;
        }
      } else {
        lines.push({ kind: 'remove', text: a[i]! });
        lines.push({ kind: 'add', text: b[j]! });
        removed++;
        added++;
        i++;
        j++;
      }
    }
  }
  while (i < a.length) {
    lines.push({ kind: 'remove', text: a[i]! });
    removed++;
    i++;
  }
  while (j < b.length) {
    lines.push({ kind: 'add', text: b[j]! });
    added++;
    j++;
  }

  return { lines, added, removed };
}

export class CheckpointManager {
  private byId = new Map<string, TurnCheckpoint>();

  createTurn(sessionId: string, userMessageId: string): TurnCheckpoint {
    const id = `cp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cp: TurnCheckpoint = {
      id,
      sessionId,
      userMessageId,
      createdAt: Date.now(),
      files: {},
    };
    this.byId.set(id, cp);
    return cp;
  }

  get(id: string): TurnCheckpoint | undefined {
    return this.byId.get(id);
  }

  listForSession(sessionId: string): TurnCheckpoint[] {
    return Array.from(this.byId.values())
      .filter((cp) => cp.sessionId === sessionId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Copy-on-first-write: only records the original file contents once per turn. */
  recordBeforeWrite(checkpointId: string, filePath: string, existed: boolean, content: string): void {
    const cp = this.byId.get(checkpointId);
    if (!cp || cp.files[filePath]) return;
    cp.files[filePath] = {
      filePath,
      existed,
      before: content,
      added: 0,
      removed: 0,
    };
  }

  recordAfterWrite(checkpointId: string, filePath: string, afterContent: string): FileDiffSnapshot | null {
    const cp = this.byId.get(checkpointId);
    const snap = cp?.files[filePath];
    if (!snap) return null;
    const diff = computeSimpleDiff(snap.before, afterContent);
    snap.after = afterContent;
    snap.added = diff.added;
    snap.removed = diff.removed;
    snap.undone = false;
    snap.kept = false;
    return { ...snap };
  }

  markKept(checkpointId: string, filePath: string): void {
    const snap = this.byId.get(checkpointId)?.files[filePath];
    if (snap) {
      snap.kept = true;
      snap.undone = false;
    }
  }

  async undoFile(
    checkpointId: string,
    filePath: string,
    fsAdapter: { writeFile: (p: string, content: string) => Promise<void>; deleteFile?: (p: string) => Promise<void> },
  ): Promise<boolean> {
    const snap = this.byId.get(checkpointId)?.files[filePath];
    if (!snap) return false;
    if (snap.existed) {
      await fsAdapter.writeFile(filePath, snap.before);
    } else if (fsAdapter.deleteFile) {
      await fsAdapter.deleteFile(filePath);
    } else {
      await fsAdapter.writeFile(filePath, '');
    }
    snap.undone = true;
    snap.kept = false;
    return true;
  }

  async restoreTurn(
    checkpointId: string,
    fsAdapter: { writeFile: (p: string, content: string) => Promise<void>; deleteFile?: (p: string) => Promise<void> },
  ): Promise<string[]> {
    const cp = this.byId.get(checkpointId);
    if (!cp) return [];
    const restored: string[] = [];
    for (const filePath of Object.keys(cp.files)) {
      const ok = await this.undoFile(checkpointId, filePath, fsAdapter);
      if (ok) restored.push(filePath);
    }
    return restored;
  }

  clear(): void {
    this.byId.clear();
  }
}

export const defaultCheckpointManager = new CheckpointManager();
