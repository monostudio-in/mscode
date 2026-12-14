// src/core/theme/themes/createBuiltinTheme.ts
import type { MSCodeUIColors, ThemeDefinition } from '../types';

export interface BuiltinThemePaletteSpec {
  id: string;
  name: string;
  type: 'dark' | 'light' | 'high-contrast';
  bg: string;
  bgSide: string;
  bgActivity: string;
  activityBarBg?: string;
  activityWidth?: string;
  activityRadius?: string;
  activityGap?: string;
  bgHover: string;
  bgSelect: string;
  bgLineHighlight: string;
  fg: string;
  fgBright: string;
  fgMuted: string;
  border: string;
  borderSubtle: string;
  accent: string;
  statusBarBg?: string;
  statusBarFg?: string;
  cursor: string;
  error: string;
  warning: string;
  info: string;
  syntax: {
    comment: string;
    keyword: string;
    control: string;
    operator: string;
    string: string;
    number: string;
    constant: string;
    variable: string;
    property: string;
    fn: string;
    type: string;
    tag: string;
    attribute: string;
    regexp: string;
    punctuation: string;
    cssClass: string;
  };
  brackets?: [string, string, string];
}

/** True when white text on `hex` would be hard to read (WCAG-style relative luminance). */
function isLightHex(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]! > 0.4;
}

/** Converts a 6-digit hex color to an rgba() string with the requested alpha. */
function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(37, 37, 38, ${alpha})`;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function createBuiltinTheme(p: BuiltinThemePaletteSpec): ThemeDefinition {
  const isLight = p.type === 'light';
  const statusBarBg = p.statusBarBg ?? p.accent;
  const statusBarFg = p.statusBarFg ?? (isLightHex(statusBarBg) ? '#1e1e1e' : '#ffffff');
  const lightTextOnStatusBar = isLightHex(statusBarFg);
  const [b1, b2, b3] = p.brackets ?? [p.syntax.type, p.syntax.control, p.syntax.fn];
  const shadow = isLight ? 'rgba(0, 0, 0, 0.14)' : 'rgba(0, 0, 0, 0.42)';
  const codeBg = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.08)';
  const scrollbarBg = isLight ? 'rgba(100, 100, 100, 0.25)' : 'rgba(121, 121, 121, 0.38)';
  const scrollbarHover = isLight ? 'rgba(100, 100, 100, 0.48)' : 'rgba(121, 121, 121, 0.65)';
  const defaultActivityBg = hexToRgba(p.bgActivity, isLight ? 0.55 : 0.48);

  const uiColors: Partial<MSCodeUIColors> = {
    'ms-bg-main': p.bg,
    'ms-bg-side': p.bgSide,
    'ms-bg-activity': p.activityBarBg ?? defaultActivityBg,
    'ms-bg-surface': p.bgActivity,
    'ms-activity-hover': p.bgHover,
    'ms-tab-inactive-bg': p.bgSide,
    'ms-tab-active-bg': p.bg,
    'ms-sidebar-section-header-bg': p.bgActivity,

    'ms-text-main': p.fg,
    'ms-text-side': p.fg,
    'ms-text-activity': p.fgBright,
    'ms-text-faded': p.fgMuted,
    'ms-text-bright': p.fgBright,

    'ms-border-light': p.borderSubtle,
    'ms-border-dark': p.border,
    'ms-menu-border': p.border,
    'ms-separator': p.borderSubtle,
    'ms-topbar-border-bottom': 'transparent',
    'ms-breadcrumb-border-bottom': 'transparent',
    'ms-tab-active-border-top': '0px solid transparent',

    'ms-accent': p.accent,
    'ms-icon-hover-bg': p.bgHover,
    'ms-menu-hover-bg': p.bgSelect,
    'ms-shadow': shadow,

    'ms-settings-bg': p.bg,
    'ms-settings-category-color': p.fgMuted,
    'ms-settings-title-color': p.fg,
    'ms-settings-desc-color': p.fgMuted,
    'ms-settings-link-color': p.accent,
    'ms-input-bg': isLight ? p.bg : p.bgActivity,
    'ms-input-fg': p.fg,
    'ms-input-border': p.border,
    'ms-input-focus-border': p.accent,
    'ms-code-bg': codeBg,
    'ms-code-fg': p.syntax.string,

    'ms-statusbar-bg': p.bgSide,
    'ms-statusbar-text': p.fg,

    // In-app status bar: text colour picked for contrast on the bar background; error/warning match other items.
    'ms-statusbar-bar-bg': statusBarBg,
    'ms-statusbar-bar-fg': statusBarFg,
    'ms-statusbar-item-hover-bg': lightTextOnStatusBar ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
    'ms-statusbar-error-fg': statusBarFg,
    'ms-statusbar-warning-fg': statusBarFg,
    'ms-statusbar-lsp-brace-fg':
      lightTextOnStatusBar
        ? `color-mix(in srgb, ${b1} 65%, #ffffff)`
        : `color-mix(in srgb, ${b1} 60%, #111111)`,
    ...(p.activityWidth ? { 'ms-activity-width': p.activityWidth } : {}),
    ...(p.activityRadius ? { 'ms-activity-radius': p.activityRadius } : {}),
    ...(p.activityGap ? { 'ms-activity-gap': p.activityGap } : {}),
  };

  return {
    id: p.id,
    name: p.name,
    type: p.type,
    uiColors,
    editorColors: {
      'editor.background': p.bg,
      'editor.foreground': p.fg,
      'editor.selectionBackground': p.bgSelect,
      'editor.inactiveSelectionBackground': p.bgHover,
      'editor.lineHighlightBackground': p.bgLineHighlight,
      'editorCursor.foreground': p.cursor,
      'editorWhitespace.foreground': p.borderSubtle,
      'editorLineNumber.foreground': p.fgMuted,
      'editorLineNumber.activeForeground': p.fgBright,
      'editorGutter.background': p.bg,
      'editorIndentGuide.background': p.borderSubtle,
      'editorIndentGuide.activeBackground': p.fgMuted,
      'editorError.foreground': p.error,
      'editorWarning.foreground': p.warning,
      'editorInfo.foreground': p.info,
      'scrollbarSlider.background': scrollbarBg,
      'scrollbarSlider.hoverBackground': scrollbarHover,
      'scrollbarSlider.activeBackground': scrollbarHover,
      'editorSuggestWidget.background': p.bgSide,
      'editorSuggestWidget.border': p.border,
      'editorSuggestWidget.foreground': p.fg,
      'editorSuggestWidget.selectedBackground': p.bgSelect,
      'editorSuggestWidget.highlightForeground': p.accent,
      'editorHoverWidget.background': p.bgSide,
      'editorHoverWidget.border': p.border,
      'editorHoverWidget.foreground': p.fg,
      'peekView.border': p.accent,
      'peekViewEditor.background': p.bg,
      'peekViewResult.background': p.bgSide,
      'peekViewResult.selectionBackground': p.bgSelect,
      'minimap.background': p.bg,
      'minimap.selectionHighlight': p.bgSelect,
      'minimap.errorHighlight': p.error,
      'minimap.warningHighlight': p.warning,
      'editorBracketHighlight.foreground1': b1,
      'editorBracketHighlight.foreground2': b2,
      'editorBracketHighlight.foreground3': b3,
      'editorBracketHighlight.unexpectedBracket.foreground': p.error,
      'editorStickyScroll.background': p.bg,
      'editorStickyScrollHover.background': p.bgLineHighlight,
      'editorCodeLens.foreground': p.fgMuted,
    },
    tokenColors: [
      {
        scope: ['comment', 'comment.line', 'comment.block', 'comment.block.documentation', 'punctuation.definition.comment'],
        settings: { foreground: p.syntax.comment, fontStyle: 'italic' },
      },
      {
        scope: ['storage.type', 'storage.modifier', 'storage.type.function.arrow', 'keyword', 'keyword.other', 'keyword.operator.new', 'keyword.operator.delete', 'keyword.operator.typeof', 'keyword.operator.void', 'keyword.operator.instanceof', 'keyword.operator.in', 'keyword.operator.of'],
        settings: { foreground: p.syntax.keyword },
      },
      {
        scope: ['keyword.control', 'keyword.control.flow', 'keyword.control.conditional', 'keyword.control.loop', 'keyword.control.switch', 'keyword.control.trycatch', 'keyword.control.import', 'keyword.control.export', 'keyword.control.from', 'keyword.control.at-rule.css'],
        settings: { foreground: p.syntax.control },
      },
      {
        scope: ['keyword.operator', 'keyword.operator.assignment', 'keyword.operator.comparison', 'keyword.operator.logical', 'keyword.operator.arithmetic', 'keyword.operator.bitwise', 'keyword.operator.ternary', 'keyword.operator.spread', 'keyword.operator.optional', 'keyword.operator.nullish'],
        settings: { foreground: p.syntax.operator },
      },
      {
        scope: ['string', 'string.quoted.single', 'string.quoted.double', 'string.quoted.backtick', 'string.other', 'string.template', 'punctuation.definition.string'],
        settings: { foreground: p.syntax.string },
      },
      {
        scope: ['punctuation.definition.template-expression', 'punctuation.section.embedded'],
        settings: { foreground: p.syntax.control },
      },
      {
        scope: ['constant.numeric', 'constant.numeric.integer', 'constant.numeric.float', 'constant.numeric.hex', 'constant.numeric.octal', 'constant.numeric.binary'],
        settings: { foreground: p.syntax.number },
      },
      {
        scope: ['constant.language', 'constant.language.boolean', 'constant.language.null', 'constant.language.undefined', 'constant.language.nan', 'constant.language.infinity', 'variable.other.constant'],
        settings: { foreground: p.syntax.constant },
      },
      {
        scope: ['variable', 'variable.other', 'variable.other.readwrite', 'variable.parameter'],
        settings: { foreground: p.syntax.variable },
      },
      {
        scope: ['variable.language.this', 'variable.language.self', 'variable.language.super'],
        settings: { foreground: p.syntax.keyword, fontStyle: 'italic' },
      },
      {
        scope: ['variable.other.property', 'variable.other.object.property', 'support.variable.property', 'meta.property-name', 'entity.name.label', 'support.type.property-name.css', 'support.type.property-name.json'],
        settings: { foreground: p.syntax.property },
      },
      {
        scope: ['entity.name.function', 'meta.definition.method entity.name.function', 'support.function', 'meta.function-call.generic'],
        settings: { foreground: p.syntax.fn },
      },
      {
        scope: ['meta.decorator', 'punctuation.decorator', 'entity.name.function.decorator'],
        settings: { foreground: p.syntax.fn, fontStyle: 'italic' },
      },
      {
        scope: ['entity.name.class', 'entity.name.type.class', 'support.class', 'entity.name.type', 'entity.name.type.interface', 'entity.name.type.enum', 'entity.name.type.alias', 'support.type', 'support.type.primitive', 'entity.name.namespace', 'support.class.component'],
        settings: { foreground: p.syntax.type },
      },
      {
        scope: ['entity.name.tag', 'meta.tag.sgml', 'entity.name.tag.css'],
        settings: { foreground: p.syntax.tag },
      },
      {
        scope: ['entity.other.attribute-name', 'meta.tag entity.other.attribute-name'],
        settings: { foreground: p.syntax.attribute },
      },
      {
        scope: ['entity.other.attribute-name.class.css', 'entity.other.attribute-name.id.css', 'entity.other.attribute-name.pseudo-class.css'],
        settings: { foreground: p.syntax.cssClass },
      },
      {
        scope: ['support.constant.property-value', 'support.constant.color', 'support.constant.font-name'],
        settings: { foreground: p.syntax.constant },
      },
      {
        scope: ['string.regexp', 'constant.regexp', 'keyword.operator.or.regexp', 'punctuation.definition.group.regexp'],
        settings: { foreground: p.syntax.regexp },
      },
      {
        scope: ['punctuation', 'punctuation.separator', 'punctuation.terminator', 'punctuation.definition.tag', 'constant.language.import-export-all'],
        settings: { foreground: p.syntax.punctuation },
      },
      {
        scope: 'invalid',
        settings: { foreground: p.error },
      },
      {
        scope: 'invalid.deprecated',
        settings: { foreground: p.fgMuted, fontStyle: 'strikethrough' },
      },
    ],
  };
}
