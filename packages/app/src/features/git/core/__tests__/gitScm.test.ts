// Characterization & unit tests for Git SCM M0-M2 + P0 modules.
// Runs against real `git` in an isolated temporary directory.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { shellQuote, validateGitRef, validateRepoPath, redactSecrets } from '../exec/env.ts';
import { classifyGitError, isPushRejectedCode } from '../exec/errors.ts';
import { enqueueGitOperation } from '../exec/queue.ts';
import { parsePorcelainV2Z, getConflictKindLabel } from '../parse/porcelainV2.ts';
import { parseSequencerProbeOutput, parseSequencerState } from '../parse/sequencer.ts';
import { parseBlameLinePorcelain } from '../parse/blame.ts';
import { parseBranchListVerbose } from '../parse/branches.ts';
import { parseStashList } from '../parse/stash.ts';
import {
  parseWorktreeListPorcelain,
  parseSubmoduleStatus,
  parseReflogOutput,
} from '../parse/p3Parsers.ts';
import { parseRemoteRepoUrl, getCommitRemoteUrl } from '../hosting/hostingProvider.ts';

function gitExec(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_EDITOR: 'true',
      GIT_SEQUENCE_EDITOR: 'true',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe('exec/env validation & redaction', () => {
  test('shellQuote safely escapes single quotes and metacharacters', () => {
    assert.equal(shellQuote("it's $(rm -rf /)"), `'it'\\''s $(rm -rf /)'`);
    assert.equal(shellQuote('plain-arg'), `'plain-arg'`);
  });

  test('validateGitRef rejects option injection and invalid refs', () => {
    assert.equal(validateGitRef('main'), 'main');
    assert.equal(validateGitRef('feat/login-1'), 'feat/login-1');
    assert.throws(() => validateGitRef('--upload-pack=evil'));
    assert.throws(() => validateGitRef('a..b'));
    assert.throws(() => validateGitRef('HEAD@{0}'));
    assert.throws(() => validateGitRef('branch.lock'));
    assert.throws(() => validateGitRef(''));
  });

  test('validateRepoPath blocks traversal outside repo root', () => {
    assert.equal(validateRepoPath('/repo', '/repo/src/index.ts'), 'src/index.ts');
    assert.equal(validateRepoPath('/repo', 'src/a/b.ts'), 'src/a/b.ts');
    assert.throws(() => validateRepoPath('/repo', '../etc/passwd'));
    assert.throws(() => validateRepoPath('/repo', 'src/../../outside.txt'));
    assert.throws(() => validateRepoPath('/repo', 'bad\0path'));
  });

  test('redactSecrets strips tokens and credentials', () => {
    const raw = 'Authorization: Basic abc123== ghp_1234567890abcdef https://user:secretpass@github.com/org/repo.git';
    const out = redactSecrets(raw);
    assert.ok(!out.includes('abc123=='));
    assert.ok(!out.includes('ghp_1234567890abcdef'));
    assert.ok(!out.includes('secretpass'));
    assert.ok(out.includes('[REDACTED]'));
  });
});

describe('exec/errors classifier', () => {
  test('classifies push rejected variants accurately', () => {
    assert.equal(classifyGitError('! [rejected] main -> main (non-fast-forward)'), 'PushRejectedNonFastForward');
    assert.equal(classifyGitError('! [rejected] main -> main (fetch first)'), 'PushRejectedFetchFirst');
    assert.equal(isPushRejectedCode('PushRejectedNonFastForward'), true);
    assert.equal(isPushRejectedCode('PushRejectedFetchFirst'), true);
    assert.equal(isPushRejectedCode('Auth'), false);
  });

  test('classifies index lock, dubious ownership, conflict, auth, timeout, abort', () => {
    assert.equal(classifyGitError("fatal: Unable to create '/repo/.git/index.lock': File exists."), 'IndexLock');
    assert.equal(classifyGitError('fatal: detected dubious ownership in repository'), 'DubiousOwnership');
    assert.equal(classifyGitError('CONFLICT (content): Merge conflict in app.ts'), 'Conflict');
    assert.equal(classifyGitError('fatal: Authentication failed for https://github.com/a/b'), 'Auth');
    assert.equal(classifyGitError('fatal: command timed out after 120s'), 'Timeout');
    assert.equal(classifyGitError('Git operation stopped by user.'), 'Aborted');
  });
});

describe('exec/queue concurrency guarantees', () => {
  test('serializes writes FIFO per repo and bounds parallel reads to 4', async () => {
    const writeOrder: number[] = [];
    const writes = [1, 2, 3].map((id) =>
      enqueueGitOperation('/tmp/r1', { readonly: false }, async () => {
        writeOrder.push(id);
        await new Promise((r) => setTimeout(r, 15 - id * 3));
        writeOrder.push(id * 10);
      }),
    );
    await Promise.all(writes);
    assert.deepEqual(writeOrder, [1, 10, 2, 20, 3, 30]);

    let currentReads = 0;
    let maxConcurrentReads = 0;
    const reads = Array.from({ length: 8 }, () =>
      enqueueGitOperation('/tmp/r1', { readonly: true }, async () => {
        currentReads += 1;
        maxConcurrentReads = Math.max(maxConcurrentReads, currentReads);
        await new Promise((r) => setTimeout(r, 15));
        currentReads -= 1;
      }),
    );
    await Promise.all(reads);
    assert.ok(maxConcurrentReads <= 4, `expected <= 4, got ${maxConcurrentReads}`);
    assert.ok(maxConcurrentReads >= 2, `expected parallel reads >= 2, got ${maxConcurrentReads}`);
  });
});

describe('parse/sequencer', () => {
  test('parses rebase probe output and cleans refs/heads/ prefix', () => {
    const state = parseSequencerProbeOutput(
      [
        'MERGE=0',
        'REBASE_MERGE=1',
        'REBASE_APPLY=0',
        'CHERRY_PICK=0',
        'REVERT=0',
        'HEAD_NAME=refs/heads/feat/login',
        'ONTO=0123456789abcdef0123456789abcdef01234567',
        'STEP=2',
        'TOTAL=5',
      ].join('\n'),
      1,
    );
    assert.deepEqual(state, {
      kind: 'rebase',
      headName: 'feat/login',
      onto: '0123456',
      step: 2,
      total: 5,
      conflicts: 1,
    });
  });

  test('prioritizes merge/cherry-pick/revert correctly', () => {
    assert.equal(parseSequencerState({ hasMergeHead: true, hasRebaseMerge: false, hasRebaseApply: false, hasCherryPickHead: false, hasRevertHead: false }).kind, 'merge');
    assert.equal(parseSequencerState({ hasMergeHead: false, hasRebaseMerge: false, hasRebaseApply: false, hasCherryPickHead: true, hasRevertHead: false }).kind, 'cherry-pick');
    assert.equal(parseSequencerState({ hasMergeHead: false, hasRebaseMerge: false, hasRebaseApply: false, hasCherryPickHead: false, hasRevertHead: true }).kind, 'revert');
    assert.equal(parseSequencerState({ hasMergeHead: false, hasRebaseMerge: false, hasRebaseApply: false, hasCherryPickHead: false, hasRevertHead: false }).kind, null);
  });
});

describe('Real git characterization suite', () => {
  test('porcelainV2, merge conflict, backup ref hard reset + undo, rebase, blame, branches, stash', () => {
    const dir = makeTempDir('mscode-git-test-');
    try {
      gitExec(dir, ['init', '-b', 'main']);
      writeFileSync(join(dir, 'file.txt'), 'line1\nline2\n');
      gitExec(dir, ['add', 'file.txt']);
      gitExec(dir, ['commit', '-m', 'init']);

      // Stash characterization
      writeFileSync(join(dir, 'file.txt'), 'line1\nline2\nstashed\n');
      gitExec(dir, ['stash', 'push', '-m', 'wip']);
      const stashOut = gitExec(dir, ['stash', 'list']);
      const stashes = parseStashList(stashOut);
      assert.equal(stashes.length, 1);
      assert.ok(stashes[0]?.description.includes('wip'));

      // Blame characterization
      const blameRaw = gitExec(dir, ['blame', '--line-porcelain', 'file.txt']);
      const blameMap = parseBlameLinePorcelain(blameRaw);
      assert.equal(blameMap.get(1)?.author, 'Test');
      assert.equal(blameMap.get(1)?.summary, 'init');

      // Branch list characterization
      const brRaw = gitExec(dir, ['-c', 'color.ui=never', '-c', 'color.branch=never', 'branch', '-vv', '--all']);
      const branches = parseBranchListVerbose(brRaw);
      assert.equal(branches.find((b) => b.name === 'main')?.isCurrent, true);

      // Backup ref + hard reset + undo characterization
      const origHead = gitExec(dir, ['rev-parse', 'HEAD']).trim();
      writeFileSync(join(dir, 'file.txt'), 'line1\nline2\ncommit2\n');
      gitExec(dir, ['commit', '-am', 'second']);
      const secondHead = gitExec(dir, ['rev-parse', 'HEAD']).trim();
      assert.notEqual(origHead, secondHead);

      const backupRef = 'refs/mscode/backup/test1';
      gitExec(dir, ['update-ref', backupRef, 'HEAD']);
      gitExec(dir, ['reset', '--hard', origHead]);
      assert.equal(gitExec(dir, ['rev-parse', 'HEAD']).trim(), origHead);

      // Undo reset via backup ref
      gitExec(dir, ['reset', '--hard', backupRef]);
      assert.equal(gitExec(dir, ['rev-parse', 'HEAD']).trim(), secondHead);

      // Merge conflict characterization (porcelain v2 u UU -> mergeChanges)
      gitExec(dir, ['checkout', '-b', 'feat']);
      writeFileSync(join(dir, 'conflict.txt'), 'from-feat\n');
      gitExec(dir, ['add', 'conflict.txt']);
      gitExec(dir, ['commit', '-m', 'feat change']);

      gitExec(dir, ['checkout', 'main']);
      writeFileSync(join(dir, 'conflict.txt'), 'from-main\n');
      gitExec(dir, ['add', 'conflict.txt']);
      gitExec(dir, ['commit', '-m', 'main change']);

      assert.throws(() => gitExec(dir, ['merge', 'feat']));
      assert.ok(existsSync(join(dir, '.git', 'MERGE_HEAD')));
      const statusRaw = gitExec(dir, ['-c', 'core.quotePath=false', 'status', '--porcelain=v2', '--branch', '-uall', '-z']);
      const parsed = parsePorcelainV2Z(dir, statusRaw);
      assert.equal(parsed.hasConflicts, true);
      assert.equal(parsed.mergeChanges.length, 1);
      assert.equal(parsed.mergeChanges[0]?.conflictKind, 'AA');
      assert.equal(getConflictKindLabel('AA'), 'both added');

      // Abort merge cleanly
      gitExec(dir, ['merge', '--abort']);
      assert.ok(!existsSync(join(dir, '.git', 'MERGE_HEAD')));

      // Rebase conflict characterization
      gitExec(dir, ['checkout', 'feat']);
      assert.throws(() => gitExec(dir, ['rebase', 'main']));
      assert.ok(existsSync(join(dir, '.git', 'rebase-merge')));
      const headName = readFileSync(join(dir, '.git', 'rebase-merge', 'head-name'), 'utf8').trim();
      assert.equal(headName, 'refs/heads/feat');
      gitExec(dir, ['rebase', '--abort']);
      assert.ok(!existsSync(join(dir, '.git', 'rebase-merge')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('push rejected non-fast-forward & force-with-lease behavior against bare remote', () => {
    const base = makeTempDir('mscode-git-remote-');
    try {
      const bare = join(base, 'origin.git');
      const r1 = join(base, 'r1');
      const r2 = join(base, 'r2');

      gitExec(base, ['init', '--bare', '-b', 'main', bare]);
      gitExec(base, ['clone', bare, r1]);
      writeFileSync(join(r1, 'a.txt'), 'v1\n');
      gitExec(r1, ['add', 'a.txt']);
      gitExec(r1, ['commit', '-m', 'c1']);
      gitExec(r1, ['push', '-u', 'origin', 'main']);

      gitExec(base, ['clone', bare, r2]);
      writeFileSync(join(r2, 'a.txt'), 'from-r2\n');
      gitExec(r2, ['commit', '-am', 'c2-r2']);
      gitExec(r2, ['push']);

      // r1 commits divergent history -> regular push rejected
      writeFileSync(join(r1, 'a.txt'), 'from-r1\n');
      gitExec(r1, ['commit', '-am', 'c2-r1']);
      let stderr = '';
      try {
        gitExec(r1, ['push']);
      } catch (e: any) {
        stderr = String(e.stderr || e.message || '');
      }
      const code = classifyGitError(stderr);
      assert.equal(isPushRejectedCode(code), true, `unexpected code ${code} for stderr: ${stderr}`);

      // --force-with-lease fails on stale info before fetch
      let leaseErr = '';
      try {
        gitExec(r1, ['push', '--force-with-lease']);
      } catch (e: any) {
        leaseErr = String(e.stderr || e.message || '');
      }
      assert.ok(leaseErr.toLowerCase().includes('rejected'), `expected lease rejection, got: ${leaseErr}`);

      // After fetch, --force-with-lease succeeds
      gitExec(r1, ['fetch']);
      gitExec(r1, ['push', '--force-with-lease']);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('P1 real-git characterization suite', () => {
  test('stageAllTracked (git add -u), stage untracked, .gitignore + untrack --cached', () => {
    const dir = makeTempDir('mscode-git-p1-stage-');
    try {
      gitExec(dir, ['init', '-b', 'main']);
      writeFileSync(join(dir, 'tracked.txt'), 'v1\n');
      writeFileSync(join(dir, 'secret.log'), 'log1\n');
      gitExec(dir, ['add', 'tracked.txt', 'secret.log']);
      gitExec(dir, ['commit', '-m', 'init']);

      // Modify tracked file and add untracked file
      writeFileSync(join(dir, 'tracked.txt'), 'v2\n');
      writeFileSync(join(dir, 'newfile.ts'), 'export const x = 1;\n');

      // git add -u stages ONLY tracked
      gitExec(dir, ['add', '-u']);
      const statusAfterTracked = gitExec(dir, ['-c', 'core.quotePath=false', 'status', '--porcelain=v2', '-uall', '-z']);
      const parsedTracked = parsePorcelainV2Z(dir, statusAfterTracked);
      assert.deepEqual(parsedTracked.staged.map((f) => f.name), ['tracked.txt']);
      assert.deepEqual(parsedTracked.unstaged.map((f) => f.name), ['newfile.ts']);

      // Stage untracked via argv
      gitExec(dir, ['add', '--', 'newfile.ts']);
      const statusAfterUntracked = gitExec(dir, ['-c', 'core.quotePath=false', 'status', '--porcelain=v2', '-uall', '-z']);
      const parsedUntracked = parsePorcelainV2Z(dir, statusAfterUntracked);
      assert.equal(parsedUntracked.staged.length, 2);
      assert.equal(parsedUntracked.unstaged.length, 0);

      // Untrack via git rm --cached without removing from disk
      gitExec(dir, ['rm', '--cached', '--', 'secret.log']);
      assert.equal(existsSync(join(dir, 'secret.log')), true);

      // Add pattern to .gitignore without trailing newline initially
      writeFileSync(join(dir, '.gitignore'), 'node_modules/');
      const existing = readFileSync(join(dir, '.gitignore'), 'utf8');
      const next = `${existing}${existing.endsWith('\n') ? '' : '\n'}*.log\n`;
      writeFileSync(join(dir, '.gitignore'), next);
      assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules/\n*.log\n');

      gitExec(dir, ['commit', '-m', 'ignore logs']);
      const afterIgnore = gitExec(dir, ['status', '--porcelain']);
      assert.ok(!afterIgnore.includes('secret.log'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('commit options (--allow-empty, --no-verify, Co-authored-by), detached checkout & tag, commit.template', () => {
    const dir = makeTempDir('mscode-git-p1-commit-');
    try {
      gitExec(dir, ['init', '-b', 'main']);
      writeFileSync(join(dir, 'index.ts'), 'export {};\n');
      gitExec(dir, ['add', 'index.ts']);
      gitExec(dir, ['commit', '-m', 'initial']);
      const firstHash = gitExec(dir, ['rev-parse', 'HEAD']).trim();
      gitExec(dir, ['tag', 'v1.0.0']);

      // --allow-empty + --no-verify + Co-authored-by trailer
      const msg = 'chore: empty marker\n\nCo-authored-by: Jane Doe <jane@example.com>';
      gitExec(dir, ['commit', '--allow-empty', '--no-verify', '-m', msg]);
      const lastBody = gitExec(dir, ['log', '-1', '--format=%B']).trim();
      assert.ok(lastBody.includes('chore: empty marker'));
      assert.ok(lastBody.includes('Co-authored-by: Jane Doe <jane@example.com>'));

      // Detached checkout to tag
      gitExec(dir, ['checkout', '--detach', 'v1.0.0']);
      const detachedHead = gitExec(dir, ['rev-parse', 'HEAD']).trim();
      assert.equal(detachedHead, firstHash);
      const symRefExit = (() => {
        try {
          gitExec(dir, ['symbolic-ref', '-q', 'HEAD']);
          return 0;
        } catch {
          return 1;
        }
      })();
      assert.equal(symRefExit, 1, 'HEAD should be detached');

      // commit.template config read & comment stripping
      const tplPath = join(dir, '.gitmessage');
      writeFileSync(tplPath, '# comment header\nfeat: \n\n# more help\n');
      gitExec(dir, ['config', 'commit.template', tplPath]);
      const configured = gitExec(dir, ['config', '--get', 'commit.template']).trim();
      assert.equal(configured, tplPath);
      const stripped = readFileSync(configured, 'utf8')
        .split(/\r?\n/)
        .filter((l) => !l.startsWith('#'))
        .join('\n')
        .trim();
      assert.equal(stripped, 'feat:');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('P2–P4 parser & hosting provider suite', () => {
  test('parseWorktreeListPorcelain, parseSubmoduleStatus, parseReflogOutput', () => {
    const wt = parseWorktreeListPorcelain(
      [
        'worktree /repo',
        'HEAD a1b2c3d4e5f6',
        'branch refs/heads/main',
        '',
        'worktree /repo-wt',
        'HEAD f6e5d4c3b2a1',
        'detached',
      ].join('\n'),
    );
    assert.equal(wt.length, 2);
    assert.equal(wt[0]?.branch, 'main');
    assert.equal(wt[1]?.isDetached, true);

    const sm = parseSubmoduleStatus(' 91ab2c3 packages/icons (v1.2.0)\n+42de9f1 vendor/grammars (heads/main)\n');
    assert.equal(sm.length, 2);
    assert.equal(sm[0]?.state, 'clean');
    assert.equal(sm[1]?.state, 'modified');

    const rl = parseReflogOutput('a1b2c3d4e5f6\x1fHEAD@{0}\x1fcommit: hello world\x1f2 hours ago\n');
    assert.equal(rl.length, 1);
    assert.equal(rl[0]?.selector, 'HEAD@{0}');
    assert.equal(rl[0]?.action, 'commit');
    assert.equal(rl[0]?.message, 'hello world');
  });

  test('hostingProvider builds GitHub and GitLab commit URLs cleanly', () => {
    const gh = parseRemoteRepoUrl('git@github.com:monostudio-in/mscode.git');
    assert.equal(gh?.host, 'github.com');
    assert.equal(gh?.owner, 'monostudio-in');
    assert.equal(gh?.repo, 'mscode');
    assert.equal(
      getCommitRemoteUrl('https://github.com/monostudio-in/mscode.git', 'abc1234'),
      'https://github.com/monostudio-in/mscode/commit/abc1234',
    );
    assert.equal(
      getCommitRemoteUrl('https://gitlab.com/org/proj.git', 'def5678'),
      'https://gitlab.com/org/proj/-/commit/def5678',
    );
  });

  test('real git: worktree add/list/remove, reflog, branch --merged, revert -m 1', () => {
    const base = makeTempDir('mscode-git-p3-');
    try {
      const repo = join(base, 'repo');
      const wtPath = join(base, 'wt-feat');
      gitExec(base, ['init', '-b', 'main', repo]);
      writeFileSync(join(repo, 'a.txt'), 'base\n');
      gitExec(repo, ['add', 'a.txt']);
      gitExec(repo, ['commit', '-m', 'base']);

      // Merge commit for revert -m 1 & branch --merged
      gitExec(repo, ['checkout', '-b', 'merged-branch']);
      writeFileSync(join(repo, 'b.txt'), 'from branch\n');
      gitExec(repo, ['add', 'b.txt']);
      gitExec(repo, ['commit', '-m', 'branch commit']);
      gitExec(repo, ['checkout', 'main']);
      gitExec(repo, ['merge', '--no-ff', 'merged-branch', '-m', 'merge branch']);
      const mergeHash = gitExec(repo, ['rev-parse', 'HEAD']).trim();

      const mergedOut = gitExec(repo, ['branch', '--merged', 'HEAD']);
      assert.ok(mergedOut.includes('merged-branch'));

      // Revert merge commit with -m 1
      gitExec(repo, ['revert', '-m', '1', '--no-edit', mergeHash]);
      assert.equal(existsSync(join(repo, 'b.txt')), false);

      // Reflog parsing
      const reflogRaw = gitExec(repo, ['reflog', '-n', '10', '--format=%H%x1f%gd%x1f%gs%x1f%cr']);
      const reflog = parseReflogOutput(reflogRaw);
      assert.ok(reflog.length >= 3);

      // Worktree add / list / remove
      gitExec(repo, ['worktree', 'add', '-b', 'wt-branch', wtPath]);
      const wtRaw = gitExec(repo, ['worktree', 'list', '--porcelain']);
      const wts = parseWorktreeListPorcelain(wtRaw);
      assert.equal(wts.length, 2);
      gitExec(repo, ['worktree', 'remove', wtPath]);
      const wtRawAfter = gitExec(repo, ['worktree', 'list', '--porcelain']);
      assert.equal(parseWorktreeListPorcelain(wtRawAfter).length, 1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
