// src/features/ui/components/Modal/RenameFileModal.tsx
import React, { useState, useEffect } from 'react';
import { Modal } from '@/ui/components/Modal/Modal';
import { InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useTabStore } from '@/store/tabStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { migrateFileMetadata } from '@/core/services/fileMetadataService';
import { isUntitledPath, saveTabById } from '@/core/services/fileSaveService';
import { fs } from '@/core/fileSystem';
import { ExplorerNameInput } from '@/features/explorer/components/FileTree/components/ExplorerNameInput';
import { t, useLocale } from '@/core/l10n';

export const RenameFileModal: React.FC = () => {
  useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const { activeTabId, tabs, updateTabPaths } = useTabStore();
  
  const activeTab = tabs.find(t => t.id === activeTabId);
  const oldName = activeTab?.title || '';
  const oldPath = activeTab?.filePath || '';
  const lastSlash = oldPath.lastIndexOf('/');
  const parentPath = lastSlash >= 0 ? oldPath.slice(0, lastSlash) : (useExplorerStore.getState().workspacePath || '/');

  useEffect(() => {
    const handleOpen = () => {
      const state = useTabStore.getState();
      const current = state.tabs.find(t => t.id === state.activeTabId);
      if (!current) return;
      if (isUntitledPath(current.filePath)) {
        void saveTabById(current.id, { isAutoSave: false });
        return;
      }
      setNewName(current.title);
      setIsOpen(true);
    };
    window.addEventListener('ms-open-rename-modal', handleOpen);
    return () => window.removeEventListener('ms-open-rename-modal', handleOpen);
  }, []);

  const handleRename = async (submittedName?: string) => {
    if (activeTab && isUntitledPath(activeTab.filePath)) {
      setIsOpen(false);
      void saveTabById(activeTab.id, { isAutoSave: false });
      return;
    }
    const trimmed = (submittedName ?? newName).trim();
    if (!activeTab?.filePath || !trimmed || trimmed === oldName) {
      setIsOpen(false);
      return;
    }

    const currentOldPath = activeTab.filePath;
    const slash = currentOldPath.lastIndexOf('/');
    const dir = slash >= 0 ? currentOldPath.slice(0, slash) : '';
    const newPath = dir ? `${dir}/${trimmed}` : trimmed;

    try {
      await fs.rename(currentOldPath, newPath);
      updateTabPaths(currentOldPath, newPath);
      const explorer = useExplorerStore.getState();
      explorer.migrateBinaryWarningPath(currentOldPath, newPath);
      migrateFileMetadata(currentOldPath, newPath);
      if (explorer.selectedItem?.path === currentOldPath) {
        explorer.setSelectedItem({ path: newPath, isDirectory: false });
      }
      explorer.triggerRefresh();
      setIsOpen(false);
    } catch (err) {
      console.error("Rename failed:", err);
    }
  };

  return (
    <Modal 
      isOpen={isOpen} 
      title={t('Rename File')} 
      iconName="edit" 
      onClose={() => setIsOpen(false)}
    >
      <div style={{ padding: '15px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <FileIcon name={newName || oldName} isDir={false} />
          </div>

          <ExplorerNameInput
            value={newName}
            onChange={setNewName}
            onSubmit={(val) => {
              void handleRename(val);
            }}
            onCancel={() => setIsOpen(false)}
            kind="rename"
            parentPath={parentPath}
            initialValue={oldName}
            placeholder={t('Enter new name...')}
            autoFocus={true}
            selectBaseName={true}
            variant="modal"
          />

          {newName && (
            <InputAction
              icon={<Icon name="clear-all" size={14} />}
              onClick={() => setNewName('')}
            />
          )}

          <InputAction
            icon={<Icon name="save" size={16} color="var(--ms-primary)" />}
            onClick={() => void handleRename()}
          />
        </div>

        {/* Rename Preview with Info Icon */}
        <div style={{ 
          marginTop: '12px', 
          display: 'flex', 
          alignItems: 'center', 
          gap: '6px', 
          fontSize: '12px', 
          color: 'var(--ms-text-faded)' 
        }}>
          <Icon name="info" size={14} />
          <span>
            {oldName} <span style={{ opacity: 0.6 }}>{t('rename into')}</span> <b style={{ color: 'var(--ms-text-main)' }}>{newName}</b>
          </span>
        </div>
      </div>
    </Modal>
  );
};