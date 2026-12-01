// src/features/settings/components/SettingItem.tsx

import React, { memo, useState, useRef, useCallback, useMemo } from 'react';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import type { SettingDefinition } from '@/core/extensionAPI/registry/configurationRegistry';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { Select } from '@/ui/components/Select/Select';
import { ImageSelect } from '@/ui/components/ImageSelect/ImageSelect';
import { InputBox } from '@/ui/components/InputBox/InputBox';
import { Button } from '@/ui/components/Button/Button';
import { RichText } from '@/ui/components/RichText/RichText';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { ModalEditor } from '@/ui/components/ModalEditor/ModalEditor';
import { useMenuStore, type MenuItem } from '@/store/menuStore';
import { getSettingOptionSvg } from './settingOptionSvgs';
import {
  CursorWidthLivePreview,
  EditorFontSizeLivePreview,
  LineHeightLivePreview,
  TabSizeLivePreview,
  TerminalFontSizePreview,
  ThemeWorkbenchPreviewControl,
  TopBarActionsVisualControl,
} from './SettingVisualPreviews';
import { AnalyticsStorageControl } from './AnalyticsStorageControl';
import './SettingItem.css';

interface ArrayEditorProps {
  value: unknown;
  onChange: (value: string[]) => void;
}

const ArrayEditor: React.FC<ArrayEditorProps> = memo(({ value, onChange }) => {
  const items = Array.isArray(value) ? (value as string[]) : [];

  const handleUpdate = (idx: number, newVal: string) => {
    const newArr = [...items];
    newArr[idx] = newVal;
    onChange(newArr);
  };

  const handleRemove = (idx: number) => {
    onChange(items.filter((_, i) => i !== idx));
  };

  const handleAdd = () => {
    if (items.length > 0 && items[items.length - 1] === '') return;
    onChange([...items, '']);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px', maxWidth: '400px' }}>
      {items.map((item, idx) => (
        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <input
            value={item}
            onChange={(e) => handleUpdate(idx, e.target.value)}
            style={{
              flex: 1,
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-text-main)',
              border: '1px solid var(--ms-border-light)',
              outline: 'none',
              padding: '4px 8px',
              fontSize: '13px',
              borderRadius: '0',
            }}
          />
          <div
            onClick={() => handleRemove(idx)}
            style={{ cursor: 'pointer', opacity: 0.6, display: 'flex', alignItems: 'center', padding: '4px' }}
          >
            <Icon name="close" size={14} />
          </div>
        </div>
      ))}
      <button
        onClick={handleAdd}
        disabled={items.length > 0 && items[items.length - 1] === ''}
        style={{
          marginTop: '4px',
          background: 'transparent',
          border: '1px dashed var(--ms-border-dark)',
          color: 'var(--ms-text-main)',
          padding: '6px 12px',
          cursor: 'pointer',
          fontSize: '12px',
          borderRadius: '0',
          opacity: items.length > 0 && items[items.length - 1] === '' ? 0.4 : 0.8,
          textAlign: 'center',
        }}
      >
        + Add Item
      </button>
    </div>
  );
});

interface SettingItemProps {
  setting: SettingDefinition;
  highlighted?: boolean;
  onLinkClick?: (targetId: string) => void;
}

async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
}

function defaultScrollToSetting(targetId: string): void {
  const el = document.getElementById(`setting-${targetId}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('ms-settings-item--flash');
    void el.offsetWidth;
    el.classList.add('ms-settings-item--flash');
  }
}

export const SettingItem: React.FC<SettingItemProps> = memo(
  ({ setting, highlighted = false, onLinkClick }) => {
    const defaultValue = setting.defaultValue ?? (setting as any).default;

    const activeScope = useSettingsStore((state) => state.activeScope);
    const hasWorkspaceOverride = useSettingsStore(
      useCallback(
        (state) => Object.prototype.hasOwnProperty.call(state.workspaceOverrides, setting.id),
        [setting.id],
      ),
    );

    // Subscribe ONLY to this setting's own scoped value
    const value = useSettingsStore(
      useCallback(
        (state) => {
          if (state.activeScope === 'user') {
            return Object.prototype.hasOwnProperty.call(state.userOverrides, setting.id)
              ? state.userOverrides[setting.id]
              : defaultValue;
          }
          return state.settings[setting.id] ?? defaultValue;
        },
        [setting.id, defaultValue],
      ),
    );

    const rawDescription = (setting as any).markdownDescription || setting.description || '';
    const hasTemplateVars = rawDescription.includes('${');

    // Subscribe ONLY to referenced `${key}` values if this description uses template interpolation.
    // Returns a constant empty string for 99% of settings so unrelated setting edits never re-render this row!
    const displayDescription = useSettingsStore(
      useCallback(
        (state) => {
          if (!hasTemplateVars) return rawDescription;
          return rawDescription.replace(/\$\{([^}]+)\}/g, (match: string, settingKey: string) => {
            const replacementValue = state.settings[settingKey];
            return replacementValue !== undefined ? String(replacementValue) : match;
          });
        },
        [hasTemplateVars, rawDescription],
      ),
    );

    const updateSetting = useSettingsStore((state) => state.updateSetting);
    const resetSetting = useSettingsStore((state) => state.resetSetting);
    const openMenu = useMenuStore((s) => s.openMenu);
    const openMenuDirect = useMenuStore((s) => s.openMenuDirect);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [focused, setFocused] = useState(false);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);

    const handleChange = useCallback(
      (val: unknown) => updateSetting(setting.id, val, activeScope),
      [setting.id, updateSetting, activeScope],
    );

    const handleLinkClick = useCallback(
      (targetId: string) => {
        if (onLinkClick) {
          onLinkClick(targetId);
        } else {
          defaultScrollToSetting(targetId);
        }
      },
      [onLinkClick],
    );

    const selectOptions = useMemo(() => {
      const isSelectLike =
        setting.type === 'select' ||
        setting.type === 'image_select_option' ||
        setting.type === 'image_select';
      if (!isSelectLike) return [];
      const preserveTyped =
        setting.type === 'image_select_option' || setting.type === 'image_select';
      return (
        setting.options ||
        setting.enum?.map((e, idx) => ({
          value: preserveTyped && e !== null ? e : String(e),
          label: setting.enumItemLabels?.[idx] ?? String(e),
          image: setting.enumItemImages?.[idx],
          description: setting.enumDescriptions?.[idx],
          markdownDescription: setting.markdownEnumDescriptions?.[idx],
        })) ||
        []
      );
    }, [setting]);

    const openContextMenu = useCallback(
      (x: number, y: number) => {
        const menuItems: MenuItem[] = [
          {
            id: 'settings.item.reset',
            label: activeScope === 'workspace' ? 'Reset Workspace Override' : 'Reset Setting',
            icon: 'refresh',
            onClick: () => {
              resetSetting(setting.id, activeScope);
            },
          },
          { id: 'settings.item.sep', type: 'separator' },
          {
            id: 'settings.item.copyId',
            label: 'Copy Setting ID',
            icon: 'copy',
            onClick: () => {
              void copyText(setting.id);
            },
          },
          {
            id: 'settings.item.copyJson',
            label: 'Copy Setting as JSON',
            icon: 'copy',
            onClick: () => {
              const payload = { [setting.id]: value };
              void copyText(JSON.stringify(payload, null, 2));
            },
          },
        ];

        try {
          if (typeof openMenuDirect === 'function') {
            openMenuDirect(x, y, menuItems);
          } else {
            openMenu('settings/item', x, y, menuItems);
          }
        } catch {
          openMenu('settings/item', x, y, menuItems);
        }
      },
      [defaultValue, openMenu, openMenuDirect, setting.id, updateSetting, value],
    );

    const onContextMenu = useCallback(
      (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e.clientX, e.clientY);
      },
      [openContextMenu],
    );

    const clearLongPress = useCallback(() => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    }, []);

    const onTouchStart = useCallback(
      (e: React.TouchEvent) => {
        clearLongPress();
        const t = e.touches[0];
        if (!t) return;
        const x = t.clientX;
        const y = t.clientY;
        longPressTimer.current = setTimeout(() => {
          longPressTimer.current = null;
          openContextMenu(x, y);
        }, 550);
      },
      [clearLongPress, openContextMenu],
    );

    const renderControl = () => {
      if (setting.id === 'analytics.storageManagement') {
        return <AnalyticsStorageControl />;
      }

      if (setting.id === 'workbench.theme') {
        return <ThemeWorkbenchPreviewControl value={value} onChange={handleChange} />;
      }

      if (setting.id === 'workbench.topBar.actions') {
        return (
          <>
            <TopBarActionsVisualControl
              value={value}
              onChange={handleChange}
              onOpenModal={() => setIsModalOpen(true)}
            />
            {isModalOpen && (
              <ModalEditor
                isOpen={isModalOpen}
                title={`Edit: ${setting.title || setting.id}`}
                initialValue={value}
                type="array"
                onClose={() => setIsModalOpen(false)}
                onSave={handleChange}
              />
            )}
          </>
        );
      }

      switch (setting.type) {
        case 'boolean':
          return (
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <div style={{ paddingTop: '2px' }}>
                <Checkbox checked={!!value} onChange={handleChange} />
              </div>
              <div
                style={{
                  color: 'var(--ms-settings-desc-color)',
                  fontSize: '13px',
                  lineHeight: '1.5',
                  flex: 1,
                }}
              >
                <RichText text={displayDescription} onLinkClick={handleLinkClick} />
              </div>
            </div>
          );
        case 'image_select_option':
        case 'image_select': {
          const selectedOption = selectOptions.find(
            (opt) => opt.value === value || String(opt.value) === String(value),
          );
          const optionDescription =
            (selectedOption as any)?.markdownDescription || selectedOption?.description;
          return (
            <div style={{ marginTop: '8px', width: '100%' }}>
              <ImageSelect
                options={selectOptions}
                value={value as string | number | boolean}
                onChange={handleChange}
                ariaLabel={setting.title || setting.id}
                renderOptionVisual={(opt) =>
                  opt.image ? null : getSettingOptionSvg(setting.id, opt.value)
                }
              />
              {optionDescription && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '6px',
                    marginTop: '6px',
                    color: 'var(--ms-code-fg)',
                    fontStyle: 'italic',
                    fontSize: '12px',
                    opacity: 0.9,
                  }}
                >
                  <span style={{ marginTop: '2px', minWidth: '14px', display: 'flex' }}>
                    <Icon name="info" size={14} />
                  </span>
                  <RichText text={optionDescription} onLinkClick={handleLinkClick} />
                </div>
              )}
            </div>
          );
        }
        case 'select': {
          const hasImages = selectOptions.some((opt) => Boolean(opt.image));
          const selectedOption = selectOptions.find((opt) => String(opt.value) === String(value));
          const optionDescription =
            (selectedOption as any)?.markdownDescription || selectedOption?.description;
          if (hasImages) {
            return (
              <div style={{ marginTop: '8px', width: '100%' }}>
                <ImageSelect
                  options={selectOptions}
                  value={value as string | number | boolean}
                  onChange={handleChange}
                  ariaLabel={setting.title || setting.id}
                />
                {optionDescription && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '6px',
                      marginTop: '6px',
                      color: 'var(--ms-code-fg)',
                      fontStyle: 'italic',
                      fontSize: '12px',
                      opacity: 0.9,
                    }}
                  >
                    <span style={{ marginTop: '2px', minWidth: '14px', display: 'flex' }}>
                      <Icon name="info" size={14} />
                    </span>
                    <RichText text={optionDescription} onLinkClick={handleLinkClick} />
                  </div>
                )}
              </div>
            );
          }
          const stringSelectOptions = selectOptions.map((opt) => ({
            ...opt,
            value: String(opt.value),
          }));
          return (
            <div style={{ marginTop: '8px', maxWidth: '300px' }}>
              <Select options={stringSelectOptions} value={String(value)} onChange={handleChange} />
              {optionDescription && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '6px',
                    marginTop: '8px',
                    color: 'var(--ms-code-fg)',
                    fontStyle: 'italic',
                    fontSize: '12px',
                    opacity: 0.9,
                  }}
                >
                  <span style={{ marginTop: '2px', minWidth: '14px', display: 'flex' }}>
                    <Icon name="info" size={14} />
                  </span>
                  <RichText text={optionDescription} onLinkClick={handleLinkClick} />
                </div>
              )}
            </div>
          );
        }
        case 'button':
          return (
            <div style={{ marginTop: '8px' }}>
              <Button
                variant="type1"
                onClick={() => {
                  const action = (setting as any).buttonAction || setting.id;
                  document.dispatchEvent(
                    new CustomEvent('ms-settings-button', { detail: { id: setting.id, action } }),
                  );
                }}
              >
                {(setting as any).buttonLabel || setting.title || 'Run'}
              </Button>
            </div>
          );

        case 'number':
        case 'string':
          return (
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {setting.id === 'editor.fontSize' && <EditorFontSizeLivePreview fontSize={value} />}
              {setting.id === 'editor.fontFamily' && <EditorFontSizeLivePreview fontFamily={value} />}
              {setting.id === 'editor.lineHeight' && <LineHeightLivePreview value={value} />}
              {setting.id === 'editor.tabSize' && <TabSizeLivePreview value={value} />}
              {(setting.id === 'editor.cursorWidth' || setting.id === 'terminal.integrated.cursorWidth') && (
                <CursorWidthLivePreview value={value} />
              )}
              {setting.id === 'terminal.integrated.fontSize' && (
                <TerminalFontSizePreview fontSize={value} />
              )}
              <div style={{ maxWidth: '300px' }}>
                <InputBox
                  value={String(value ?? '')}
                  onChange={(val) =>
                    handleChange(setting.type === 'string' ? val : Number(val) || 0)
                  }
                />
              </div>
            </div>
          );

        case 'array': {
          const firstItem =
            Array.isArray(value) && value.length > 0
              ? value[0]
              : Array.isArray(defaultValue) && defaultValue.length > 0
                ? defaultValue[0]
                : null;

          const isComplexArray = typeof firstItem === 'object' && firstItem !== null;

          if (isComplexArray) {
            return (
              <div style={{ marginTop: '8px' }}>
                <Button
                  variant="type2"
                  onClick={() => setIsModalOpen(true)}
                  icon={<Icon name="edit" size={14} />}
                >
                  Edit JSON Array
                </Button>
                {isModalOpen && (
                  <ModalEditor
                    isOpen={isModalOpen}
                    title={`Edit: ${setting.title || setting.id}`}
                    initialValue={value}
                    type="array"
                    onClose={() => setIsModalOpen(false)}
                    onSave={handleChange}
                  />
                )}
              </div>
            );
          }

          return <ArrayEditor value={value} onChange={handleChange} />;
        }

        case 'object':
          return (
            <div style={{ marginTop: '8px' }}>
              <Button
                variant="type2"
                onClick={() => setIsModalOpen(true)}
                icon={<Icon name="edit" size={14} />}
              >
                Edit JSON Object
              </Button>
              {isModalOpen && (
                <ModalEditor
                  isOpen={isModalOpen}
                  title={`Edit: ${setting.title || setting.id}`}
                  initialValue={value}
                  type="object"
                  onClose={() => setIsModalOpen(false)}
                  onSave={handleChange}
                />
              )}
            </div>
          );

        default:
          return null;
      }
    };

    const status = setting.supportStatus;
    const statusClass =
      status === 'removed'
        ? ' ms-settings-item--removed'
        : status === 'not-available'
          ? ' ms-settings-item--not-available'
          : '';

    return (
      <div
        ref={rootRef}
        id={`setting-${setting.id}`}
        className={`ms-settings-item${focused ? ' ms-settings-item--focused' : ''}${highlighted ? ' ms-settings-item--flash' : ''}${statusClass}`}
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          if (rootRef.current?.contains(e.relatedTarget as Node)) return;
          setFocused(false);
        }}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart}
        onTouchEnd={clearLongPress}
        onTouchMove={clearLongPress}
        onTouchCancel={clearLongPress}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span
            className="ms-settings-item-title"
            style={{
              fontSize: '14px',
              color: 'var(--ms-settings-title-color)',
              fontWeight: '600',
            }}
          >
            {setting.title || (setting as any).label || setting.id}
          </span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--ms-text-faded)',
              fontFamily: 'monospace',
              opacity: 0.6,
            }}
          >
            {setting.id}
          </span>
          {status === 'not-available' && (
            <span
              className="ms-settings-badge ms-settings-badge--not-available"
              title={setting.supportNote || 'Not yet implemented in Mono Editor'}
            >
              Not Available
            </span>
          )}
          {status === 'removed' && (
            <span
              className="ms-settings-badge ms-settings-badge--removed"
              title={setting.supportNote || 'Legacy Monaco setting — not needed in Mono Editor'}
            >
              Removed
            </span>
          )}
          {hasWorkspaceOverride && (
            <span
              className="ms-settings-badge"
              style={{
                background: 'rgba(0, 122, 204, 0.16)',
                color: 'var(--ms-accent)',
                border: '1px solid rgba(0, 122, 204, 0.35)',
              }}
              title="Overridden in .mscode/settings.json"
            >
              Workspace
            </span>
          )}
          {(setting as any).experimental && (
            <span className="ms-settings-badge ms-settings-badge--experimental">
              Experimental
            </span>
          )}
        </div>
        {setting.supportNote && (
          <div className="ms-settings-support-note">{setting.supportNote}</div>
        )}
        <div className={status ? 'ms-settings-control--muted' : undefined}>
          {renderControl()}
        </div>
        {setting.type !== 'boolean' && displayDescription && (
          <div style={{ color: 'var(--ms-settings-desc-color)', fontSize: '13px', marginTop: '4px' }}>
            <RichText text={displayDescription} onLinkClick={handleLinkClick} />
          </div>
        )}
      </div>
    );
  },
);
