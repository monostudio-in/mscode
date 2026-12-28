// packages/app/src/features/templates/components/TemplateDetailView.tsx
// Slide-in Template Detail page: Terminal radio, Setup progress, Location picker,
// Project Name modal with live availability check, Suggested extensions, optional Vite toggle.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ProjectSourceMode,
  TemplateBlankExtensionOption,
  TemplateDefinition,
  TemplateRuntime,
  TemplateSetupRun,
} from '../types';
import {
  DEFAULT_MS_PROJECTS_PATH,
  buildBlankFileName,
  formatExtensionKey,
  getDefaultChoiceSelections,
  getLocalizedTemplateText,
  normalizeBlankExtension,
  resolveProjectFolderPath,
  resolveTemplateRuntimeState,
  resolveTemplateScaffoldCommand,
  suggestNextProjectName,
  validateProjectName,
} from '../templateHelpers';
import {
  listExistingFolderNames,
  resolveMsProjectsRoot,
  retryFailedTemplateExtensions,
  runTemplateSetup,
} from '../templateSetupService';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTerminalOnboardingStore } from '@/features/termis/components/terminal/onboarding/terminalOnboardingStore';
import { isTerminalEnvironmentReady } from '@/features/termis/components/terminal/core/terminalSetupManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { Modal } from '@/ui/components/Modal/Modal';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { Button } from '@/ui/components/Button/Button';
import { t, useLocale } from '@/core/l10n';

const DEFAULT_BLANK_EXTENSIONS: TemplateBlankExtensionOption[] = [
  { ext: '.txt', label: 'Plain Text' },
  { ext: '.md', label: 'Markdown' },
  { ext: '.js', label: 'JavaScript' },
  { ext: '.ts', label: 'TypeScript' },
  { ext: '.tsx', label: 'React TSX' },
  { ext: '.jsx', label: 'React JSX' },
  { ext: '.py', label: 'Python' },
  { ext: '.html', label: 'HTML' },
  { ext: '.css', label: 'CSS' },
  { ext: '.json', label: 'JSON' },
  { ext: '.sql', label: 'SQL' },
  { ext: '.php', label: 'PHP' },
  { ext: '.java', label: 'Java' },
  { ext: '.kt', label: 'Kotlin' },
  { ext: '.dart', label: 'Dart' },
  { ext: '.rs', label: 'Rust' },
  { ext: '.cpp', label: 'C++' },
  { ext: '.c', label: 'C' },
  { ext: '.sh', label: 'Shell / Bash' },
  { ext: '.vue', label: 'Vue' },
  { ext: '.xml', label: 'XML' },
  { ext: '.yaml', label: 'YAML' },
  { ext: '.svg', label: 'SVG' },
  { ext: '.csv', label: 'CSV' },
];

interface TemplateDetailViewProps {
  template: TemplateDefinition;
  onBack: () => void;
  onCompleted: () => void;
}

export const TemplateDetailView: React.FC<TemplateDetailViewProps> = ({
  template,
  onBack,
  onCompleted,
}) => {
  const locale = useLocale();
  const title = getLocalizedTemplateText(template.title, locale);
  const desc = getLocalizedTemplateText(template.description, locale);
  const terminalCompleted = useTerminalOnboardingStore((s) => s.completed);
  const settingsDefaultExecMode = useSettingsStore(
    (s) => s.userOverrides?.['terminal.defaultExecMode'] ?? s.settings['terminal.defaultExecMode'],
  );
  const defaultSaveFolder = useSettingsStore((s) =>
    typeof s.settings['templates.defaultSaveFolder'] === 'string'
      ? s.settings['templates.defaultSaveFolder'].trim()
      : '',
  );
  const hasCustomDefaultSaveFolder = defaultSaveFolder.length > 0;
  const isBlankTemplate = template.kind === 'blank';
  const blankExtensionOptions = useMemo(
    () =>
      template.blankExtensions && template.blankExtensions.length > 0
        ? template.blankExtensions
        : DEFAULT_BLANK_EXTENSIONS,
    [template.blankExtensions],
  );
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string>>(() =>
    getDefaultChoiceSelections(template),
  );
  const [blankExtension, setBlankExtension] = useState<string>(() =>
    normalizeBlankExtension(template.defaultBlankExtension, '.txt'),
  );
  const [extPickerOpen, setExtPickerOpen] = useState(false);
  const [extPickerQuery, setExtPickerQuery] = useState('');

  const [msProjectsRoot, setMsProjectsRoot] = useState(DEFAULT_MS_PROJECTS_PATH);
  const [customFolderPath, setCustomFolderPath] = useState<string | null>(null);
  const [existingNames, setExistingNames] = useState<string[]>([]);
  const [projectName, setProjectName] = useState(
    isBlankTemplate ? 'untitled' : `${template.namePrefix || template.id}_1`,
  );
  const [runtimeOverride, setRuntimeOverride] = useState<TemplateRuntime | null>(null);
  const runtimeState = useMemo(
    () =>
      resolveTemplateRuntimeState(
        template,
        typeof settingsDefaultExecMode === 'string' ? settingsDefaultExecMode : null,
        runtimeOverride,
      ),
    [template, settingsDefaultExecMode, runtimeOverride],
  );
  const runtime: TemplateRuntime = runtimeState.effectiveRuntime;
  const [openFolderAfterCreate, setOpenFolderAfterCreate] = useState(true);
  const [selectedExtIds, setSelectedExtIds] = useState<string[]>(() =>
    template.extensions.map((e) => formatExtensionKey(e)),
  );
  const [sourceMode, setSourceMode] = useState<ProjectSourceMode>('bundled');
  const [viteVariant, setViteVariant] = useState<string>(template.vite?.template || '');
  const [userTouchedControl, setUserTouchedControl] = useState(false);

  const [nameModalOpen, setNameModalOpen] = useState(false);
  const [draftName, setDraftName] = useState(projectName);
  const [availabilityChecking, setAvailabilityChecking] = useState(false);
  const [availabilityResult, setAvailabilityResult] = useState<{ valid: boolean; message?: string }>({
    valid: true,
  });

  const [isRunning, setIsRunning] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [liveRun, setLiveRun] = useState<TemplateSetupRun | null>(null);
  const [extFinishState, setExtFinishState] = useState<'none' | 'done' | 'partial-fail'>('none');
  const [nativeRuntimeReady, setNativeRuntimeReady] = useState<boolean | null>(null);
  const mountedRef = useRef(true);
  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoCloseTimerRef.current) clearTimeout(autoCloseTimerRef.current);
    };
  }, []);

  const terminalStepStatus = liveRun?.steps.terminal.status;

  useEffect(() => {
    let active = true;
    const execMode = runtime === 'native' ? 'native' : 'proot';
    void isTerminalEnvironmentReady(execMode).then((ready) => {
      if (active) setNativeRuntimeReady(ready);
    });
    return () => {
      active = false;
    };
  }, [runtime, terminalStepStatus]);

  const markTouched = useCallback(() => setUserTouchedControl(true), []);

  const effectiveCategory = isBlankTemplate ? 'files' : template.category;
  const blankFileName = useMemo(
    () => (isBlankTemplate ? buildBlankFileName(projectName, blankExtension) : ''),
    [isBlankTemplate, projectName, blankExtension],
  );
  const scaffoldCommandPreview = useMemo(
    () => resolveTemplateScaffoldCommand(template, projectName.trim(), selectedChoices),
    [template, projectName, selectedChoices],
  );

  const filteredBlankExtOptions = useMemo(() => {
    const q = extPickerQuery.trim().toLowerCase();
    if (!q) return blankExtensionOptions;
    return blankExtensionOptions.filter(
      (o) => o.ext.toLowerCase().includes(q) || o.label.toLowerCase().includes(q),
    );
  }, [blankExtensionOptions, extPickerQuery]);

  // Resolve MS Projects root & existing folder names for initial auto-suggested name
  useEffect(() => {
    let active = true;
    void (async () => {
      const root = await resolveMsProjectsRoot();
      if (!active) return;
      setMsProjectsRoot(root);
      const { parentDir } = resolveProjectFolderPath(root, null, effectiveCategory, '', {
        rawDisplayPath: hasCustomDefaultSaveFolder,
      });
      const names = await listExistingFolderNames(parentDir);
      if (!active) return;
      setExistingNames(names);
      if (isBlankTemplate) {
        const prefix = template.namePrefix || 'untitled';
        const baseNames = names.map((n) => n.replace(/\.[^.]+$/, ''));
        const suggested = suggestNextProjectName(prefix, baseNames);
        setProjectName(suggested);
        setDraftName(suggested);
      } else {
        const suggested = suggestNextProjectName(template.namePrefix || template.id, names);
        setProjectName(suggested);
        setDraftName(suggested);
      }
    })();
    return () => {
      active = false;
    };
  }, [effectiveCategory, isBlankTemplate, template.id, template.namePrefix, defaultSaveFolder, hasCustomDefaultSaveFolder]);

  // Refresh existing folder names whenever custom folder changes
  useEffect(() => {
    let active = true;
    void (async () => {
      const { parentDir } = resolveProjectFolderPath(
        msProjectsRoot,
        customFolderPath,
        effectiveCategory,
        '',
      );
      const names = await listExistingFolderNames(parentDir);
      if (!active) return;
      setExistingNames(names);
    })();
    return () => {
      active = false;
    };
  }, [customFolderPath, msProjectsRoot, effectiveCategory]);

  // Debounced (250ms) live availability check inside Project Name modal
  useEffect(() => {
    if (!nameModalOpen) return;
    setAvailabilityChecking(true);
    const timer = setTimeout(() => {
      const targetName = isBlankTemplate ? buildBlankFileName(draftName, blankExtension) : draftName;
      const res = validateProjectName(targetName, existingNames);
      setAvailabilityResult({
        valid: res.valid,
        message: res.message ? t(res.message) : t('Available'),
      });
      setAvailabilityChecking(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [draftName, existingNames, nameModalOpen, isBlankTemplate, blankExtension]);

  const resolvedLocation = useMemo(
    () =>
      resolveProjectFolderPath(
        msProjectsRoot,
        customFolderPath,
        effectiveCategory,
        isBlankTemplate ? blankFileName : projectName,
        { rawDisplayPath: hasCustomDefaultSaveFolder },
      ),
    [msProjectsRoot, customFolderPath, effectiveCategory, isBlankTemplate, blankFileName, projectName, hasCustomDefaultSaveFolder],
  );

  const nameValidation = useMemo(
    () =>
      validateProjectName(
        isBlankTemplate ? blankFileName : projectName,
        existingNames,
      ),
    [isBlankTemplate, blankFileName, projectName, existingNames],
  );

  const isUnsupportedRuntime = !isBlankTemplate && !template.runtimes.supported.includes(runtime);

  const handlePickFolder = async () => {
    markTouched();
    const picked = await useFilePickerStore.getState().showPicker({
      mode: 'folder',
      title: t('Choose project location'),
      icon: 'folder',
      buttonText: t('Select Folder'),
      defaultPath: customFolderPath || msProjectsRoot,
    });
    if (picked) {
      setCustomFolderPath(picked);
    }
  };

  const handleToggleExt = (key: string) => {
    if (isRunning) return;
    markTouched();
    setSelectedExtIds((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const handleOpenNameModal = () => {
    setDraftName(projectName);
    setNameModalOpen(true);
  };

  const handleSaveName = () => {
    const targetName = isBlankTemplate ? buildBlankFileName(draftName, blankExtension) : draftName;
    const res = validateProjectName(targetName, existingNames);
    if (!res.valid) return;
    markTouched();
    setProjectName(draftName.trim());
    setNameModalOpen(false);
  };

  const handleStartSetup = async () => {
    if (isRunning) return;
    if (extFinishState === 'partial-fail') {
      onCompleted();
      return;
    }
    const valid = validateProjectName(isBlankTemplate ? blankFileName : projectName, existingNames);
    if (!valid.valid) {
      setSetupError(valid.message ? t(valid.message) : t('Invalid project name'));
      setNameModalOpen(true);
      return;
    }

    setSetupError(null);
    setExtFinishState('none');
    setIsRunning(true);

    let latestRun: TemplateSetupRun | null = null;
    const res = await runTemplateSetup({
      template,
      projectName: projectName.trim(),
      customFolderPath,
      msProjectsRoot,
      runtime,
      sourceMode,
      viteVariant: template.vite?.supported ? viteVariant || template.vite.template : undefined,
      selectedChoices,
      blankExtension: isBlankTemplate ? blankExtension : undefined,
      selectedExtensionIds: selectedExtIds,
      openFolderAfterCreate,
      isAutoFlow: !userTouchedControl,
      onRunUpdate: (nextRun) => {
        latestRun = nextRun;
        if (mountedRef.current) setLiveRun(nextRun);
      },
    });

    if (!mountedRef.current) return;
    setIsRunning(false);

    if (res.ok) {
      const currentRun = latestRun as TemplateSetupRun | null;
      const tasks = currentRun?.extensionTasks ?? [];
      const anyFailed = tasks.some((task) => task.status === 'failed');
      if (anyFailed) {
        setExtFinishState('partial-fail');
        setSetupError(t('Some extensions failed to install. Retry below or continue to your project.'));
      } else if (tasks.length > 0) {
        setExtFinishState('done');
        autoCloseTimerRef.current = setTimeout(() => {
          if (mountedRef.current) onCompleted();
        }, 700);
      } else {
        onCompleted();
      }
    } else if (res.error && res.error !== t('Cancelled')) {
      setSetupError(res.error);
    }
  };

  const handleRetryExtensions = async () => {
    if (isRunning) return;
    setSetupError(null);
    setIsRunning(true);
    const updated = await retryFailedTemplateExtensions({
      onRunUpdate: (nextRun) => {
        if (mountedRef.current) setLiveRun(nextRun);
      },
    });
    if (!mountedRef.current) return;
    setIsRunning(false);
    if (updated && updated.extensionTasks.some((task) => task.status === 'failed')) {
      setExtFinishState('partial-fail');
      setSetupError(t('Some extensions failed to install. Retry below or continue to your project.'));
    } else {
      setExtFinishState('done');
      autoCloseTimerRef.current = setTimeout(() => {
        if (mountedRef.current) onCompleted();
      }, 650);
    }
  };

  const handleContinueInBackground = () => {
    const remaining = liveRun?.extensionTasks.filter((tk) => tk.status === 'pending' || tk.status === 'running').length ?? 0;
    if (remaining > 0) {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Installing extensions'),
        message: t('{0} extension(s) are still installing in the background.', remaining),
        source: 'Templates',
      });
    }
    onCompleted();
  };

  const extTasks = useMemo(() => liveRun?.extensionTasks ?? [], [liveRun?.extensionTasks]);
  const extDoneCount = extTasks.filter((tk) => tk.status === 'done').length;
  const extFailedCount = extTasks.filter((tk) => tk.status === 'failed').length;
  const isInstallingExtensions = isRunning && liveRun?.stage === 'stageB' && extTasks.length > 0;
  const extStatusByKey = useMemo(() => {
    const map = new Map<string, TemplateSetupRun['extensionTasks'][number]>();
    for (const tk of extTasks) {
      map.set(formatExtensionKey(tk.ref), tk);
    }
    return map;
  }, [extTasks]);

  const isSettingUpTerminal = isRunning && terminalStepStatus === 'running';
  const terminalStepFailed = terminalStepStatus === 'failed';
  const effectiveTerminalReady =
    (terminalCompleted && nativeRuntimeReady !== false) || terminalStepStatus === 'done';

  const fabLabel = isSettingUpTerminal
    ? t('Setting up terminal…')
    : isInstallingExtensions
      ? t('Installing extensions ({0}/{1})…', Math.min(extDoneCount + extFailedCount + 1, extTasks.length), extTasks.length)
      : isRunning
        ? t('Setting up…')
        : terminalStepFailed
          ? t('Retry setup')
          : extFinishState === 'done'
            ? t('Ready!')
            : extFinishState === 'partial-fail'
              ? t('Open project')
              : userTouchedControl
                ? t('Create')
                : t('Auto setup');

  const setupComplete = effectiveTerminalReady && (!liveRun || terminalStepStatus === 'done');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header */}
      <div className="ms-tpl-detail-header">
        <button
          type="button"
          className="ms-tpl-icon-btn"
          onClick={onBack}
          aria-label={t('Back')}
        >
          <Icon name="arrow-left" size={18} />
        </button>
        <div className="ms-tpl-detail-heading">
          <div className="ms-tpl-detail-title">{title}</div>
          {desc && <div className="ms-tpl-detail-sub">{desc}</div>}
        </div>
      </div>

      {/* Scrollable Sections */}
      <div className="ms-tpl-detail-scroll">
        {/* 1. Terminal Runtime (skipped for single blank files) */}
        {!isBlankTemplate && (
          <div className="ms-tpl-row">
            <div className="ms-tpl-row-icon">
              <Icon name="terminal" size={16} />
            </div>
            <div className="ms-tpl-row-content">
              <div className="ms-tpl-row-title">
                {t('Terminal')}
                {effectiveTerminalReady && !isSettingUpTerminal && !terminalStepFailed && (
                  <span className="ms-tpl-ok-note">✓ {t('Ready')}</span>
                )}
              </div>

              {(['alpine', 'native'] as TemplateRuntime[]).map((rt) => {
                const isDisabled = runtimeState.isRuntimeDisabled(rt);
                const selected = !isDisabled && runtime === rt;
                const isRec = !isDisabled && template.runtimes.recommended === rt;
                const isSupported = !isDisabled && template.runtimes.supported.includes(rt);
                return (
                  <div
                    key={rt}
                    role="radio"
                    aria-checked={selected}
                    aria-disabled={isDisabled || undefined}
                    tabIndex={isDisabled ? -1 : 0}
                    className={`ms-tpl-radio-option${selected ? ' ms-tpl-radio-option--selected' : ''}${isDisabled ? ' ms-tpl-radio-option--disabled' : ''}`}
                    onClick={() => {
                      if (isDisabled) return;
                      markTouched();
                      setRuntimeOverride(rt);
                    }}
                    onKeyDown={(e) => {
                      if (isDisabled) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        markTouched();
                        setRuntimeOverride(rt);
                      }
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span>{rt === 'alpine' ? t('Alpine') : t('Native')}</span>
                        {isDisabled && (
                          <span style={{ fontSize: '10px', color: 'var(--ms-text-faded)', fontWeight: 500 }}>
                            {t('Unavailable')}
                          </span>
                        )}
                        {isRec && (
                          <span style={{ fontSize: '10px', color: 'var(--ms-accent)', fontWeight: 600 }}>
                            {t('Recommended')}
                          </span>
                        )}
                        {!isDisabled && !isSupported && (
                          <span style={{ fontSize: '10px', color: 'var(--ms-warning, #e5b822)' }}>
                            {t('Limited support')}
                          </span>
                        )}
                      </div>
                      <div className="ms-tpl-row-desc" style={{ marginTop: '2px' }}>
                        {isDisabled
                          ? t('Disabled for this template.')
                          : rt === 'alpine'
                            ? t('Recommended for beginners & web/scripting; sandboxed, small.')
                            : t('For Dart, Java, Kotlin & advanced; faster bootstrap.')}
                      </div>
                    </div>
                    <div className={`ms-tpl-radio-dot${selected ? ' ms-tpl-radio-dot--checked' : ''}`} />
                  </div>
                );
              })}

              <div className="ms-tpl-row-desc">
                {t('You selected {0} terminal.', runtime === 'alpine' ? t('Alpine') : t('Native'))}
              </div>
              {isUnsupportedRuntime && (
                <div className="ms-tpl-warn-note">
                  <Icon name="warning" size={13} />
                  <span>{t('This template works best with {0}.', template.runtimes.recommended === 'alpine' ? t('Alpine') : t('Native'))}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. Setup Terminal Status */}
        {!isBlankTemplate && (
          <div className="ms-tpl-row">
            <div className="ms-tpl-row-icon">
              <Icon name="gear" size={16} />
            </div>
            <div className="ms-tpl-row-content">
              <div className="ms-tpl-row-title" style={{ justifyContent: 'space-between' }}>
                <span>{t('Setup terminal')}</span>
                {isRunning ? (
                  <span className="ms-tpl-ring" aria-label={t('Setting up…')} />
                ) : setupComplete ? (
                  <span className="ms-tpl-ok-note">✓ {t('Set up complete')}</span>
                ) : null}
              </div>
              <div className="ms-tpl-row-desc">
                {isSettingUpTerminal
                  ? t('Installing {0} terminal environment first (may take a minute on first launch). Extensions will install right after.', runtime === 'alpine' ? t('Alpine') : t('Native'))
                  : setupComplete
                    ? t('Runtime is configured and ready for projects.')
                    : t('Sets up the selected terminal environment first before opening your project or installing extensions.')}
              </div>
              {liveRun && liveRun.logs.length > 0 && (isRunning || isInstallingExtensions || setupError || extFinishState === 'done') && (
                <div className="ms-tpl-log-box" role="log">
                  {liveRun.logs.map((line, i) => (
                    <div
                      key={`${i}-${line}`}
                      style={{ opacity: Math.max(0.45, (i + 1) / liveRun.logs.length) }}
                    >
                      {line}
                    </div>
                  ))}
                </div>
              )}
              {setupError && (
                <div className="ms-tpl-err-note">
                  <Icon name="error" size={13} />
                  <span>{setupError}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2b. Template Choice Groups (e.g. Mono Studio Extension @monostudio/msce templates) */}
        {Array.isArray(template.choices) &&
          template.choices.map((group) => {
            const groupTitle = getLocalizedTemplateText(group.title, locale);
            const groupDesc = getLocalizedTemplateText(group.description, locale);
            const selectedVal = selectedChoices[group.id] ?? group.defaultValue ?? group.options[0]?.value ?? '';
            return (
              <div key={group.id} className="ms-tpl-row">
                <div className="ms-tpl-row-icon">
                  <Icon name="layers" size={16} />
                </div>
                <div className="ms-tpl-row-content">
                  <div className="ms-tpl-row-title">{groupTitle}</div>
                  {groupDesc && <div className="ms-tpl-row-desc">{groupDesc}</div>}
                  {group.display === 'select' ? (
                    <select
                      className="ms-tpl-choice-select"
                      value={selectedVal}
                      onChange={(e) => {
                        markTouched();
                        setSelectedChoices((prev) => ({ ...prev, [group.id]: e.target.value }));
                      }}
                    >
                      {group.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {getLocalizedTemplateText(opt.label, locale)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    group.options.map((opt) => {
                      const active = selectedVal === opt.value;
                      const optDesc = getLocalizedTemplateText(opt.description, locale);
                      return (
                        <div
                          key={opt.value}
                          role="radio"
                          aria-checked={active}
                          tabIndex={0}
                          className={`ms-tpl-radio-option${active ? ' ms-tpl-radio-option--selected' : ''}`}
                          onClick={() => {
                            markTouched();
                            setSelectedChoices((prev) => ({ ...prev, [group.id]: opt.value }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              markTouched();
                              setSelectedChoices((prev) => ({ ...prev, [group.id]: opt.value }));
                            }
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '13px', fontWeight: 600 }}>
                              {getLocalizedTemplateText(opt.label, locale)}
                            </div>
                            {optDesc && (
                              <div className="ms-tpl-row-desc" style={{ marginTop: '2px' }}>
                                {optDesc}
                              </div>
                            )}
                          </div>
                          <div className={`ms-tpl-radio-dot${active ? ' ms-tpl-radio-dot--checked' : ''}`} />
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}

        {/* Terminal scaffold command preview */}
        {scaffoldCommandPreview && (
          <div className="ms-tpl-row">
            <div className="ms-tpl-row-icon">
              <Icon name="terminal" size={16} />
            </div>
            <div className="ms-tpl-row-content">
              <div className="ms-tpl-row-title">{t('Scaffold command')}</div>
              <div className="ms-tpl-cmd-preview">{scaffoldCommandPreview}</div>
              <div className="ms-tpl-row-desc">
                {t('Runs automatically inside Terminal after creating your project folder.')}
              </div>
            </div>
          </div>
        )}

        {/* 3. Location */}
        <div className="ms-tpl-row">
          <div className="ms-tpl-row-icon">
            <Icon name="folder" size={16} />
          </div>
          <div className="ms-tpl-row-content">
            <div className="ms-tpl-row-title">{t('Location')}</div>
            <button
              type="button"
              className="ms-tpl-path-btn"
              onClick={() => void handlePickFolder()}
            >
              <span>{resolvedLocation.displayPath}</span>
              <Icon name="edit" size={14} />
            </button>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px', cursor: 'pointer' }}
              onClick={() => {
                markTouched();
                setOpenFolderAfterCreate((v) => !v);
              }}
            >
              <Checkbox
                checked={openFolderAfterCreate}
                onChange={(checked) => {
                  markTouched();
                  setOpenFolderAfterCreate(checked);
                }}
              />
              <span className="ms-tpl-row-desc">
                {isBlankTemplate ? t('Open folder if no workspace is active') : t('Open project folder after create')}
              </span>
            </div>
          </div>
        </div>

        {/* 4. Project Name / Blank File Name + Extension Picker */}
        <div className="ms-tpl-row">
          <div className="ms-tpl-row-icon">
            {isBlankTemplate ? (
              <FileIcon name={blankFileName || `untitled${blankExtension}`} isDir={false} />
            ) : (
              <Icon name="edit" size={16} />
            )}
          </div>
          <div className="ms-tpl-row-content">
            <div className="ms-tpl-row-title">
              {isBlankTemplate ? t('File name') : t('Project name')}
            </div>
            <button type="button" className="ms-tpl-path-btn" onClick={handleOpenNameModal}>
              <span>{isBlankTemplate ? blankFileName : projectName}</span>
              <Icon name="chevron-right" size={14} />
            </button>

            {isBlankTemplate && (
              <>
                <div className="ms-tpl-row-title" style={{ marginTop: '6px' }}>
                  {t('File type / extension')}
                </div>
                <button
                  type="button"
                  className="ms-tpl-ext-trigger"
                  onClick={() => setExtPickerOpen((v) => !v)}
                  aria-expanded={extPickerOpen}
                >
                  <span className="ms-tpl-ext-trigger-left">
                    <FileIcon name={`file${blankExtension}`} isDir={false} />
                    <span className="ms-tpl-ext-mono">{blankExtension}</span>
                    <span style={{ color: 'var(--ms-text-faded)', fontSize: '12px' }}>
                      {blankExtensionOptions.find((o) => o.ext === blankExtension)?.label || t('Custom')}
                    </span>
                  </span>
                  <Icon name={extPickerOpen ? 'chevron-up' : 'chevron-down'} size={15} />
                </button>
                {extPickerOpen && (
                  <>
                    <input
                      type="search"
                      className="ms-tpl-modal-input"
                      style={{ height: '36px', fontSize: '12.5px' }}
                      value={extPickerQuery}
                      placeholder={t('Filter extensions (e.g. .ts, .py, .md)...')}
                      onChange={(e) => setExtPickerQuery(e.target.value)}
                    />
                    <div className="ms-tpl-ext-picker-list" role="listbox" aria-label={t('File extensions')}>
                      {filteredBlankExtOptions.map((opt) => {
                        const active = opt.ext === blankExtension;
                        return (
                          <button
                            key={opt.ext}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={`ms-tpl-ext-picker-item${active ? ' ms-tpl-ext-picker-item--active' : ''}`}
                            onClick={() => {
                              markTouched();
                              setBlankExtension(opt.ext);
                              setExtPickerOpen(false);
                              setExtPickerQuery('');
                            }}
                          >
                            <FileIcon name={`file${opt.ext}`} isDir={false} />
                            <span className="ms-tpl-ext-mono">{opt.ext}</span>
                            <span style={{ color: 'var(--ms-text-faded)', fontSize: '12px', marginLeft: 'auto' }}>
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            {nameValidation.valid ? (
              <div className="ms-tpl-ok-note">✓ {t('Available')}</div>
            ) : (
              <div className="ms-tpl-warn-note">
                ⚠ {nameValidation.message ? t(nameValidation.message) : t('Unavailable')}
              </div>
            )}
            {isBlankTemplate && setupError && (
              <div className="ms-tpl-err-note">
                <Icon name="error" size={13} />
                <span>{setupError}</span>
              </div>
            )}
          </div>
        </div>

        {/* 5. Suggested Extensions (NO Dependencies row) */}
        {template.extensions.length > 0 && (
          <div className="ms-tpl-row">
            <div className="ms-tpl-row-icon">
              <Icon name="extensions" size={16} />
            </div>
            <div className="ms-tpl-row-content">
              <div className="ms-tpl-row-title" style={{ justifyContent: 'space-between' }}>
                <span>{t('Suggested extensions')}</span>
                {isInstallingExtensions ? (
                  <span className="ms-tpl-ext-status ms-tpl-ext-status--running">
                    <span className="ms-tpl-ring ms-tpl-ring--sm" />
                    {t('Installing {0}/{1}…', Math.min(extDoneCount + extFailedCount + 1, extTasks.length), extTasks.length)}
                  </span>
                ) : extFinishState === 'done' && extTasks.length > 0 ? (
                  <span className="ms-tpl-ok-note">✓ {t('Installed ({0}/{1})', extDoneCount, extTasks.length)}</span>
                ) : extFinishState === 'partial-fail' ? (
                  <span className="ms-tpl-err-note">{t('{0} failed', extFailedCount)}</span>
                ) : null}
              </div>
              <div className="ms-tpl-row-desc">
                {t('Selected extensions install right after your project opens with live progress.')}
              </div>
              {template.extensions.map((ext) => {
                const key = formatExtensionKey(ext);
                const checked = selectedExtIds.includes(key);
                const task = extStatusByKey.get(key);
                return (
                  <div
                    key={key}
                    className={`ms-tpl-ext-row${isRunning ? ' ms-tpl-ext-row--locked' : ''}`}
                    onClick={() => handleToggleExt(key)}
                  >
                    <div style={{ paddingTop: '2px' }}>
                      <Checkbox checked={checked} disabled={isRunning} onChange={() => handleToggleExt(key)} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                        <span>{ext.name || ext.id}</span>
                        {task && task.status === 'pending' && (
                          <span className="ms-tpl-ext-status">{t('Queued')}</span>
                        )}
                        {task && task.status === 'running' && (
                          <span className="ms-tpl-ext-status ms-tpl-ext-status--running">
                            <span className="ms-tpl-ring ms-tpl-ring--sm" />
                            {task.retries > 0 ? t('Retrying…') : t('Installing…')}
                          </span>
                        )}
                        {task && task.status === 'done' && (
                          <span className="ms-tpl-ok-note">✓ {t('Installed')}</span>
                        )}
                        {task && task.status === 'failed' && (
                          <span className="ms-tpl-err-note">{t('Failed')}</span>
                        )}
                      </div>
                      {ext.detail && (
                        <div className="ms-tpl-row-desc">{t(ext.detail)}</div>
                      )}
                      {task && task.status === 'failed' && task.error && (
                        <div className="ms-tpl-err-note" style={{ marginTop: '2px' }}>
                          {task.error}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {extFinishState === 'partial-fail' && !isRunning && (
                <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                  <button
                    type="button"
                    className="ms-tpl-btn"
                    onClick={() => void handleRetryExtensions()}
                  >
                    {t('Retry failed')}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. Project Source (Vite-supported templates only) */}
        {template.vite?.supported && (
          <div className="ms-tpl-row">
            <div className="ms-tpl-row-icon">
              <Icon name="layers" size={16} />
            </div>
            <div className="ms-tpl-row-content">
              <div className="ms-tpl-row-title">{t('Project source')}</div>
              <div className="ms-tpl-segmented" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === 'bundled'}
                  className={sourceMode === 'bundled' ? 'active' : ''}
                  onClick={() => {
                    markTouched();
                    setSourceMode('bundled');
                  }}
                >
                  {t('Bundled')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === 'vite'}
                  className={sourceMode === 'vite' ? 'active' : ''}
                  onClick={() => {
                    markTouched();
                    setSourceMode('vite');
                  }}
                >
                  {t('Via Vite')}
                </button>
              </div>
              <div className="ms-tpl-row-desc">
                {sourceMode === 'bundled'
                  ? t('Fast pre-scaffolded starter. Opens immediately without running npm create.')
                  : t('Scaffolds latest version via `npm create vite@latest` in terminal (requires Node & internet).')}
              </div>
              {sourceMode === 'vite' && template.vite.variants && template.vite.variants.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                  {template.vite.variants.map((variant) => {
                    const active = (viteVariant || template.vite?.template) === variant;
                    return (
                      <button
                        key={variant}
                        type="button"
                        className={`ms-tpl-chip${active ? ' ms-tpl-chip--active' : ''}`}
                        onClick={() => {
                          markTouched();
                          setViteVariant(variant);
                        }}
                      >
                        {variant}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Floating bottom-right CTA (+ optional background continue while installing extensions) */}
      <div className="ms-tpl-fab-group">
        {isInstallingExtensions && (
          <button
            type="button"
            className="ms-tpl-btn"
            onClick={handleContinueInBackground}
          >
            {t('Continue in background')}
          </button>
        )}
        <button
          type="button"
          className="ms-tpl-fab"
          disabled={isRunning || extFinishState === 'done'}
          onClick={() => void handleStartSetup()}
        >
          {isRunning ? (
            <>
              <span className="ms-tpl-ring" style={{ width: 16, height: 16, borderTopColor: '#fff', borderColor: 'rgba(255,255,255,0.35)' }} />
              <span>{fabLabel}</span>
            </>
          ) : (
            <>
              <Icon name={extFinishState === 'done' || userTouchedControl ? 'check' : 'zap'} size={16} color="#ffffff" />
              <span>{fabLabel}</span>
            </>
          )}
        </button>
      </div>

      {/* Project / File Name Modal (native MS Code Modal) */}
      <Modal
        isOpen={nameModalOpen}
        title={isBlankTemplate ? t('File name') : t('Project name')}
        iconName={isBlankTemplate ? 'new-file' : 'edit'}
        onClose={() => setNameModalOpen(false)}
        footerActions={
          <>
            <Button variant="type2" onClick={() => setNameModalOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="type1"
              disabled={availabilityChecking || !availabilityResult.valid}
              onClick={handleSaveName}
            >
              {t('Save')}
            </Button>
          </>
        }
      >
        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <InputBox
            value={draftName}
            onChange={setDraftName}
            placeholder={isBlankTemplate ? `untitled${blankExtension}` : `${template.namePrefix || 'project'}_1`}
            autoFocus
            leftOutsideIcon={
              isBlankTemplate ? (
                <FileIcon name={buildBlankFileName(draftName, blankExtension) || `untitled${blankExtension}`} isDir={false} />
              ) : undefined
            }
            rightInsideIcons={
              draftName ? (
                <InputAction
                  icon={<Icon name="clear-all" size={14} />}
                  onClick={() => setDraftName('')}
                />
              ) : undefined
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && availabilityResult.valid && !availabilityChecking) {
                handleSaveName();
              }
            }}
          />
          <div className={availabilityResult.valid ? 'ms-tpl-ok-note' : 'ms-tpl-warn-note'}>
            {availabilityChecking
              ? t('Checking availability…')
              : availabilityResult.valid
                ? `✓ ${availabilityResult.message || t('Available')}`
                : `⚠ ${availabilityResult.message || t('Folder already exists')}`}
          </div>
        </div>
      </Modal>
    </div>
  );
};
