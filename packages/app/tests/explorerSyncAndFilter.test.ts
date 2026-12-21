import { describe, expect, it } from 'bun:test';
import {
  buildIgnoreDirSet,
  collectAncestorsUpToRoot,
  computeDirSignature,
  diffDirEntries,
  matchNameIndex,
  shouldIgnoreDirName,
  type DirEntryLike,
  type NameIndexEntry,
} from '../src/features/explorer/services/explorerSyncHelpers';

describe('explorerSyncHelpers', () => {
  it('computes order-independent signatures and detects metadata/type changes', () => {
    const a: DirEntryLike[] = [
      { name: 'alpha.ts', path: '/proj/alpha.ts', isDirectory: false, size: 100, mtime: 1000 },
      { name: 'src', path: '/proj/src', isDirectory: true, size: 0, mtime: 2000 },
    ];
    const reordered: DirEntryLike[] = [a[1]!, a[0]!];
    const changedSize: DirEntryLike[] = [
      { ...a[0]!, size: 101 },
      a[1]!,
    ];
    const changedMtime: DirEntryLike[] = [
      { ...a[0]!, mtime: 1001 },
      a[1]!,
    ];
    const swappedType: DirEntryLike[] = [
      { ...a[0]!, isDirectory: true },
      a[1]!,
    ];

    expect(computeDirSignature(a)).toBe(computeDirSignature(reordered));
    expect(computeDirSignature(a)).not.toBe(computeDirSignature(changedSize));
    expect(computeDirSignature(a)).not.toBe(computeDirSignature(changedMtime));
    expect(computeDirSignature(a)).not.toBe(computeDirSignature(swappedType));
  });

  it('uses fast count + max(mtime) signature when directory exceeds 5000 entries', () => {
    const huge: DirEntryLike[] = Array.from({ length: 5005 }, (_, i) => ({
      name: `f${i}.txt`,
      path: `/huge/f${i}.txt`,
      isDirectory: false,
      size: 1,
      mtime: i === 2500 ? 99999 : i,
    }));
    const sig = computeDirSignature(huge);
    expect(sig).toBe('fast:5005:99999');

    huge[2500] = { ...huge[2500]!, mtime: 123456 };
    expect(computeDirSignature(huge)).toBe('fast:5005:123456');
  });

  it('diffs added, removed, modified, and dir->file swapped entries accurately', () => {
    const prev: DirEntryLike[] = [
      { name: 'keep.ts', path: '/p/keep.ts', isDirectory: false, size: 10, mtime: 1 },
      { name: 'oldDir', path: '/p/oldDir', isDirectory: true, size: 0, mtime: 1 },
      { name: 'swap', path: '/p/swap', isDirectory: true, size: 0, mtime: 1 },
    ];
    const unchanged = diffDirEntries(prev, [...prev]);
    expect(unchanged.changed).toBe(false);
    expect(unchanged.removedDirPaths).toEqual([]);

    const next: DirEntryLike[] = [
      { name: 'keep.ts', path: '/p/keep.ts', isDirectory: false, size: 22, mtime: 5 },
      { name: 'added.ts', path: '/p/added.ts', isDirectory: false, size: 3, mtime: 5 },
      { name: 'swap', path: '/p/swap', isDirectory: false, size: 4, mtime: 5 },
    ];
    const diff = diffDirEntries(prev, next);
    expect(diff.changed).toBe(true);
    expect(diff.added.map((e) => e.name)).toEqual(['added.ts']);
    expect(diff.removed.map((e) => e.name)).toEqual(['oldDir']);
    expect(diff.modified.map((e) => e.name).sort()).toEqual(['keep.ts', 'swap']);
    expect(diff.removedDirPaths.sort()).toEqual(['/p/oldDir', '/p/swap']);
  });

  it('matches default and custom ignore directory names case-insensitively', () => {
    const defaults = buildIgnoreDirSet();
    expect(shouldIgnoreDirName('node_modules', defaults)).toBe(true);
    expect(shouldIgnoreDirName('.GIT', defaults)).toBe(true);
    expect(shouldIgnoreDirName('src', defaults)).toBe(false);

    const custom = buildIgnoreDirSet(['vendor', 'tmp_out']);
    expect(shouldIgnoreDirName('vendor', custom)).toBe(true);
    expect(shouldIgnoreDirName('node_modules', custom)).toBe(false);
  });

  it('finds deeply nested collapsed entries and builds virtual ancestor chains without root bleed', () => {
    const rootA: NameIndexEntry[] = [
      {
        path: '/wsA/src/features/deep/Modal.tsx',
        nameLower: 'modal.tsx',
        pathLower: '/wsa/src/features/deep/modal.tsx',
        isDirectory: false,
      },
      {
        path: '/wsA/docs/modal-guide.md',
        nameLower: 'modal-guide.md',
        pathLower: '/wsa/docs/modal-guide.md',
        isDirectory: false,
      },
    ];

    const res = matchNameIndex(rootA, 'modal', '/wsA', 10);
    expect(res.matchCount).toBe(2);
    expect(res.truncated).toBe(false);
    expect(res.matchedPaths.has('/wsA/src/features/deep/Modal.tsx')).toBe(true);
    expect(res.ancestorDirs.has('/wsA/src/features/deep')).toBe(true);
    expect(res.ancestorDirs.has('/wsA/src/features')).toBe(true);
    expect(res.ancestorDirs.has('/wsA/src')).toBe(true);
    expect(res.ancestorDirs.has('/wsA/docs')).toBe(true);
    expect(res.ancestorDirs.has('/wsA')).toBe(true);
    expect(res.ancestorDirs.has('/wsB')).toBe(false);

    const capped = matchNameIndex(rootA, 'modal', '/wsA', 1);
    expect(capped.truncated).toBe(true);
    expect(capped.matchedPaths.size).toBe(1);
    expect(capped.matchCount).toBe(2);

    expect(collectAncestorsUpToRoot('/wsA/a/b/c.ts', '/wsA')).toEqual([
      '/wsA/a/b',
      '/wsA/a',
      '/wsA',
    ]);
  });
});
