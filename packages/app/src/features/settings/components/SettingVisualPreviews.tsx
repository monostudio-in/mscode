// src/features/settings/components/SettingVisualPreviews.tsx
// Theme-aware dynamic inline SVGs and live interactive widgets for MS Code settings.

import React, { useEffect, useMemo, useRef } from 'react';
import {
  createMonoEditor,
  type IMonoEditor,
  monoThemeService,
  registerBuiltinThemes,
} from '@mono/editor';
import { themeService } from '@/core/theme/service/themeService';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { ImageSelect, type ImageSelectOption } from '@/ui/components/ImageSelect/ImageSelect';
import { Button } from '@/ui/components/Button/Button';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import type { ThemeDefinition } from '@/core/theme/types';

import { getSettingOptionSvg } from './settingOptionSvgs';

const SVG_BG = 'var(--ms-bg-main, #1e1e1e)';
const SVG_SIDE = 'var(--ms-bg-side, #252526)';
const SVG_TEXT = 'var(--ms-text-main, #d4d4d4)';
const SVG_FADED = 'var(--ms-text-faded, #858585)';
const SVG_ACCENT = 'var(--ms-accent, #007acc)';

// ─── Live Line Height SVG Preview ───────────────────────────────────────────

export const LineHeightLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const fontSize = Number(useSettingsStore((s) => s.settings['editor.fontSize']) ?? 13) || 13;
  const rawLh = Number(value);

  const effectivePx = useMemo(() => {
    if (!Number.isFinite(rawLh) || rawLh <= 0) return Math.round(fontSize * 1.5);
    if (rawLh < 8) return Math.max(10, Math.round(fontSize * rawLh));
    return Math.max(10, Math.round(rawLh));
  }, [rawLh, fontSize]);

  const visualStep = Math.max(12, Math.min(44, effectivePx * 1.15));
  const totalHeight = Math.max(84, Math.round(visualStep * 3 + 22));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>Effective line height</span>
        <strong>{rawLh <= 0 || !Number.isFinite(rawLh) ? `Auto (${effectivePx}px)` : `${effectivePx}px`}</strong>
      </div>
      <svg
        viewBox={`0 0 280 ${totalHeight}`}
        style={{ width: '100%', maxWidth: '320px', height: `${Math.min(120, totalHeight)}px`, display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height={totalHeight} rx="4" fill={SVG_BG} />
        <rect width="28" height={totalHeight} rx="4" fill={SVG_SIDE} />
        {[0, 1, 2].map((i) => {
          const y = 12 + i * visualStep;
          return (
            <g key={i}>
              {i === 1 && (
                <rect
                  x="28"
                  y={y - 2}
                  width="252"
                  height={Math.max(11, visualStep - 2)}
                  fill={SVG_ACCENT}
                  opacity="0.14"
                />
              )}
              <text x="14" y={y + 10} textAnchor="middle" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">
                {i + 1}
              </text>
              <rect
                x="38"
                y={y + 2}
                width={i === 0 ? 136 : i === 1 ? 182 : 112}
                height="8"
                rx="2"
                fill={i === 1 ? SVG_ACCENT : SVG_TEXT}
                opacity={i === 1 ? 0.9 : 0.78}
              />
            </g>
          );
        })}
        {/* Spacing bracket on right */}
        <line x1="262" y1="14" x2="262" y2={14 + visualStep} stroke={SVG_ACCENT} strokeWidth="1.2" />
        <line x1="258" y1="14" x2="266" y2="14" stroke={SVG_ACCENT} strokeWidth="1.2" />
        <line x1="258" y1={14 + visualStep} x2="266" y2={14 + visualStep} stroke={SVG_ACCENT} strokeWidth="1.2" />
      </svg>
    </div>
  );
};

// ─── Live Tab Size SVG Preview ──────────────────────────────────────────────

export const TabSizeLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const tabSize = Math.max(1, Math.min(16, Math.round(Number(value) || 4)));
  const indentPx = Math.min(112, tabSize * 8);

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>Indent width</span>
        <strong>{tabSize} space{tabSize === 1 ? '' : 's'}</strong>
      </div>
      <svg
        viewBox="0 0 280 86"
        style={{ width: '100%', maxWidth: '320px', height: '86px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height="86" rx="4" fill={SVG_BG} />
        <text x="12" y="22" fill={SVG_ACCENT} fontSize="10.5" fontFamily="monospace">
          function calc() {'{'}
        </text>
        {/* Highlighted indent band */}
        <rect x="12" y="29" width={indentPx} height="34" fill={SVG_ACCENT} opacity="0.16" />
        <line x1={12 + indentPx} y1="29" x2={12 + indentPx} y2="63" stroke={SVG_ACCENT} strokeWidth="1.3" />
        {Array.from({ length: Math.min(tabSize, 12) }).map((_, idx) => (
          <circle key={idx} cx={16 + idx * 8} cy="39" r="1.5" fill={SVG_FADED} opacity="0.85" />
        ))}
        <rect x={16 + indentPx} y="35" width="96" height="7" rx="2" fill={SVG_TEXT} opacity="0.88" />
        <rect x={16 + Math.min(160, indentPx * 1.6)} y="50" width="76" height="7" rx="2" fill={SVG_TEXT} opacity="0.65" />
        <text x="12" y="76" fill={SVG_ACCENT} fontSize="10.5" fontFamily="monospace">
          {'}'}
        </text>
      </svg>
    </div>
  );
};

// ─── Live Terminal Font Size Preview ────────────────────────────────────────

export const TerminalFontSizePreview: React.FC<{ fontSize: unknown }> = ({ fontSize }) => {
  const termFontFamily = useSettingsStore((s) => s.settings['terminal.integrated.fontFamily']);
  const editorFontFamily = useSettingsStore((s) => s.settings['editor.fontFamily']);
  const resolvedSize = Math.max(6, Math.min(48, Number(fontSize) || 13));
  const fontStack =
    (typeof termFontFamily === 'string' && termFontFamily.trim()) ||
    (typeof editorFontFamily === 'string' && editorFontFamily.trim()) ||
    "'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

  return (
    <div className="ms-terminal-preview-box">
      <div className="ms-terminal-preview-header">
        <span>Terminal Preview</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{resolvedSize}px</span>
      </div>
      <div
        className="ms-terminal-preview-body"
        style={{
          fontFamily: fontStack,
          fontSize: `${resolvedSize}px`,
          lineHeight: 1.4,
        }}
      >
        <div>
          <span className="ms-term-prompt">~/project $</span>{' '}
          <span className="ms-term-cmd">ls -a &amp;&amp; apk update</span>
        </div>
        <div className="ms-term-muted">.  ..  .git  package.json  src/</div>
        <div className="ms-term-muted">fetch https://dl-cdn.alpinelinux.org/alpine/main</div>
        <div className="ms-term-ok">OK: 24 distinct packages available</div>
        <div>
          <span className="ms-term-prompt">~/project $</span>{' '}
          <span className="ms-term-cursor" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};

// ─── Live Editor Typography Preview (Font Size / Family) ───────────────────

export const EditorFontSizeLivePreview: React.FC<{ fontSize?: unknown; fontFamily?: unknown }> = ({
  fontSize,
  fontFamily,
}) => {
  const storeFontSize = useSettingsStore((s) => s.settings['editor.fontSize']);
  const storeFontFamily = useSettingsStore((s) => s.settings['editor.fontFamily']);
  const storeFontWeight = useSettingsStore((s) => s.settings['editor.fontWeight']);
  const storeLigatures = useSettingsStore((s) => s.settings['editor.fontLigatures']);

  const resolvedSize = Math.max(8, Math.min(36, Number(fontSize ?? storeFontSize) || 13));
  const resolvedFamily =
    (typeof (fontFamily ?? storeFontFamily) === 'string' && String(fontFamily ?? storeFontFamily).trim()) ||
    "'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  const resolvedWeight = String(storeFontWeight || '500');

  return (
    <div className="ms-terminal-preview-box">
      <div className="ms-terminal-preview-header">
        <span>Live Code Typography</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{resolvedSize}px · {resolvedWeight}</span>
      </div>
      <div
        className="ms-terminal-preview-body"
        style={{
          fontFamily: resolvedFamily,
          fontSize: `${resolvedSize}px`,
          fontWeight: resolvedWeight as any,
          fontVariantLigatures: storeLigatures !== false ? 'normal' : 'none',
          lineHeight: 1.45,
          overflowX: 'auto',
          whiteSpace: 'pre',
        }}
      >
        <div>
          <span style={{ color: '#c586c0' }}>const</span>{' '}
          <span style={{ color: '#9cdcfe' }}>greet</span>{' '}
          <span style={{ color: 'var(--ms-accent)' }}>=</span>{' '}
          <span style={{ color: '#dcdcaa' }}>(name)</span>{' '}
          <span style={{ color: '#569cd6' }}>{'=>'}</span>{' '}
          <span style={{ color: '#ce9178' }}>{"`Hello ${name}!`"}</span>;
        </div>
        <div>
          <span style={{ color: '#c586c0' }}>if</span> (count{' '}
          <span style={{ color: '#569cd6' }}>{'!=='}</span>{' '}
          <span style={{ color: '#b5cea8' }}>0</span>) console.
          <span style={{ color: '#dcdcaa' }}>log</span>(
          <span style={{ color: '#dcdcaa' }}>greet</span>(
          <span style={{ color: '#ce9178' }}>"MS Code"</span>));
        </div>
      </div>
    </div>
  );
};

// ─── Live Cursor Width Preview ──────────────────────────────────────────────

export const CursorWidthLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const width = Math.max(1, Math.min(10, Math.round(Number(value) || 2)));
  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>Caret width</span>
        <strong>{width}px</strong>
      </div>
      <svg
        viewBox="0 0 240 44"
        style={{ width: '100%', maxWidth: '280px', height: '44px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="240" height="44" rx="4" fill={SVG_BG} />
        <text x="16" y="28" fill={SVG_TEXT} fontSize="15" fontFamily="monospace">const val</text>
        <rect x="102" y="10" width={width} height="24" rx="0.5" fill={SVG_ACCENT} />
        <text x={106 + width} y="28" fill={SVG_FADED} fontSize="15" fontFamily="monospace">= 42;</text>
      </svg>
    </div>
  );
};

// ─── Top Bar Actions Visual Preset Strip + JSON Modal Trigger ───────────────

const TOPBAR_ACTION_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  actions: unknown[];
}> = [
  {
    id: 'full',
    label: 'Standard',
    description: 'Save, Rename, Terminal, Word Wrap, Sticky Scroll, Settings.',
    actions: [
      { id: 'title.actions.save_file', label: 'Save', icon: 'save', command: 'workbench.action.files.save', order: 9, when: "activeTabType == 'code'" },
      { id: 'title.actions.rename_file', label: 'Rename', icon: 'edit', command: 'workbench.action.renameActiveFile', order: 10, when: "activeTabType == 'code'" },
      { id: 'title.actions.open_terminal', label: 'Terminal', icon: 'terminal', command: 'termis.open.terminal', order: 11 },
      { id: 'title.actions.word_wrap', label: 'Word Wrap', icon: 'word-wrap', setting: 'editor.wordWrap', order: 12 },
      { id: 'title.actions.sticky_scroll', label: 'Sticky Scroll', icon: 'pin', setting: 'editor.stickyScroll.enabled', order: 13 },
      { id: 'title.actions.settings', label: 'Settings', icon: 'settings', command: 'workbench.action.openSettings', order: 14 },
      { id: 'sep1', type: 'separator', order: 30 },
    ],
  },
  {
    id: 'minimal',
    label: 'Minimal',
    description: 'Compact Save File and Terminal buttons only.',
    actions: [
      { id: 'title.actions.save_file', label: 'Save', icon: 'save', command: 'workbench.action.files.save', order: 9, when: "activeTabType == 'code'" },
      { id: 'title.actions.open_terminal', label: 'Terminal', icon: 'terminal', command: 'termis.open.terminal', order: 11 },
    ],
  },
  {
    id: 'save-only',
    label: 'Save Only',
    description: 'Single Save icon in the Top Bar.',
    actions: [
      { id: 'title.actions.save_file', label: 'Save', icon: 'save', command: 'workbench.action.files.save', order: 9, when: "activeTabType == 'code'" },
    ],
  },
  {
    id: 'none',
    label: 'Empty',
    description: 'Hide all quick actions from the Top Bar.',
    actions: [],
  },
];

export const TopBarActionsVisualControl: React.FC<{
  value: unknown;
  onChange: (val: unknown) => void;
  onOpenModal: () => void;
}> = ({ value, onChange, onOpenModal }) => {
  const activePresetId = useMemo(() => {
    const arr = Array.isArray(value) ? value : [];
    const serialized = JSON.stringify(arr);
    const exact = TOPBAR_ACTION_PRESETS.find((p) => JSON.stringify(p.actions) === serialized);
    if (exact) return exact.id;
    if (arr.length === 0) return 'none';
    if (arr.length === 1) return 'save-only';
    if (arr.length <= 2) return 'minimal';
    return 'full';
  }, [value]);

  const options: ImageSelectOption[] = useMemo(
    () =>
      TOPBAR_ACTION_PRESETS.map((p) => ({
        value: p.id,
        label: p.label,
        description: p.description,
      })),
    [],
  );

  return (
    <div style={{ marginTop: '8px', width: '100%' }}>
      <ImageSelect
        options={options}
        value={activePresetId}
        ariaLabel="Top Bar Quick Actions"
        onChange={(picked) => {
          const found = TOPBAR_ACTION_PRESETS.find((p) => p.id === String(picked));
          if (found) onChange(found.actions);
        }}
        renderOptionVisual={(opt) => getSettingOptionSvg('workbench.topBar.actions', opt.value)}
      />
      <div style={{ marginTop: '6px' }}>
        <Button variant="type2" onClick={onOpenModal} icon={<Icon name="edit" size={14} />}>
          Edit JSON Array
        </Button>
      </div>
    </div>
  );
};

// ─── Workbench Theme Swatches + Real Live Mini @mono/editor ─────────────────

const THEME_PREVIEW_SNIPPET = `// Live Workbench & Syntax Theme Preview
interface ThemePalette {
  name: string;
  accent: string;
}

export function formatScore(items: number[]): string {
  const total = items.reduce((sum, n) => sum + n, 0);
  const ready = total > 0;
  return ready ? \`Score: \${total}\` : "Empty";
}`;

function extractThemeSwatchColors(def: ThemeDefinition): string[] {
  const bgMain = def.uiColors['ms-bg-main'] || '#1e1e1e';
  const bgSide = def.uiColors['ms-bg-side'] || bgMain;
  const accent = def.uiColors['ms-accent'] || '#007acc';
  const fg = def.uiColors['ms-text-main'] || '#d4d4d4';

  const pickToken = (scopeMatch: string): string | undefined => {
    for (const t of def.tokenColors) {
      const scopes = Array.isArray(t.scope) ? t.scope : [t.scope];
      if (scopes.some((s) => s.includes(scopeMatch)) && t.settings?.foreground) {
        return t.settings.foreground;
      }
    }
    return undefined;
  };

  const keyword = pickToken('keyword') || accent;
  const str = pickToken('string') || fg;
  const fn = pickToken('entity.name.function') || pickToken('support.function') || accent;

  return [bgMain, bgSide, accent, keyword, str, fn];
}

export const ThemeWorkbenchPreviewControl: React.FC<{
  value: unknown;
  onChange: (themeId: string) => void;
}> = ({ value, onChange }) => {
  const activeStoreThemeId = useThemeStore((s) => s.activeThemeId);
  const currentThemeId = String(value || activeStoreThemeId || themeService.getActiveThemeId());
  const themes = themeService.getAllThemes();

  const editorHostRef = useRef<HTMLDivElement>(null);
  const miniEditorRef = useRef<IMonoEditor | null>(null);

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    registerBuiltinThemes();
    const themePartial = monoThemeService.toPartialEditorTheme();

    const editor = createMonoEditor(host, {
      value: THEME_PREVIEW_SNIPPET,
      language: 'typescript',
      readOnly: true,
      fontSize: 12,
      lineNumbers: 'on',
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      minimap: { enabled: false },
      folding: false,
      stickyScroll: { enabled: false },
      theme: themePartial,
    });

    miniEditorRef.current = editor;

    const ro = new ResizeObserver(() => {
      editor.layout();
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      miniEditorRef.current = null;
      editor.dispose();
    };
  }, []);

  useEffect(() => {
    const editor = miniEditorRef.current;
    if (!editor) return;
    registerBuiltinThemes();
    try {
      const themePartial = monoThemeService.toPartialEditorTheme();
      editor.setTheme(themePartial);
      editor.layout();
    } catch {
      // ignore during rapid switches
    }
  }, [currentThemeId, activeStoreThemeId]);

  const handleSelectTheme = (id: string) => {
    themeService.applyTheme(id, true);
    onChange(id);
  };

  return (
    <div className="ms-theme-picker-wrap">
      <div
        className="ms-theme-swatch-strip"
        role="radiogroup"
        aria-label="Color Theme"
      >
        {themes.map(({ definition }) => {
          const isSelected = definition.id === currentThemeId;
          const swatches = extractThemeSwatchColors(definition);
          return (
            <button
              key={definition.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`ms-theme-swatch-card${isSelected ? ' ms-theme-swatch-card--selected' : ''}`}
              onClick={() => handleSelectTheme(definition.id)}
              title={definition.name}
            >
              <div className="ms-theme-swatch-bar" style={{ background: swatches[0] }}>
                <span className="ms-theme-swatch-side" style={{ background: swatches[1] }} />
                <div className="ms-theme-swatch-dots">
                  {swatches.slice(2).map((hex, i) => (
                    <span key={i} className="ms-theme-swatch-dot" style={{ backgroundColor: hex }} />
                  ))}
                </div>
                {isSelected && (
                  <span className="ms-theme-swatch-check" aria-hidden="true">
                    <Icon name="check" size={11} color="#ffffff" />
                  </span>
                )}
              </div>
              <span className="ms-theme-swatch-name">{definition.name}</span>
            </button>
          );
        })}
      </div>

      <div className="ms-theme-live-editor-frame">
        <div ref={editorHostRef} className="ms-theme-live-editor-host" />
      </div>
    </div>
  );
};
