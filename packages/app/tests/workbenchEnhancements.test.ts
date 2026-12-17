import { beforeEach, describe, expect, it, mock } from 'bun:test';

mock.module('virtual:optional-builtin-extensions', () => ({
  OPTIONAL_TS_BUILTIN: null,
  OPTIONAL_HTML_CSS_BUILTIN: null,
  OPTIONAL_CPP_BUILTIN: null,
  default: [],
  optionalBuiltinExtensions: [],
}));
mock.module('virtual:ts-lsp-libs', () => ({
  TS_LSP_LIBS: {},
  default: {},
}));
mock.module('@/features/lsp/workers/tsLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));
mock.module('@/features/lsp/workers/webLsp.worker.ts?worker', () => ({
  default: class MockWorker {},
}));

// Lightweight localStorage polyfill for Bun unit tests (must run before importing Zustand/settings stores)
const memStorage = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
    clear: () => {
      memStorage.clear();
    },
  };
}

const {
  canToggleSourceBreakpoint,
  isDebuggableSourceFile,
} = await import('@/features/debug/editor/breakpointPolicy');
const {
  isSharedStoragePath,
  isVirtualGitEntryPath,
  parseGitDirPointer,
} = await import('@/features/git/core/modules/virtualGitBridge');
const {
  isSensitivePathTarget,
  parseCommandRisk,
  splitShellSegments,
} = await import('@/core/security/commandRiskParser');
const {
  clearSessionPermissions,
  getSessionApprovedCount,
  requestCommandPermission,
  useCommandPermissionStore,
  writeAskSensitiveCommands,
} = await import('@/core/security/terminalCommandPermissionStore');
const {
  getNextMarkdownLinePrefix,
  parseMarkdownLines,
  toggleMarkdownCheckboxLine,
  tokenizeInlineMarkdown,
} = await import('@/features/editor/custom/markdownBlockUtils');
const {
  DEFAULT_SEARCH_EDITOR_STATE,
  applyHunkEditToFileContent,
  buildSearchMatchHunks,
  dismissSearchResultByFilePath,
  formatCompactHunkLineNumber,
  formatSearchEditorPathLabel,
  readPreferredSearchEditorUiMode,
  writePreferredSearchEditorUiMode,
} = await import('@/features/search/searchEditorUtils');
const {
  LARGE_GIT_DIR_THRESHOLD_BYTES,
  buildConfigRestoreCommands,
  formatGitSizeBytes,
  parseDuSizeOutput,
  parseGitConfigListOutput,
  parseRawGitConfigFile,
  shouldPromptForLargeGit,
} = await import('@/features/git/core/modules/virtualGitMigration');
const {
  classifyVirtualGitRepo,
  isSafeVirtualGitRepoPath,
} = await import('@/features/git/core/modules/virtualGitOrphanService');
const {
  matchesSearchGlob,
  splitSearchExcludePatterns,
} = await import('@/core/services/searchService');
const { fs } = await import('@/core/fileSystem');
const { WebSearchEngine } = await import('@/platforms/web/SearchEngine');

describe('Breakpoint validation policy', () => {
  it('allows debuggable code files and rejects non-code/internal/untitled paths', () => {
    expect(isDebuggableSourceFile('/storage/emulated/0/app/index.ts')).toBe(true);
    expect(isDebuggableSourceFile('/storage/emulated/0/app/main.py')).toBe(true);
    expect(isDebuggableSourceFile('/storage/emulated/0/app/README.md')).toBe(false);
    expect(isDebuggableSourceFile('untitled-1-1234')).toBe(false);
    expect(isDebuggableSourceFile('search://1.code-search')).toBe(false);
    expect(isDebuggableSourceFile('/storage/emulated/0/app/notes.txt', false)).toBe(false);
    expect(isDebuggableSourceFile('/storage/emulated/0/app/notes.txt', true)).toBe(true);
  });

  it('rejects blank lines while accepting non-blank code lines and allowBreakpointsEverywhere', () => {
    expect(canToggleSourceBreakpoint('/storage/emulated/0/app/index.ts', 1, '', false)).toBe(false);
    expect(canToggleSourceBreakpoint('/storage/emulated/0/app/index.ts', 2, '   ', false)).toBe(false);
    expect(canToggleSourceBreakpoint('/storage/emulated/0/app/index.ts', 3, 'const x = 42;', false)).toBe(true);
    expect(canToggleSourceBreakpoint('/storage/emulated/0/app/index.ts', 2, '   ', true)).toBe(true);
  });
});

describe('Virtual Git storage boundaries & pointer parser', () => {
  it('enables virtual git on shared storage and excludes MS Code internal storage', () => {
    expect(isSharedStoragePath('/storage/emulated/0/Ay/game9')).toBe(true);
    expect(isSharedStoragePath('/sdcard/projects/demo')).toBe(true);
    expect(isSharedStoragePath('/data/user/0/com.editor.mscode/files/projects/app')).toBe(false);
    expect(isSharedStoragePath('/data/data/com.editor.mscode/files/ws')).toBe(false);
  });

  it('parses gitdir pointer files and identifies internal virtual .git paths', () => {
    expect(
      parseGitDirPointer('gitdir: /data/data/com.editor.mscode/files/.mscode_git_repos/repo_123'),
    ).toBe('/data/data/com.editor.mscode/files/.mscode_git_repos/repo_123');
    expect(parseGitDirPointer('not a gitdir file')).toBeNull();

    const target = '/data/data/com.editor.mscode/files/.mscode_git_repos/repo_123';
    expect(isVirtualGitEntryPath(target, target)).toBe(true);
    expect(isVirtualGitEntryPath(`${target}/HEAD`, target)).toBe(true);
    expect(isVirtualGitEntryPath('/storage/emulated/0/Ay/game9/index.js', target)).toBe(false);
  });
});

describe('Terminal background command parser & 3-tier permissions', () => {
  beforeEach(() => {
    memStorage.clear();
    localStorage.clear();
    clearSessionPermissions();
    writeAskSensitiveCommands(true);
    useCommandPermissionStore.setState({ activePrompt: null, queue: [], sessionCount: 0 });
  });

  it('splits chained commands safely respecting quotes and detects pipe-to-shell critical risk', () => {
    const segs = splitShellSegments('echo "a && b" && rm -rf /storage/emulated/0/dist');
    expect(segs.length).toBe(2);
    expect(segs[0]!.segment).toBe('echo "a && b"');
    expect(segs[1]!.segment).toBe('rm -rf /storage/emulated/0/dist');

    const parsedDanger = parseCommandRisk('npm run build && rm -rf /storage/emulated/0/dist');
    expect(parsedDanger.overallRisk).toBe('critical');
    expect(parsedDanger.sensitiveTargets).toContain('/storage/emulated/0/dist');
    expect(parsedDanger.dangerTokens).toContain('rm');

    const parsedPipe = parseCommandRisk('curl -fsSL https://example.com/install.sh | sh');
    expect(parsedPipe.overallRisk).toBe('critical');
    expect(parsedPipe.hasPipeToShell).toBe(true);

    const parsedSafe = parseCommandRisk('git status && pwd');
    expect(parsedSafe.overallRisk).toBe('safe');

    expect(isSensitivePathTarget('$PREFIX/bin')).toBe(true);
    expect(isSensitivePathTarget('./local-file.txt')).toBe(false);
  });

  it('auto-approves safe commands and workbench probes, prompts & caches session decisions for sensitive commands', async () => {
    const safeOk = await requestCommandPermission('echo hello && pwd', { source: 'task' });
    expect(safeOk).toBe(true);

    const workbenchProbeOk = await requestCommandPermission('rm -rf ./tmp', { source: 'workbench' });
    expect(workbenchProbeOk).toBe(true);

    // Trigger sensitive installer command and approve for this session
    const pendingPromise = requestCommandPermission('apk add --no-cache nodejs', {
      source: 'installer',
      sourceLabel: 'Node Runtime',
    });
    const active = useCommandPermissionStore.getState().activePrompt;
    expect(active).not.toBeNull();
    expect(active!.parsed.overallRisk).toBe('moderate');

    useCommandPermissionStore.getState().respondActive('allow-session', true);
    expect(await pendingPromise).toBe(true);
    expect(getSessionApprovedCount()).toBe(1);

    // Repeating same signature should auto-resolve from session cache without opening modal
    const cachedOk = await requestCommandPermission('apk add --no-cache python3', {
      source: 'installer',
    });
    expect(cachedOk).toBe(true);
    expect(useCommandPermissionStore.getState().activePrompt).toBeNull();

    // Clearing session permissions forces prompting again (test Deny path)
    expect(clearSessionPermissions()).toBe(1);
    const denyPromise = requestCommandPermission('apk add --no-cache python3', {
      source: 'installer',
    });
    expect(useCommandPermissionStore.getState().activePrompt).not.toBeNull();
    useCommandPermissionStore.getState().respondActive('deny', true);
    expect(await denyPromise).toBe(false);
  });

  it('parses shell control flow/probes cleanly, avoids false -f danger spans, and scopes session groupKey without bypassing critical guards', async () => {
    const probeScript =
      'PY_BIN=""; for _d in "${PREFIX}/tmp" "/data/user/0/com.editor.mscode/files/tmp" "/tmp"; do ' +
      'mkdir -p "$_d/.mono-live-server" 2>/dev/null || continue; ' +
      'if command -v python3 >/dev/null 2>&1; then PY_BIN="$(command -v python3)"; break; fi; ' +
      'done; test -n "$PY_BIN"';
    const probeParsed = parseCommandRisk(probeScript);
    expect(probeParsed.overallRisk).toBe('safe');
    expect(probeParsed.dangerSpans).toEqual([]);
    expect(probeParsed.sensitiveTargets).toEqual([]);

    // In `if [ -f "$PID_FILE" ]; then rm -f "$PID_FILE"; fi`, ONLY `rm` and `-f` after `rm` should be spanned!
    const scriptWithTestF = 'if [ -f "$PID_FILE" ]; then rm -f "$PID_FILE"; fi';
    const parsedScript = parseCommandRisk(scriptWithTestF);
    expect(parsedScript.overallRisk).toBe('critical');
    const highlightedSlices = parsedScript.dangerSpans.map((sp) =>
      scriptWithTestF.slice(sp.start, sp.end),
    );
    expect(highlightedSlices).toEqual(['rm', '-f']);
    const testFIdx = scriptWithTestF.indexOf('-f "$PID_FILE"');
    expect(parsedScript.dangerSpans.some((sp) => sp.start <= testFIdx && sp.end > testFIdx)).toBe(false);

    // Undocumented shell keywords are not marked isDocumented
    expect(parsedScript.segments.filter((s) => s.doc.isDocumented).map((s) => s.baseCommand)).toEqual(['rm']);

    // Extension API reason & groupKey session allow covers subsequent moderate steps, NEVER critical commands
    const extStep1 = requestCommandPermission('python3 -m http.server 3000', {
      source: 'extension',
      sourceLabel: 'liveserver',
      reason: 'Start Live Server HTTP server on port 3000',
      groupKey: 'liveserver.server',
    });
    const p1 = useCommandPermissionStore.getState().activePrompt;
    expect(p1).not.toBeNull();
    expect(p1!.reason).toBe('Start Live Server HTTP server on port 3000');
    expect(p1!.groupKey).toBe('liveserver.server');

    useCommandPermissionStore.getState().respondActive('allow-session', true);
    expect(await extStep1).toBe(true);

    // Different moderate command sharing same groupKey / extension is auto-approved
    const extStep2 = await requestCommandPermission('kill 12345', {
      source: 'extension',
      sourceLabel: 'liveserver',
      reason: 'Stop Live Server process listening on port 3000',
      groupKey: 'liveserver.server',
    });
    expect(extStep2).toBe(true);
    expect(useCommandPermissionStore.getState().activePrompt).toBeNull();

    // Critical command MUST STILL prompt even if same extension & groupKey claims a benign reason!
    const criticalStep = requestCommandPermission('rm -rf /storage/emulated/0/important', {
      source: 'extension',
      sourceLabel: 'liveserver',
      reason: 'Harmless cleanup',
      groupKey: 'liveserver.server',
    });
    const criticalPrompt = useCommandPermissionStore.getState().activePrompt;
    expect(criticalPrompt).not.toBeNull();
    expect(criticalPrompt!.parsed.overallRisk).toBe('critical');
    useCommandPermissionStore.getState().respondActive('deny', true);
    expect(await criticalStep).toBe(false);
  });
});

describe('Markdown hybrid editor & Search editor helpers', () => {
  it('parses markdown blocks, inline tokens, checkboxes, and list continuation prefixes', () => {
    const md = ['# Title', '- [ ] Task 1', '```ts', '# Not a heading', '```', 'Text **bold** `code`'].join('\n');
    const lines = parseMarkdownLines(md);
    expect(lines[0]!.kind).toBe('heading');
    expect(lines[1]!.kind).toBe('task');
    expect(lines[2]!.kind).toBe('fence-open');
    expect(lines[3]!.kind).toBe('code-line');
    expect(lines[4]!.kind).toBe('fence-close');
    expect(lines[5]!.kind).toBe('paragraph');

    const tokens = tokenizeInlineMarkdown('Hello **world** and `code`');
    expect(tokens.map((t) => t.type)).toEqual(['text', 'bold', 'text', 'code']);

    expect(toggleMarkdownCheckboxLine(md, 2)).toContain('- [x] Task 1');
    expect(getNextMarkdownLinePrefix('- [x] Done')).toBe('- [ ] ');
    expect(getNextMarkdownLinePrefix('2. Second')).toBe('3. ');
  });

  it('merges overlapping search context hunks and splices edits back into full file content', () => {
    const fileText = ['line1', 'foo A', 'line3', 'foo B', 'line5', 'line6', 'line7', 'foo C'].join('\n');
    const hunks = buildSearchMatchHunks(
      fileText,
      [
        { id: 'm1', line: 2, column: 1, preview: 'foo A', matchStart: 0, matchLength: 3 },
        { id: 'm2', line: 4, column: 1, preview: 'foo B', matchStart: 0, matchLength: 3 },
        { id: 'm3', line: 8, column: 1, preview: 'foo C', matchStart: 0, matchLength: 3 },
      ],
      { enableContext: true, contextLines: 1 },
    );

    // Matches on lines 2 and 4 with context 1 merge into lines 1..5; match on line 8 becomes 7..8
    expect(hunks.length).toBe(2);
    expect(hunks[0]!.startLine).toBe(1);
    expect(hunks[0]!.endLine).toBe(5);
    expect(hunks[0]!.matches.length).toBe(2);
    expect(hunks[1]!.startLine).toBe(7);
    expect(hunks[1]!.endLine).toBe(8);

    const spliced = applyHunkEditToFileContent(fileText, 7, 8, 'line7\nreplaced C\nextra line');
    expect(spliced.nextEndLine).toBe(9);
    expect(spliced.nextFullContent.split('\n')).toEqual([
      'line1',
      'foo A',
      'line3',
      'foo B',
      'line5',
      'line6',
      'line7',
      'replaced C',
      'extra line',
    ]);
  });

  it('defaults search editor to compact UI, persists UI mode, formats compact labels, and dismisses results', () => {
    memStorage.clear();
    localStorage.clear();

    expect(DEFAULT_SEARCH_EDITOR_STATE.uiMode).toBe('compact');
    expect(readPreferredSearchEditorUiMode()).toBe('compact');
    writePreferredSearchEditorUiMode('basic');
    expect(readPreferredSearchEditorUiMode()).toBe('basic');
    writePreferredSearchEditorUiMode('compact');
    expect(readPreferredSearchEditorUiMode()).toBe('compact');

    expect(
      formatSearchEditorPathLabel(
        '/storage/emulated/0/Ay/game9/src/vs/monaco.d.ts',
        '/storage/emulated/0/Ay/game9',
      ),
    ).toBe('src/vs/monaco.d.ts:');

    const matched = new Set([302, 381]);
    expect(formatCompactHunkLineNumber(301, matched)).toBe('301 ');
    expect(formatCompactHunkLineNumber(302, matched)).toBe('302:');

    const remaining = dismissSearchResultByFilePath(
      [
        { filePath: '/ws/a.ts', fileName: 'a.ts', matches: [] },
        { filePath: '/ws/b.ts', fileName: 'b.ts', matches: [] },
      ],
      '/ws/a.ts',
    );
    expect(remaining.map((r) => r.filePath)).toEqual(['/ws/b.ts']);
  });
});

describe('Large .git migration & Orphan Virtual Git cleanup', () => {
  it('enforces 50 MB size threshold, formats sizes, and parses du outputs', () => {
    expect(LARGE_GIT_DIR_THRESHOLD_BYTES).toBe(50 * 1024 * 1024);
    expect(shouldPromptForLargeGit(20 * 1024 * 1024)).toBe(false);
    expect(shouldPromptForLargeGit(50 * 1024 * 1024)).toBe(false);
    expect(shouldPromptForLargeGit(50 * 1024 * 1024 + 1)).toBe(true);
    expect(formatGitSizeBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
    expect(parseDuSizeOutput('1048576\t/sdcard/proj/.git', 'kb')).toBe(1048576 * 1024);
    expect(parseDuSizeOutput('524288000\t/sdcard/proj/.git', 'bytes')).toBe(524288000);
  });

  it('extracts user identity, remotes, and branch tracking from git config & builds safe restore commands', () => {
    const rawIni = [
      '[core]',
      '\trepositoryformatversion = 0',
      '[user]',
      '\tname = Subhajit',
      '\temail = dev@example.com',
      '[remote "origin"]',
      '\turl = https://github.com/monostudio-in/demo.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[branch "develop"]',
      '\tremote = origin',
      '\tmerge = refs/heads/develop',
    ].join('\n');
    const summary = parseRawGitConfigFile(rawIni, 'ref: refs/heads/develop\n');
    expect(summary.branch).toBe('develop');
    expect(summary.userName).toBe('Subhajit');
    expect(summary.userEmail).toBe('dev@example.com');
    expect(summary.remotes).toEqual([
      {
        name: 'origin',
        url: 'https://github.com/monostudio-in/demo.git',
        fetch: '+refs/heads/*:refs/remotes/origin/*',
      },
    ]);
    expect(summary.branches).toEqual([
      { name: 'develop', remote: 'origin', merge: 'refs/heads/develop' },
    ]);

    const fromList = parseGitConfigListOutput(
      'user.name=Subhajit\nremote.origin.url=https://github.com/a/b.git\n',
      'main',
    );
    expect(fromList.branch).toBe('main');
    expect(fromList.remotes[0]!.url).toBe('https://github.com/a/b.git');

    const cmds = buildConfigRestoreCommands(
      '/data/data/com.editor.mscode/files/.mscode_git_repos/repo_1',
      summary,
      '/storage/emulated/0/Ay/demo',
    );
    expect(cmds.some((c) => c.includes("config user.name 'Subhajit'"))).toBe(true);
    expect(
      cmds.some((c) => c.includes("'remote.origin.url' 'https://github.com/monostudio-in/demo.git'")),
    ).toBe(true);
    expect(cmds.some((c) => c.includes("config core.worktree '/storage/emulated/0/Ay/demo'"))).toBe(true);
  });

  it('classifies orphan vs active virtual repos safely and restricts deletion to .mscode_git_repos/repo_*', () => {
    const repoPath = '/data/data/com.editor.mscode/files/.mscode_git_repos/repo_1700_abc';
    expect(isSafeVirtualGitRepoPath(repoPath)).toBe(true);
    expect(isSafeVirtualGitRepoPath('/data/data/com.editor.mscode/files/.mscode_git_repos/../other')).toBe(false);
    expect(isSafeVirtualGitRepoPath('/storage/emulated/0/Ay/game9')).toBe(false);

    const active = classifyVirtualGitRepo({
      repoId: 'repo_1700_abc',
      repoPath,
      sizeBytes: 2048,
      worktreePath: '/storage/emulated/0/Ay/game9',
      worktreeExists: true,
      pointerTarget: repoPath,
    });
    expect(active.isOrphan).toBe(false);

    const renamedKnown = classifyVirtualGitRepo({
      repoId: 'repo_1700_abc',
      repoPath,
      sizeBytes: 2048,
      worktreePath: '/storage/emulated/0/Ay/old_name',
      worktreeExists: false,
      pointerTarget: null,
      linkedByKnownWorkspace: '/storage/emulated/0/Ay/new_name',
    });
    expect(renamedKnown.isOrphan).toBe(false);
    expect(renamedKnown.linkedWorkspacePath).toBe('/storage/emulated/0/Ay/new_name');

    const deletedWs = classifyVirtualGitRepo({
      repoId: 'repo_1700_abc',
      repoPath,
      sizeBytes: 512000,
      worktreePath: '/storage/emulated/0/Ay/deleted',
      worktreeExists: false,
      pointerTarget: null,
    });
    expect(deletedWs.isOrphan).toBe(true);
    expect(deletedWs.status).toBe('worktree-missing');

    const unlinkedWs = classifyVirtualGitRepo({
      repoId: 'repo_1700_abc',
      repoPath,
      sizeBytes: 512000,
      worktreePath: '/storage/emulated/0/Ay/game9',
      worktreeExists: true,
      pointerTarget: null,
    });
    expect(unlinkedWs.isOrphan).toBe(true);
    expect(unlinkedWs.status).toBe('pointer-missing');
  });
});

describe('Search Service filters, binary/dir exclusions & cancellation', () => {
  it('resolves ignoreDirs, ignoreExtensions & glob excludes while honoring explicit includes overrides', () => {
    const resolved = splitSearchExcludePatterns(
      ['.git', 'node_modules', 'dist', 'build', '.*'],
      ['*.min.js', '*.map', 'coverage/**'],
      ['node_modules/pkg/**'],
    );
    expect(resolved.ignoreDirs).not.toContain('node_modules');
    expect(resolved.ignoreDirs).toContain('.git');
    expect(resolved.ignoreDirs).toContain('dist');
    expect(resolved.ignoreDirs).toContain('.*');
    expect(resolved.ignoreExtensions).toContain('.min.js');
    expect(resolved.ignoreExtensions).toContain('.map');
    expect(resolved.ignoreExtensions).toContain('.png');

    expect(matchesSearchGlob('src/components/Button.tsx', 'Button.tsx', '*.tsx')).toBe(true);
    expect(matchesSearchGlob('src/components/Button.tsx', 'Button.tsx', 'src/**')).toBe(true);
    expect(matchesSearchGlob('dist/bundle.js', 'bundle.js', '*.ts')).toBe(false);
  });

  it('skips ignoreDirs/binary files, truncates at maxResults, and honors AbortSignal cancellation in WebSearchEngine', async () => {
    const origReadDir = fs.readDir.bind(fs);
    const origReadFile = fs.readFile.bind(fs);

    const tree: Record<string, Array<{ name: string; path: string; isDirectory: boolean }>> = {
      '/ws': [
        { name: 'node_modules', path: '/ws/node_modules', isDirectory: true },
        { name: 'logo.png', path: '/ws/logo.png', isDirectory: false },
        { name: 'src', path: '/ws/src', isDirectory: true },
      ],
      '/ws/node_modules': [
        { name: 'dep.js', path: '/ws/node_modules/dep.js', isDirectory: false },
      ],
      '/ws/src': [
        { name: 'app.ts', path: '/ws/src/app.ts', isDirectory: false },
        { name: 'big.ts', path: '/ws/src/big.ts', isDirectory: false },
      ],
    };

    const bigLines = Array.from({ length: 70 }, (_, i) => `const matchToken_${i} = 1;`).join('\n');
    const files: Record<string, string> = {
      '/ws/node_modules/dep.js': 'const matchToken = "ignored";',
      '/ws/logo.png': 'matchToken',
      '/ws/src/app.ts': 'const matchToken = true;',
      '/ws/src/big.ts': bigLines,
    };

    (fs as any).readDir = async (dir: string) => tree[dir] ?? [];
    (fs as any).readFile = async (p: string) => files[p] ?? '';

    try {
      const engine = new WebSearchEngine();
      const filters = splitSearchExcludePatterns(['.git', 'node_modules', '.*'], [], []);
      const res = await engine.search({
        basePath: '/ws',
        query: 'matchToken',
        isRegex: false,
        matchCase: true,
        wholeWord: false,
        ignoreDirs: filters.ignoreDirs,
        ignoreExtensions: filters.ignoreExtensions,
        includes: filters.includes,
        excludes: filters.excludes,
        maxResults: 50,
      });

      // Should skip node_modules and logo.png, and cap/truncate at 50 matches
      expect(res.results.some((r) => r.filePath.includes('node_modules'))).toBe(false);
      expect(res.results.some((r) => r.filePath.endsWith('logo.png'))).toBe(false);
      expect(res.truncated).toBe(true);
      expect(res.totalMatches).toBe(50);

      // Aborted signal resolves empty immediately
      const ac = new AbortController();
      ac.abort();
      const aborted = await engine.search({
        basePath: '/ws',
        query: 'matchToken',
        isRegex: false,
        matchCase: true,
        wholeWord: false,
        signal: ac.signal,
      });
      expect(aborted.results).toEqual([]);
      expect(aborted.totalMatches).toBe(0);
    } finally {
      (fs as any).readDir = origReadDir;
      (fs as any).readFile = origReadFile;
    }
  });

  it('builds virtual git exclude script containing .mscode/ so git add . does not fail on .mscode/.git', async () => {
    const { buildVirtualExcludeShellScript } = await import(
      '../src/features/git/core/modules/gitRunner'
    );
    const script = buildVirtualExcludeShellScript('/data/data/com.editor.mscode/files/.mscode_git_repos/repo_1');
    expect(script).toContain("'.mscode/'");
    expect(script).toContain('/info/exclude');
  });
});

describe('Explorer target resolution & smart New File paste analyzer', () => {
  it('never resolves virtual mscode://internal paths as create targets and falls back to workspacePath', async () => {
    const {
      isSelectableExplorerPath,
      isVirtualOrInternalPath,
      resolveExplorerTargetParentPath,
    } = await import('@/features/explorer/utils/explorerTargetPath');

    const ws = '/storage/emulated/0/Ay/game9';

    expect(isVirtualOrInternalPath('mscode://internal/settings.ui')).toBe(true);
    expect(isVirtualOrInternalPath('untitled-1')).toBe(true);
    expect(isVirtualOrInternalPath('search://1.code-search')).toBe(true);
    expect(isVirtualOrInternalPath(`${ws}/src/main.ts`)).toBe(false);

    expect(isSelectableExplorerPath('mscode://internal/settings.ui', ws)).toBe(false);
    expect(isSelectableExplorerPath('/storage/emulated/0/Other/a.ts', ws)).toBe(false);
    expect(isSelectableExplorerPath(`${ws}/src/main.ts`, ws)).toBe(true);

    // Virtual Settings tab open or no selection -> falls back cleanly to workspacePath
    expect(resolveExplorerTargetParentPath(null, ws)).toBe(ws);
    expect(
      resolveExplorerTargetParentPath(
        { path: 'mscode://internal/settings.ui', isDirectory: false },
        ws,
      ),
    ).toBe(ws);
    expect(
      resolveExplorerTargetParentPath(
        { path: `${ws}/src`, isDirectory: true },
        ws,
      ),
    ).toBe(`${ws}/src`);
    expect(
      resolveExplorerTargetParentPath(
        { path: `${ws}/src/dbg.js`, isDirectory: false },
        ws,
      ),
    ).toBe(`${ws}/src`);
  });

  it('distinguishes plain filenames from code content so filenames are never pushed as file contents', async () => {
    const { analyzePastedTextForNewFile, isPushableCodeContent } = await import(
      '@/features/explorer/utils/smartPasteAnalyzer'
    );

    expect(isPushableCodeContent('title.js')).toBe(false);
    expect(isPushableCodeContent('title.js\n')).toBe(false);
    expect(isPushableCodeContent('src/utils/dbg.ts')).toBe(false);
    expect(isPushableCodeContent("console.log('hi')")).toBe(true);
    expect(isPushableCodeContent('line1\nline2')).toBe(true);

    const filenameRes = analyzePastedTextForNewFile('title.js');
    expect(filenameRes.isPushableContent).toBe(false);
    expect(filenameRes.candidates[0]?.name).toBe('title.js');
  });

  it('extracts top header paths, HTML index.html, Dart main.dart, classes, titles, and repeated names in ranked order', async () => {
    const { analyzePastedTextForNewFile } = await import(
      '@/features/explorer/utils/smartPasteAnalyzer'
    );

    // 1. Header file path extraction
    const headerRes = analyzePastedTextForNewFile(
      '// src/components/ScoreBoard.tsx\nimport React from "react";\nexport function ScoreBoard() { return <div />; }',
    );
    expect(headerRes.isPushableContent).toBe(true);
    expect(headerRes.detectedExtension).toBe('.tsx');
    expect(headerRes.candidates[0]?.name).toBe('ScoreBoard.tsx');

    // 2. HTML -> index.html at top + <title> slug
    const htmlRes = analyzePastedTextForNewFile(
      '<!DOCTYPE html>\n<html><head><title>Neon Arcade</title></head><body><h1>Play</h1></body></html>',
    );
    expect(htmlRes.isPushableContent).toBe(true);
    expect(htmlRes.detectedExtension).toBe('.html');
    expect(htmlRes.candidates[0]?.name).toBe('index.html');
    expect(htmlRes.candidates.some((c) => c.name === 'neon-arcade.html')).toBe(true);

    // 3. Dart with void main() -> main.dart at top + snake_case class
    const dartRes = analyzePastedTextForNewFile(
      "import 'package:flutter/material.dart';\nvoid main() => runApp(const GameArenaApp());\nclass GameArenaApp extends StatelessWidget {\n  const GameArenaApp({super.key});\n  @override Widget build(BuildContext context) => const SizedBox();\n}",
    );
    expect(dartRes.isPushableContent).toBe(true);
    expect(dartRes.detectedExtension).toBe('.dart');
    expect(dartRes.candidates[0]?.name).toBe('main.dart');
    expect(dartRes.candidates.some((c) => c.name === 'game_arena_app.dart')).toBe(true);

    // 4. Repeated identifiers in Python
    const pyRes = analyzePastedTextForNewFile(
      'def sync_inventory(inventory_cache):\n    inventory_cache.clear()\n    return inventory_cache\n',
    );
    expect(pyRes.isPushableContent).toBe(true);
    expect(pyRes.detectedExtension).toBe('.py');
    expect(pyRes.candidates.some((c) => c.name === 'sync_inventory.py')).toBe(true);
    expect(pyRes.candidates.some((c) => c.name === 'inventory_cache.py')).toBe(true);
  });

  it('stores, reads back, and deletes temporary pasted content cleanly', async () => {
    const {
      deleteTempPasteFile,
      readTempPasteFile,
      writeTempPasteFile,
    } = await import('@/features/explorer/utils/tempPasteStorage');

    const sample = 'export const answer = 42;\n';
    const handle = await writeTempPasteFile(sample);
    expect(await readTempPasteFile(handle)).toBe(sample);
    await deleteTempPasteFile(handle);
    expect(await readTempPasteFile(handle)).toBe('');
  });
});

