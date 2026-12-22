// src/features/explorer/components/FileTree/components/ExplorerInputModal.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useExplorerStore, type InlineAction } from '@/features/explorer/store/exploreStore';
import { toast } from '@/store/toastStore';
import { ExplorerNameInput } from './ExplorerNameInput';
import type { ExplorerSuggestionItem } from '../../../utils/explorerInputSuggestions';
import { readClipboardText } from '../../../utils/clipboardRead';
import {
  analyzeClipboard,
  analyzeClipboardWithProviders,
  THRESHOLDS,
  type RankedCandidate,
  type ReasonCode,
  type SmartPasteAnalysis,
} from '../../../smartPaste';
import {
  deleteTempPasteFile,
  readTempPasteFile,
  writeTempPasteFile,
  type TempPasteFileHandle,
} from '../../../utils/tempPasteStorage';
import { t } from '@/core/l10n';
import { getDisplayBaseName } from '@/features/workspace/workspacePathResolver';

export interface ExplorerInputSubmitOptions {
  openAfterCreate?: boolean;
  openAfterRename?: boolean;
  initialContent?: string;
}

interface ExplorerInputModalProps {
  action: InlineAction | null;
  onSubmit: (val: string, options?: ExplorerInputSubmitOptions) => void | Promise<void>;
  onCancel: () => void;
}

function getReasonLabel(code: ReasonCode): string {
  switch (code) {
    case 'header-path':
      return t('Header file path');
    case 'header-path-leaf':
      return t('Header filename');
    case 'fence-title':
      return t('Code fence title');
    case 'filename-line':
      return t('Filename hint');
    case 'mandatory-class':
      return t('Mandatory class name');
    case 'test-file':
      return t('Test file');
    case 'special-file':
      return t('Special file');
    case 'document-profile':
      return t('Document format');
    case 'sfc-rule':
      return t('Component structure');
    case 'entry-point':
      return t('Entry point');
    case 'primary-symbol':
      return t('Primary symbol');
    case 'secondary-symbol':
      return t('Declared symbol');
    case 'markup-title':
      return t('Document title');
    case 'topic-term':
      return t('Topic keyword');
    case 'repeated-symbol':
      return t('Repeated name');
    case 'convention-match':
      return t('Matches project style');
    case 'project-template':
      return t('Project naming pattern');
    case 'spell-fixed':
      return t('Spelling adjusted');
    case 'collision-variant':
      return t('Unique variant');
    case 'filename-input':
      return t('Pasted filename');
    case 'provider':
      return t('Suggested');
    case 'fallback':
    default:
      return t('Default name');
  }
}

function toSuggestionItems(candidates: RankedCandidate[]): ExplorerSuggestionItem[] {
  return candidates.map((c) => ({
    insertText: c.name,
    label: c.name,
    isDirectory: false,
    detail: getReasonLabel(c.reasonCode),
    matchIndices: [],
    score: c.score,
    exists: c.exists,
  }));
}

interface ModalCheckboxProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}

const ModalCheckbox: React.FC<ModalCheckboxProps> = ({
  checked,
  disabled = false,
  label,
  onToggle,
}) => (
  <div
    role="checkbox"
    aria-checked={checked}
    aria-disabled={disabled}
    tabIndex={disabled ? -1 : 0}
    onClick={() => {
      if (!disabled) onToggle();
    }}
    onKeyDown={(e) => {
      if (disabled) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        onToggle();
      }
    }}
    style={{
      marginTop: '8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '12px',
      color: disabled
        ? 'var(--ms-text-faded)'
        : checked
          ? 'var(--ms-text-main)'
          : 'var(--ms-text-faded)',
      opacity: disabled ? 0.52 : 1,
      cursor: disabled ? 'not-allowed' : 'pointer',
      userSelect: 'none',
      WebkitTapHighlightColor: 'transparent',
    }}
  >
    <span
      aria-hidden="true"
      style={{
        width: '14px',
        height: '14px',
        borderRadius: '3px',
        border: checked && !disabled
          ? '1px solid var(--ms-accent)'
          : '1px solid var(--ms-border-light, var(--ms-text-faded))',
        background: checked && !disabled ? 'var(--ms-accent)' : 'transparent',
        color: '#ffffff',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxSizing: 'border-box',
        transition: 'background-color 120ms ease, border-color 120ms ease',
      }}
    >
      {checked && <Icon name="check" size={10} color="#ffffff" />}
    </span>
    <span>{label}</span>
  </div>
);

interface ExplorerInputModalBodyProps {
  action: InlineAction;
  onSubmit: (val: string, options?: ExplorerInputSubmitOptions) => void | Promise<void>;
  onCancel: () => void;
}

const ExplorerInputModalBody: React.FC<ExplorerInputModalBodyProps> = ({
  action,
  onSubmit,
  onCancel,
}) => {
  const [value, setValue] = useState(action.initialValue ?? '');
  const [openAfterCreate, setOpenAfterCreate] = useState(true);
  const [pushPastedContent, setPushPastedContent] = useState(true);
  const [openAfterRename, setOpenAfterRename] = useState(false);

  const [pastingLoading, setPastingLoading] = useState(false);
  const [pastingDoneFlash, setPastingDoneFlash] = useState(false);
  const [analysis, setAnalysis] = useState<SmartPasteAnalysis | null>(null);
  const [pasteAutoFilledValue, setPasteAutoFilledValue] = useState<string | null>(null);
  const [showEvidence, setShowEvidence] = useState(false);

  const loadedDirEntries = useExplorerStore((s) => s.loadedDirEntries);
  const workspacePath = useExplorerStore((s) => s.workspacePath);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const tempHandleRef = useRef<TempPasteFileHandle | null>(null);
  const submittingRef = useRef(false);
  const activeRunIdRef = useRef(0);
  const userEditedRef = useRef(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanupTempFile = useCallback(() => {
    const existing = tempHandleRef.current;
    tempHandleRef.current = null;
    if (existing) {
      void deleteTempPasteFile(existing);
    }
  }, []);

  useEffect(() => {
    return () => {
      activeRunIdRef.current += 1;
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      cleanupTempFile();
    };
  }, [cleanupTempFile]);

  const pasteSuggestions = useMemo(
    () => (analysis ? toSuggestionItems(analysis.candidates) : []),
    [analysis],
  );

  const handleInputValueChange = useCallback((nextVal: string) => {
    userEditedRef.current = true;
    setValue(nextVal);
  }, []);

  const handleExtensionChipSelect = (nextExt: string) => {
    userEditedRef.current = true;
    const trimmed = value.trim();
    const base =
      trimmed ||
      analysis?.candidates[0]?.name ||
      `untitled${nextExt}`;
    const dot = base.lastIndexOf('.');
    const nextName = dot > 0 ? `${base.slice(0, dot)}${nextExt}` : `${base}${nextExt}`;
    setValue(nextName);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        const newDot = nextName.lastIndexOf('.');
        const pos = newDot > 0 ? newDot : nextName.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handlePasteFromClipboard = useCallback(async () => {
    if (pastingLoading) return;
    const runId = ++activeRunIdRef.current;
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setPastingDoneFlash(false);
    setPastingLoading(true);
    setShowEvidence(false);
    userEditedRef.current = false;
    cleanupTempFile();

    try {
      const [rawClipboard] = await Promise.all([
        readClipboardText(),
        new Promise<void>((resolve) => setTimeout(resolve, 140)),
      ]);
      if (runId !== activeRunIdRef.current) return;

      if (!rawClipboard || !rawClipboard.trim()) {
        toast.info(t('Clipboard is empty.'));
        setPastingLoading(false);
        return;
      }

      const normParent = action.parentPath.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
      const dirEntries =
        loadedDirEntries[normParent] || loadedDirEntries[`${normParent}/`] || [];
      const siblings = dirEntries
        .map((e) => getDisplayBaseName(e.path, ''))
        .filter(Boolean);

      const pasteCtx = {
        targetDir: normParent,
        workspacePath,
        siblings,
        loadedDirEntries,
      };

      const offlineResult = analyzeClipboard(rawClipboard, pasteCtx);

      if (offlineResult.isBinary) {
        toast.warning(t('Binary content cannot be pushed as text.'));
        setAnalysis(offlineResult);
        setPushPastedContent(false);
        setPastingLoading(false);
        return;
      }

      let activeContent = '';
      if (offlineResult.pushable) {
        const handle = await writeTempPasteFile(offlineResult.contentToPush);
        if (runId !== activeRunIdRef.current) {
          void deleteTempPasteFile(handle);
          return;
        }
        tempHandleRef.current = handle;
        activeContent = await readTempPasteFile(handle);
        void activeContent;
      }

      if (runId !== activeRunIdRef.current) {
        cleanupTempFile();
        return;
      }

      setAnalysis(offlineResult);
      setPushPastedContent(offlineResult.pushable);

      const autoName = offlineResult.autoFillName;
      if (autoName) {
        setValue(autoName);
        setPasteAutoFilledValue(autoName);
      } else {
        setPasteAutoFilledValue(null);
      }

      setPastingDoneFlash(true);
      flashTimerRef.current = setTimeout(() => {
        setPastingDoneFlash(false);
        flashTimerRef.current = null;
      }, 850);

      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          if (autoName) {
            const dotIdx = autoName.lastIndexOf('.');
            const caret = dotIdx > 0 ? dotIdx : autoName.length;
            el.setSelectionRange(caret, caret);
          }
        }
      });

      // Async external providers never overwrite manual user edits
      void analyzeClipboardWithProviders(rawClipboard, pasteCtx).then((enhanced) => {
        if (runId !== activeRunIdRef.current) return;
        if (enhanced.candidates !== offlineResult.candidates) {
          setAnalysis((prev) =>
            prev ? { ...prev, candidates: enhanced.candidates } : enhanced,
          );
          if (!userEditedRef.current && !autoName && enhanced.autoFillName) {
            setValue(enhanced.autoFillName);
            setPasteAutoFilledValue(enhanced.autoFillName);
          }
        }
      });
    } catch {
      if (runId === activeRunIdRef.current) {
        toast.warning(t('Could not read text from clipboard.'));
      }
    } finally {
      if (runId === activeRunIdRef.current) {
        setPastingLoading(false);
      }
    }
  }, [pastingLoading, cleanupTempFile, action.parentPath, loadedDirEntries, workspacePath]);

  const handleClose = useCallback(() => {
    activeRunIdRef.current += 1;
    cleanupTempFile();
    onCancel();
  }, [cleanupTempFile, onCancel]);

  const isRename = action.type === 'rename';
  const isFolder = action.type === 'newFolder' || (isRename && Boolean(action.isDirectory));
  const isNewFile = action.type === 'newFile';
  const isFileRename = isRename && !action.isDirectory;

  const title = isRename
    ? t('Rename')
    : isFolder
      ? t('New Folder')
      : t('New File');
  const iconName = isRename ? 'edit' : isFolder ? 'new-folder' : 'new-file';
  const placeholder = isRename
    ? t('Enter new name...')
    : isFolder
      ? t('Enter folder name (e.g. components/ui)...')
      : t('Enter file name (e.g. Button.tsx)...');

  const handleConfirm = async (nextVal: string) => {
    if (submittingRef.current) return;
    const trimmed = nextVal.trim();
    if (!trimmed) {
      handleClose();
      return;
    }

    submittingRef.current = true;
    let initialContent: string | undefined;

    if (
      isNewFile &&
      pushPastedContent &&
      analysis?.pushable &&
      tempHandleRef.current
    ) {
      try {
        initialContent = await readTempPasteFile(tempHandleRef.current);
      } catch {
        initialContent = undefined;
      }
    }

    cleanupTempFile();

    const submitOptions: ExplorerInputSubmitOptions | undefined = isNewFile
      ? { openAfterCreate, initialContent }
      : isFileRename
        ? { openAfterRename }
        : undefined;

    onSubmit(trimmed, submitOptions);
  };

  const parentLabel = getDisplayBaseName(action.parentPath, '/');
  const isFilenamePaste = Boolean(
    analysis && !analysis.pushable && !analysis.isBinary,
  );
  const canPushContent = Boolean(analysis?.pushable);
  const effectivePushChecked = canPushContent && pushPastedContent;
  const topEvidence = analysis?.candidates[0]?.evidence ?? [];
  const lowConfidence = Boolean(
    analysis?.language &&
      (analysis.language.confidence < THRESHOLDS.autoFillMinConfidence ||
        (analysis.topLanguages.length > 1 &&
          analysis.language.confidence - (analysis.topLanguages[1]?.confidence ?? 0) < 20)),
  );
  const altExtOptions = useMemo(() => {
    if (!analysis || analysis.topLanguages.length === 0) return [];
    return Array.from(
      new Set(analysis.topLanguages.map((l) => l.ext).filter((e) => e.length > 0)),
    ).slice(0, 2);
  }, [analysis]);

  return (
    <Modal isOpen={true} title={title} iconName={iconName} onClose={handleClose}>
      <div style={{ padding: '14px 16px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <FileIcon name={value || (isFolder ? 'folder' : 'file.txt')} isDir={isFolder} />
          </div>

          <ExplorerNameInput
            inputRef={inputRef}
            value={value}
            onChange={handleInputValueChange}
            onSubmit={(val) => void handleConfirm(val)}
            onCancel={handleClose}
            kind={action.type}
            parentPath={action.parentPath}
            initialValue={action.initialValue}
            placeholder={placeholder}
            autoFocus={true}
            selectBaseName={isRename}
            variant="modal"
            showPasteButton={isNewFile}
            pastingLoading={pastingLoading}
            pastingDoneFlash={pastingDoneFlash}
            pasteHasContentReady={isNewFile && effectivePushChecked}
            onPasteClick={() => void handlePasteFromClipboard()}
            pasteSuggestions={isNewFile ? pasteSuggestions : undefined}
            pasteAutoFilledValue={isNewFile ? pasteAutoFilledValue : null}
          />

          {value && (
            <InputAction
              icon={<Icon name="clear-all" size={14} />}
              onClick={() => {
                userEditedRef.current = true;
                setValue('');
              }}
              title={t('Clear')}
            />
          )}

          <InputAction
            icon={<Icon name="check" size={16} color="var(--ms-accent)" />}
            onClick={() => void handleConfirm(value)}
            title={t('Confirm')}
          />
        </div>

        <div
          style={{
            marginTop: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '12px',
            color: 'var(--ms-text-faded)',
          }}
        >
          <Icon name="info" size={14} />
          {isRename ? (
            <span>
              {action.initialValue}{' '}
              <span style={{ opacity: 0.65 }}>{t('rename into')}</span>{' '}
              <b style={{ color: 'var(--ms-text-main)' }}>{value || '...'}</b>
            </span>
          ) : (
            <span>
              {t('Create in')}{' '}
              <b style={{ color: 'var(--ms-text-main)' }}>{parentLabel}</b>
              {value.trim() ? `/${value.trim()}` : ''}
            </span>
          )}
        </div>

        {isNewFile && analysis && (
          <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
              {analysis.language && (
                <button
                  type="button"
                  onClick={() => setShowEvidence((prev) => !prev)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '2px 7px',
                    borderRadius: '3px',
                    border: '1px solid var(--ms-border-light)',
                    background: 'var(--ms-bg-main)',
                    color: 'var(--ms-text-main)',
                    fontSize: '11px',
                    cursor: 'pointer',
                  }}
                  title={t('Show detection reasons')}
                >
                  <Icon name="sparkle" size={11} color="var(--ms-accent)" />
                  <span>
                    {analysis.language.id.toUpperCase()} · {analysis.language.confidence}%
                  </span>
                </button>
              )}

              {lowConfidence &&
                altExtOptions.map((ext) => (
                  <button
                    key={ext}
                    type="button"
                    onClick={() => handleExtensionChipSelect(ext)}
                    style={{
                      padding: '2px 6px',
                      borderRadius: '3px',
                      border: '1px solid var(--ms-border-light)',
                      background: 'transparent',
                      color: 'var(--ms-accent)',
                      fontSize: '11px',
                      cursor: 'pointer',
                    }}
                  >
                    {ext}
                  </button>
                ))}

              {isFilenamePaste && (
                <span style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)' }}>
                  {t('Filename detected — pasted as name only')}
                </span>
              )}

              {analysis.preprocess.fenceCount > 1 && (
                <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)' }}>
                  {t('{0} code blocks — first used', analysis.preprocess.fenceCount)}
                </span>
              )}
            </div>

            {showEvidence && topEvidence.length > 0 && (
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--ms-text-faded)',
                  padding: '5px 8px',
                  borderRadius: '4px',
                  background: 'var(--ms-bg-main)',
                  border: '1px solid var(--ms-border-light)',
                }}
              >
                {topEvidence.map((ev, i) => (
                  <div key={`${ev.reasonCode}-${i}`}>
                    • {getReasonLabel(ev.reasonCode)}
                    {ev.detail ? ` (${ev.detail})` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {isNewFile && (
          <>
            <ModalCheckbox
              checked={openAfterCreate}
              label={t('Open file after creation')}
              onToggle={() => setOpenAfterCreate((prev) => !prev)}
            />
            <ModalCheckbox
              checked={effectivePushChecked}
              disabled={analysis !== null && !canPushContent}
              label={t('Push pasted content')}
              onToggle={() => setPushPastedContent((prev) => !prev)}
            />
          </>
        )}

        {isFileRename && (
          <ModalCheckbox
            checked={openAfterRename}
            label={t('Open file')}
            onToggle={() => setOpenAfterRename((prev) => !prev)}
          />
        )}
      </div>
    </Modal>
  );
};

export const ExplorerInputModal: React.FC<ExplorerInputModalProps> = ({
  action,
  onSubmit,
  onCancel,
}) => {
  if (!action) return null;
  const actionKey = `${action.type}:${action.parentPath}:${action.targetPath ?? ''}:${action.initialValue}`;
  return (
    <ExplorerInputModalBody
      key={actionKey}
      action={action}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  );
};
