// src/features/extensions/services/extensionConfigSync.ts
import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import type { Extension, ExtensionRecord } from '../types';

import { formatTime, refreshCurrentLocaleBundles } from '@/core/l10n';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import {
  loadExtensionJsonSafely,
  loadManifestSafely,
  normalizeExtensionStoreDir,
  resolveExtensionStoragePath,
  tryLoadExtensionJson,
} from './extensionLoader';
import {
  clearSyncedLocalizationPacks,
  formatExtensionIdFallback,
  getCachedManifestNlsChain,
  loadRuntimeBundlesForExtension,
  resolveNlsValue,
  syncExtensionLocalizationPacks,
} from './extensionNls';

import { themeService } from '@/core/theme/service/themeService';
import { iconThemeService } from '@/core/theme/service/iconThemeService';
import { productIconThemeService } from '@/core/theme/service/productIconThemeService';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { snippets as snippetRegistry } from '@/core/extensionAPI/registry/snippetRegistry';

import { useActivityBarStore } from '@/store/activityBarStore';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useSidebarStore } from '@/store/sidebarStore';
import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { useMenuStore, type MenuItem } from '@/store/menuStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { debugSessionManager } from '@/core/debug';

// Scoped contribution tracking so disabling/uninstalling/reloading removes stale contributions cleanly
const trackedColorThemes = new Set<string>();
const trackedFileIconThemes = new Set<string>();
const trackedProductIconThemes = new Set<string>();
const trackedSnippetSources = new Set<string>();
const trackedKeybindingSources = new Set<string>();
const trackedActivityBarIds = new Set<string>();
const trackedSidebarPanelIds = new Set<string>();
const trackedMenuItems = new Map<string, Set<string>>(); // menuPath -> Set<itemId>
const trackedCommandStubIds = new Set<string>();
let lastLocalizationFingerprint = '';

const logSync = (msg: string, isError = false) => {
  const time = formatTime(new Date());
  const formatted = `[${time}] [ConfigSync] ${msg}`;
  if (isError) console.error(formatted);
  else console.log(formatted);
  try {
    const outputStore = useOutputStore.getState();
    outputStore.createChannel('Extension Host');
    outputStore.appendLog('Extension Host', `${formatted}\n`);
  } catch {
    // Output store may not be initialized in unit tests
  }
};

async function resolveContributionData(storeDir: string, data: any, extId?: string): Promise<any> {
  if (!data) {
    return {};
  }
  const applyNls = (payload: any) => {
    if (!extId) return payload;
    const chain = getCachedManifestNlsChain(extId);
    return resolveNlsValue(payload, chain.defaultNls, chain.baseNls, chain.exactNls);
  };
  if (typeof data === 'string') {
    const cleanPath = data.replace(/^\.\//, '');
    try {
      const result = await loadExtensionJsonSafely(storeDir, cleanPath);
      return applyNls(result);
    } catch (err: any) {
      logSync(`   resolveContributionData: FAILED to read '${cleanPath}': ${err.message}`, true);
      return {};
    }
  }
  if (typeof data === 'object') {
    return applyNls(data);
  }
  return {};
}

let syncQueue: Promise<void> = Promise.resolve();

export const syncExtensionConfigurations = (
  allExtensions: Extension[],
  records: Record<string, ExtensionRecord>,
  options?: { silentL10n?: boolean; wakeUpCommand?: (event: string) => Promise<void> },
): Promise<void> => {
  const run = syncQueue.then(() =>
    syncExtensionConfigurationsInternal(allExtensions, records, options),
  );
  syncQueue = run.catch(() => {});
  return run;
};

const syncExtensionConfigurationsInternal = async (
  allExtensions: Extension[],
  records: Record<string, ExtensionRecord>,
  options?: { silentL10n?: boolean; wakeUpCommand?: (event: string) => Promise<void> },
) => {
  logSync(`═══════════════════════════════════════`);
  logSync(`   syncExtensionConfigurations started`);
  logSync(`   Total extensions: ${allExtensions.length}`);
  logSync(`   Records: ${Object.keys(records).length}`);

  // ── Phase 0: Clear stateless extension-scoped registrations before rebuilding ──
  clearSyncedLocalizationPacks(true);
  const nextLocalizationPackIds: string[] = [];
  if (typeof configRegistry.removeSettingsByTag === 'function') {
    configRegistry.removeSettingsByTag('extension');
  }

  // Clear previously synced snippets, dynamic keybindings, and extension menus
  for (const source of Array.from(trackedSnippetSources)) {
    snippetRegistry.clearAllBySource(source);
  }
  trackedSnippetSources.clear();

  for (const source of Array.from(trackedKeybindingSources)) {
    keybindingManager.removeDynamicBindingsBySource(source);
  }
  trackedKeybindingSources.clear();

  const menuStore = useMenuStore.getState();
  for (const [menuPath, itemIds] of Array.from(trackedMenuItems.entries())) {
    if (itemIds.size > 0) {
      menuStore.unregisterMenuItems(menuPath, Array.from(itemIds));
    }
  }
  trackedMenuItems.clear();

  // Clear previously synced contributed debuggers & breakpoint languages
  debugSessionManager.configurations.clearAllContributed();

  // Track what remains active in this sync pass so themes/icons/panels only fall back when truly removed
  const nextColorThemes = new Set<string>();
  const nextFileIconThemes = new Set<string>();
  const nextProductIconThemes = new Set<string>();
  const nextActivityBarIds = new Set<string>();
  const nextSidebarPanelIds = new Set<string>();
  const nextCommandStubIds = new Set<string>();

  const extensionSettingsProps: Record<string, any> = {};

  for (const ext of allExtensions) {
    const record = records[ext.id];

    logSync(`───────────────────────────────────────`);
    logSync(`Processing: ${ext.id}`);

    if (!record) {
      logSync(`   No record found — skipping.`);
      continue;
    }

    logSync(`   State: ${record.state}`);

    const isActive = record.state === 'installed-enabled' || record.state === 'installed-dev';
    if (!isActive) {
      logSync(`   Not enabled — skipping.`);
      continue;
    }

    try {
      const actualStoreDir = normalizeExtensionStoreDir(record.installedFrom || ext.storeDir);
      logSync(`   storeDir resolved: '${actualStoreDir}'`);

      const manifestData = await loadManifestSafely(actualStoreDir);
      const localizedExtName = manifestData?.name || ext.name;
      const rawContributions = manifestData?.contributes || manifestData?.contributions || {};

      // Load runtime code bundles (`l10n/bundle.l10n*.json`) and contributed language packs
      const tryExtJson = (fileName: string) => tryLoadExtensionJson(actualStoreDir, fileName);
      await loadRuntimeBundlesForExtension(ext.id, manifestData?.l10n, tryExtJson);
      if (Array.isArray(rawContributions.localizations) && rawContributions.localizations.length > 0) {
        nextLocalizationPackIds.push(`${ext.id}@${record.version || ext.version || ''}`);
        await syncExtensionLocalizationPacks(ext.id, rawContributions.localizations, tryExtJson, true);
      }

      // ─── 1. SETTINGS CONFIGURATION ─────────────────────────────────────────
      const resolvedConfig = await resolveContributionData(actualStoreDir, rawContributions.configuration, ext.id);
      const configToAdd: Record<string, any> = {};

      if (Array.isArray(resolvedConfig)) {
        resolvedConfig.forEach((block) => {
          if (block && block.properties) {
            Object.assign(configToAdd, block.properties);
          }
        });
      } else if (resolvedConfig && resolvedConfig.properties) {
        Object.assign(configToAdd, resolvedConfig.properties);
      } else if (resolvedConfig && typeof resolvedConfig === 'object') {
        Object.assign(configToAdd, resolvedConfig);
      }

      Object.keys(configToAdd).forEach((key) => {
        const value = configToAdd[key];
        extensionSettingsProps[key] = {
          ...value,
          category: value.category || 'Extensions',
          subCategory: value.subCategory || localizedExtName,
          tags: ['extension', ext.id, ...(value.tags || [])],
        };
      });

      // ─── 2. COLOR THEMES ───────────────────────────────────────────────────
      logSync(`   [2/8] Processing themes...`);
      const resolvedThemes = await resolveContributionData(actualStoreDir, rawContributions.themes, ext.id);
      const themeItems = Array.isArray(resolvedThemes)
        ? resolvedThemes
        : resolvedThemes?.themes || [];

      if (Array.isArray(themeItems) && themeItems.length > 0) {
        logSync(`   Found ${themeItems.length} theme(s).`);
        for (const themeMeta of themeItems) {
          try {
            let themeDef: any;
            if (themeMeta.path) {
              const cleanPath = themeMeta.path.replace(/^\.\//, '');
              themeDef = await loadExtensionJsonSafely(actualStoreDir, cleanPath);
            } else {
              themeDef = { ...themeMeta };
            }

            if (!themeDef.id) {
              themeDef.id = `${ext.id}-${themeMeta.label || 'theme'}`.replace(/\s+/g, '-').toLowerCase();
            }
            if (!themeDef.name) {
              themeDef.name = themeMeta.label || 'Unknown Theme';
            }

            themeService.registerFromJson(themeDef, ext.id);
            nextColorThemes.add(themeDef.id);
            logSync(`      ✅ Theme registered: '${themeDef.name}' (id: ${themeDef.id})`);
          } catch (err: any) {
            logSync(`      ❌ Theme load failed: ${err.message}`, true);
          }
        }
      } else {
        logSync(`   No themes in this extension.`);
      }

      // ─── 3. FILE ICON THEMES ───────────────────────────────────────────────
      logSync(`   [3/8] Processing icon themes...`);
      const resolvedIconThemes = await resolveContributionData(actualStoreDir, rawContributions.iconThemes, ext.id);
      const iconThemeItems = Array.isArray(resolvedIconThemes)
        ? resolvedIconThemes
        : resolvedIconThemes?.iconThemes || [];

      if (Array.isArray(iconThemeItems) && iconThemeItems.length > 0) {
        logSync(`   Found ${iconThemeItems.length} icon theme(s).`);
        for (const iconMeta of iconThemeItems) {
          try {
            const cleanPath = iconMeta.path.replace(/^\.\//, '');
            const themeData = await loadExtensionJsonSafely(actualStoreDir, cleanPath);

            const lastSlashIndex = cleanPath.lastIndexOf('/');
            const relativeDir = lastSlashIndex !== -1 ? cleanPath.substring(0, lastSlashIndex) : '';
            const basePath = resolveExtensionStoragePath(actualStoreDir, relativeDir);

            themeData.basePath = basePath;
            const iconThemeId = iconMeta.id || `${ext.id}-${iconMeta.label}`;

            iconThemeService.registerIconTheme({
              id: iconThemeId,
              name: iconMeta.label || 'Unknown Icon Theme',
              themeMap: themeData,
              source: 'extension',
            });
            nextFileIconThemes.add(iconThemeId);
            logSync(`      ✅ Icon theme registered: '${iconMeta.label}'`);
          } catch (e: any) {
            logSync(`      ❌ Icon theme load failed for '${iconMeta.label}': ${e.message}`, true);
          }
        }
      } else {
        logSync(`   No icon themes in this extension.`);
      }

      // ─── 3b. PRODUCT (APP) ICON THEMES ─────────────────────────────────────
      logSync(`   [3b/8] Processing product icon themes...`);
      const resolvedProductIconThemes = await resolveContributionData(
        actualStoreDir,
        rawContributions.productIconThemes,
        ext.id,
      );
      const productIconThemeItems = Array.isArray(resolvedProductIconThemes)
        ? resolvedProductIconThemes
        : resolvedProductIconThemes?.productIconThemes || [];

      if (Array.isArray(productIconThemeItems) && productIconThemeItems.length > 0) {
        logSync(`   Found ${productIconThemeItems.length} product icon theme(s).`);
        for (const prodMeta of productIconThemeItems) {
          try {
            let themeData: any;
            let basePath = resolveExtensionStoragePath(actualStoreDir);

            if (typeof prodMeta.path === 'string' && prodMeta.path.trim()) {
              const cleanPath = prodMeta.path.replace(/^\.\//, '');
              themeData = await loadExtensionJsonSafely(actualStoreDir, cleanPath);

              const lastSlashIndex = cleanPath.lastIndexOf('/');
              const relativeDir = lastSlashIndex !== -1 ? cleanPath.substring(0, lastSlashIndex) : '';
              basePath = resolveExtensionStoragePath(actualStoreDir, relativeDir);
            } else {
              themeData = prodMeta;
            }

            const iconDefinitions =
              themeData?.iconDefinitions && typeof themeData.iconDefinitions === 'object'
                ? themeData.iconDefinitions
                : themeData?.icons && typeof themeData.icons === 'object'
                  ? themeData.icons
                  : {};

            const prodThemeId = prodMeta.id || `${ext.id}-${prodMeta.label || 'product-icons'}`;
            productIconThemeService.registerProductIconTheme({
              id: prodThemeId,
              name: prodMeta.label || 'Unknown Product Icon Theme',
              themeMap: {
                fonts: Array.isArray(themeData?.fonts) && themeData.fonts.length > 0 ? themeData.fonts : undefined,
                iconDefinitions,
                light:
                  themeData?.light && typeof themeData.light === 'object'
                    ? themeData.light
                    : undefined,
                dark:
                  themeData?.dark && typeof themeData.dark === 'object'
                    ? themeData.dark
                    : undefined,
                monochrome:
                  typeof themeData?.monochrome === 'boolean' ? themeData.monochrome : undefined,
                basePath,
              },
              source: 'extension',
            });
            nextProductIconThemes.add(prodThemeId);
            logSync(`      ✅ Product icon theme registered: '${prodMeta.label || prodMeta.id}'`);
          } catch (e: any) {
            logSync(`      ❌ Product icon theme load failed for '${prodMeta.label || prodMeta.id}': ${e.message}`, true);
          }
        }
      } else {
        logSync(`   No product icon themes in this extension.`);
      }

      // ─── 4. SNIPPETS ───────────────────────────────────────────────────────
      logSync(`   [4/8] Processing snippets...`);
      const resolvedSnippets = await resolveContributionData(actualStoreDir, rawContributions.snippets, ext.id);
      const snippetEntries = Array.isArray(resolvedSnippets)
        ? resolvedSnippets
        : resolvedSnippets?.snippets || [];

      if (Array.isArray(snippetEntries) && snippetEntries.length > 0) {
        logSync(`   Found ${snippetEntries.length} snippet entry(ies).`);
        for (const snippetMeta of snippetEntries) {
          const langId = snippetMeta.language;
          const rawPath = snippetMeta.path;

          if (!langId || !rawPath) {
            logSync(`      ⚠️ Invalid snippet entry in '${ext.id}', missing language or path.`, true);
            continue;
          }

          try {
            const snippetData =
              typeof rawPath === 'string'
                ? await loadExtensionJsonSafely(actualStoreDir, rawPath.replace(/^\.\//, ''))
                : typeof rawPath === 'object'
                  ? rawPath
                  : null;
            if (!snippetData || typeof snippetData !== 'object') continue;

            const snippetCount = Object.keys(snippetData).length;
            if (snippetCount === 0) continue;

            snippetRegistry.registerSnippets(langId, snippetData, ext.id);
            trackedSnippetSources.add(ext.id);
            logSync(`      ✅ Snippets registered for '${langId}' from '${localizedExtName}'.`);
          } catch (e: any) {
            logSync(`      ❌ Snippet load failed for '${langId}' in '${ext.id}': ${e.message}`, true);
          }
        }
      } else {
        logSync(`   No snippets in this extension.`);
      }

      // ─── 5. ACTIVITY BAR & SIDEBAR PANELS ──────────────────────────────────
      logSync(`   [5/8] Processing Activity Bar...`);
      const resolvedActivityBar = await resolveContributionData(actualStoreDir, rawContributions.activityBar, ext.id);
      const activityBarItems = Array.isArray(resolvedActivityBar)
        ? resolvedActivityBar
        : resolvedActivityBar?.activityBar || [];

      if (Array.isArray(activityBarItems) && activityBarItems.length > 0) {
        for (const abItem of activityBarItems) {
          if (!abItem.id) continue;
          const resolvedAbTitle =
            !abItem.title || abItem.title === 'view.title' || /^%[^%\s]+%$/.test(String(abItem.title).trim())
              ? (localizedExtName || formatExtensionIdFallback(ext.id))
              : abItem.title;

          useActivityBarStore.getState().registerItem({
            id: abItem.id,
            icon: abItem.icon || 'extension',
            label: resolvedAbTitle,
            position: abItem.position || 'top',
            priority: abItem.priority || 60,
            openSidebarContent: true,
          });
          nextActivityBarIds.add(abItem.id);

          const existingPanel = sidebarRegistry.getPanel(abItem.id) as any;
          if (!existingPanel) {
            sidebarRegistry.registerPanel({
              activityBarId: abItem.id,
              header: { title: resolvedAbTitle },
              sections: [],
              _configSyncStub: true,
            } as any);
            nextSidebarPanelIds.add(abItem.id);
          } else {
            const isStub =
              Boolean(existingPanel._configSyncStub) &&
              !existingPanel._ownerId &&
              (!existingPanel.sections || existingPanel.sections.length === 0);
            if (isStub && existingPanel.header?.title !== resolvedAbTitle) {
              sidebarRegistry.registerPanel({
                ...existingPanel,
                header: { ...existingPanel.header, title: resolvedAbTitle },
                _configSyncStub: true,
              } as any);
            }
            if (trackedSidebarPanelIds.has(abItem.id) || isStub) {
              nextSidebarPanelIds.add(abItem.id);
            }
          }

          logSync(`      ✅ Activity Bar Item registered: '${resolvedAbTitle}'`);
        }
      } else {
        logSync(`   No activity bar contributions in this extension.`);
      }

      // ─── 6. DYNAMIC KEYBINDINGS ────────────────────────────────────────────
      logSync(`   [6/8] Processing Keybindings...`);
      const resolvedKeybindings = await resolveContributionData(actualStoreDir, rawContributions.keybindings, ext.id);
      const keybindingItems = Array.isArray(resolvedKeybindings)
        ? resolvedKeybindings
        : resolvedKeybindings?.keybindings || [];

      if (Array.isArray(keybindingItems) && keybindingItems.length > 0) {
        for (const kb of keybindingItems) {
          if (!kb.command || !kb.key) continue;

          keybindingManager.addDynamicBinding({
            command: kb.command,
            key: kb.key,
            when: kb.when,
            args: kb.args,
            source: ext.id,
          });
          trackedKeybindingSources.add(ext.id);
          logSync(`      ✅ Keybinding registered: '${kb.key}' -> '${kb.command}'`);
        }
      } else {
        logSync(`   No keybinding contributions in this extension.`);
      }

      // ─── 7. DECLARATIVE MENUS ──────────────────────────────────────────────
      interface RawMenuItem {
        command?: string;
        id?: string;
        type?: 'item' | 'separator';
        order?: number;
        label?: string;
        icon?: string;
        when?: string;
        shortcut?: string;
        flat?: boolean | number;
        children?: RawMenuItem[];
      }

      logSync(`   [7/8] Processing Menus...`);
      const resolvedMenus = await resolveContributionData(actualStoreDir, rawContributions.menus, ext.id);

      if (resolvedMenus && Object.keys(resolvedMenus).length > 0) {
        for (const menuPath of Object.keys(resolvedMenus)) {
          const items = resolvedMenus[menuPath];
          if (!Array.isArray(items)) continue;

          const processMenuItems = (menuItems: RawMenuItem[], prefixIdx = ''): MenuItem[] => {
            return menuItems
              .map((item, idx): MenuItem | null => {
                if (item.type === 'separator') {
                  return {
                    id: item.id || `ext-sep-${ext.id}-${menuPath}-${prefixIdx}${idx}`,
                    type: 'separator',
                    order: item.order || 0,
                  } as MenuItem;
                }

                if (!item.command && (!item.children || item.children.length === 0)) {
                  return null;
                }

                return {
                  id: item.id || item.command || `ext-menu-${ext.id}-${prefixIdx}${idx}`,
                  label: item.label || item.command,
                  icon: item.icon,
                  when: item.when,
                  order: item.order || 0,
                  shortcut: item.shortcut,
                  flat: item.flat as any,
                  children: item.children ? processMenuItems(item.children, `${prefixIdx}${idx}-`) : undefined,
                  onClick: item.command ? () => commands.executeCommand(item.command!) : undefined,
                } as MenuItem;
              })
              .filter((res): res is MenuItem => res !== null);
          };

          const processedItems = processMenuItems(items);
          if (processedItems.length > 0) {
            menuStore.registerMenuItems(menuPath, processedItems);
            let idSet = trackedMenuItems.get(menuPath);
            if (!idSet) {
              idSet = new Set<string>();
              trackedMenuItems.set(menuPath, idSet);
            }
            for (const pItem of processedItems) {
              if (pItem.id) idSet.add(pItem.id);
            }
            logSync(`        ✅ Mapped ${processedItems.length} valid item(s) to '${menuPath}'`);
          }
        }
      } else {
        logSync(`   No menu contributions in this extension.`);
      }

      // ─── 8. COMMAND PALETTE STUBS ──────────────────────────────────────────
      logSync(`   [8/8] Processing Commands...`);
      const resolvedCommands = await resolveContributionData(actualStoreDir, rawContributions.commands, ext.id);
      const commandItems = Array.isArray(resolvedCommands)
        ? resolvedCommands
        : resolvedCommands?.commands || [];

      if (Array.isArray(commandItems) && commandItems.length > 0) {
        for (const cmd of commandItems) {
          if (!cmd.id || !cmd.title) continue;
          nextCommandStubIds.add(cmd.id);

          const existingCmd = commands.getCommand(cmd.id);
          if (existingCmd && existingCmd.handler && !(existingCmd.handler as any).isStub) {
            commands.registerCommand(cmd.id, existingCmd.handler, {
              title: cmd.title,
              category: cmd.category || localizedExtName,
              icon: cmd.icon ?? existingCmd.icon,
            });
            continue;
          }

          const stubHandler = async (...args: any[]) => {
            const activationEvent = `onCommand:${cmd.id}`;
            if (options?.wakeUpCommand) {
              await options.wakeUpCommand(activationEvent);
            } else if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
              window.dispatchEvent(
                new CustomEvent('ms-trigger-activation', { detail: activationEvent }),
              );
            }
            const immediateCmd = commands.getCommand(cmd.id);
            if (immediateCmd && !(immediateCmd.handler as any).isStub) {
              return immediateCmd.handler(...args);
            }
            for (let i = 0; i < 20; i++) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              const currentCmd = commands.getCommand(cmd.id);
              if (currentCmd && !(currentCmd.handler as any).isStub) {
                return currentCmd.handler(...args);
              }
            }
          };
          (stubHandler as any).isStub = true;

          commands.registerCommand(cmd.id, stubHandler, {
            title: cmd.title,
            category: cmd.category || localizedExtName,
            icon: cmd.icon,
          });
        }
      } else {
        logSync(`   No command contributions in this extension.`);
      }

      // ─── 9. DEBUGGERS & BREAKPOINT LANGUAGES ───────────────────────────────
      const contributedDebuggers = Array.isArray(rawContributions.debuggers)
        ? rawContributions.debuggers
        : [];
      if (contributedDebuggers.length > 0) {
        const extBasePath = resolveExtensionStoragePath(actualStoreDir);
        for (const dbg of contributedDebuggers) {
          if (!dbg || typeof dbg.type !== 'string' || !dbg.type.trim()) continue;
          const resolvedProgram =
            typeof dbg.program === 'string' && dbg.program.trim()
              ? dbg.program.startsWith('/')
                ? dbg.program
                : `${extBasePath}/${dbg.program.replace(/^\.\//, '')}`
              : undefined;
          debugSessionManager.configurations.registerContributedDebugger({
            extensionId: ext.id,
            type: dbg.type,
            label: dbg.label || dbg.type,
            languages: Array.isArray(dbg.languages) ? dbg.languages : undefined,
            program: resolvedProgram,
            runtime: dbg.runtime,
            initialConfigurations: Array.isArray(dbg.initialConfigurations)
              ? dbg.initialConfigurations
              : undefined,
            configurationSnippets: Array.isArray(dbg.configurationSnippets)
              ? dbg.configurationSnippets
              : undefined,
            configurationAttributes: dbg.configurationAttributes,
          });
          logSync(`      ✅ Debugger registered: '${dbg.type}' (${dbg.label || dbg.type})`);
        }
      }

      const contributedBreakpoints = Array.isArray(rawContributions.breakpoints)
        ? rawContributions.breakpoints
        : [];
      for (const bp of contributedBreakpoints) {
        if (bp && typeof bp.language === 'string' && bp.language.trim()) {
          debugSessionManager.configurations.registerBreakpointLanguage(bp.language);
        }
      }
    } catch (err: any) {
      logSync(`❌ Fatal error processing '${ext.id}': ${err.message}`, true);
    }
  }

  // ── Phase 2: Teardown any previously synced themes/icons/panels/stubs no longer active ──
  for (const oldThemeId of Array.from(trackedColorThemes)) {
    if (!nextColorThemes.has(oldThemeId)) {
      themeService.unregisterTheme(oldThemeId);
    }
  }
  trackedColorThemes.clear();
  nextColorThemes.forEach((id) => trackedColorThemes.add(id));

  for (const oldIconId of Array.from(trackedFileIconThemes)) {
    if (!nextFileIconThemes.has(oldIconId)) {
      iconThemeService.unregisterIconTheme(oldIconId);
    }
  }
  trackedFileIconThemes.clear();
  nextFileIconThemes.forEach((id) => trackedFileIconThemes.add(id));

  for (const oldProdId of Array.from(trackedProductIconThemes)) {
    if (!nextProductIconThemes.has(oldProdId)) {
      productIconThemeService.unregisterProductIconTheme(oldProdId);
    }
  }
  trackedProductIconThemes.clear();
  nextProductIconThemes.forEach((id) => trackedProductIconThemes.add(id));

  const activityBarStore = useActivityBarStore.getState();
  for (const oldAbId of Array.from(trackedActivityBarIds)) {
    if (!nextActivityBarIds.has(oldAbId)) {
      activityBarStore.unregisterItem(oldAbId);
    }
  }
  trackedActivityBarIds.clear();
  nextActivityBarIds.forEach((id) => trackedActivityBarIds.add(id));

  for (const oldPanelId of Array.from(trackedSidebarPanelIds)) {
    if (!nextSidebarPanelIds.has(oldPanelId) && !nextActivityBarIds.has(oldPanelId)) {
      sidebarRegistry.unregisterPanel(oldPanelId);
      if (useSidebarStore.getState().activePanel === oldPanelId) {
        useSidebarStore.setState({ activePanel: 'explorer' });
        void useSidebarStore.getState().saveToStorage();
      }
    }
  }
  trackedSidebarPanelIds.clear();
  nextSidebarPanelIds.forEach((id) => trackedSidebarPanelIds.add(id));

  for (const oldCmdId of Array.from(trackedCommandStubIds)) {
    if (!nextCommandStubIds.has(oldCmdId)) {
      const cmd = commands.getCommand(oldCmdId);
      if (cmd && (cmd.handler as any)?.isStub) {
        commands.unregisterCommand(oldCmdId);
      }
    }
  }
  trackedCommandStubIds.clear();
  nextCommandStubIds.forEach((id) => trackedCommandStubIds.add(id));

  // ── Phase 3: Batch-register collected settings and sync theme/l10n stores ──
  const settingCount = Object.keys(extensionSettingsProps).length;
  logSync(`───────────────────────────────────────`);
  logSync(` Registering ${settingCount} total extension setting(s)...`);

  if (settingCount > 0) {
    configRegistry.registerConfiguration({
      id: 'extensions_dynamic',
      title: 'Extensions',
      order: 99,
      properties: extensionSettingsProps,
    });
  }

  const currentSettings = useSettingsStore.getState().settings;
  const defaultsToApply: Record<string, unknown> = {};
  Object.entries(extensionSettingsProps).forEach(([key, settingDef]: [string, any]) => {
    if (currentSettings[key] === undefined && settingDef.default !== undefined) {
      defaultsToApply[key] = settingDef.default;
    }
  });
  if (Object.keys(defaultsToApply).length > 0) {
    useSettingsStore.getState().mergeDefaults(defaultsToApply);
  }

  useThemeStore.getState().sync();
  const nextLocalizationFingerprint = nextLocalizationPackIds.sort().join('|');
  const localizationChanged = nextLocalizationFingerprint !== lastLocalizationFingerprint;
  lastLocalizationFingerprint = nextLocalizationFingerprint;
  if (localizationChanged && !options?.silentL10n) {
    refreshCurrentLocaleBundles();
  }

  logSync(`✅ syncExtensionConfigurations complete. Settings: ${settingCount}`);
};