// src/core/theme/types.ts

/**
 * ─── RATIONALE FOR JSON-DRIVEN RUNTIME THEMES ────────────────────────────────
 * Hardcoded build-time CSS schemas create strict compiling boundaries, rendering it 
 * impossible to register, inject, or update application profiles at runtime.
 * 
 * Leveraging structured JSON theme models enables dynamic schema ingestion from external 
 * third-party plug-in channels, remote data synchronization stores (e.g., Supabase), 
 * or localized user file uploads, safely inflating new profiles directly into the execution loop.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Structural interface matching the exact layout variables tracked across the 
 * document application interface (`theme.css`). 
 * 
 * Maps specific layout blocks, text states, layout boundaries, interactive controls, 
 * and configuration form containers directly to valid CSS declaration strings.
 */
export interface MSCodeUIColors {
  // ── Core Workspace Background Matrix ──
  'ms-bg-main':         string;
  'ms-bg-side':         string;
  /** Activity Bar surface background. Defaults to transparent on most themes. */
  'ms-bg-activity':     string;
  /** Elevated subtle surface background for chips, hover highlights, and controls. */
  'ms-bg-surface':      string;
  'ms-activity-hover':  string;
  'ms-tab-inactive-bg': string;
  'ms-tab-active-bg':   string;
  /** Background color for sidebar section headers. Optional: defaults to --ms-bg-side. */
  'ms-sidebar-section-header-bg': string;

  // ── Typography & System Text Fields ──
  'ms-text-main':   string;
  'ms-text-side': string;
  'ms-text-activity': string;
  'ms-text-faded':  string;
  'ms-text-bright': string;

  // ── Layout Boundaries & Division Lines ──
  'ms-border-light': string;
  'ms-border-dark':  string;
  'ms-menu-border':  string;
  'ms-separator':    string;
  /** Optional bottom border for topbar. Official themes default to transparent. */
  'ms-topbar-border-bottom': string;
  /** Optional bottom border for breadcrumb bar. Official themes default to transparent. */
  'ms-breadcrumb-border-bottom': string;
  /** Optional top border for active tabs (CSS border shorthand). Default 0px solid transparent. */
  'ms-tab-active-border-top': string;

  // ── Interactive Controls & Overlays ──
  'ms-accent':        string;
  'ms-icon-hover-bg': string;
  'ms-menu-hover-bg': string;
  'ms-shadow':        string;

  // ── Configuration Screens & Form Fields ──
  'ms-settings-bg':             string;
  'ms-settings-category-color': string;
  'ms-settings-title-color':    string;
  'ms-settings-desc-color':     string;
  'ms-settings-link-color':     string;
  'ms-input-bg':                string;
  'ms-input-fg':                string;
  'ms-input-border':            string;
  'ms-input-focus-border':      string;
  'ms-code-bg':                 string;
  'ms-code-fg':                 string;

  // Android system status bar (optional in theme files — filled from side/text if omitted)
  'ms-statusbar-bg':            string;
  'ms-statusbar-text':          string;

  // ── Product icons ──
  /**
   * Default colour of product-icon glyphs (codicons / icon-theme fonts) that have no explicit colour.
   * Optional: when a theme omits it, icons inherit their parent's colour as before.
   */
  'ms-product-icon-fg':         string;

  // ── In-app status bar (bottom/top bar inside the IDE) — all optional ──
  // Defaults live in theme.css; a theme extension may override any of them.
  /** Bar background. Default: `var(--ms-accent)`. */
  'ms-statusbar-bar-bg':        string;
  /** Default text + icon colour of every item. Default: `#ffffff`. */
  'ms-statusbar-bar-fg':        string;
  /** Background of a pressed/hovered clickable item. */
  'ms-statusbar-item-hover-bg': string;
  /** Error-count item (icon + text). Default: same as `ms-statusbar-bar-fg`. */
  'ms-statusbar-error-fg':      string;
  /** Warning-count item (icon + text). Default: same as `ms-statusbar-bar-fg`. */
  'ms-statusbar-warning-fg':    string;
  /** Curly-brace accent colour for active LSP status bar item `{HTML}`. */
  'ms-statusbar-lsp-brace-fg':  string;

  // ── Activity Bar geometry (optional — defaults live in theme.css) ──
  /** Activity bar rail width. Default: `44px`. */
  'ms-activity-width':          string;
  /** Activity bar corner radius. Default: `0px` (some themes use e.g. `22px`–`24px`). */
  'ms-activity-radius':         string;
  /** Vertical gap between activity bar icons. Default: `0px`. */
  'ms-activity-gap':            string;

  // ── Debug UI tokens (optional — defaults live in theme.css) ──
  'ms-debug-toolbar-bg':                string;
  'ms-debug-breakpoint-fg':             string;
  'ms-debug-breakpoint-disabled-fg':    string;
  'ms-debug-breakpoint-unverified-fg':  string;
  'ms-debug-line-current-bg':           string;
  'ms-debug-line-focused-bg':           string;
  'ms-debug-statusbar-bg':              string;
  'ms-debug-statusbar-fg':              string;
}

// Editor typography CSS vars live on :root via editorCssVars.ts
// (--ms-editor-font-family / size / weight) — not part of theme color tokens.

/**
 * Token compilation rule modeling standard syntax categorization parameters 
 * mirroring VS Code and TextMate grammars.
 */
export interface TokenColor {
  /** Target text parsing descriptor string or sequence of matching context scopes */
  scope: string | string[];
  /** Applied lexical parsing style attributes */
  settings: {
    /** Target Hex color identifier tracking token typography layouts */
    foreground?: string;
    /** Background box highlight tracking single token entities */
    background?: string;
    /** Typographical style flags: "bold" | "italic" | "underline" | "bold italic" | "" */
    fontStyle?: string;
  };
}

/**
 * Complete Theme Definition Matrix.
 * Serves as the public contract interface consumed by system expansion module developer packages.
 */
export interface ThemeDefinition {
  /** Unique identifying token. Recommended format: "publisher-namespace.theme-name" */
  id:   string;
  /** Public user-facing display label for selectors and option inputs */
  name: string;
  /** Primary systemic styling base architecture */
  type: 'dark' | 'light' | 'high-contrast';

  /**
   * Application UI layout maps.
   * Directly sets root-level system variables. 
   * Partial declarations are supported; omitted keys preserve existing baseline variables.
   */
  uiColors: Partial<MSCodeUIColors>;

  /**
   * Monaco Editor syntax tokenizer tree.
   * Built onto standard TextMate layout systems to secure cross-language syntax targeting.
   */
  tokenColors: TokenColor[];

  /**
   * Optional specialized overrides mapping native parameters inside Monaco Editor Viewports.
   * e.g., tracking modifications across scrollbars, minimap channels, or suggestion panels.
   */
  editorColors?: Record<string, string>;
}

/**
 * Registry Context Entry Frame.
 * Wraps dynamic loaded definitions with tracking tracking fields specifying 
 * provider origins and disposal channels.
 */
export interface ThemeRegistryEntry {
  /** Structural specification content profile definitions */
  definition: ThemeDefinition;
  /** Core origin signature classifying the execution allocation layer */
  source: 'builtin' | 'extension' | 'user-imported';
  /** Tracking allocation token identifying the provider extension scope */
  extensionId?: string;
}

/**
 * Serialized persistence frame mapping active configurations saved back to local layout files.
 */
export interface ThemePersistedState {
  /** Target theme selection identification token string */
  activeThemeId: string;
}
