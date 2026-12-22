// src/features/settings/components/SettingItem.tsx

import React, { memo, useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import type { SettingDefinition } from '@/core/extensionAPI/registry/configurationRegistry';
import { Checkbox } from '@/ui/components/Checkbox/Checkbox';
import { Select } from '@/ui/components/Select/Select';
import { ImageSelect } from '@/ui/components/ImageSelect/ImageSelect';
import { InputBox } from '@/ui/components/InputBox/InputBox';
import { Button } from '@/ui/components/Button/Button';
import { RichText } from '@/ui/components/RichText/RichText';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { ColorPicker } from '@/ui/components/ColorPicker/ColorPicker';
import { ModalEditor } from '@/ui/components/ModalEditor/ModalEditor';
import { useMenuStore, type MenuItem } from '@/store/menuStore';
import { getAvailableLocaleOptions, t, useLocale } from '@/core/l10n';
import { getSettingOptionSvg } from './settingOptionSvgs';
import {
  ActivityBarIconSizeLivePreview,
  ActivityBarInsideSidebarLivePreview,
  ActivityBarWidthLivePreview,
  BuiltinFontFamilyPickerControl,
  CodeLensLivePreview,
  CursorSurroundingLinesLivePreview,
  CursorWidthLivePreview,
  EditorFontSizeLivePreview,
  ErrorLensMaxLengthLivePreview,
  GlobalContextMenuLivePreview,
  InlayHintsLivePreview,
  LineHeightLivePreview,
  LineNumbersMinCharsLivePreview,
  MinimapWidthLivePreview,
  RulersLivePreview,
  ScrollbarSizeLivePreview,
  ScrollbarThumbHeightLivePreview,
  StickyScrollMaxLinesLivePreview,
  SuggestWidgetLiveDemo,
  TabSizeLivePreview,
  TeardropHitboxLivePreview,
  TeardropTimingControl,
  TerminalFontSizePreview,
  ThemeWorkbenchPreviewControl,
  TopBarActionsVisualControl,
  VerticalScrollbarMinLinesLivePreview,
  WordWrapColumnLivePreview,
} from './SettingVisualPreviews';
import { AnalyticsStorageControl } from './AnalyticsStorageControl';
import {
  isActivityBarHorizontal,
  isActivityBarInsideSidebar,
  normalizeActivityBarYAxisPosition,
} from '@/ui/layouts/components/ActivityBar/activityBarLayout';
import './SettingItem.css';

interface ArrayEditorProps {
  value: unknown;
  onChange: (value: string[]) => void;
}

const ArrayEditor: React.FC<ArrayEditorProps> = memo(({ value, onChange }) => {
  useLocale();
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
        {t('+ Add Item')}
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

type SettingWithLegacyDefault = SettingDefinition & { default?: unknown };

const SETTINGS_INTERACTIVE_SELECTOR =
  'input, textarea, select, button, a, label, [contenteditable="true"], [role="button"], [role="combobox"], [role="listbox"], [role="option"], [role="radio"], [role="checkbox"], .ms-inputbox-wrapper, .ms-select-trigger, .ms-select-dropdown, .ms-checkbox-wrapper, .ms-modal-backdrop, .ms-theme-swatch-card, .ms-image-select-card, .ms-color-picker, .ms-rt-copy-btn';

const TEXT_INPUT_SELECTOR = 'input, textarea, [contenteditable="true"]';

let lastSettingsScrollTs = 0;

/** Called by SettingsView whenever the settings list scrolls so scroll-stop touches never fire long-press menus. */
export function notifySettingsScrolled(): void {
  lastSettingsScrollTs = Date.now();
}

function isInteractiveSettingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(SETTINGS_INTERACTIVE_SELECTOR));
}

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(TEXT_INPUT_SELECTOR));
}

export const SettingItem: React.FC<SettingItemProps> = memo(
  ({ setting, highlighted = false, onLinkClick }) => {
    const localeKey = useLocale();
    const defaultValue =
      setting.defaultValue !== undefined
        ? setting.defaultValue
        : (setting as SettingWithLegacyDefault).default;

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
          return Object.prototype.hasOwnProperty.call(state.settings, setting.id)
            ? state.settings[setting.id]
            : defaultValue;
        },
        [setting.id, defaultValue],
      ),
    );

    const needsActivityBarLayoutLink =
      setting.id === 'workbench.activityBar.insideSidebar' ||
      setting.id === 'workbench.sidebar.hamburgerAction';
    const linkedActivityBarYAxis = useSettingsStore(
      useCallback(
        (state) =>
          needsActivityBarLayoutLink
            ? normalizeActivityBarYAxisPosition(state.settings['workbench.activityBar.yAxisPosition'])
            : 'side',
        [needsActivityBarLayoutLink],
      ),
    );
    const linkedInsideSidebarRaw = useSettingsStore(
      useCallback(
        (state) =>
          setting.id === 'workbench.sidebar.hamburgerAction'
            ? state.settings['workbench.activityBar.insideSidebar']
            : false,
        [setting.id],
      ),
    );
    const isInsideSidebarUnavailable =
      setting.id === 'workbench.activityBar.insideSidebar' &&
      !isActivityBarHorizontal(linkedActivityBarYAxis);
    const isHamburgerIconOnlyDisabled =
      setting.id === 'workbench.sidebar.hamburgerAction' &&
      isActivityBarInsideSidebar(linkedActivityBarYAxis, linkedInsideSidebarRaw);

    const dependsOnEnabled = useSettingsStore(
      useCallback(
        (state) => (setting.dependsOn ? state.settings[setting.dependsOn] !== false : true),
        [setting.dependsOn],
      ),
    );
    const isDependencyDisabled = Boolean(setting.dependsOn && !dependsOnEnabled);

    const rawDescription = setting.markdownDescription || setting.description || '';
    const localizedRawDescription = useMemo(() => {
      void localeKey;
      return rawDescription ? t(rawDescription) : '';
    }, [rawDescription, localeKey]);
    const hasTemplateVars = localizedRawDescription.includes('${');

    // Subscribe ONLY to referenced `${key}` values if this description uses template interpolation.
    // Returns a constant empty string for 99% of settings so unrelated setting edits never re-render this row!
    const displayDescription = useSettingsStore(
      useCallback(
        (state) => {
          if (!hasTemplateVars) return localizedRawDescription;
          return localizedRawDescription.replace(/\$\{([^}]+)\}/g, (match: string, settingKey: string) => {
            const replacementValue = state.settings[settingKey];
            return replacementValue !== undefined ? String(replacementValue) : match;
          });
        },
        [hasTemplateVars, localizedRawDescription],
      ),
    );

    const updateSetting = useSettingsStore((state) => state.updateSetting);
    const resetSetting = useSettingsStore((state) => state.resetSetting);
    const openMenu = useMenuStore((s) => s.openMenu);
    const openMenuDirect = useMenuStore((s) => s.openMenuDirect);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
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

    const displayTitle = setting.title
      ? t(setting.title)
      : setting.label
        ? t(setting.label)
        : setting.id;

    interface SelectOptionItem {
      value: string | number | boolean;
      label: string;
      image?: string;
      description?: string;
      markdownDescription?: string;
      disabled?: boolean;
      strikethrough?: boolean;
    }

    const selectOptions = useMemo((): SelectOptionItem[] => {
      void localeKey;
      const isSelectLike =
        setting.type === 'select' ||
        setting.type === 'image_select_option' ||
        setting.type === 'image_select';
      if (!isSelectLike) return [];
      if (setting.id === 'workbench.language') {
        return getAvailableLocaleOptions().map((opt) => ({
          value: opt.value,
          label: opt.value === 'auto' ? t(opt.label) : opt.label,
        }));
      }
      const preserveTyped =
        setting.type === 'image_select_option' || setting.type === 'image_select';
      if (Array.isArray(setting.options)) {
        return setting.options.map((opt) => ({
          ...opt,
          label: typeof opt.label === 'string' ? t(opt.label) : String(opt.label ?? ''),
          description: opt.description ? t(opt.description) : undefined,
          markdownDescription: opt.markdownDescription ? t(opt.markdownDescription) : undefined,
        }));
      }
      return (
        (Array.isArray(setting.enum) ? setting.enum : [])?.map((e, idx) => ({
          value: preserveTyped && e !== null ? e : String(e),
          label: setting.enumItemLabels?.[idx] ? t(setting.enumItemLabels[idx]) : String(e),
          image: setting.enumItemImages?.[idx],
          description: setting.enumDescriptions?.[idx] ? t(setting.enumDescriptions[idx]) : undefined,
          markdownDescription: setting.markdownEnumDescriptions?.[idx]
            ? t(setting.markdownEnumDescriptions[idx])
            : undefined,
        })) ||
        []
      );
    }, [setting, localeKey]);

    const resolvedSelectOptions = useMemo((): SelectOptionItem[] => {
      if (!isHamburgerIconOnlyDisabled) return selectOptions;
      return selectOptions.map((opt) =>
        String(opt.value) === 'toggle-collapsed'
          ? {
              ...opt,
              disabled: true,
              strikethrough: true,
              description: t('Disabled by Show Activity Bar Inside Sidebar'),
            }
          : opt,
      );
    }, [isHamburgerIconOnlyDisabled, selectOptions]);

    const openContextMenu = useCallback(
      (x: number, y: number) => {
        const menuItems: MenuItem[] = [
          {
            id: 'settings.item.reset',
            label: activeScope === 'workspace' ? t('Reset Workspace Override') : t('Reset Setting'),
            icon: 'refresh',
            onClick: () => {
              resetSetting(setting.id, activeScope);
            },
          },
          { id: 'settings.item.sep', type: 'separator' },
          {
            id: 'settings.item.copyId',
            label: t('Copy Setting ID'),
            icon: 'copy',
            onClick: () => {
              void copyText(setting.id);
            },
          },
          {
            id: 'settings.item.copyJson',
            label: t('Copy Setting as JSON'),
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
      [activeScope, openMenu, openMenuDirect, resetSetting, setting.id, value],
    );

    const onContextMenu = useCallback(
      (e: React.MouseEvent) => {
        if (isModalOpen || isTextInputTarget(e.target)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e.clientX, e.clientY);
      },
      [isModalOpen, openContextMenu],
    );

    const clearLongPress = useCallback(() => {
      touchStartPosRef.current = null;
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    }, []);

    useEffect(() => () => clearLongPress(), [clearLongPress]);

    const onTouchStart = useCallback(
      (e: React.TouchEvent) => {
        clearLongPress();
        if (isModalOpen || e.touches.length !== 1) return;
        if (isInteractiveSettingTarget(e.target)) return;
        const now = Date.now();
        // Suppress long-press immediately after scrolling or stopping momentum scroll
        if (now - lastSettingsScrollTs < 450) return;
        const touch = e.touches[0];
        if (!touch) return;
        const x = touch.clientX;
        const y = touch.clientY;
        const scrollSnapshot = lastSettingsScrollTs;
        touchStartPosRef.current = { x, y };
        longPressTimer.current = setTimeout(() => {
          longPressTimer.current = null;
          touchStartPosRef.current = null;
          if (lastSettingsScrollTs !== scrollSnapshot || Date.now() - lastSettingsScrollTs < 550) {
            return;
          }
          openContextMenu(x, y);
        }, 550);
      },
      [clearLongPress, isModalOpen, openContextMenu],
    );

    const onTouchMove = useCallback(
      (e: React.TouchEvent) => {
        if (!longPressTimer.current) return;
        const start = touchStartPosRef.current;
        const touch = e.touches[0];
        if (!start || !touch) {
          clearLongPress();
          return;
        }
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        if (dx * dx + dy * dy > 36) {
          clearLongPress();
        }
      },
      [clearLongPress],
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
                title={t('Edit: {0}', displayTitle)}
                initialValue={value}
                type="array"
                onClose={() => setIsModalOpen(false)}
                onSave={handleChange}
              />
            )}
          </>
        );
      }

      if (setting.id === 'editor.fontFamily' || setting.id === 'terminal.integrated.fontFamily') {
        return <BuiltinFontFamilyPickerControl value={value} onChange={handleChange} />;
      }

      if (setting.id === 'editor.teardrops.idleFadeDelay' || setting.id === 'editor.teardrops.idleHideDelay') {
        return (
          <TeardropTimingControl
            value={value}
            defaultSeconds={setting.id === 'editor.teardrops.idleFadeDelay' ? 10 : 20}
            onChange={(nextVal) => handleChange(nextVal)}
          />
        );
      }

      const liveWidgetPreview = (() => {
        switch (setting.id) {
          case 'editor.fontSize':
            return <EditorFontSizeLivePreview fontSize={value} />;
          case 'workbench.contextMenu.style':
          case 'workbench.contextMenu.animationDuration':
          case 'workbench.contextMenu.fontSize':
          case 'workbench.contextMenu.itemHeight':
          case 'workbench.contextMenu.itemPaddingY':
          case 'workbench.contextMenu.itemPaddingX':
          case 'workbench.contextMenu.containerPadding':
          case 'workbench.contextMenu.minWidth':
          case 'workbench.contextMenu.maxWidth':
          case 'workbench.contextMenu.borderRadius':
            return <GlobalContextMenuLivePreview />;
          case 'editor.lineHeight':
            return <LineHeightLivePreview value={value} />;
          case 'editor.tabSize':
            return <TabSizeLivePreview value={value} />;
          case 'editor.wordWrapColumn':
            return <WordWrapColumnLivePreview value={value} />;
          case 'editor.rulers':
            return <RulersLivePreview value={value} />;
          case 'editor.lineNumbersMinChars':
            return <LineNumbersMinCharsLivePreview value={value} />;
          case 'editor.minimap.width':
            return <MinimapWidthLivePreview value={value} />;
          case 'editor.stickyScroll.maxLineCount':
            return <StickyScrollMaxLinesLivePreview value={value} />;
          case 'editor.errorLens.maxLength':
            return <ErrorLensMaxLengthLivePreview value={value} />;
          case 'editor.cursorSurroundingLines':
            return <CursorSurroundingLinesLivePreview value={value} />;
          case 'editor.scrollbar.verticalMinLines':
            return <VerticalScrollbarMinLinesLivePreview value={value} />;
          case 'editor.scrollbar.verticalThumbHeight':
            return <ScrollbarThumbHeightLivePreview value={value} />;
          case 'editor.scrollbar.verticalScrollbarSize':
            return <ScrollbarSizeLivePreview value={value} orientation="vertical" />;
          case 'editor.scrollbar.horizontalScrollbarSize':
            return <ScrollbarSizeLivePreview value={value} orientation="horizontal" />;
          case 'editor.cursorWidth':
          case 'terminal.integrated.cursorWidth':
            return <CursorWidthLivePreview value={value} />;
          case 'terminal.integrated.fontSize':
            return <TerminalFontSizePreview fontSize={value} />;
          case 'editor.inlayHints.enabled':
          case 'editor.inlayHints.fontSize':
          case 'editor.inlayHints.fontFamily':
          case 'editor.inlayHints.padding':
            return <InlayHintsLivePreview />;
          case 'editor.codeLens':
          case 'editor.codeLensFontSize':
            return <CodeLensLivePreview />;
          case 'editor.quickSuggestions':
          case 'editor.suggest.mode':
          case 'editor.suggest.docs':
          case 'editor.suggestFontSize':
          case 'editor.suggestLineHeight':
          case 'editor.suggest.preview':
          case 'editor.suggest.showIcons':
          case 'editor.suggest.showStatusBar':
          case 'editor.snippetSuggestions':
          case 'editor.inlineSuggest.enabled':
          case 'editor.inlineSuggest.italic':
            return <SuggestWidgetLiveDemo />;
          case 'editor.teardrops.hitbox.left':
            return (
              <TeardropHitboxLivePreview
                activeSide="left"
                value={value}
                onChange={(n) => handleChange(n)}
              />
            );
          case 'editor.teardrops.hitbox.bottom':
            return (
              <TeardropHitboxLivePreview
                activeSide="bottom"
                value={value}
                onChange={(n) => handleChange(n)}
              />
            );
          case 'editor.teardrops.hitbox.right':
            return (
              <TeardropHitboxLivePreview
                activeSide="right"
                value={value}
                onChange={(n) => handleChange(n)}
              />
            );
          case 'workbench.activityBar.insideSidebar':
            return <ActivityBarInsideSidebarLivePreview value={value} />;
          case 'workbench.activityBar.width':
            return (
              <ActivityBarWidthLivePreview
                value={value}
                onChange={(n) => handleChange(n)}
              />
            );
          case 'workbench.activityBar.iconSize':
            return (
              <ActivityBarIconSizeLivePreview
                value={value}
                onChange={(n) => handleChange(n)}
              />
            );
          default:
            return null;
        }
      })();

      switch (setting.type) {
        case 'boolean':
          return (
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {liveWidgetPreview}
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                <div style={{ paddingTop: '2px' }}>
                  <Checkbox
                    checked={!!value}
                    onChange={handleChange}
                    disabled={isInsideSidebarUnavailable || isDependencyDisabled}
                  />
                </div>
                <div
                  style={{
                    color: 'var(--ms-settings-desc-color)',
                    fontSize: '13px',
                    lineHeight: '1.5',
                    flex: 1,
                  }}
                >
                  <RichText text={displayDescription} onLinkClick={handleLinkClick} enableCodeCopy />
                </div>
              </div>
              {isInsideSidebarUnavailable && (
                <div className="ms-settings-linked-note">
                  <span className="ms-settings-linked-note-icon">
                    <Icon name="info" size={13} />
                  </span>
                  <RichText
                    text={t(
                      'Unavailable in vertical side mode. Change #workbench.activityBar.yAxisPosition# to top, bottom, or split to enable this option.',
                    )}
                    onLinkClick={handleLinkClick}
                  />
                </div>
              )}
            </div>
          );
        case 'image_select_option':
        case 'image_select': {
          const selectedOption = selectOptions.find(
            (opt) => opt.value === value || String(opt.value) === String(value),
          );
          const optionDescription =
            (selectedOption as { markdownDescription?: string; description?: string } | undefined)
              ?.markdownDescription || selectedOption?.description;
          return (
            <div style={{ marginTop: '8px', width: '100%' }}>
              <ImageSelect
                options={selectOptions}
                value={value as string | number | boolean}
                onChange={handleChange}
                ariaLabel={displayTitle}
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
                  <RichText text={optionDescription} onLinkClick={handleLinkClick} enableCodeCopy />
                </div>
              )}
            </div>
          );
        }
        case 'select': {
          const hasImages = selectOptions.some((opt) => Boolean(opt.image));
          const selectedOption = selectOptions.find((opt) => String(opt.value) === String(value));
          const optionDescription =
            (selectedOption as { markdownDescription?: string; description?: string } | undefined)
              ?.markdownDescription || selectedOption?.description;
          if (hasImages) {
            return (
              <div style={{ marginTop: '8px', width: '100%' }}>
                <ImageSelect
                  options={selectOptions}
                  value={value as string | number | boolean}
                  onChange={handleChange}
                  ariaLabel={displayTitle}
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
                    <RichText text={optionDescription} onLinkClick={handleLinkClick} enableCodeCopy />
                  </div>
                )}
              </div>
            );
          }
          const stringSelectOptions = resolvedSelectOptions.map((opt) => ({
            ...opt,
            value: String(opt.value),
          }));
          return (
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {liveWidgetPreview}
              <div style={{ maxWidth: '300px' }}>
                <Select
                  portal
                  options={stringSelectOptions}
                  value={String(value)}
                  onChange={handleChange}
                  disabled={isDependencyDisabled}
                />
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
                    <RichText text={optionDescription} onLinkClick={handleLinkClick} enableCodeCopy />
                  </div>
                )}
              </div>
              {isHamburgerIconOnlyDisabled && (
                <div className="ms-settings-linked-note">
                  <span className="ms-settings-linked-note-icon">
                    <Icon name="info" size={13} />
                  </span>
                  <RichText
                    text={t(
                      '`Icon only & Hide` is disabled because #workbench.activityBar.insideSidebar# is turned on.',
                    )}
                    onLinkClick={handleLinkClick}
                  />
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
                  const action = setting.buttonAction || setting.id;
                  document.dispatchEvent(
                    new CustomEvent('ms-settings-button', { detail: { id: setting.id, action } }),
                  );
                }}
              >
                {setting.buttonLabel
                  ? t(setting.buttonLabel)
                  : setting.title
                    ? t(setting.title)
                    : t('Run')}
              </Button>
            </div>
          );

        case 'color':
        case 'number':
        case 'string': {
          const isColorSetting =
            setting.type === 'color' ||
            setting.id === 'workbench.statusBar.customBackgroundColor' ||
            setting.id === 'workbench.statusBar.customForegroundColor';
          const strVal = String(value ?? '');
          const fallbackColor =
            setting.id === 'workbench.statusBar.customForegroundColor' ? '#ffffff' : '#007acc';

          return (
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {liveWidgetPreview}
              <div style={{ maxWidth: '300px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                {isColorSetting && (
                  <ColorPicker
                    ariaLabel={displayTitle}
                    value={strVal}
                    fallbackColor={fallbackColor}
                    onChange={(nextColor) => handleChange(nextColor)}
                  />
                )}
                <div style={{ flex: 1 }}>
                  <InputBox
                    value={strVal}
                    onChange={(val) =>
                      handleChange(
                        setting.type === 'number' ? Number(val) || 0 : val,
                      )
                    }
                  />
                </div>
              </div>
            </div>
          );
        }

        case 'array': {
          const firstItem =
            Array.isArray(value) && value.length > 0
              ? value[0]
              : Array.isArray(defaultValue) && defaultValue.length > 0
                ? defaultValue[0]
                : null;

          const isComplexArray =
            setting.id === 'workbench.statusBar.customItems' ||
            (typeof firstItem === 'object' && firstItem !== null);

          if (setting.id === 'workbench.statusBar.customItems') {
            const list = Array.isArray(value)
              ? (value as Array<{
                  id?: string;
                  label?: string;
                  icon?: string;
                  command?: string;
                  alignment?: 'left' | 'right';
                  tooltip?: string;
                  priority?: number;
                }>)
              : [];

            const addCustomItem = () => {
              const nextIdx = list.length + 1;
              handleChange([
                ...list,
                {
                  id: `custom.cmd.${Date.now().toString(36)}`,
                  label: `Action ${nextIdx}`,
                  icon: 'zap',
                  command: 'workbench.action.openSettings',
                  alignment: 'right',
                  tooltip: `Custom Action ${nextIdx}`,
                  priority: 30,
                },
              ]);
            };

            const updateItemAt = (idx: number, patch: Record<string, unknown>) => {
              const next = list.map((it, i) => (i === idx ? { ...it, ...patch } : it));
              handleChange(next);
            };

            const removeItemAt = (idx: number) => {
              handleChange(list.filter((_, i) => i !== idx));
            };

            return (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px', maxWidth: '520px' }}>
                {list.map((entry, idx) => (
                  <div
                    key={entry.id || idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '6px',
                      padding: '8px',
                      border: '1px solid var(--ms-border-light)',
                      borderRadius: '6px',
                      background: 'var(--ms-bg-main)',
                    }}
                  >
                    <input
                      placeholder={t('Label (e.g. Format)')}
                      value={entry.label ?? ''}
                      onChange={(e) => updateItemAt(idx, { label: e.target.value })}
                      style={{
                        background: 'var(--ms-bg-side)',
                        color: 'var(--ms-text-main)',
                        border: '1px solid var(--ms-border-light)',
                        padding: '5px 8px',
                        fontSize: '12px',
                        borderRadius: '4px',
                      }}
                    />
                    <input
                      placeholder={t('Command ID (e.g. editor.action.formatDocument)')}
                      value={entry.command ?? ''}
                      onChange={(e) => updateItemAt(idx, { command: e.target.value })}
                      style={{
                        background: 'var(--ms-bg-side)',
                        color: 'var(--ms-text-main)',
                        border: '1px solid var(--ms-border-light)',
                        padding: '5px 8px',
                        fontSize: '12px',
                        borderRadius: '4px',
                      }}
                    />
                    <input
                      placeholder={t('Icon name (e.g. zap, play, terminal)')}
                      value={entry.icon ?? ''}
                      onChange={(e) => updateItemAt(idx, { icon: e.target.value })}
                      style={{
                        background: 'var(--ms-bg-side)',
                        color: 'var(--ms-text-main)',
                        border: '1px solid var(--ms-border-light)',
                        padding: '5px 8px',
                        fontSize: '12px',
                        borderRadius: '4px',
                      }}
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <select
                        value={entry.alignment === 'left' ? 'left' : 'right'}
                        onChange={(e) =>
                          updateItemAt(idx, { alignment: e.target.value === 'left' ? 'left' : 'right' })
                        }
                        style={{
                          flex: 1,
                          background: 'var(--ms-bg-side)',
                          color: 'var(--ms-text-main)',
                          border: '1px solid var(--ms-border-light)',
                          padding: '5px 8px',
                          fontSize: '12px',
                          borderRadius: '4px',
                        }}
                      >
                        <option value="right">{t('Right Side')}</option>
                        <option value="left">{t('Left Side')}</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => removeItemAt(idx)}
                        title={t('Remove')}
                        style={{
                          background: 'transparent',
                          border: '1px solid var(--ms-border-light)',
                          color: 'var(--ms-text-faded)',
                          borderRadius: '4px',
                          padding: '5px 7px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <Button
                    variant="type1"
                    onClick={addCustomItem}
                    icon={<Icon name="add" size={14} />}
                  >
                    {t('Add Status Bar Command')}
                  </Button>
                  <Button
                    variant="type2"
                    onClick={() => setIsModalOpen(true)}
                    icon={<Icon name="edit" size={14} />}
                  >
                    {t('Edit JSON Array')}
                  </Button>
                </div>
                {isModalOpen && (
                  <ModalEditor
                    isOpen={isModalOpen}
                    title={t('Edit: {0}', displayTitle)}
                    initialValue={value}
                    type="array"
                    onClose={() => setIsModalOpen(false)}
                    onSave={handleChange}
                  />
                )}
              </div>
            );
          }

          if (isComplexArray) {
            return (
              <div style={{ marginTop: '8px' }}>
                <Button
                  variant="type2"
                  onClick={() => setIsModalOpen(true)}
                  icon={<Icon name="edit" size={14} />}
                >
                  {t('Edit JSON Array')}
                </Button>
                {isModalOpen && (
                  <ModalEditor
                    isOpen={isModalOpen}
                    title={t('Edit: {0}', displayTitle)}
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
                {t('Edit JSON Object')}
              </Button>
              {isModalOpen && (
                <ModalEditor
                  isOpen={isModalOpen}
                  title={t('Edit: {0}', displayTitle)}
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
    const statusClass = status === 'not-available' ? ' ms-settings-item--not-available' : '';
    const fadedClass = isInsideSidebarUnavailable || isDependencyDisabled ? ' ms-settings-item--faded' : '';

    return (
      <div
        ref={rootRef}
        id={`setting-${setting.id}`}
        className={`ms-settings-item ms-touch-item${highlighted ? ' ms-settings-item--flash' : ''}${statusClass}${fadedClass}`}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart}
        onTouchEnd={clearLongPress}
        onTouchMove={onTouchMove}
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
            {displayTitle}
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
              title={setting.supportNote ? t(setting.supportNote) : t('Not yet implemented in Mono Editor')}
            >
              {t('Not Available')}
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
              title={t('Overridden in .mscode/settings.json')}
            >
              {t('Workspace')}
            </span>
          )}
          {setting.experimental && (
            <span className="ms-settings-badge ms-settings-badge--experimental">
              {t('Experimental')}
            </span>
          )}
        </div>
        {setting.supportNote && (
          <div className="ms-settings-support-note">{t(setting.supportNote)}</div>
        )}
        <div className={status || isDependencyDisabled ? 'ms-settings-control--muted' : undefined}>
          {renderControl()}
        </div>
        {isDependencyDisabled && setting.dependsOn && (
          <div className="ms-settings-linked-note">
            <span className="ms-settings-linked-note-icon">
              <Icon name="info" size={13} />
            </span>
            <RichText
              text={t('Turn on #{0}# first.', setting.dependsOn)}
              onLinkClick={handleLinkClick}
            />
          </div>
        )}
        {setting.type !== 'boolean' && displayDescription && (
          <div style={{ color: 'var(--ms-settings-desc-color)', fontSize: '13px', marginTop: '4px' }}>
            <RichText text={displayDescription} onLinkClick={handleLinkClick} enableCodeCopy />
          </div>
        )}
      </div>
    );
  },
);
