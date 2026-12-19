// src/features/compare/CompareModal.tsx
// Popup modal reusing ui/Modal, ui/Button, FilePicker, CommandPalette, and
// MemoryCodeEditor for comparing the active file against another source.

import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { MemoryCodeEditor } from '@/features/editor/MemoryCodeEditor';
import { useFilePickerStore } from '@/store/filePickerStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useNotificationStore } from '@/store/notificationStore';
import { analyzeClipboard } from '@/features/explorer/smartPaste';
import { readClipboardText } from '@/features/explorer/utils/clipboardRead';
import { t, useLocale } from '@/core/l10n';
import {
  getRecentComparableTabs,
  openCompareDiffTab,
  readComparableFileContent,
  useCompareModalStore,
} from './compareModalStore';
import './CompareModal.css';

type ModalMode = 'menu' | 'paste';

function getFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

function detectLanguageForSnippet(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'plaintext';
  try {
    const analysis = analyzeClipboard(text);
    const lang = analysis?.language?.id?.trim().toLowerCase();
    return lang && lang !== 'unknown' ? lang : 'plaintext';
  } catch {
    return 'plaintext';
  }
}

export const CompareModal: React.FC = () => {
  useLocale();
  const { isOpen, targetTabId, targetFilePath, targetTitle, close } = useCompareModalStore();
  const [mode, setMode] = useState<ModalMode>('menu');
  const [pastedText, setPastedText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode('menu');
      setPastedText('');
      setBusy(false);
    }
  }, [isOpen]);

  const detectedLanguage = useMemo(
    () => detectLanguageForSnippet(pastedText),
    [pastedText],
  );

  const handleSelectFile = async () => {
    if (!targetFilePath) return;
    const activePath = targetFilePath;
    const activeTitle = targetTitle;
    close();

    const picked = await useFilePickerStore.getState().showPicker({
      mode: 'file',
      title: t('Select File to Compare'),
      icon: 'folder',
      allowCreate: false,
    });
    if (!picked) return;

    try {
      const content = await readComparableFileContent(picked);
      await openCompareDiffTab({
        targetFilePath: activePath,
        targetTitle: activeTitle,
        sourceLabel: getFileName(picked),
        sourceContent: content,
      });
    } catch (err: any) {
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('Compare Failed'),
        source: t('Compare'),
        message: err?.message ?? t('Could not read the selected file.'),
      });
    }
  };

  const handleSelectRecents = () => {
    if (!targetFilePath) return;
    const activePath = targetFilePath;
    const activeTitle = targetTitle;
    const recentTabs = getRecentComparableTabs(targetTabId);
    close();

    if (recentTabs.length === 0) {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Compare'),
        source: t('Compare'),
        message: t('No other recent files available to compare.'),
      });
      return;
    }

    usePaletteStore.getState().openQuickPick(
      t('Select a recent file to compare with "{0}"', activeTitle),
      recentTabs.map((tab) => ({
        id: tab.id,
        label: tab.title || getFileName(tab.filePath || ''),
        description: tab.filePath,
        fileIconName: tab.title || tab.filePath,
        fileIconPath: tab.filePath,
        data: tab.filePath,
      })),
      (item) => {
        const pickedPath = item.data as string | undefined;
        if (!pickedPath) return;
        void (async () => {
          try {
            const content = await readComparableFileContent(pickedPath);
            await openCompareDiffTab({
              targetFilePath: activePath,
              targetTitle: activeTitle,
              sourceLabel: item.label || getFileName(pickedPath),
              sourceContent: content,
            });
          } catch (err: any) {
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: t('Compare Failed'),
              source: t('Compare'),
              message: err?.message ?? t('Could not read the selected file.'),
            });
          }
        })();
      },
    );
  };

  const handleCompareWithClipboard = async () => {
    if (!targetFilePath || busy) return;
    setBusy(true);
    try {
      const clipText = await readClipboardText();
      if (!clipText) {
        setBusy(false);
        const notifId = `compare_clip_${Date.now()}`;
        useNotificationStore.getState().addNotification({
          id: notifId,
          type: 'info',
          title: t('Compare'),
          source: t('Compare'),
          message: t('Clipboard is empty or blocked by browser permissions. Use "Paste in Editor" instead.'),
          actions: [
            {
              label: t('Paste in Editor'),
              variant: 'type1',
              onClick: () => {
                useNotificationStore.getState().removeNotification(notifId);
                setMode('paste');
              },
            },
          ],
        });
        return;
      }
      const activePath = targetFilePath;
      const activeTitle = targetTitle;
      close();
      await openCompareDiffTab({
        targetFilePath: activePath,
        targetTitle: activeTitle,
        sourceLabel: t('Clipboard'),
        sourceContent: clipText,
      });
    } catch (err: any) {
      setBusy(false);
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('Compare Failed'),
        source: t('Compare'),
        message: err?.message ?? t('Could not read clipboard contents.'),
      });
    }
  };

  const handleComparePasted = async () => {
    if (!targetFilePath || busy) return;
    setBusy(true);
    try {
      const activePath = targetFilePath;
      const activeTitle = targetTitle;
      const text = pastedText;
      close();
      await openCompareDiffTab({
        targetFilePath: activePath,
        targetTitle: activeTitle,
        sourceLabel: t('Pasted'),
        sourceContent: text,
      });
    } catch (err: any) {
      setBusy(false);
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('Compare Failed'),
        source: t('Compare'),
        message: err?.message ?? t('Could not open diff editor.'),
      });
    }
  };

  const editorOptions = useMemo(
    () => ({
      minimap: { enabled: false },
      lineNumbers: 'on' as const,
      scrollBeyondLastLine: false,
      wordWrap: 'on' as const,
      fontSize: 12.5,
    }),
    [],
  );

  return (
    <Modal
      isOpen={isOpen}
      title={mode === 'paste' ? t('Paste to Compare') : t('Compare')}
      iconName="files"
      size={mode === 'paste' ? 'large' : 'auto'}
      className="ms-compare-modal"
      onClose={close}
      footerActions={
        mode === 'paste' ? (
          <div className="ms-compare-editor-footer">
            <Button
              variant="type1"
              radius="4px"
              onClick={() => setMode('menu')}
            >
              {t('Back')}
            </Button>
            <Button
              variant="type2"
              radius="4px"
              disabled={busy || pastedText.length === 0}
              onClick={() => void handleComparePasted()}
            >
              {t('Compare')}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="ms-compare-body">
        <div className="ms-compare-subtitle">
          {t('Compare')} <strong>{targetTitle || t('Active File')}</strong> {t('with')}
        </div>

        {mode === 'menu' ? (
          <div className="ms-compare-options" role="menu">
            <div
              role="menuitem"
              tabIndex={busy ? -1 : 0}
              aria-disabled={busy}
              className="ms-compare-option ms-touch-item"
              onClick={() => !busy && void handleSelectFile()}
              onKeyDown={(e) => {
                if (!busy && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  void handleSelectFile();
                }
              }}
            >
              <span className="ms-compare-option-icon">
                <Icon name="folder" size={16} />
              </span>
              <span className="ms-compare-option-text">
                <span className="ms-compare-option-label">{t('Select File')}</span>
                <span className="ms-compare-option-desc">{t('Browse and pick a file from storage')}</span>
              </span>
              <Icon name="chevron-right" size={14} />
            </div>

            <div
              role="menuitem"
              tabIndex={busy ? -1 : 0}
              aria-disabled={busy}
              className="ms-compare-option ms-touch-item"
              onClick={() => !busy && handleSelectRecents()}
              onKeyDown={(e) => {
                if (!busy && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  handleSelectRecents();
                }
              }}
            >
              <span className="ms-compare-option-icon">
                <Icon name="history" size={16} />
              </span>
              <span className="ms-compare-option-text">
                <span className="ms-compare-option-label">{t('Select Recents')}</span>
                <span className="ms-compare-option-desc">{t('Choose a recent file from Command Palette')}</span>
              </span>
              <Icon name="chevron-right" size={14} />
            </div>

            <div
              role="menuitem"
              tabIndex={busy ? -1 : 0}
              aria-disabled={busy}
              className="ms-compare-option ms-touch-item"
              onClick={() => !busy && setMode('paste')}
              onKeyDown={(e) => {
                if (!busy && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setMode('paste');
                }
              }}
            >
              <span className="ms-compare-option-icon">
                <Icon name="edit" size={16} />
              </span>
              <span className="ms-compare-option-text">
                <span className="ms-compare-option-label">{t('Paste in Editor')}</span>
                <span className="ms-compare-option-desc">{t('Paste or write code with auto language detection')}</span>
              </span>
              <Icon name="chevron-right" size={14} />
            </div>

            <div
              role="menuitem"
              tabIndex={busy ? -1 : 0}
              aria-disabled={busy}
              className="ms-compare-option ms-touch-item"
              onClick={() => !busy && void handleCompareWithClipboard()}
              onKeyDown={(e) => {
                if (!busy && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  void handleCompareWithClipboard();
                }
              }}
            >
              <span className="ms-compare-option-icon">
                <Icon name="files" size={16} />
              </span>
              <span className="ms-compare-option-text">
                <span className="ms-compare-option-label">{t('Compare with Copied')}</span>
                <span className="ms-compare-option-desc">{t('Compare directly with clipboard text')}</span>
              </span>
              <Icon name="chevron-right" size={14} />
            </div>
          </div>
        ) : (
          <>
            <div className="ms-compare-editor-toolbar">
              <button
                type="button"
                className="ms-compare-back-btn ms-touch-item"
                onClick={() => setMode('menu')}
              >
                <Icon name="chevron-left" size={14} />
                <span>{t('Options')}</span>
              </button>
              <span className="ms-compare-lang-badge" title={t('Auto-detected language')}>
                {detectedLanguage}
              </span>
            </div>

            <div
              className="ms-compare-editor-frame"
              onPaste={(e) => e.stopPropagation()}
            >
              <MemoryCodeEditor
                instanceId="compare-paste-editor"
                value={pastedText}
                language={detectedLanguage}
                onChange={setPastedText}
                options={editorOptions}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
