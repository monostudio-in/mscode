// src/ui/components/FilePicker/FilePickerFooter.tsx
import React from 'react';
import { InputBox } from '../InputBox/InputBox';
import { Select } from '../Select/Select';
import { Button } from '../Button/Button';
import type { PickerOptions } from '@/store/filePickerStore';
import { t, useLocale } from '@/core/l10n';

interface FooterProps {
  options: PickerOptions;
  fileName: string;
  setFileName: (val: string) => void;
  activeFilterIndex: number;
  setActiveFilterIndex: (idx: number) => void;
  onCancel: () => void;
  onConfirm: () => void;
  isConfirmDisabled: boolean;
  selectedCount?: number;
}

export const FilePickerFooter: React.FC<FooterProps> = ({
  options, fileName, setFileName, activeFilterIndex, setActiveFilterIndex, onCancel, onConfirm, isConfirmDisabled, selectedCount = 0
}) => {
  useLocale();
  const isSaveAs = options.mode === 'saveAs';
  const hasFilters = options.filters && options.filters.length > 0;

  const selectOptions = options.filters?.map((f, i) => ({
    value: String(i),
    label: (f.label ? t(f.label) : '') + (f.extensions.length ? ` (*.${f.extensions.join(', *.')})` : ' (*.*)')
  })) || [];

  const confirmLabel = (() => {
    if (options.mode === 'multiFolder') {
      if (selectedCount > 0) {
        return selectedCount === 1 ? t('Add 1 Folder') : t('Add {0} Folders', selectedCount);
      }
      return options.buttonText ? t(options.buttonText) : t('Add Current Folder');
    }
    if (options.buttonText) return t(options.buttonText);
    if (options.mode === 'folder') return t('Select Folder');
    if (options.mode === 'saveAs') return t('Save');
    return t('Open');
  })();

  return (
    <div className="ms-filepicker-footer">
      
      {/* ── Optional Input/Select Panel ── */}
      {(isSaveAs || hasFilters) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          
          {isSaveAs && (
            <div className="ms-filepicker-footer-controls">
              <span className="ms-filepicker-footer-label">{t('File name:')}</span>
              <div style={{ flex: 1 }}>
                <InputBox 
                  value={fileName} 
                  onChange={setFileName} 
                  placeholder={options.fileNamePlaceholder ? t(options.fileNamePlaceholder) : t('Enter file name...')}
                />
              </div>
            </div>
          )}

          {hasFilters && (
            <div className="ms-filepicker-footer-controls">
              <span className="ms-filepicker-footer-label">{t('Format:')}</span>
              <div style={{ flex: 1 }}>
                <Select 
                  value={String(activeFilterIndex)} 
                  onChange={(val) => setActiveFilterIndex(parseInt(val))} 
                  options={selectOptions}
                  placement="top"
                />
              </div>
            </div>
          )}
          
        </div>
      )}

      {/* ── Action Buttons ── */}
      <div className="ms-filepicker-actions">
        <Button variant="type2" onClick={onCancel}>{t('Cancel')}</Button>
        <Button variant="type1" disabled={isConfirmDisabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>

    </div>
  );
};
