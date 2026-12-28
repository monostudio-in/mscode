// src/ui/layouts/components/TopBar/TopTitle.tsx
//
// ─── ARCHITECTURE ─────────────────────────────────────────────────────────────
//
//  Single menu ID: 'editor/title'
//  Everything — icon buttons AND overflow items — lives in ONE registry.
//
//  FLOW:
//   registerMenuItem('editor/title', item)   ← extensions / core features
//   workbench.topBar.actions setting         ← user-defined (string | MenuItem)
//         ↓
//   getResolvedMenu('editor/title', dynamicItems)
//         ↓
//   SidebarActions — renders inline icons + ⋮ overflow, same as sidebar
//
//  ORDER CONVENTION (leave gaps so others can insert between):
//    0  – 99   : first-party icon actions (run, format …)
//    100 – 199 : separator(s) before user actions
//    200 – 999 : user-defined actions from workbench.topBar.actions
//    1000+      : fixed / fallback items
//
//  SEPARATOR IN workbench.topBar.actions:
//    { "id": "sep-run", "type": "separator", "order": 150 }
//
//  FULL ITEM IN workbench.topBar.actions:
//    {
//      "id":      "run",
//      "label":   "Run",
//      "icon":    "play",
//      "order":   10,
//      "command": "extension.runFile",        ← resolved to onClick
//      "children": [
//        { "id": "run-term",  "label": "Run in Terminal",  "command": "extension.runInTerminal" },
//        { "id": "run-debug", "label": "Run and Debug",    "command": "extension.debug"         }
//      ]
//    }
//
// ─────────────────────────────────────────────────────────────────────────────

import React, { useMemo, useState, useEffect } from 'react';
import { useSettingsStore }  from '@/features/settings/store/settingsStore';
import { configRegistry }   from '@/core/extensionAPI/registry/configurationRegistry';
import { commands }         from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore }      from '@/store/tabStore';
import { useMenuStore, getResolvedMenu } from '@/store/menuStore';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { SidebarActions }   from '@/ui/components/SidebarEngine/SidebarActions';
import { Modal }            from '@/ui/components/Modal/Modal';
import { SettingItem }      from '@/features/settings/components/SettingItem';
import type { MenuItem }    from '@/store/menuStore';
import { t, useLocale }     from '@/core/l10n';
import { detectLanguageIdFromFilePath } from '@/features/extensions/services/extensionHost';

// ── Constants ─────────────────────────────────────────────────────────────────

const MENU_ID = 'editor/title';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Derive canonical language id from a filename (matches extension activation & Code Runner). */
const getLanguageId = (filename: string): string =>
  detectLanguageIdFromFilePath(filename) ?? '';

/** Strip the "Category: " prefix VS Code puts in titles, e.g. "Editor: Word Wrap" → "Word Wrap" */
const stripCategoryPrefix = (title: string): string =>
  title.includes(':') ? title.split(':').slice(1).join(':').trim() : title;

// ── maxOverflow auto-calc ─────────────────────────────────────────────────────
//
// Available width in the toptitle area changes with sidebar and window size.
// We use window width as an approximation — good enough for the step-function here.

// ── maxOverflow breakpoints ───────────────────────────────────────────────────
// Adjust icon counts per screen size here — nowhere else needed.
const ICON_BREAKPOINTS = {
  xs: { maxWidth: 480, icons: 1 },  // phone portrait
  sm: { maxWidth: 640, icons: 2 },  // phone landscape
  md: { maxWidth: 900, icons: 3 },  // tablet
  lg: { maxWidth: 1200, icons: 4 }, // small desktop
  xl: { icons: 5 },                 // large desktop
} as const;

const calcMaxOverflow = (windowWidth: number): number => {
  if (windowWidth < ICON_BREAKPOINTS.xs.maxWidth) return ICON_BREAKPOINTS.xs.icons;
  if (windowWidth < ICON_BREAKPOINTS.sm.maxWidth) return ICON_BREAKPOINTS.sm.icons;
  if (windowWidth < ICON_BREAKPOINTS.md.maxWidth) return ICON_BREAKPOINTS.md.icons;
  if (windowWidth < ICON_BREAKPOINTS.lg.maxWidth) return ICON_BREAKPOINTS.lg.icons;
  return ICON_BREAKPOINTS.xl.icons;
};

// ── Entry resolver ────────────────────────────────────────────────────────────
//
// workbench.topBar.actions accepts three kinds of entries:
//   (a) string            → settingId or commandId
//   (b) MenuItem-like obj → passed through (onClick wired from `command` field)
//   (c) separator obj     → { id, type: 'separator', order? }

interface ActionEntry {
  id?:        string;
  label?:     string;
  icon?:      string;
  order?:     number;
  type?:      'item' | 'separator';
  command?:   string;       // command ID to execute on click
  setting?:   string;       // for setting action handle
  shortcut?:  string;
  when?:      string | boolean;
  children?:  ActionEntry[];
}

function resolveEntry(
  entry:            string | ActionEntry,
  idx:              number,
  settings:         Record<string, any>,
  updateSetting:    (id: string, val: any) => void,
  setModalSetting:  (id: string) => void,
): MenuItem | null {
  if (!entry || (typeof entry !== 'string' && typeof entry !== 'object')) {
    return null;
  }

  const baseOrder = 200 + idx * 10;

  // ── (a) String ──────────────────────────────────────────────────────────────
  if (typeof entry === 'string') {
    const def = configRegistry.getSetting(entry);
    if (def) {
      const isBool  = def.type === 'boolean';
      const current = settings[entry] ?? def.defaultValue;
      return {
        id:      entry,
        label:   t(stripCategoryPrefix(def.title || entry)),
        icon:    'settings',
        checked: isBool ? Boolean(current) : undefined,
        order:   baseOrder,
        onClick: () => {
          if (isBool) updateSetting(entry, !current);
          else setModalSetting(entry);
        },
      };
    }

    const cmd = commands.getCommand(entry);
    if (cmd) {
      return {
        id:    entry,
        label: t(stripCategoryPrefix(cmd.title || entry)),
        icon:  (cmd as any).icon || 'zap',
        order: baseOrder,
        onClick: () => commands.executeCommand(entry),
      };
    }

    return null; // unknown ID — silently skip
  }

  // ── (b) Separator ───────────────────────────────────────────────────────────
  if (entry.type === 'separator') {
    return {
      id:    entry.id || `user-sep-${idx}`,
      type:  'separator',
      order: entry.order ?? baseOrder,
    };
  }

  // ── (c) Full MenuItem object ─────────────────────────────────────────────────
  const children: MenuItem[] | undefined = Array.isArray(entry.children) && entry.children.length > 0
    ? (entry.children
        .map((child, ci) => resolveEntry(child, ci, settings, updateSetting, setModalSetting))
        .filter((x): x is MenuItem => x !== null))
    : undefined;

  // Handle command & setting interactions
  let onClick: (() => void) | undefined = undefined;
  let checked: boolean | undefined = undefined;

  if (entry.command) {
    onClick = () => commands.executeCommand(entry.command!);
  } else if (entry.setting) {
    const def = configRegistry.getSetting(entry.setting);
    if (def) {
      const isBool = def.type === 'boolean';
      const current = settings[entry.setting] ?? def.defaultValue;
      
      if (isBool) {
        checked = Boolean(current);
        onClick = () => updateSetting(entry.setting!, !current);
      } else {
        onClick = () => setModalSetting(entry.setting!);
      }
    }
  }

  // Normalize legacy persisted topBar entries (missing icons / broad when clause / order)
  let resolvedIcon = entry.icon;
  let resolvedWhen = entry.when;
  let resolvedOrder = entry.order ?? baseOrder;
  const codeOnlyIds = new Set([
    'title.actions.rename_file',
    'title.actions.syntax_highlight',
    'title.actions.compare',
    'title.actions.word_wrap',
    'title.actions.sticky_scroll',
  ]);
  if (
    (entry.id && codeOnlyIds.has(entry.id)) ||
    entry.setting === 'editor.wordWrap' ||
    entry.setting === 'editor.stickyScroll.enabled'
  ) {
    resolvedWhen = "activeTabType == 'code'";
  }
  if (entry.id === 'title.actions.rename_file' && !resolvedIcon) {
    resolvedIcon = (entry as any).edit || 'edit';
  }
  if (entry.id === 'title.actions.sticky_scroll' || entry.setting === 'editor.stickyScroll.enabled') {
    if (!resolvedIcon) resolvedIcon = 'pin';
  }
  if (entry.id === 'title.actions.open_terminal' || entry.command === 'termis.open.terminal') {
    resolvedOrder = 13.6;
  }

  return {
    id:       entry.id ?? `user-action-${idx}`,
    label:    entry.label ? t(entry.label) : undefined,
    icon:     resolvedIcon,
    shortcut: entry.shortcut,
    when:     resolvedWhen,
    order:    resolvedOrder,
    checked:  checked,
    children: children?.length ? children : undefined,
    onClick:  onClick,
  };
}

// ── Component ─────────────────────────────────────────────────────────────────

export const TopTitle: React.FC = () => {
  const { settings, updateSetting } = useSettingsStore();
  const { activeTabId, tabs }       = useTabStore();
  const registeredTitleMenu         = useMenuStore(s => s.registeredMenus[MENU_ID]);
  const localeKey = useLocale();

  // Non-boolean setting modal
  const [modalSettingId, setModalSettingId] = useState<string | null>(null);

  // Window width for maxOverflow calculation
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Keep CONTEXT KEYS in sync ::::::::::
  const activeTab  = tabs.find(t => t.id === activeTabId);
  const isNonCodeEditor =
    Boolean(activeTab?.customEditorId && activeTab.customEditorId !== 'default') ||
    Boolean(activeTab?.filePath?.startsWith('search-editor:'));
  const isCodeTab  =
    (activeTab?.type === 'code' || activeTab?.type === 'fallback_text') && !isNonCodeEditor;
  const languageId = isCodeTab ? getLanguageId(activeTab?.filePath || activeTab?.title || '') : '';
  contextKeyService.setContext('editorLangId', languageId);
  contextKeyService.setContext('activeTabType', isCodeTab ? 'code' : (activeTab?.customEditorId || activeTab?.type || ''));
  contextKeyService.setContext('hasFilePath', isCodeTab && !!activeTab?.filePath);

  // ── Build dynamic items from workbench.topBar.actions ────────────────────────
  //
  // These are passed as the `actions` baseline to SidebarActions.
  // Items registered via registerMenuItem('editor/title', …) are merged
  // automatically inside getResolvedMenu() which SidebarActions calls.

  const dynamicItems = useMemo((): MenuItem[] => {
    void localeKey;
    const rawSetting = settings['workbench.topBar.actions'];
    const raw: (string | ActionEntry)[] = Array.isArray(rawSetting) ? rawSetting : [];

    const items = raw
      .map((entry, idx) =>
        resolveEntry(entry, idx, settings, updateSetting, setModalSettingId)
      )
      .filter((x): x is MenuItem => x !== null);

    // Ensure Create New File is right below Rename even with legacy persisted configs
    const hasNewFile = raw.some(
      (entry) =>
        entry === 'workbench.action.files.newUntitledFile' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.new_file' ||
            entry.command === 'workbench.action.files.newUntitledFile')),
    );
    if (!hasNewFile) {
      items.push({
        id: 'title.actions.new_file',
        label: t('Create New File'),
        icon: 'new-file',
        shortcut: 'Ctrl+N',
        order: 10.5,
        onClick: () => commands.executeCommand('workbench.action.files.newUntitledFile'),
      });
    }

    // Ensure Create new template is right below Create New File even with legacy persisted configs
    const hasNewTemplate = raw.some(
      (entry) =>
        entry === 'workbench.action.openTemplates' ||
        entry === 'templates.open' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.new_template' ||
            entry.command === 'workbench.action.openTemplates' ||
            entry.command === 'templates.open')),
    );
    if (!hasNewTemplate) {
      items.push({
        id: 'title.actions.new_template',
        label: t('Create new template'),
        icon: 'new-folder',
        order: 10.6,
        onClick: () => commands.executeCommand('workbench.action.openTemplates'),
      });
    }

    // Ensure Syntax Highlight is available for code tabs even with legacy persisted configs
    const hasSyntaxHighlight = raw.some(
      (entry) =>
        entry === 'workbench.action.editor.changeLanguageMode' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.syntax_highlight' ||
            entry.command === 'workbench.action.editor.changeLanguageMode')),
    );
    if (!hasSyntaxHighlight) {
      items.push({
        id: 'title.actions.syntax_highlight',
        label: t('Syntax Highlight'),
        icon: 'symbol-color',
        when: "activeTabType == 'code'",
        order: 11.5,
        onClick: () => commands.executeCommand('workbench.action.editor.changeLanguageMode'),
      });
    }

    // Ensure Compare is available for code tabs in the Top Title menu
    const hasCompare = raw.some(
      (entry) =>
        entry === 'workbench.action.compareActiveFile' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.compare' ||
            entry.command === 'workbench.action.compareActiveFile')),
    );
    if (!hasCompare) {
      items.push({
        id: 'title.actions.compare',
        label: t('Compare'),
        icon: 'files',
        when: "activeTabType == 'code'",
        order: 11.8,
        onClick: () => commands.executeCommand('workbench.action.compareActiveFile'),
      });
    }

    // Ensure Status Hub is always available in the Top Title menu even with legacy persisted configs
    const hasStatusHub = raw.some(
      (entry) =>
        entry === 'workbench.action.openStatusHub' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.status_hub' ||
            entry.command === 'workbench.action.openStatusHub')),
    );
    if (!hasStatusHub) {
      items.push({
        id: 'title.actions.status_hub',
        label: t('Status'),
        icon: 'pulse',
        order: 13.5,
        onClick: () => commands.executeCommand('workbench.action.openStatusHub'),
      });
    }

    // Ensure Process Manager is always available in the Top Title menu even with legacy persisted configs
    const hasProcessManager = raw.some(
      (entry) =>
        entry === 'mscode.processManager.open' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.process_manager' ||
            entry.command === 'mscode.processManager.open')),
    );
    if (!hasProcessManager) {
      items.push({
        id: 'title.actions.process_manager',
        label: t('Process Manager'),
        icon: 'server-process',
        order: 13.7,
        onClick: () => commands.executeCommand('mscode.processManager.open'),
      });
    }

    // Ensure Settings is always available in the Top Title menu even with legacy persisted configs
    const hasSettings = raw.some(
      (entry) =>
        entry === 'workbench.action.openSettings' ||
        (typeof entry === 'object' &&
          entry !== null &&
          (entry.id === 'title.actions.settings' || entry.command === 'workbench.action.openSettings')),
    );
    if (!hasSettings) {
      items.push({
        id: 'title.actions.settings',
        label: t('Settings'),
        icon: 'settings',
        shortcut: 'Ctrl+,',
        order: 990,
        onClick: () => commands.executeCommand('workbench.action.openSettings'),
      });
    }

    return items;
  }, [settings, updateSetting, localeKey]);
  
  
  // useEffect(() => {
  //   if (dynamicItems.length > 0) {
  //     useMenuStore.getState().registerMenuItems(MENU_ID, dynamicItems);
  //   }
    
  //   return () => {
  //     const itemIds = dynamicItems.map(item => item.id!);
  //     useMenuStore.getState().unregisterMenuItems(MENU_ID, itemIds);
  //   };
  // }, [dynamicItems]);
  
  

  // ── Merge registry items + dynamic items ─────────────────────────────────
  // getResolvedMenu merges registerMenuItem() contributions with dynamicItems,
  // deduplicates, and sorts by order — this is what was missing.
  const resolvedActions = useMemo(() => {
    void localeKey;
    void registeredTitleMenu;
    return getResolvedMenu(MENU_ID, dynamicItems);
  }, [dynamicItems, activeTabId, activeTab?.type, activeTab?.filePath, activeTab?.title, languageId, registeredTitleMenu, localeKey]);

  // ── maxOverflow auto-calc ──────────────────────────────────────────────────
  const maxOverflow = calcMaxOverflow(windowWidth);

  // ── Modal setting def ──────────────────────────────────────────────────────
  const modalSettingDef = modalSettingId
    ? configRegistry.getSetting(modalSettingId)
    : null;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <>
      <div className="toptitle-container">
        {/*
          SidebarActions handles EVERYTHING:
            • inline icon buttons   (items with icon, within maxOverflow)
            • inline separators     (type:'separator', rendered as |)
            • ⋮ overflow button     (auto-shown when items > maxOverflow)
            • overflow ContextMenu  (same MenuItem[] structure, submenus work)
            • external registrations via registerMenuItem('editor/title', …)
        */}
        <SidebarActions
          actions={resolvedActions}
          menuId={MENU_ID}
          maxOverflow={maxOverflow}
          menuOrigin="top-right"
        />
      </div>

      {/* Non-boolean setting quick-edit modal */}
      {modalSettingDef && (
        <Modal
          isOpen={!!modalSettingId}
          title={t('Quick Setting')}
          iconName="settings"
          onClose={() => setModalSettingId(null)}
        >
          <div style={{ marginTop: '-10px' }}>
            <SettingItem setting={modalSettingDef} />
          </div>
        </Modal>
      )}
    </>
  );
};