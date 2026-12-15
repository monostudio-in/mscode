// src/core/theme/service/themeService.ts

import * as mono from '@/core/mono';
import { configRegistry } from '@/core/extensionAPI/registry/configurationRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore'; 
import { useThemeStore } from '@/core/theme/store/themeStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import type { ThemeDefinition, ThemeRegistryEntry, MSCodeUIColors } from '../types';
import { notifyThemeChanged } from '@/core/native/statusBarSync';

// Export themes
import { mscodeDarkTheme } from '../themes/mscode-dark';
import { mscodeLightTheme } from '../themes/mscode-light';
import { mscodeAmoledTheme } from '../themes/mscode-amoled';
import { BUILTIN_EXTRA_THEMES } from '../themes/builtinExtraThemes';
import { applyThemeToMonoEditor } from './monoThemeBridge';


/**
 * Direct operational design map matching static interface keys to
 * global Document Object Model (DOM) root variable selectors.
 */
const CSS_VAR_MAP: Record<keyof MSCodeUIColors, string> = {
  'ms-bg-main':                 '--ms-bg-main',
  'ms-bg-side':                 '--ms-bg-side',
  'ms-bg-activity':             '--ms-bg-activity',
  'ms-bg-surface':              '--ms-bg-surface',
  'ms-activity-hover':          '--ms-activity-hover',
  'ms-tab-inactive-bg':         '--ms-tab-inactive-bg',
  'ms-tab-active-bg':           '--ms-tab-active-bg',
  'ms-sidebar-section-header-bg': '--ms-sidebar-section-header-bg',
  
  'ms-text-main':               '--ms-text-main',
  'ms-text-side':               '--ms-text-side' ,
  'ms-text-activity':           '--ms-text-activity',
  'ms-text-faded':              '--ms-text-faded',
  'ms-text-bright':             '--ms-text-bright',
  
  'ms-border-light':            '--ms-border-light',
  'ms-border-dark':             '--ms-border-dark',
  'ms-menu-border':             '--ms-menu-border',
  'ms-separator':               '--ms-separator',
  'ms-topbar-border-bottom':    '--ms-topbar-border-bottom',
  'ms-breadcrumb-border-bottom':'--ms-breadcrumb-border-bottom',
  'ms-tab-active-border-top':   '--ms-tab-active-border-top',
  'ms-accent':                  '--ms-accent',
  'ms-icon-hover-bg':           '--ms-icon-hover-bg',
  'ms-menu-hover-bg':           '--ms-menu-hover-bg',
  'ms-shadow':                  '--ms-shadow',
  'ms-settings-bg':             '--ms-settings-bg',
  'ms-settings-category-color': '--ms-settings-category-color',
  'ms-settings-title-color':    '--ms-settings-title-color',
  'ms-settings-desc-color':     '--ms-settings-desc-color',
  'ms-settings-link-color':     '--ms-settings-link-color',
  'ms-input-bg':                '--ms-input-bg',
  'ms-input-fg':                '--ms-input-fg',
  'ms-input-border':            '--ms-input-border',
  'ms-input-focus-border':      '--ms-input-focus-border',
  'ms-code-bg':                 '--ms-code-bg',
  'ms-code-fg':                 '--ms-code-fg',
  'ms-statusbar-bg':            '--ms-statusbar-bg',
  'ms-statusbar-text':          '--ms-statusbar-text',
  'ms-product-icon-fg':         '--ms-product-icon-fg',
  'ms-statusbar-bar-bg':        '--ms-statusbar-bar-bg',
  'ms-statusbar-bar-fg':        '--ms-statusbar-bar-fg',
  'ms-statusbar-item-hover-bg': '--ms-statusbar-item-hover-bg',
  'ms-statusbar-error-fg':      '--ms-statusbar-error-fg',
  'ms-statusbar-warning-fg':    '--ms-statusbar-warning-fg',
  'ms-statusbar-lsp-brace-fg':  '--ms-statusbar-lsp-brace-fg',
  'ms-activity-width':          '--ms-activity-width',
  'ms-activity-radius':         '--ms-activity-radius',
  'ms-activity-gap':            '--ms-activity-gap',
  'ms-debug-toolbar-bg':               '--ms-debug-toolbar-bg',
  'ms-debug-breakpoint-fg':            '--ms-debug-breakpoint-fg',
  'ms-debug-breakpoint-disabled-fg':   '--ms-debug-breakpoint-disabled-fg',
  'ms-debug-breakpoint-unverified-fg': '--ms-debug-breakpoint-unverified-fg',
  'ms-debug-line-current-bg':          '--ms-debug-line-current-bg',
  'ms-debug-line-focused-bg':          '--ms-debug-line-focused-bg',
  'ms-debug-statusbar-bg':             '--ms-debug-statusbar-bg',
  'ms-debug-statusbar-fg':             '--ms-debug-statusbar-fg',
};

/** Optional tokens — removed (falling back to theme.css defaults) when the active theme omits them. */
const OPTIONAL_UI_KEYS = new Set<string>([
  'ms-bg-surface',
  'ms-sidebar-section-header-bg',
  'ms-topbar-border-bottom',
  'ms-breadcrumb-border-bottom',
  'ms-tab-active-border-top',
  'ms-statusbar-bg',
  'ms-statusbar-text',
  'ms-product-icon-fg',
  'ms-statusbar-bar-bg',
  'ms-statusbar-bar-fg',
  'ms-statusbar-item-hover-bg',
  'ms-statusbar-error-fg',
  'ms-statusbar-warning-fg',
  'ms-statusbar-lsp-brace-fg',
  'ms-activity-width',
  'ms-activity-radius',
  'ms-activity-gap',
  'ms-debug-toolbar-bg',
  'ms-debug-breakpoint-fg',
  'ms-debug-breakpoint-disabled-fg',
  'ms-debug-breakpoint-unverified-fg',
  'ms-debug-line-current-bg',
  'ms-debug-line-focused-bg',
  'ms-debug-statusbar-bg',
  'ms-debug-statusbar-fg',
]);

/**
 * Application Theme Orchestrator.
 * Centralizes the registration, processing, and lifecycle distribution of user interface color schemas.
 * Compiles schema tokens to synchronize CSS layout properties and native Monaco Editor viewports uniformly.
 */
class ThemeService {
  private registry = new Map<string, ThemeRegistryEntry>();
  private activeId = 'github-dark';
  private pendingThemeId: string | null = null; 

  constructor() {
    // Inject the native dark theme layout profile and all built-in themes directly during instance creation
    this._addBuiltin(mscodeDarkTheme);
    this._addBuiltin(mscodeLightTheme);
    this._addBuiltin(mscodeAmoledTheme);
    for (const extraTheme of BUILTIN_EXTRA_THEMES) {
      this._addBuiltin(extraTheme);
    }
  }
  
  /**
   * Internal wrapper tracking system-native theme profiles.
   */
  private _addBuiltin(def: ThemeDefinition): void {
    this.registry.set(def.id, {
      definition: def,
      source: 'builtin',
      extensionId: 'builtin'
    });
  }

  /**
   * Updates user experience preference selectors within configuration dashboard screens.
   */
  private _updateSettingsOptions(): void {
    configRegistry.registerConfiguration({
      id: 'workbench_theme_update',
      title: 'Workbench',
      properties: {
        'workbench.theme': {
          title: 'Color Theme',
          category: 'Workbench',
          subCategory: 'Appearance',
          type: 'select',
          defaultValue: 'github-dark',
          markdownDescription: 'Specifies the color theme used in the workbench and editor.',
          options: this.getAllThemes().map(t => ({
            label: t.definition.name,
            value: t.definition.id
          }))
        }
      }
    });
  }

  /**
   * Restores historical user theme selections during core workspace boot routines.
   */
  public async init(): Promise<void> {
    this._updateSettingsOptions();
    const savedId = useSettingsStore.getState().settings['workbench.theme'];
    const themeId = (savedId && this.registry.has(savedId)) ? savedId : 'github-dark';
    
    this.applyTheme(themeId, false);
  }

  /**
   * Deploys a targeted color theme identity token across active UI viewports.
   * 
   * @param id Targeted absolute registration key string.
   * @param persist When true, writes tracking selection keys into persistent layout storage files.
   */
  public applyTheme(id: string, persist: boolean = true): void {
    const entry = this.registry.get(id);
    if (!entry) {
      console.warn(`[ThemeService] Abandoning application layout routine. Theme sequence missing: "${id}"`);
      return;
    }
    this._applyDefinition(entry.definition);
    this.activeId = id;
    
    if (persist) {
      this._persist(id);
    }
    
    try { 
      useThemeStore.getState().sync(); 
    } catch {
      // Catch optional storage synchronizer anomalies gracefully
    }
    
    msEvents.emit('onDidChangeColorTheme', id);

    // Push Android status bar immediately with resolved theme color (no CSS timing race)
    try {
      const def = entry.definition;
      const sbBg = def.uiColors['ms-statusbar-bg'] || def.uiColors['ms-bg-side'];
      const darkChrome = def.type !== 'light';
      notifyThemeChanged(sbBg, darkChrome);
    } catch (e) {
      console.warn('[ThemeService] status bar notify failed', e);
    }
  }

  /**
   * Commits the updated tracking identity back into serialization configuration files.
   */
  private async _persist(id: string): Promise<void> {
    useSettingsStore.getState().updateSetting('workbench.theme', id);
  }
 
  /**
   * Translates incoming schema configurations into low-level CSS properties and editor syntax maps.
   */
  private _applyDefinition(def: ThemeDefinition, source: string = 'builtin'): void {
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (root && typeof root.setAttribute === 'function') {
      root.setAttribute('data-theme', def.id);
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('workbench.theme', def.id);
      } catch {
        /* ignore localStorage quota/privacy restrictions */
      }
    }

    // Phase 1: Bind interface background, boundary, and typographical color channels to root DOM styles
    const uiColors: Partial<MSCodeUIColors> = { ...def.uiColors };
    // Status bar & sidebar/activity text defaults when theme omits explicit keys
    if (!uiColors['ms-text-side'] && uiColors['ms-text-main']) {
      uiColors['ms-text-side'] = uiColors['ms-text-main'];
    }
    if (!uiColors['ms-text-activity'] && uiColors['ms-text-main']) {
      uiColors['ms-text-activity'] = uiColors['ms-text-main'];
    }
    if (!uiColors['ms-statusbar-bg'] && uiColors['ms-bg-side']) {
      uiColors['ms-statusbar-bg'] = uiColors['ms-bg-side'];
    }
    if (!uiColors['ms-statusbar-text'] && uiColors['ms-text-main']) {
      uiColors['ms-statusbar-text'] = uiColors['ms-text-main'];
    }
    if (!uiColors['ms-bg-activity'] || uiColors['ms-bg-activity'] === 'transparent') {
      uiColors['ms-bg-activity'] = def.type === 'light'
        ? 'rgba(220, 220, 220, 0.55)'
        : 'rgba(37, 37, 38, 0.5)';
    }
    if (root?.style) {
      for (const [key, cssVar] of Object.entries(CSS_VAR_MAP)) {
        const value = uiColors[key as keyof MSCodeUIColors];
        if (value !== undefined) {
          root.style.setProperty(cssVar, value);
        } else if (OPTIONAL_UI_KEYS.has(key)) {
          // Optional tokens: a theme that omits them must not inherit the previous theme's value
          root.style.removeProperty(cssVar);
        }
      }

      // Keep base document heading/body tokens synced with active in-app theme
      // so OS prefers-color-scheme: dark never makes Light Theme headings washed out.
      const headingColor =
        uiColors['ms-text-bright'] ||
        uiColors['ms-text-main'] ||
        (def.type === 'light' ? '#1f2328' : '#f3f4f6');
      const bodyColor =
        uiColors['ms-text-main'] ||
        (def.type === 'light' ? '#24292f' : '#d4d4d4');
      const bgColor =
        uiColors['ms-bg-main'] ||
        (def.type === 'light' ? '#ffffff' : '#1e1e1e');
      root.style.setProperty('--text-h', headingColor);
      root.style.setProperty('--text', bodyColor);
      root.style.setProperty('--bg', bgColor);
      root.style.colorScheme = def.type === 'light' ? 'light' : 'dark';
    }

    // Phase 2: Structural translation mapping abstract color arrays into Mono token configuration trees
    const rules: mono.editor.ITokenThemeRule[] = [];
    for (const token of def.tokenColors) {
      const scopes = Array.isArray(token.scope) ? token.scope : [token.scope];
      for (const scope of scopes) {
        rules.push({
          token: scope, 
          foreground: token.settings.foreground?.replace('#', ''),
          background: token.settings.background?.replace('#', ''),
          fontStyle:  token.settings.fontStyle ?? '',
        });
      }
    }

    // Phase 3: Update Mono Editor theme registry
    mono.editor.defineTheme(def.id, {
      base:    def.type === 'light' ? 'vs' : def.type === 'high-contrast' ? 'hc-black' : 'vs-dark',
      inherit: true,   
      rules,
      colors:  def.editorColors ?? {},
    });
    mono.editor.setTheme(def.id);

    // Sync canvas mono-editor
    applyThemeToMonoEditor(def);

    console.log(`[ThemeService] Execution cycle completed: loaded "${def.name}" via [${source}]`);
  }

  /**
   * Registers dynamic theme configurations injected from third-party application plug-ins.
   * Handles asynchronous loading scenarios when customized profiles match pending selections.
   * 
   * @param def Configured workspace layout specifications map.
   * @param extensionId Dynamic string token identifying the structural origin extension pack.
   * @returns An unregister allocation context mapping disposable execution closures.
   */
  public registerTheme(def: ThemeDefinition, extensionId: string): { dispose: () => void } {
    // if (this.registry.has(def.id)) {
    //   return { dispose: () => {} };
    // } // Removed the early return. Now themes can be updated dynamically!
    
    this.registry.set(def.id, { definition: def, source: 'extension', extensionId });
    console.log(`[ThemeService] Dynamic configuration layer attached: "${def.name}" under allocation context [${extensionId}]`);

    this._updateSettingsOptions();

    if (this.pendingThemeId === def.id) {
      this.applyTheme(def.id, false);
      this.pendingThemeId = null; 
    }

    return {
      dispose: () => {
        this.registry.delete(def.id);
        this._updateSettingsOptions();
        if (this.activeId === def.id) {
          this.applyTheme('github-dark', true);
        }
      },
    };
  }

  /**
   * Decodes, tests, and parses structural workspace text assets directly into theme configuration matrices.
   * 
   * @param rawJson Deserialized structural configuration asset layout tree.
   * @param extensionId Source tracking marker representing origin context locations.
   */
  public registerFromJson(rawJson: unknown, extensionId = 'user'): { dispose: () => void } {
    const def = rawJson as ThemeDefinition;
    if (!def.id || !def.name || !def.uiColors || !def.tokenColors) {
      throw new Error('[ThemeService] Structural parsing failure — Target entity schema misses critical theme fields.');
    }
    return this.registerTheme(def, extensionId);
  }

  public unregisterTheme(id: string): void {
    const entry = this.registry.get(id);
    if (!entry || entry.source === 'builtin') return;
    this.registry.delete(id);
    this._updateSettingsOptions();
    if (this.activeId === id) {
      this.applyTheme('github-dark', true);
    }
  }

  public unregisterThemesByExtension(extensionId: string): void {
    let removedActive = false;
    let removedAny = false;
    for (const [id, entry] of Array.from(this.registry.entries())) {
      if (entry.source === 'extension' && entry.extensionId === extensionId) {
        this.registry.delete(id);
        removedAny = true;
        if (this.activeId === id) removedActive = true;
      }
    }
    if (removedAny) {
      this._updateSettingsOptions();
      if (removedActive) {
        this.applyTheme('github-dark', true);
      }
    }
  }

  public getActiveThemeId(): string { return this.activeId; }
  public getActiveTheme(): ThemeDefinition | undefined { return this.registry.get(this.activeId)?.definition; }
  public getAllThemes(): ThemeRegistryEntry[] { return Array.from(this.registry.values()); }
  public hasTheme(id: string): boolean { return this.registry.has(id); }
}

export const themeService = new ThemeService();
