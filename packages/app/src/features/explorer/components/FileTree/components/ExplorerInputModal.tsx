// src/features/explorer/components/FileTree/components/ExplorerInputModal.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import type { InlineAction } from '@/features/explorer/store/exploreStore';
import { toast } from '@/store/toastStore';
import { ExplorerNameInput } from './ExplorerNameInput';
import type { ExplorerSuggestionItem } from '../../../utils/explorerInputSuggestions';
import { analyzePastedTextForNewFile, readClipboardText } from '../../../utils/smartPasteAnalyzer';
import {
  deleteTempPasteFile,
  readTempPasteFile,
  writeTempPasteFile,
  type TempPasteFileHandle,
} from '../../../utils/tempPasteStorage';
import { t } from '@/core/l10n';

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

interface ModalCheckboxProps {
  checked: boolean;
  label: string;
  onToggle: () => void;
}

const ModalCheckbox: React.FC<ModalCheckboxProps> = ({ checked, label, onToggle }) => (
  <div
    role="checkbox"
    aria-checked={checked}
    tabIndex={0}
    onClick={onToggle}
    onKeyDown={(e) => {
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
      color: checked ? 'var(--ms-text-main)' : 'var(--ms-text-faded)',
      cursor: 'pointer',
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
        border: checked
          ? '1px solid var(--ms-accent)'
          : '1px solid var(--ms-border-light, var(--ms-text-faded))',
        background: checked ? 'var(--ms-accent)' : 'transparent',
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
  const [pasteSuggestions, setPasteSuggestions] = useState<ExplorerSuggestionItem[]>([]);
  const [pasteAutoFilledValue, setPasteAutoFilledValue] = useState<string | null>(null);
  const [pasteIsPushable, setPasteIsPushable] = useState(false);
  const [pasteStatusHint, setPasteStatusHint] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const tempHandleRef = useRef<TempPasteFileHandle | null>(null);
  const submittingRef = useRef(false);
  const activeRunIdRef = useRef(0);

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
      cleanupTempFile();
    };
  }, [cleanupTempFile]);

  const handlePasteFromClipboard = useCallback(async () => {
    if (pastingLoading) return;
    const runId = ++activeRunIdRef.current;
    const startedAt = Date.now();
    setPastingLoading(true);
    cleanupTempFile();

    try {
      const rawClipboard = await readClipboardText();
      if (runId !== activeRunIdRef.current) return;

      if (!rawClipboard || !rawClipboard.trim()) {
        toast.info(t('Clipboard is empty.'));
        setPastingLoading(false);
        return;
      }

      const handle = await writeTempPasteFile(rawClipboard);
      if (runId !== activeRunIdRef.current) {
        void deleteTempPasteFile(handle);
        return;
      }
      tempHandleRef.current = handle;

      const storedContent = await readTempPasteFile(handle);
      const analysis = analyzePastedTextForNewFile(storedContent);

      // Ensure a crisp minimum spinner duration so the loader state is readable
      const elapsed = Date.now() - startedAt;
      if (elapsed < 180) {
        await new Promise((resolve) => setTimeout(resolve, 180 - elapsed));
      }
      if (runId !== activeRunIdRef.current) {
        cleanupTempFile();
        return;
      }

      setPasteIsPushable(analysis.isPushableContent);
      setPasteSuggestions(analysis.suggestions);

      const topCandidate = analysis.candidates[0]?.name ?? '';
      if (topCandidate) {
        setValue(topCandidate);
        setPasteAutoFilledValue(topCandidate);
      }

      if (!analysis.isPushableContent) {
        setPasteStatusHint(t('Filename detected — content will not be pushed'));
        cleanupTempFile();
      } else if (analysis.detectedLanguage) {
        setPasteStatusHint(
          t(
            'Detected {0} · {1} suggestions',
            analysis.detectedLanguage.toUpperCase(),
            analysis.suggestions.length,
          ),
        );
      } else {
        setPasteStatusHint(
          t('Pasted content staged · {0} suggestions', analysis.suggestions.length),
        );
      }

      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = topCandidate.length;
          el.setSelectionRange(len, len);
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
  }, [pastingLoading, cleanupTempFile]);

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

    if (isNewFile && pushPastedContent && pasteIsPushable && tempHandleRef.current) {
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

  const parentLabel = action.parentPath?.split('/').filter(Boolean).pop() || '/';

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
            onChange={setValue}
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
            pasteHasContentReady={isNewFile && pasteIsPushable && pushPastedContent}
            onPasteClick={() => void handlePasteFromClipboard()}
            pasteSuggestions={isNewFile ? pasteSuggestions : undefined}
            pasteAutoFilledValue={isNewFile ? pasteAutoFilledValue : null}
          />

          {value && (
            <InputAction
              icon={<Icon name="clear-all" size={14} />}
              onClick={() => setValue('')}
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

        {isNewFile && pasteStatusHint && (
          <div
            style={{
              marginTop: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '11.5px',
              color: pasteIsPushable ? 'var(--ms-accent)' : 'var(--ms-text-faded)',
            }}
          >
            <Icon name="sparkle" size={12} />
            <span>{pasteStatusHint}</span>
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
              checked={pushPastedContent}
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
