// src/core/bootstrap/actions/editorEditActions.ts
// Select All, Find/Replace, Format, Rename Symbol, Go to Definition
import { languageFeatures } from '@monostudio/editor';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import {
  resolveSettingForLanguage,
  useSettingsStore,
} from '@/features/settings/store/settingsStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { usePaletteStore, type QuickPickItem } from '@/store/paletteStore';
import { useNotificationStore } from '@/store/notificationStore';
import { getActiveMonoEditor, triggerOnActiveEditor } from './getActiveMonoEditor';

interface ResolvedFormatterOption {
  id: string;
  label: string;
  detail: string;
  isDefault: boolean;
}

function getFormatterOptionsForLanguage(languageId: string): ResolvedFormatterOption[] {
  const providers = languageFeatures.getDocumentFormattingProviders(languageId);
  const settings = useSettingsStore.getState().settings as Record<string, any>;
  const currentDefaultRaw = resolveSettingForLanguage<string>(
    settings,
    'editor.defaultFormatter',
    languageId,
  );
  const currentDefault = typeof currentDefaultRaw === 'string' ? currentDefaultRaw.trim().toLowerCase() : '';
  const installedExtensions = useExtensionStore.getState().allExtensions;

  const seen = new Set<string>();
  const out: ResolvedFormatterOption[] = [];

  for (const p of providers as Array<{
    id?: string;
    extensionId?: string;
    displayName?: string;
  }>) {
    const id = (p.id || p.extensionId || p.displayName || '').trim();
    const extId = (p.extensionId || p.id || '').trim();
    const dedupKey = (id || extId).toLowerCase();
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const extMeta = installedExtensions.find((e) => e.id === extId || e.id === id);
    const label = p.displayName || extMeta?.name || id;
    const isDefault =
      Boolean(currentDefault) &&
      (currentDefault === id.toLowerCase() ||
        currentDefault === extId.toLowerCase() ||
        currentDefault === label.toLowerCase());

    out.push({
      id: extId || id,
      label,
      detail: extId && extId !== label ? extId : id,
      isDefault,
    });
  }

  return out;
}

function openConfigureDefaultFormatterPicker(languageId: string, formatAfterConfigure = false): void {
  const options = getFormatterOptionsForLanguage(languageId);
  const items: QuickPickItem[] = [
    ...options.map((opt) => ({
      id: opt.id,
      label: opt.label,
      description: opt.detail,
      inlineDetail: opt.isDefault ? 'Default' : undefined,
      leftIcon: 'wand',
    })),
    { id: '__sep_none', label: '', type: 'separator' },
    {
      id: '__none__',
      label: 'None',
      description: `Clear default formatter for ${languageId}`,
      leftIcon: 'close',
    },
  ];

  usePaletteStore.getState().openQuickPick(
    `Select a default formatter for '${languageId}' files...`,
    items,
    (picked) => {
      if (!picked || picked.type === 'separator') return;
      const store = useSettingsStore.getState();
      if (picked.id === '__none__') {
        store.updateLanguageSetting(languageId, 'editor.defaultFormatter', undefined);
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: 'Default Formatter Cleared',
          message: `Cleared default formatter for '${languageId}'.`,
          source: 'Formatting',
        });
        return;
      }

      store.updateLanguageSetting(languageId, 'editor.defaultFormatter', picked.id);
      if (formatAfterConfigure) {
        triggerOnActiveEditor('editor.action.formatDocument', picked.id);
      }
    },
  );
}

export function registerEditorEditActions(): void {
  // ── Select All ──────────────────────────────────────────────────────────
  commands.registerCommand('editor.action.selectAll', () => {
    triggerOnActiveEditor('editor.action.selectAll');
  });

  // ── Format ──────────────────────────────────────────────────────────────
  commands.registerCommand(
    'editor.action.formatDocument',
    (providerIdArg?: unknown) =>
      triggerOnActiveEditor(
        'editor.action.formatDocument',
        typeof providerIdArg === 'string' ? providerIdArg : null,
      ),
    { title: 'Format Document', category: 'Edit', icon: 'check', shortcut: 'Shift+Alt+F' },
  );

  commands.registerCommand(
    'editor.action.formatDocument.multiple',
    () => {
      const editor = getActiveMonoEditor();
      if (!editor) {
        useNotificationStore.getState().addNotification({
          type: 'warning',
          title: 'Format Document With...',
          message: 'Open a code editor first to format its contents.',
          source: 'Formatting',
        });
        return;
      }

      const langId = editor.getLanguageId?.() || 'plaintext';
      const options = getFormatterOptionsForLanguage(langId);
      if (options.length === 0) {
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: 'No Formatter Available',
          message: `There is no document formatter installed for '${langId}' files.`,
          source: 'Formatting',
        });
        return;
      }

      const items: QuickPickItem[] = [
        ...options.map((opt) => ({
          id: opt.id,
          label: opt.label,
          description: opt.detail,
          inlineDetail: opt.isDefault ? 'Default' : undefined,
          leftIcon: 'wand',
        })),
        { id: '__sep_cfg', label: '', type: 'separator' },
        {
          id: '__configure_default__',
          label: 'Configure Default Formatter...',
          description: `Set default formatter for '${langId}'`,
          leftIcon: 'settings-gear',
        },
      ];

      usePaletteStore.getState().openQuickPick(
        `Format '${langId}' document with...`,
        items,
        (picked) => {
          if (!picked || picked.type === 'separator') return;
          if (picked.id === '__configure_default__') {
            setTimeout(() => openConfigureDefaultFormatterPicker(langId, true), 0);
            return;
          }
          void editor.executeCommand('editor.action.formatDocument', picked.id);
        },
      );
    },
    { title: 'Format Document With...', category: 'Edit', icon: 'wand' },
  );

  commands.registerCommand(
    'editor.action.configureDefaultFormatter',
    () => {
      const editor = getActiveMonoEditor();
      const langId = editor?.getLanguageId?.() || 'plaintext';
      openConfigureDefaultFormatterPicker(langId, false);
    },
    { title: 'Configure Default Formatter...', category: 'Edit', icon: 'settings-gear' },
  );

  commands.registerCommand(
    'editor.action.formatSelection',
    (rangesArg?: unknown) => triggerOnActiveEditor('editor.action.formatSelection', rangesArg ?? null),
    { title: 'Format Selection', category: 'Edit', icon: 'check' },
  );

  // ── Rename Symbol (LSP) — not file rename ───────────────────────────────
  commands.registerCommand(
    'editor.action.rename',
    () => triggerOnActiveEditor('editor.action.rename'),
    { title: 'Rename Symbol', category: 'Edit', icon: 'edit', shortcut: 'F2' },
  );

  // ── Go to Definition ────────────────────────────────────────────────────
  commands.registerCommand(
    'editor.action.revealDefinition',
    () => triggerOnActiveEditor('editor.action.revealDefinition'),
    { title: 'Go to Definition', category: 'Navigation', icon: 'go-to-file', shortcut: 'F12' },
  );

  // ── Refactor / Source Code Actions ──────────────────────────────────────
  commands.registerCommand(
    'editor.action.refactor',
    () => triggerOnActiveEditor('editor.action.refactor'),
    { title: 'Refactor...', category: 'Refactor', icon: 'lightbulb' },
  );

  commands.registerCommand(
    'editor.action.sourceAction',
    () => triggerOnActiveEditor('editor.action.sourceAction'),
    { title: 'Source Action...', category: 'Source', icon: 'symbol-event' },
  );

  commands.registerCommand(
    'editor.action.organizeImports',
    () => triggerOnActiveEditor('editor.action.organizeImports'),
    { title: 'Organize Imports', category: 'Source', icon: 'list-ordered', shortcut: 'Shift+Alt+O' },
  );

  commands.registerCommand(
    'editor.action.fixAll',
    () => triggerOnActiveEditor('editor.action.fixAll'),
    { title: 'Fix All', category: 'Source', icon: 'check-all' },
  );

  // ── Find / Replace ──────────────────────────────────────────────────────
  commands.registerCommand(
    'actions.find',
    (editorArg?: any) => {
      const mono = (window as any).__monoEditor;
      if (mono?.revealFind) { mono.revealFind(); return; }
      const editor = editorArg || getActiveMonoEditor() || commands.getActiveEditor?.();
      if (editor) {
        editor.trigger('keyboard', 'actions.find', null);
        editor.focus();
      } else {
        console.error('[FindCommand] No active editor found.');
      }
    },
    { title: 'Edit: Find', category: 'Edit', icon: 'search', shortcut: 'Ctrl+F' },
  );

  commands.registerCommand(
    'editor.action.startFindReplaceAction',
    () => {
      const mono = (window as any).__monoEditor;
      if (mono?.revealReplace) { mono.revealReplace(); return; }
      triggerOnActiveEditor('editor.action.startFindReplaceAction');
    },
    { title: 'Edit: Replace', category: 'Edit', icon: 'replace', shortcut: 'Ctrl+H' },
  );

  commands.registerCommand(
    'editor.action.nextMatchFindAction',
    () => triggerOnActiveEditor('editor.action.nextMatchFindAction'),
    { title: 'Edit: Find Next', category: 'Edit', icon: 'arrow-down', shortcut: 'F3' },
  );

  commands.registerCommand(
    'editor.action.previousMatchFindAction',
    () => triggerOnActiveEditor('editor.action.previousMatchFindAction'),
    { title: 'Edit: Find Previous', category: 'Edit', icon: 'arrow-up', shortcut: 'Shift+F3' },
  );
}
