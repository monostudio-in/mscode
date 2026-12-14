// src/features/explorer/components/FileTree/components/InlineInput.tsx

import React, { useState } from 'react';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import type { InlineAction } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { resolveExplorerMetrics } from '../constant/constants';
import { ExplorerNameInput } from './ExplorerNameInput';

interface InlineInputProps {
  action: InlineAction;
  onSubmit: (val: string) => void;
  onCancel: () => void;
}

export const InlineInput: React.FC<InlineInputProps> = ({ action, onSubmit, onCancel }) => {
  const [val, setVal] = useState(action.initialValue);
  const settings = useSettingsStore((s) => s.settings);
  const metrics = resolveExplorerMetrics(settings);
  const isFolder = action.type === 'newFolder';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '3px 6px',
        background: 'var(--ms-bg-side)',
      }}
    >
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>
        <FileIcon
          name={val || (isFolder ? 'folder' : 'file.txt')}
          isDir={isFolder}
          scale={isFolder ? metrics.folderScale : metrics.fileScale}
        />
      </div>

      <ExplorerNameInput
        value={val}
        onChange={setVal}
        onSubmit={onSubmit}
        onCancel={onCancel}
        kind={action.type}
        parentPath={action.parentPath}
        initialValue={action.initialValue}
        autoFocus={true}
        selectBaseName={action.type === 'rename'}
        variant="inline"
      />
    </div>
  );
};