# Mono Studio i18n / l10n Migration Guide & Checklist

## Overview

Human-language localization (`@see packages/app/src/core/l10n/`) uses a zero-dependency core module built around flat JSON locale bundles, `Intl.PluralRules`, `Intl.DateTimeFormat`, `Intl.NumberFormat`, and Zustand reactive updates so switching `workbench.language` re-renders the UI live without a page reload.

### Supported Built-in Locales (10 Primary Languages)

- `auto` — Device / browser language (`navigator.language`), falling back to `en`
- `en` — English (default / source key text)
- `bn` — বাংলা (Bengali) + first-party pack `mscode.language-pack-bn`
- `hi` — हिन्दी (Hindi) + first-party pack `mscode.language-pack-hi`
- `ar` *(RTL)*, `ur` *(RTL)*, `es`, `fr`, `de`, `pt-BR`, `ru`

> Additional languages can be enabled later by adding their settings bundle to `locales/settings/` and listing them in `BUILTIN_LOCALES` (or via language pack extensions).

### Conventions

- **Simple strings:** `t('Save All')` (English source text is the key; never returns blank or raw descriptor IDs).
- **Interpolation:** `t('Saved {0} files', count)` or `t('Hello {name}', { name })`.
- **Plurals:** `tn('{0} file', '{0} files', count)`.
- **Disambiguated keys:** `t({ key: 'workbench.saveAll', message: 'Save All' })`.
- **Dates / Times / Numbers:** Use `formatDate()`, `formatTime()`, `formatDateTime()`, `formatNumber()` from `@/core/l10n` instead of unlocalized `.toLocaleString()` / `.toLocaleDateString()`.
- **React subscription:** Call `useLocale()` inside React components or include it in `useMemo` / `useEffect` dependencies when reading `t(...)` imperatively.
- **Extensions:**
  - Manifests: `"%my.key%"` resolved from `manifest.nls.json(c)` and `manifest.nls.<locale>.json(c)`.
  - Runtime API: `mscode.l10n.t(...)`, `mscode.l10n.locale`, `mscode.l10n.onDidChangeLocale(...)` reading `l10n/bundle.l10n.json` and `l10n/bundle.l10n.<locale>.json`.
  - Language packs: `contributes.localizations` registers additional locales or translations dynamically.

---

## Canvas Editor Bidi / RTL Scope Note

> **Out of Scope for Current Release:** Switching `workbench.language` to an RTL locale (`ar`, `ur`, `he`, `fa`) updates `<html dir="rtl">` and mirrors UI chrome via CSS logical properties (`margin-inline-*`, `padding-inline-*`, `inset-inline-*`, `border-inline-*`), while code blocks (`<code>`, `<pre>`) and the `@monostudio/editor` canvas remain explicitly isolated as LTR (`direction: ltr; unicode-bidi: isolate`). Full canvas-level bidirectional text layout (UAX #9 visual-order caret navigation, mixed RTL/LTR hit-testing, and shaped bidi glyph runs inside `packages/mono-editor`) is out of scope for now and tracked separately.

Hover widgets and canvas context menus inside `packages/mono-editor` receive localized strings via the optional `MonoEditorOptions.localize` callback injected by `packages/app`, leaving `mono-editor` independent of `packages/app` and its public API snapshot unchanged.

---

## Batch 1 (Completed)

- [x] Core l10n module (`core/l10n/l10n.ts`, `loader.ts`, `plural.ts`, `locales.ts`, `l10nStore.ts`, `index.ts`) + lazy JSON bundles
- [x] Setting `workbench.language` (`auto` + 10 primary native language names + dynamic installed language packs)
- [x] Command Palette (`CommandPalette.tsx` + all 13 providers in `registerAppPaletteProviders.ts`, including `/` recent files)
- [x] Top-bar 3-dot Menu (`TopTitle.tsx`, `menuRegistration.ts`)
- [x] Context Menu (`ContextMenu.tsx`, RTL submenu direction + chevron flip)
- [x] Status Bar (`useStatusBarSync.ts`, `language.ts`, `encoding.ts`, `eol.ts`, `indent.ts`)
- [x] Settings UI (`SettingsView.tsx`, `SettingItem.tsx`, `workbenchSettings.ts`)
- [x] Mono Canvas Editor Hover & Context Menu via injected `localize` option (`HoverWidget.ts`, `menuDom.ts`)
- [x] `Intl` Date / Time / Number callsite updates (`fileMetadataService.ts`, `gitLogger.ts`, `AnalyticsStorageControl.tsx`, `ReviewTab.tsx`, `RuntimeTab.tsx`)
- [x] Extension NLS (`manifest.nls*.json(c)`, `.msxt` zip extraction, live locale re-resolution, `mscode.l10n`, first-party `bn` & `hi` packs)

---

## Remaining String Migration Checklist

Static scan baseline across `packages/app/src` (remaining hardcoded `label: '...'` ~498 hits across 78 files; `title: '...'` ~635 hits across 83 files outside Batch 1):

### Batch 2 — Core Menus, Commands & Actions (`core/`: ~55 `label:`, ~89 `title:`)
- [ ] `src/core/bootstrap/actions/fileActions.ts`
- [ ] `src/core/bootstrap/actions/editorEditActions.ts`
- [ ] `src/core/bootstrap/actions/explorerActions.ts`
- [ ] `src/core/bootstrap/actions/navigationActions.ts`
- [ ] `src/core/bootstrap/actions/appExitActions.ts`
- [ ] `src/core/bootstrap/actions/devToolsActions.ts`
- [ ] Remaining files in `src/core/bootstrap/` & `src/core/services/`

### Batch 3 — Settings Configuration Schemas (Completed for all 10 primary languages)
- [x] `src/features/settings/config/branchs/editor/` (all setting `title`, `description`, `enumItemLabels`)
- [x] `src/features/settings/config/branchs/workbench/` remaining items (`appearance`, `tabs`, `sidebar`, etc.)
- [x] `src/features/settings/config/branchs/analytics/analyticsSettings.ts`
- [x] `src/features/settings/config/branchs/files/`, `terminal/`, `git/`, `features/`
- [x] `src/features/settings/components/SettingVisualPreviews.tsx`
- [x] `src/features/settings/components/AnalyticsStorageControl.tsx` (toast / button / table copy)

### Batch 4 — Source Control / Git (`features/git/`: ~126 `label:`, ~80 `title:`)
- [ ] `src/features/git/GitSkeleton.tsx`
- [ ] `src/features/git/components/CommitBox.tsx`
- [ ] `src/features/git/components/GitChangesSection.tsx`
- [ ] `src/features/git/components/GitRepositoriesSection.tsx`
- [ ] `src/features/git/components/GitStashesSection.tsx`
- [ ] `src/features/git/core/modules/gitRunner.ts` & remaining `features/git/` action modules

### Batch 5 — Explorer, Search, Terminal & Panels (`features/explorer/`, `features/termis/`, `features/search/`: ~87 `label:`, ~22 `title:`)
- [ ] `src/features/explorer/Explorer.tsx`
- [ ] `src/features/explorer/hooks/useExplorerActions.ts`
- [ ] `src/features/explorer/components/GenericTreeView/GenericTreeView.tsx`
- [ ] `src/features/explorer/components/Symbols/SymbolsPanel.tsx`
- [ ] `src/features/explorer/utils/explorerOperations.ts`
- [ ] `src/features/search/SearchPanel.tsx`
- [ ] `src/features/termis/TermisPanel.tsx`
- [ ] `src/features/termis/components/problems/ProblemsPanel.tsx`
- [ ] `src/features/termis/components/output/components/OutputPanel.tsx`
- [ ] `src/features/termis/components/tasks/TasksPanel.tsx`
- [ ] `src/features/termis/components/terminal/components/ClearDataModal.tsx`

### Batch 6 — Extensions Marketplace UI, Shared Chrome & Editor/LSP Helpers (`features/extensions/`, `ui/`, `features/editor/`, `features/lsp/`: ~107 `label:`, ~42 `title:`)
- [ ] `src/features/extensions/extensionsBootstrap.ts`
- [ ] `src/features/extensions/components/ExtensionSearchWrapper.tsx`
- [ ] `src/features/extensions/detail/ExtensionDetailPage.tsx` & `detail/sections/*`
- [ ] `src/ui/components/FilePicker/FilePickerModal.tsx` & `FilePickerToolbar.tsx` & `compress/compressTypes.ts`
- [ ] `src/ui/layouts/components/StartPage/StartPage.tsx`
- [ ] `src/ui/components/Button/SplitButton.tsx`
- [ ] `src/features/editor/components/DiffEditor/DiffEditor.tsx` & `EditorMenu/EditorMenu.tsx`
- [ ] `src/features/lsp/LspProcessManager.ts` & `workers/{ts,web}LspEngine.ts`
- [ ] `src/store/githubAuthStore.ts` & `src/features/developer/components/MenuInspector/MenuInspector.tsx`

## Validation Commands

- Validate manifests, locale JSON key parity, and `{0}` placeholders:
  ```bash
  npm run check:l10n
  ```
- Run l10n automated test suite:
  ```bash
  npx tsx packages/app/tests/l10n.test.mts
  ```
