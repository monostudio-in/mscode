// src/features/explorer/components/FileTree/components/ExplorerInputModal.tsx
import React, { useEffect, useState } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import type { InlineAction } from '@/features/explorer/store/exploreStore';
import { ExplorerNameInput } from './ExplorerNameInput';
import { t } from '@/core/l10n';

interface ExplorerInputModalProps {
  action: InlineAction | null;
  onSubmit: (val: string) => void;
  onCancel: () => void;
}

export const ExplorerInputModal: React.FC<ExplorerInputModalProps> = ({
  action,
  onSubmit,
  onCancel,
}) => {
  const [value, setValue] = useState(action?.initialValue ?? '');

  useEffect(() => {
    setValue(action?.initialValue ?? '');
  }, [action]);

  if (!action) return null;

  const isFolder = action.type === 'newFolder';
  const isRename = action.type === 'rename';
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

  const handleConfirm = (nextVal: string) => {
    const trimmed = nextVal.trim();
    if (!trimmed) {
      onCancel();
      return;
    }
    onSubmit(trimmed);
  };

  const parentLabel = action.parentPath?.split('/').filter(Boolean).pop() || '/';

  return (
    <Modal isOpen={true} title={title} iconName={iconName} onClose={onCancel}>
      <div style={{ padding: '14px 16px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <FileIcon name={value || (isFolder ? 'folder' : 'file.txt')} isDir={isFolder} />
          </div>

          <ExplorerNameInput
            value={value}
            onChange={setValue}
            onSubmit={handleConfirm}
            onCancel={onCancel}
            kind={action.type}
            parentPath={action.parentPath}
            initialValue={action.initialValue}
            placeholder={placeholder}
            autoFocus={true}
            selectBaseName={isRename}
            variant="modal"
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
            onClick={() => handleConfirm(value)}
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
      </div>
    </Modal>
  );
};
