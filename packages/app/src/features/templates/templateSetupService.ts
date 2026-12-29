// packages/app/src/features/templates/templateSetupService.ts
// Pure state-machine setup engine for Starter Templates:
// Stage A (blocking, pre-open): terminal check -> mkdir -> scaffold files -> trust folder -> open workspace + mainFile.
// Stage B (background, post-open): sequential extension installs with retry x3 -> notification card -> optional post.packages.

import { Filesystem, Directory } from '@capacitor/filesystem';
import type {
  CreateTemplateOptions,
  ExtensionInstallTaskState,
  TemplateExtensionRef,
  TemplateRuntime,
  TemplateSetupRun,
} from './types';
import {
  DEFAULT_MS_PROJECTS_PATH,
  appendLogLine,
  buildBlankFileName,
  formatExtensionKey,
  interpolateTemplatePlaceholders,
  prepareScaffoldCommand,
  resolveEffectiveTemplatesRoot,
  resolveProjectFolderPath,
  resolveTemplateScaffoldCommand,
  shouldSkipPreScaffoldFiles,
  trimTrailingSlash,
} from './templateHelpers';
import { useTemplateStore } from './templateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { useModalStore } from '@/store/modalStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useTerminalOnboardingStore } from '@/features/termis/components/terminal/onboarding/terminalOnboardingStore';
import { ensureTerminalEnvironmentReady } from '@/features/termis/components/terminal/core/terminalSetupManager';
import { useTerminalStore } from '@/features/termis/components/terminal/store/terminalStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { terminalProcessRegistry } from '@/features/termis/components/terminal/core/TerminalRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { setWorkspaceTrusted } from '@/core/security/workspaceTrustStore';
import { fs } from '@/core/fileSystem';
import { t } from '@/core/l10n';

let activeSetupAbort: AbortController | null = null;
let isSetupRunning = false;

export function cancelActiveTemplateSetup(): void {
  if (activeSetupAbort) {
    activeSetupAbort.abort();
    activeSetupAbort = null;
  }
  isSetupRunning = false;
  const current = useTemplateStore.getState().activeSetupRun;
  if (current && (current.stage === 'stageA' || current.stage === 'stageB')) {
    useTemplateStore.getState().setActiveSetupRun({
      ...current,
      stage: 'cancelled',
      error: t('Setup cancelled'),
    });
  }
}

export async function resolveMsProjectsRoot(): Promise<string> {
  const configured = useSettingsStore.getState().settings['templates.defaultSaveFolder'];
  if (typeof configured === 'string' && configured.trim()) {
    const { root } = resolveEffectiveTemplatesRoot(configured, DEFAULT_MS_PROJECTS_PATH);
    try {
      await ensureDirRecursive(root);
    } catch {
      /* directory may be created on setup or via SAF */
    }
    return root;
  }
  try {
    const uriRes = await Filesystem.getUri({ directory: Directory.Data, path: '' });
    const dataPath = uriRes.uri.replace('file://', '');
    const projectsPath = `${trimTrailingSlash(dataPath)}/projects`;
    try {
      await Filesystem.stat({ path: projectsPath });
    } catch {
      await Filesystem.mkdir({ path: projectsPath, recursive: true });
    }
    return projectsPath;
  } catch {
    return DEFAULT_MS_PROJECTS_PATH;
  }
}

export async function listExistingFolderNames(parentDir: string): Promise<string[]> {
  try {
    const entries = await fs.readDir(parentDir);
    if (Array.isArray(entries)) {
      return entries.map((e: any) => String(e?.name || '')).filter(Boolean);
    }
  } catch {
    /* ignore */
  }
  try {
    const res = await Filesystem.readdir({ path: parentDir });
    if (Array.isArray(res?.files)) {
      return res.files.map((f: any) => String(f?.name || '')).filter(Boolean);
    }
  } catch {
    /* folder may not exist yet — that's fine */
  }
  return [];
}

async function ensureDirRecursive(dirPath: string): Promise<void> {
  const clean = trimTrailingSlash(dirPath);
  if (!clean) return;
  try {
    if (typeof (fs as any).mkdir === 'function') {
      await (fs as any).mkdir(clean);
      return;
    }
  } catch {
    /* fall through to Capacitor Filesystem */
  }
  try {
    await Filesystem.mkdir({ path: clean, recursive: true });
  } catch (err: any) {
    // Ignore "already exists" errors
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('exist')) {
      throw err;
    }
  }
}

async function writeProjectFile(filePath: string, content: string): Promise<void> {
  const lastSlash = filePath.lastIndexOf('/');
  if (lastSlash > 0) {
    await ensureDirRecursive(filePath.slice(0, lastSlash));
  }
  try {
    await fs.writeFile(filePath, content);
    return;
  } catch {
    /* fall through to Capacitor Filesystem */
  }
  await Filesystem.writeFile({
    path: filePath,
    data: content,
    encoding: 'utf8' as any,
    recursive: true,
  });
}

function getTitleText(raw: string | Record<string, string>): string {
  if (typeof raw === 'string') return raw;
  return raw.en || Object.values(raw)[0] || 'Template';
}

export async function ensureTerminalFacade(
  runtime: TemplateRuntime,
  onLog: (line: string) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; error?: string }> {
  const execMode = runtime === 'native' ? 'native' : 'proot';
  const runtimeLabel = runtime === 'native' ? 'Native' : 'Alpine';
  onLog(t('Checking {0} terminal runtime…', runtimeLabel));

  if (signal?.aborted) return { ok: false, error: t('Cancelled') };

  const res = await ensureTerminalEnvironmentReady({
    runtime: execMode,
    onLog,
    signal,
  });

  if (!res.ok) {
    return {
      ok: false,
      error: res.error || t('Terminal setup failed'),
    };
  }

  if (signal?.aborted) return { ok: false, error: t('Cancelled') };

  const onboarding = useTerminalOnboardingStore.getState();
  if (!onboarding.completed) {
    // Only mark terminal onboarding complete AFTER physical bootstrap succeeded so
    // useTerminalBoot() never races and starter users never enter code before Alpine is ready.
    onLog(t('Configuring {0} terminal defaults…', runtimeLabel));
    onboarding.completeOnboarding(execMode);
  }

  onLog(t('{0} terminal runtime ready.', runtimeLabel));
  return { ok: true };
}

function collectEffectiveExtensions(options: CreateTemplateOptions): TemplateExtensionRef[] {
  const map = new Map<string, TemplateExtensionRef>();
  for (const ext of options.template.extensions || []) {
    map.set(formatExtensionKey(ext), ext);
  }
  if (options.selectedChoices && Array.isArray(options.template.choices)) {
    for (const group of options.template.choices) {
      const picked = options.selectedChoices[group.id];
      const opt = group.options.find((o) => o.value === picked);
      if (opt?.extensions) {
        for (const ext of opt.extensions) {
          map.set(formatExtensionKey(ext), ext);
        }
      }
    }
  }
  if (options.template.kind === 'blank' && options.blankExtension && Array.isArray(options.template.blankExtensions)) {
    const match = options.template.blankExtensions.find(
      (b) => b.ext.toLowerCase() === options.blankExtension!.toLowerCase(),
    );
    if (match?.recommendedExtensions) {
      for (const ext of match.recommendedExtensions) {
        map.set(formatExtensionKey(ext), ext);
      }
    }
  }
  return Array.from(map.values());
}

function createInitialRun(options: CreateTemplateOptions, fullPath: string): TemplateSetupRun {
  const selectedSet = new Set(options.selectedExtensionIds);
  const allExtensions = collectEffectiveExtensions(options);
  const extensionTasks: ExtensionInstallTaskState[] = allExtensions
    .filter((ext) => selectedSet.has(formatExtensionKey(ext)) || selectedSet.has(ext.id))
    .map((ext) => ({
      ref: ext,
      resolvedId: formatExtensionKey(ext),
      status: 'pending',
      progress: 0,
      retries: 0,
    }));

  return {
    id: `tpl-${Date.now().toString(36)}`,
    templateId: options.template.id,
    templateTitle: getTitleText(options.template.title),
    projectName: options.projectName.trim(),
    projectPath: fullPath,
    runtime: options.runtime,
    sourceMode: options.sourceMode,
    viteVariant: options.viteVariant,
    selectedChoices: options.selectedChoices,
    blankExtension: options.blankExtension,
    openFolderAfterCreate: options.openFolderAfterCreate,
    isAutoFlow: options.isAutoFlow,
    startedAt: Date.now(),
    stage: 'stageA',
    steps: {
      terminal: { status: options.template.kind === 'blank' ? 'skipped' : 'pending', retries: 0 },
      mkdir: { status: 'pending', retries: 0 },
      scaffold: { status: 'pending', retries: 0 },
      trust: { status: options.template.kind === 'blank' ? 'skipped' : 'pending', retries: 0 },
      open: { status: 'pending', retries: 0 },
      extensions: {
        status: extensionTasks.length > 0 ? 'pending' : 'skipped',
        retries: 0,
      },
      packages: {
        status: options.template.post?.packages ? 'pending' : 'skipped',
        retries: 0,
      },
    },
    extensionTasks,
    logs: [],
  };
}

function emitExtensionSummaryNotification(run: TemplateSetupRun): void {
  const failed = run.extensionTasks.filter((task) => task.status === 'failed');
  const installedCount = run.extensionTasks.filter((task) => task.status === 'done').length;
  const total = run.extensionTasks.length;

  const notificationStore = useNotificationStore.getState();

  if (failed.length > 0) {
    const failedNames = failed.map((f) => f.ref.name || f.ref.id).join(', ');
    notificationStore.addNotification({
      type: 'warning',
      title: t('Template setup'),
      message: t(
        'Installed {0}/{1} extensions. Failed: {2}',
        installedCount,
        total,
        failedNames,
      ),
      source: 'Templates',
      actions: [
        {
          label: t('Retry'),
          onClick: () => {
            void retryFailedTemplateExtensions();
          },
        },
        {
          label: t('Skip'),
          onClick: () => {
            const cur = useTemplateStore.getState().activeSetupRun;
            if (cur) {
              useTemplateStore.getState().setActiveSetupRun({
                ...cur,
                stage: 'done',
                steps: {
                  ...cur.steps,
                  extensions: { ...cur.steps.extensions, status: 'skipped' },
                },
              });
            }
          },
        },
      ],
    });
    return;
  }

  const actions =
    !run.isAutoFlow || useTemplateStore.getState().preferencesShown
      ? undefined
      : [
          {
            label: t('Choose preferences'),
            onClick: () => {
              useTemplateStore.getState().setPreferencesOpen(true);
            },
          },
        ];

  notificationStore.addNotification({
    type: 'info',
    title: t('Template setup complete'),
    message:
      total > 0
        ? t('{0} is ready ({1} extensions installed).', run.projectName, installedCount)
        : t('{0} is ready.', run.projectName),
    source: 'Templates',
    ...(actions ? { actions } : {}),
  });
}

async function runStageBExtensions(
  initialRun: TemplateSetupRun,
  signal?: AbortSignal,
  callbacks?: {
    onRunUpdate?: (run: TemplateSetupRun) => void;
    pushLog?: (line: string) => void;
  },
): Promise<TemplateSetupRun> {
  let run: TemplateSetupRun = {
    ...initialRun,
    stage: 'stageB',
    steps: {
      ...initialRun.steps,
      extensions: {
        ...initialRun.steps.extensions,
        status: initialRun.extensionTasks.length > 0 ? 'running' : 'skipped',
      },
    },
  };
  const emitRun = (next: TemplateSetupRun) => {
    run = next;
    useTemplateStore.getState().setActiveSetupRun(next);
    callbacks?.onRunUpdate?.(next);
  };
  const log = (line: string) => {
    if (callbacks?.pushLog) {
      callbacks.pushLog(line);
      return;
    }
    emitRun({ ...run, logs: appendLogLine(run.logs, line, 6) });
  };

  emitRun(run);

  const extStore = useExtensionStore.getState();
  const total = run.extensionTasks.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) return run;
    const task = run.extensionTasks[i]!;
    if (task.status === 'done' || task.status === 'skipped') continue;

    const extName = task.ref.name || task.ref.id;
    let succeeded = false;
    let lastError = '';
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) return run;

      const updatedTasks = run.extensionTasks.map((item, idx) =>
        idx === i
          ? { ...item, status: 'running' as const, retries: attempt - 1, progress: 20 * attempt }
          : item,
      );
      emitRun({ ...run, extensionTasks: updatedTasks });
      if (attempt === 1) {
        log(t('Installing {0} ({1}/{2})…', extName, i + 1, total));
      } else {
        log(t('Retrying {0} ({1}/{2})…', extName, attempt, maxAttempts));
      }

      const candidateKey = formatExtensionKey(task.ref);
      const res = await extStore.installFromId(candidateKey);
      if (res.ok) {
        // If the extension was already installed but disabled, enable it immediately.
        const currentRec = useExtensionStore.getState().records[res.id];
        if (currentRec?.state === 'installed-disabled') {
          log(t('Enabling {0}…', extName));
          await useExtensionStore.getState().enable(res.id);
          log(t('Enabled {0}.', extName));
        } else {
          log(t('Installed {0}.', extName));
        }
        succeeded = true;
        const doneTasks = run.extensionTasks.map((item, idx) =>
          idx === i
            ? { ...item, status: 'done' as const, resolvedId: res.id, progress: 100, error: undefined }
            : item,
        );
        emitRun({ ...run, extensionTasks: doneTasks });
        break;
      }

      lastError = res.error || t('Install failed');
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }

    if (!succeeded) {
      const failTasks = run.extensionTasks.map((item, idx) =>
        idx === i
          ? { ...item, status: 'failed' as const, error: lastError, retries: maxAttempts }
          : item,
      );
      emitRun({ ...run, extensionTasks: failTasks });
      log(t('Failed to install {0}: {1}', extName, lastError));
    }
  }

  const anyFailed = run.extensionTasks.some((task) => task.status === 'failed');
  emitRun({
    ...run,
    stage: anyFailed ? 'failed' : 'done',
    steps: {
      ...run.steps,
      extensions: {
        status: run.extensionTasks.length === 0 ? 'skipped' : anyFailed ? 'failed' : 'done',
        retries: 0,
        error: anyFailed ? t('Some extensions failed to install') : undefined,
      },
    },
  });
  emitExtensionSummaryNotification(run);
  return run;
}

export async function retryFailedTemplateExtensions(callbacks?: {
  onRunUpdate?: (run: TemplateSetupRun) => void;
}): Promise<TemplateSetupRun | null> {
  const current = useTemplateStore.getState().activeSetupRun;
  if (!current) return null;
  const resetTasks = current.extensionTasks.map((task) =>
    task.status === 'failed' ? { ...task, status: 'pending' as const, error: undefined } : task,
  );
  return runStageBExtensions({ ...current, extensionTasks: resetTasks }, undefined, callbacks);
}

export async function runTemplateSetup(
  options: CreateTemplateOptions,
): Promise<{ ok: boolean; projectPath: string; error?: string }> {
  if (isSetupRunning) {
    return { ok: false, projectPath: '', error: t('Another template setup is already running.') };
  }

  isSetupRunning = true;
  const controller = new AbortController();
  activeSetupAbort = controller;
  const signal = options.signal ?? controller.signal;

  const isBlankTemplate = options.template.kind === 'blank';
  const blankFileName = isBlankTemplate
    ? buildBlankFileName(options.projectName, options.blankExtension || options.template.defaultBlankExtension || '.txt')
    : '';
  const configuredRoot = useSettingsStore.getState().settings['templates.defaultSaveFolder'];
  const rawDisplayPath = typeof configuredRoot === 'string' && configuredRoot.trim().length > 0;
  const { parentDir, fullPath } = isBlankTemplate
    ? resolveProjectFolderPath(
        options.msProjectsRoot,
        options.customFolderPath,
        'files',
        blankFileName,
        { rawDisplayPath },
      )
    : resolveProjectFolderPath(
        options.msProjectsRoot,
        options.customFolderPath,
        options.template.category,
        options.projectName,
        { rawDisplayPath },
      );

  let run = createInitialRun(options, fullPath);
  const pushLog = (line: string) => {
    run = { ...run, logs: appendLogLine(run.logs, line, 6) };
    options.onLog?.(line);
    options.onRunUpdate?.(run);
    useTemplateStore.getState().setActiveSetupRun(run);
  };
  const updateStep = (
    key: keyof TemplateSetupRun['steps'],
    patch: Partial<TemplateSetupRun['steps'][typeof key]>,
  ) => {
    run = {
      ...run,
      steps: {
        ...run.steps,
        [key]: { ...run.steps[key], ...patch },
      },
    };
    options.onRunUpdate?.(run);
    useTemplateStore.getState().setActiveSetupRun(run);
  };

  try {
    if (isBlankTemplate) {
      // Single blank file flow: skip terminal setup & workspace replacement prompt
      updateStep('mkdir', { status: 'running' });
      pushLog(t('Creating {0}…', blankFileName));
      await ensureDirRecursive(parentDir);
      const existing = await listExistingFolderNames(parentDir);
      if (existing.some((n) => n.toLowerCase() === blankFileName.toLowerCase())) {
        const msg = t('File already exists');
        updateStep('mkdir', { status: 'failed', error: msg });
        throw new Error(msg);
      }
      updateStep('mkdir', { status: 'done' });

      updateStep('scaffold', { status: 'running' });
      await writeProjectFile(fullPath, '');
      updateStep('scaffold', { status: 'done' });

      updateStep('open', { status: 'running' });
      if (options.openFolderAfterCreate && !useExplorerStore.getState().workspacePath) {
        useExplorerStore.getState().setWorkspace('files', parentDir);
      }
      useExplorerStore.getState().triggerRefresh();
      pushLog(t('Opening {0}…', blankFileName));
      useTabStore.getState().addTab({
        id: fullPath,
        type: 'code',
        title: blankFileName,
        filePath: fullPath,
      });
      updateStep('open', { status: 'done' });

      if (run.extensionTasks.length > 0) {
        run = await runStageBExtensions(run, signal, {
          onRunUpdate: (nextRun) => {
            run = nextRun;
            options.onRunUpdate?.(nextRun);
          },
          pushLog,
        });
      } else {
        run = { ...run, stage: 'done' };
        useTemplateStore.getState().setActiveSetupRun(run);
        options.onRunUpdate?.(run);
        emitExtensionSummaryNotification(run);
      }

      isSetupRunning = false;
      activeSetupAbort = null;
      return { ok: true, projectPath: fullPath };
    }

    // Check if replacing an already-open workspace
    const currentWorkspace = useExplorerStore.getState().workspacePath;
    if (options.openFolderAfterCreate && currentWorkspace && currentWorkspace !== fullPath) {
      const replaceBtn = t('Replace workspace');
      const cancelBtn = t('Cancel');
      const choice = await useModalStore.getState().showModal({
        title: t('Replace current workspace?'),
        message: t(
          'A project folder is already open. Replace it with "{0}"?',
          options.projectName,
        ),
        iconName: 'folder',
        buttons: [replaceBtn, cancelBtn],
      });
      if (choice !== replaceBtn) {
        run = { ...run, stage: 'cancelled' };
        useTemplateStore.getState().setActiveSetupRun(run);
        return { ok: false, projectPath: fullPath, error: t('Cancelled') };
      }
    }

    // Step 1: Terminal runtime ensure
    updateStep('terminal', { status: 'running' });
    const termRes = await ensureTerminalFacade(options.runtime, pushLog, signal);
    if (!termRes.ok) {
      updateStep('terminal', { status: 'failed', error: termRes.error });
      throw new Error(termRes.error || t('Terminal setup failed'));
    }
    updateStep('terminal', { status: 'done' });

    if (signal.aborted) throw new Error(t('Setup cancelled'));

    // Step 2: Atomic mkdir
    updateStep('mkdir', { status: 'running' });
    pushLog(t('Creating folder {0}…', options.projectName));
    await ensureDirRecursive(parentDir);
    const existing = await listExistingFolderNames(parentDir);
    if (existing.some((n) => n.toLowerCase() === options.projectName.trim().toLowerCase())) {
      const msg = t('Folder already exists');
      updateStep('mkdir', { status: 'failed', error: msg });
      throw new Error(msg);
    }
    await ensureDirRecursive(fullPath);
    updateStep('mkdir', { status: 'done' });

    if (signal.aborted) throw new Error(t('Setup cancelled'));

    // Step 3: Scaffold files
    const scaffoldCommand = resolveTemplateScaffoldCommand(
      options.template,
      options.projectName.trim(),
      options.selectedChoices,
    );
    const placeholderVars = {
      projectName: options.projectName.trim(),
      choices: options.selectedChoices,
    };

    const skipPreScaffoldFiles = shouldSkipPreScaffoldFiles(scaffoldCommand);

    updateStep('scaffold', { status: 'running' });
    if (options.sourceMode === 'vite' && options.template.vite?.supported) {
      const variant = options.viteVariant || options.template.vite.template;
      pushLog(
        t('Scaffolding via Vite ({0}) — run `npm create vite@latest` in terminal.', variant),
      );
      await writeProjectFile(
        `${fullPath}/README.md`,
        `# ${options.projectName}\n\nRun this command inside Terminal to complete Vite scaffolding:\n\n\`\`\`bash\nnpm create vite@latest . -- --template ${variant}\nnpm install\nnpm run dev\n\`\`\`\n`,
      );
    } else if (skipPreScaffoldFiles) {
      pushLog(t('Keeping project directory clean for create-expo-app…'));
    } else if (options.template.files.bundledFiles?.length) {
      for (const file of options.template.files.bundledFiles) {
        if (signal.aborted) throw new Error(t('Setup cancelled'));
        const content = interpolateTemplatePlaceholders(file.content, placeholderVars);
        pushLog(t('Writing {0}…', file.path));
        await writeProjectFile(`${fullPath}/${file.path}`, content);
      }
    } else if (options.template.kind === 'terminal-scaffold' || scaffoldCommand) {
      await writeProjectFile(
        `${fullPath}/README.md`,
        `# ${options.projectName}\n\nScaffolding command:\n\n\`\`\`bash\n${scaffoldCommand || ''}\n\`\`\`\n`,
      );
    } else {
      throw new Error(
        t('Remote template package is not cached yet. Connect to the internet and try again.'),
      );
    }
    updateStep('scaffold', { status: 'done' });

    // Step 4: Auto-trust created project folder & persist workspace-only terminal override if needed
    updateStep('trust', { status: 'running' });
    pushLog(t('Trusting project folder…'));
    setWorkspaceTrusted(fullPath, true);
    const chosenExecMode = options.runtime === 'native' ? 'native' : 'proot';
    const settingsState = useSettingsStore.getState();
    const globalUserMode =
      settingsState.userOverrides?.['terminal.defaultExecMode'] ??
      settingsState.settings?.['terminal.defaultExecMode'] ??
      'proot';
    if (chosenExecMode !== globalUserMode) {
      const folderName = workspaceConfigService.getConfigFolderName(settingsState.settings);
      const existingWs = await workspaceConfigService.readWorkspaceSettings(fullPath, folderName);
      await workspaceConfigService.writeWorkspaceSettings(
        fullPath,
        { ...existingWs, 'terminal.defaultExecMode': chosenExecMode },
        {
          folderName,
          ignoreLocal: settingsState.settings?.['workbench.workspace.gitignoreLocal'] !== false,
          ignoreConfigFolder: Boolean(settingsState.settings?.['workbench.workspace.gitignoreConfigFolder']),
        },
      );
      pushLog(
        t(
          'Saved workspace terminal: {0} (global setting unchanged).',
          options.runtime === 'native' ? 'Native' : 'Alpine',
        ),
      );
    }
    updateStep('trust', { status: 'done' });

    // Step 5: Open workspace & main file
    updateStep('open', { status: 'running' });
    const mainFilePath = `${fullPath}/${options.template.mainFile}`;
    if (options.openFolderAfterCreate) {
      pushLog(t('Opening workspace…'));
      useExplorerStore.getState().setWorkspace(options.projectName.trim(), fullPath);
      useExplorerStore.getState().triggerRefresh();
    }
    if (options.template.mainFile && !skipPreScaffoldFiles) {
      pushLog(t('Opening {0}…', options.template.mainFile));
      useTabStore.getState().addTab({
        id: mainFilePath,
        type: 'code',
        title: options.template.mainFile.split('/').pop() || options.template.mainFile,
        filePath: mainFilePath,
      });
    }
    updateStep('open', { status: 'done' });

    // Optional terminal-driven scaffold execution (e.g. Mono Studio Extension via @monostudio/msce, Expo)
    if (scaffoldCommand && (options.template.kind === 'terminal-scaffold' || options.sourceMode === 'bundled')) {
      const preparedCmd = prepareScaffoldCommand(scaffoldCommand, options.runtime);
      pushLog(t('Launching terminal: {0}', scaffoldCommand));
      const execMode = options.runtime === 'native' ? 'native' : 'proot';
      const spawnRes = useTerminalStore.getState().requestSpawn(execMode, {
        title: options.projectName.trim() || getTitleText(options.template.title),
        workingDir: fullPath,
      });
      if (spawnRes.ok && spawnRes.id) {
        useTerminalStore.getState().setActive(spawnRes.id);
        terminalProcessRegistry.enqueueOrWrite(spawnRes.id, `cd "${fullPath.replace(/"/g, '\\"')}" && ${preparedCmd}\r`);
        useTermisStore.getState().openTermis('terminal', 'auto');
      } else {
        // Fallback: open Termis so user can run it in the active terminal
        const activeId = useTerminalStore.getState().activeId;
        if (activeId) {
          terminalProcessRegistry.enqueueOrWrite(activeId, `cd "${fullPath.replace(/"/g, '\\"')}" && ${preparedCmd}\r`);
        }
        useTermisStore.getState().openTermis('terminal', 'auto');
      }
    }

    // Stage B: install selected extensions with live progress before completing setup
    if (run.extensionTasks.length > 0) {
      run = await runStageBExtensions(run, signal, {
        onRunUpdate: (nextRun) => {
          run = nextRun;
          options.onRunUpdate?.(nextRun);
        },
        pushLog,
      });
    } else {
      run = { ...run, stage: 'done' };
      useTemplateStore.getState().setActiveSetupRun(run);
      options.onRunUpdate?.(run);
      emitExtensionSummaryNotification(run);
    }

    isSetupRunning = false;
    activeSetupAbort = null;

    // Show Preferences once after manual flow if not seen yet (after extensions finish so progress is never covered)
    if (!options.isAutoFlow && !useTemplateStore.getState().preferencesShown) {
      useTemplateStore.getState().setPreferencesOpen(true);
    }

    return { ok: true, projectPath: fullPath };
  } catch (err: any) {
    isSetupRunning = false;
    activeSetupAbort = null;
    const msg = err?.message || t('Template setup failed');
    run = { ...run, stage: 'failed', error: msg };
    useTemplateStore.getState().setActiveSetupRun(run);
    options.onRunUpdate?.(run);
    return { ok: false, projectPath: fullPath, error: msg };
  }
}

export function getSuggestedExtensionDisplayNames(refs: TemplateExtensionRef[]): string {
  if (!refs || refs.length === 0) return '';
  return refs.map((r) => r.name || r.id.split('.').pop() || r.id).join(' · ');
}
