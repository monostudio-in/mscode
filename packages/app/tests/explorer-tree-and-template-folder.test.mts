import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_EXPLORER_COPY_TREE_IGNORE,
  filterHiddenEntries,
  isHiddenEntryName,
  matchesTreeIgnorePattern,
  normalizeTreeIgnorePatterns,
} from '../src/features/explorer/services/explorerSyncHelpers.ts';
import {
  DEFAULT_MS_PROJECTS_PATH,
  resolveEffectiveTemplatesRoot,
  resolveProjectFolderPath,
} from '../src/features/templates/templateHelpers.ts';

describe('Explorer hidden files filtering', () => {
  it('identifies dot-prefixed entries without treating . or .. as hidden', () => {
    assert.equal(isHiddenEntryName('.git'), true);
    assert.equal(isHiddenEntryName('.env.local'), true);
    assert.equal(isHiddenEntryName('.vscode'), true);
    assert.equal(isHiddenEntryName('.'), false);
    assert.equal(isHiddenEntryName('..'), false);
    assert.equal(isHiddenEntryName('src'), false);
    assert.equal(isHiddenEntryName('index.ts'), false);
  });

  it('filters hidden entries when showHidden is false and keeps all when true', () => {
    const entries = [
      { name: '.git', isDirectory: true },
      { name: '.env', isDirectory: false },
      { name: 'src', isDirectory: true },
      { name: 'package.json', isDirectory: false },
    ];
    assert.deepEqual(
      filterHiddenEntries(entries, true).map((e) => e.name),
      ['.git', '.env', 'src', 'package.json'],
    );
    assert.deepEqual(
      filterHiddenEntries(entries, false).map((e) => e.name),
      ['src', 'package.json'],
    );
  });
});

describe('Explorer Copy Tree ignore patterns', () => {
  it('falls back to defaults only when setting is not an array and respects explicit empty array', () => {
    assert.deepEqual(normalizeTreeIgnorePatterns(undefined), [...DEFAULT_EXPLORER_COPY_TREE_IGNORE]);
    assert.deepEqual(normalizeTreeIgnorePatterns(null), [...DEFAULT_EXPLORER_COPY_TREE_IGNORE]);
    assert.deepEqual(normalizeTreeIgnorePatterns([]), []);
    assert.deepEqual(normalizeTreeIgnorePatterns(['  node_modules ', '', '*.log']), [
      'node_modules',
      '*.log',
    ]);
  });

  it('matches exact names, trailing slashes, basename globs, and relative paths', () => {
    const patterns = ['node_modules', '.git/', '*.log', 'temp-?', 'src/generated', 'assets/**/*.tmp'];

    assert.equal(matchesTreeIgnorePattern('node_modules', 'node_modules', patterns), true);
    assert.equal(matchesTreeIgnorePattern('NODE_MODULES', 'pkg/NODE_MODULES', patterns), true);
    assert.equal(matchesTreeIgnorePattern('.git', '.git', patterns), true);
    assert.equal(matchesTreeIgnorePattern('app.log', 'logs/app.log', patterns), true);
    assert.equal(matchesTreeIgnorePattern('app.logger', 'logs/app.logger', patterns), false);
    assert.equal(matchesTreeIgnorePattern('temp-1', 'temp-1', patterns), true);
    assert.equal(matchesTreeIgnorePattern('temp-12', 'temp-12', patterns), false);
    assert.equal(matchesTreeIgnorePattern('generated', 'src/generated', patterns), true);
    assert.equal(matchesTreeIgnorePattern('foo.ts', 'src/generated/foo.ts', patterns), true);
    assert.equal(matchesTreeIgnorePattern('generated', 'other/generated', patterns), false);
    assert.equal(matchesTreeIgnorePattern('a.tmp', 'assets/img/a.tmp', patterns), true);
    assert.equal(matchesTreeIgnorePattern('index.ts', 'src/index.ts', patterns), false);
    assert.equal(matchesTreeIgnorePattern('node_modules', 'node_modules', []), false);
  });
});

describe('Template default save folder resolution', () => {
  it('uses fallback when setting is empty and trims custom path when configured', () => {
    assert.deepEqual(resolveEffectiveTemplatesRoot('', '/data/projects/'), {
      root: '/data/projects',
      isCustom: false,
    });
    assert.deepEqual(resolveEffectiveTemplatesRoot('   ', ''), {
      root: DEFAULT_MS_PROJECTS_PATH,
      isCustom: false,
    });
    assert.deepEqual(resolveEffectiveTemplatesRoot('/storage/emulated/0/Dev///', '/data/projects'), {
      root: '/storage/emulated/0/Dev',
      isCustom: true,
    });
  });

  it('displays actual path when rawDisplayPath is true', () => {
    const def = resolveProjectFolderPath('/data/projects', null, 'web', 'demo');
    assert.equal(def.displayPath, 'MS Projects/web/demo');
    assert.equal(def.fullPath, '/data/projects/web/demo');

    const custom = resolveProjectFolderPath('/storage/emulated/0/Dev', null, 'web', 'demo', {
      rawDisplayPath: true,
    });
    assert.equal(custom.displayPath, '/storage/emulated/0/Dev/web/demo');
    assert.equal(custom.fullPath, '/storage/emulated/0/Dev/web/demo');
  });
});
