// src/features/settings/components/SettingVisualPreviews.tsx
// Theme-aware dynamic inline SVGs and live interactive widgets for MS Code settings.

import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  createMonoEditor,
  type IMonoEditor,
  monoThemeService,
  registerBuiltinThemes,
} from '@monostudio/editor';
import { themeService } from '@/core/theme/service/themeService';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { ImageSelect, type ImageSelectOption } from '@/ui/components/ImageSelect/ImageSelect';
import { Button } from '@/ui/components/Button/Button';
import { resolveContextMenuMetrics } from '@/core/theme/editorCssVars';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import type { ThemeDefinition } from '@/core/theme/types';

import { getSettingOptionSvg } from './settingOptionSvgs';
import {
  BUILTIN_FONTS,
  ensureAllBuiltinFontsLoaded,
  ensureBuiltinFontLoaded,
} from '@/core/theme/builtinFonts';
import { t, tn, useLocale } from '@/core/l10n';

const SVG_BG = 'var(--ms-bg-main, #1e1e1e)';
const SVG_SIDE = 'var(--ms-bg-side, #252526)';
const SVG_TEXT = 'var(--ms-text-main, #d4d4d4)';
const SVG_FADED = 'var(--ms-text-faded, #858585)';
const SVG_ACCENT = 'var(--ms-accent, #007acc)';

// ─── Live Line Height SVG Preview ───────────────────────────────────────────

export const LineHeightLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const fontSize = Number(useSettingsStore((s) => s.settings['editor.fontSize']) ?? 10) || 10;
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
        <span>{t('Effective line height')}</span>
        <strong>{rawLh <= 0 || !Number.isFinite(rawLh) ? t('Auto ({0}px)', effectivePx) : `${effectivePx}px`}</strong>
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
  const tabSize = Math.max(1, Math.min(16, Math.round(Number(value) || 2)));
  const indentPx = Math.min(112, tabSize * 8);

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Indent width')}</span>
        <strong>{tn('{0} space', '{0} spaces', tabSize)}</strong>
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
        <span>{t('Terminal Preview')}</span>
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

  const resolvedSize = Math.max(8, Math.min(36, Number(fontSize ?? storeFontSize) || 10));
  const resolvedFamily =
    (typeof (fontFamily ?? storeFontFamily) === 'string' && String(fontFamily ?? storeFontFamily).trim()) ||
    "'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  const resolvedWeight = String(storeFontWeight || '500');

  return (
    <div className="ms-terminal-preview-box">
      <div className="ms-terminal-preview-header">
        <span>{t('Live Code Typography')}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{resolvedSize}px · {resolvedWeight}</span>
      </div>
      <div
        className="ms-terminal-preview-body"
        style={{
          fontFamily: resolvedFamily,
          fontSize: `${resolvedSize}px`,
          fontWeight: resolvedWeight,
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
        <span>{t('Caret width')}</span>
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

// ─── Live Vertical Scrollbar Min Lines Preview ──────────────────────────────

export const VerticalScrollbarMinLinesLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const minLines = Math.max(0, Math.round(Number(value) || 0));
  const sampleSmallLines = 24;
  const hidesSmall = minLines > 0 && sampleSmallLines < minLines;

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Vertical scrollbar threshold')}</span>
        <strong>{minLines <= 0 ? t('Always allowed (0)') : t('Hidden under {0} lines', minLines)}</strong>
      </div>
      <svg
        viewBox="0 0 280 86"
        style={{ width: '100%', maxWidth: '320px', height: '86px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Left: 24-line file */}
        <rect x="2" y="4" width="130" height="78" rx="4" fill={SVG_BG} stroke={SVG_ACCENT} strokeOpacity="0.35" />
        <text x="10" y="18" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">24 lines</text>
        {[28, 39, 50, 61].map((y, idx) => (
          <rect key={y} x="10" y={y} width={78 - idx * 8} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
        ))}
        {!hidesSmall && (
          <rect x="120" y="10" width="7" height="36" rx="3" fill={SVG_ACCENT} opacity="0.85" />
        )}
        <text x="66" y="75" textAnchor="middle" fill={hidesSmall ? SVG_FADED : SVG_ACCENT} fontSize="8" fontFamily="monospace">
          {hidesSmall ? 'scrollbar hidden' : 'scrollbar visible'}
        </text>

        {/* Right: 120-line file */}
        <rect x="148" y="4" width="130" height="78" rx="4" fill={SVG_BG} stroke={SVG_ACCENT} strokeOpacity="0.35" />
        <text x="156" y="18" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
          {Math.max(120, minLines + 15)} lines
        </text>
        {[26, 35, 44, 53, 62].map((y, idx) => (
          <rect key={y} x="156" y={y} width={86 - (idx % 3) * 12} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.7" />
        ))}
        <rect x="266" y="10" width="7" height="28" rx="3" fill={SVG_ACCENT} opacity="0.9" />
        <text x="210" y="75" textAnchor="middle" fill={SVG_ACCENT} fontSize="8" fontFamily="monospace">
          scrollbar visible
        </text>
      </svg>
    </div>
  );
};

// ─── Live Scrollbar Size Preview ────────────────────────────────────────────

export const ScrollbarSizeLivePreview: React.FC<{ value: unknown; orientation: 'vertical' | 'horizontal' }> = ({
  value,
  orientation,
}) => {
  const px = Math.max(2, Math.min(60, Math.round(Number(value) || 20)));
  const clampedDraw = Math.max(3, Math.min(28, px));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{orientation === 'vertical' ? t('Vertical track thickness') : t('Horizontal track thickness')}</span>
        <strong>{px}px</strong>
      </div>
      <svg
        viewBox="0 0 240 62"
        style={{ width: '100%', maxWidth: '280px', height: '62px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="240" height="62" rx="4" fill={SVG_BG} />
        <rect x="12" y="14" width="110" height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
        <rect x="12" y="27" width="146" height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
        <rect x="12" y="40" width="84" height="6" rx="2" fill={SVG_TEXT} opacity="0.5" />
        {orientation === 'vertical' ? (
          <>
            <rect x={234 - clampedDraw} y="4" width={clampedDraw} height="54" rx="2" fill={SVG_SIDE} />
            <rect
              x={234 - clampedDraw}
              y="10"
              width={clampedDraw}
              height="24"
              rx={Math.min(6, clampedDraw / 2)}
              fill={SVG_ACCENT}
              opacity="0.9"
            />
          </>
        ) : (
          <>
            <rect x="4" y={58 - clampedDraw} width="232" height={clampedDraw} rx="2" fill={SVG_SIDE} />
            <rect
              x="28"
              y={58 - clampedDraw}
              width="96"
              height={clampedDraw}
              rx={Math.min(6, clampedDraw / 2)}
              fill={SVG_ACCENT}
              opacity="0.9"
            />
          </>
        )}
      </svg>
    </div>
  );
};

// ─── Live Cursor Surrounding Lines (Scrolloff) Preview ─────────────────────

export const CursorSurroundingLinesLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const lines = Math.max(0, Math.min(20, Math.round(Number(value) || 0)));
  const bandH = lines === 0 ? 0 : Math.min(22, 4 + lines * 2);

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Scrolloff buffer')}</span>
        <strong>{lines === 0 ? t('Disabled (0 lines)') : tn('{0} line padding', '{0} lines padding', lines)}</strong>
      </div>
      <svg
        viewBox="0 0 240 76"
        style={{ width: '100%', maxWidth: '280px', height: '76px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="240" height="76" rx="4" fill={SVG_BG} />
        {bandH > 0 && (
          <>
            <rect x="4" y="4" width="232" height={bandH} rx="2" fill={SVG_ACCENT} opacity="0.18" />
            <rect x="4" y={72 - bandH} width="232" height={bandH} rx="2" fill={SVG_ACCENT} opacity="0.18" />
          </>
        )}
        <rect x="12" y="31" width="216" height="14" rx="2" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeOpacity="0.6" />
        <rect x="18" y="34" width="2.2" height="8" fill={SVG_ACCENT} />
        <rect x="24" y="35.5" width="112" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.88" />
      </svg>
    </div>
  );
};

// ─── Live Word Wrap Column Guide Preview ────────────────────────────────────

export const WordWrapColumnLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const cols = Math.max(20, Math.min(200, Math.round(Number(value) || 80)));
  const guideX = Math.round(84 + ((cols - 20) / 180) * 144);

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Wrap column boundary')}</span>
        <strong>{t('Col {0}', cols)}</strong>
      </div>
      <svg
        viewBox="0 0 240 60"
        style={{ width: '100%', maxWidth: '280px', height: '60px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="240" height="60" rx="4" fill={SVG_BG} />
        <line x1={guideX} y1="6" x2={guideX} y2="54" stroke={SVG_ACCENT} strokeWidth="1.2" strokeDasharray="3 2.5" />
        <rect x="10" y="13" width={Math.max(40, guideX - 14)} height="6" rx="2" fill={SVG_TEXT} opacity="0.82" />
        <rect x="10" y="25" width={Math.min(72, Math.max(32, guideX - 24))} height="6" rx="2" fill={SVG_ACCENT} opacity="0.85" />
        <rect x="10" y="38" width={Math.max(36, guideX - 36)} height="6" rx="2" fill={SVG_TEXT} opacity="0.6" />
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
  const localeKey = useLocale();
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

  const options: ImageSelectOption[] = useMemo(() => {
    void localeKey;
    return TOPBAR_ACTION_PRESETS.map((p) => ({
      value: p.id,
      label: t(p.label),
      description: t(p.description),
    }));
  }, [localeKey]);

  return (
    <div style={{ marginTop: '8px', width: '100%' }}>
      <ImageSelect
        options={options}
        value={activePresetId}
        ariaLabel={t('Top Bar Quick Actions')}
        onChange={(picked) => {
          const found = TOPBAR_ACTION_PRESETS.find((p) => p.id === String(picked));
          if (found) onChange(found.actions);
        }}
        renderOptionVisual={(opt) => getSettingOptionSvg('workbench.topBar.actions', opt.value)}
      />
      <div style={{ marginTop: '6px' }}>
        <Button variant="type2" onClick={onOpenModal} icon={<Icon name="edit" size={14} />}>
          {t('Edit JSON Array')}
        </Button>
      </div>
    </div>
  );
};

// ─── Workbench Theme Swatches + Real Live Mini @monostudio/editor ─────────────────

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
  const ui = def?.uiColors ?? ({} as ThemeDefinition['uiColors']);
  const bgMain = ui['ms-bg-main'] || '#1e1e1e';
  const bgSide = ui['ms-bg-side'] || bgMain;
  const accent = ui['ms-accent'] || '#007acc';
  const fg = ui['ms-text-main'] || '#d4d4d4';
  const tokenColors = Array.isArray(def?.tokenColors) ? def.tokenColors : [];

  const pickToken = (scopeMatch: string): string | undefined => {
    for (const t of tokenColors) {
      if (!t || !t.scope) continue;
      const scopes = Array.isArray(t.scope) ? t.scope : [t.scope];
      if (scopes.some((s) => typeof s === 'string' && s.includes(scopeMatch)) && t.settings?.foreground) {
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

    let disposed = false;
    let editor: IMonoEditor | null = null;
    let ro: ResizeObserver | null = null;

    try {
      registerBuiltinThemes();
      const themePartial = monoThemeService.toPartialEditorTheme();

      editor = createMonoEditor(host, {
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

      if (disposed) {
        editor.dispose();
        return;
      }

      miniEditorRef.current = editor;

      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          if (disposed || !editor || !host.isConnected) return;
          if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
          try {
            editor.layout();
          } catch {
            // ignore layout calls during teardown
          }
        });
        ro.observe(host);
      }
    } catch (e) {
      console.warn('[ThemeWorkbenchPreviewControl] mini editor init failed:', e);
    }

    return () => {
      disposed = true;
      try {
        ro?.disconnect();
      } catch {
        // ignore
      }
      miniEditorRef.current = null;
      try {
        editor?.dispose();
      } catch {
        // ignore dispose errors on rapid unmount
      }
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
        aria-label={t('Color Theme')}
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

// ─── Live Line Numbers Min Chars Preview ────────────────────────────────────

export const LineNumbersMinCharsLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const minChars = Math.max(1, Math.min(10, Math.round(Number(value) || 3)));
  const gutterW = Math.max(22, 10 + minChars * 7);

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Gutter minimum columns')}</span>
        <strong>{t('{0} ({1}px)', tn('{0} char', '{0} chars', minChars), gutterW)}</strong>
      </div>
      <svg
        viewBox="0 0 260 66"
        style={{ width: '100%', maxWidth: '300px', height: '66px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="260" height="66" rx="4" fill={SVG_BG} />
        <rect x="0" y="0" width={gutterW} height="66" rx="4" fill={SVG_SIDE} />
        <line x1={gutterW} y1="2" x2={gutterW} y2="64" stroke={SVG_ACCENT} strokeOpacity="0.65" strokeWidth="1.2" />
        {[1, 2, 3].map((ln, idx) => (
          <g key={ln}>
            <text
              x={gutterW - 6}
              y={19 + idx * 17}
              textAnchor="end"
              fill={idx === 1 ? SVG_ACCENT : SVG_FADED}
              fontSize="10"
              fontFamily="monospace"
            >
              {ln}
            </text>
            <rect
              x={gutterW + 10}
              y={11 + idx * 17}
              width={idx === 1 ? 132 : 96 - idx * 12}
              height="6"
              rx="2"
              fill={idx === 1 ? SVG_ACCENT : SVG_TEXT}
              opacity={idx === 1 ? 0.85 : 0.65}
            />
          </g>
        ))}
      </svg>
    </div>
  );
};

// ─── Live Rulers Preview ────────────────────────────────────────────────────

export const RulersLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const cols = useMemo(() => {
    const raw = Array.isArray(value)
      ? value.map((v) => Number(v))
      : String(value ?? '')
          .split(/[\s,;]+/)
          .filter(Boolean)
          .map((s) => Number(s));
    return raw
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= 300)
      .map((n) => Math.round(n))
      .slice(0, 6);
  }, [value]);

  const maxCol = Math.max(120, ...(cols.length ? cols : [80]));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Vertical column rulers')}</span>
        <strong>{cols.length > 0 ? cols.map((c) => t('Col {0}', c)).join(', ') : t('None (Empty)')}</strong>
      </div>
      <svg
        viewBox="0 0 280 74"
        style={{ width: '100%', maxWidth: '320px', height: '74px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height="74" rx="4" fill={SVG_BG} />
        <rect x="0" y="0" width="22" height="74" rx="4" fill={SVG_SIDE} />
        {[18, 32, 46, 60].map((y, idx) => (
          <rect
            key={y}
            x="30"
            y={y}
            width={108 + (idx % 2) * 56}
            height="5.5"
            rx="1.5"
            fill={SVG_TEXT}
            opacity="0.58"
          />
        ))}
        {cols.map((col, idx) => {
          const x = Math.round(34 + (col / maxCol) * 230);
          return (
            <g key={`${col}-${idx}`}>
              <line
                x1={x}
                y1="14"
                x2={x}
                y2="68"
                stroke={SVG_ACCENT}
                strokeWidth="1.2"
                strokeDasharray={idx === 0 ? '3 2' : '2 2'}
                opacity={idx === 0 ? 0.95 : 0.72}
              />
              <text x={x} y="11" textAnchor="middle" fill={SVG_ACCENT} fontSize="7.5" fontFamily="monospace">
                {col}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// ─── Live Minimap Width Preview ─────────────────────────────────────────────

export const MinimapWidthLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const side = useSettingsStore((s) => s.settings['editor.minimap.side']) === 'left' ? 'left' : 'right';
  const renderChars = useSettingsStore((s) => s.settings['editor.minimap.renderCharacters']) !== false;
  const px = Math.max(40, Math.min(300, Math.round(Number(value) || 84)));
  const drawW = Math.max(14, Math.min(72, Math.round((px / 300) * 72)));
  const mapX = side === 'left' ? 4 : 256 - drawW;
  const codeX = side === 'left' ? drawW + 14 : 12;

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Minimap width ({0})', side)}</span>
        <strong>{px}px</strong>
      </div>
      <svg
        viewBox="0 0 260 72"
        style={{ width: '100%', maxWidth: '300px', height: '72px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="260" height="72" rx="4" fill={SVG_BG} />
        <rect x={mapX} y="4" width={drawW} height="64" rx="3" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.1" />
        <rect x={mapX + 2} y="14" width={Math.max(8, drawW - 4)} height="20" rx="2" fill={SVG_ACCENT} opacity="0.26" />
        {[12, 20, 28, 36, 44, 52].map((y, idx) => (
          <rect
            key={y}
            x={mapX + 4}
            y={y}
            width={Math.max(4, Math.min(drawW - 8, (idx % 2 === 0 ? 0.72 : 0.48) * drawW))}
            height={renderChars ? 1.8 : 3.2}
            rx="0.8"
            fill={SVG_TEXT}
            opacity="0.7"
          />
        ))}
        {[14, 27, 40, 53].map((y, idx) => (
          <rect
            key={y}
            x={codeX}
            y={y}
            width={Math.max(36, 148 - drawW - idx * 14)}
            height="5.5"
            rx="1.5"
            fill={SVG_TEXT}
            opacity="0.65"
          />
        ))}
      </svg>
    </div>
  );
};

// ─── Live Sticky Scroll Max Lines Preview ───────────────────────────────────

export const StickyScrollMaxLinesLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const maxLines = Math.max(1, Math.min(10, Math.round(Number(value) || 5)));
  const shown = Math.min(maxLines, 6);
  const labels = [
    'namespace core {',
    'export class EditorService {',
    '  async loadDocument(uri) {',
    '    if (hasValidModel) {',
    '      try {',
    '        return syncTokens();',
  ];

  const headerH = 13;
  const stickyBlockH = shown * headerH + 4;
  const totalH = stickyBlockH + 34;

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Max pinned scope headers')}</span>
        <strong>{tn('Up to {0} line', 'Up to {0} lines', maxLines)}</strong>
      </div>
      <svg
        viewBox={`0 0 280 ${totalH}`}
        style={{ width: '100%', maxWidth: '320px', height: `${Math.min(130, totalH)}px`, display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height={totalH} rx="4" fill={SVG_BG} />
        <rect x="0" y="0" width="280" height={stickyBlockH} rx="4" fill={SVG_SIDE} />
        {Array.from({ length: shown }).map((_, idx) => (
          <g key={idx}>
            <text
              x="12"
              y={11 + idx * headerH}
              fill={idx === shown - 1 ? SVG_ACCENT : SVG_TEXT}
              fontSize="8.5"
              fontFamily="monospace"
            >
              {labels[idx] || `  scope_${idx + 1} {`}
            </text>
          </g>
        ))}
        <line x1="0" y1={stickyBlockH} x2="280" y2={stickyBlockH} stroke={SVG_ACCENT} strokeOpacity="0.55" strokeWidth="1.2" />
        <rect x="26" y={stickyBlockH + 9} width="128" height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
        <rect x="26" y={stickyBlockH + 20} width="92" height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.35" />
      </svg>
    </div>
  );
};

// ─── Live Scrollbar Vertical Thumb Height Preview ───────────────────────────

export const ScrollbarThumbHeightLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const thumbPx = Math.max(0, Math.min(300, Math.round(Number(value) || 0)));
  const isAuto = thumbPx === 0;
  const drawH = isAuto ? 26 : Math.max(8, Math.min(54, Math.round((thumbPx / 300) * 54 + 6)));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Vertical thumb height')}</span>
        <strong>{isAuto ? t('Auto (proportional)') : t('{0}px fixed', thumbPx)}</strong>
      </div>
      <svg
        viewBox="0 0 240 66"
        style={{ width: '100%', maxWidth: '280px', height: '66px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="240" height="66" rx="4" fill={SVG_BG} />
        {[14, 27, 40, 52].map((y, idx) => (
          <rect key={y} x="12" y={y} width={140 - idx * 18} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.6" />
        ))}
        <rect x="224" y="4" width="10" height="58" rx="3" fill={SVG_SIDE} />
        <rect x="224" y="6" width="10" height={drawH} rx="4" fill={SVG_ACCENT} opacity="0.92" />
      </svg>
    </div>
  );
};

// ─── Live Error Lens Max Length Preview ─────────────────────────────────────

const SAMPLE_ERR_MSG = "Argument of type 'string | undefined' is not assignable to parameter of type 'string' cleanly.";

export const ErrorLensMaxLengthLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const maxLen = Math.max(20, Math.min(500, Math.round(Number(value) || 120)));
  const previewText =
    SAMPLE_ERR_MSG.length > maxLen
      ? `${SAMPLE_ERR_MSG.slice(0, Math.max(12, maxLen - 1))}…`
      : SAMPLE_ERR_MSG;

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Inline error lens truncation')}</span>
        <strong>{t('{0} chars max', maxLen)}</strong>
      </div>
      <div className="ms-live-code-strip">
        <span className="ms-live-code-src">
          <span style={{ color: '#dcdcaa' }}>render</span>(
          <span style={{ textDecoration: 'wavy underline #f14c4c', color: '#9cdcfe' }}>title</span>);
        </span>
        <span className="ms-live-error-lens">{previewText}</span>
      </div>
    </div>
  );
};

// ─── Live Inlay Hints Preview ───────────────────────────────────────────────

export const InlayHintsLivePreview: React.FC = () => {
  const enabled = useSettingsStore((s) => s.settings['editor.inlayHints.enabled']) !== 'off';
  const editorFontSize = Number(useSettingsStore((s) => s.settings['editor.fontSize']) ?? 10) || 10;
  const hintFontSetting = Number(useSettingsStore((s) => s.settings['editor.inlayHints.fontSize']) ?? 0);
  const hintPadding = Boolean(useSettingsStore((s) => s.settings['editor.inlayHints.padding']));
  const rawHintFontFamily = useSettingsStore((s) => s.settings['editor.inlayHints.fontFamily']);
  const fontFamily =
    (typeof rawHintFontFamily === 'string' && rawHintFontFamily.trim()) ||
    "'Fira Code', monospace";

  const chipFontSize =
    hintFontSetting > 0 ? Math.max(8, Math.min(26, hintFontSetting)) : Math.max(9, Math.round(editorFontSize * 0.85));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Inlay hint chips ({0})', enabled ? t('Visible') : t('Off'))}</span>
        <strong>
          {hintFontSetting > 0 ? `${chipFontSize}px` : t('Auto ({0}px)', chipFontSize)} · {hintPadding ? t('Padded') : t('Compact')}
        </strong>
      </div>
      <div
        className="ms-live-code-strip"
        style={{
          fontSize: `${Math.max(11, Math.min(18, editorFontSize))}px`,
          opacity: enabled ? 1 : 0.45,
        }}
      >
        <span style={{ color: '#dcdcaa' }}>fetchUser</span>(
        {enabled && (
          <span
            className="ms-live-inlay-chip"
            style={{
              fontSize: `${chipFontSize}px`,
              fontFamily,
              padding: hintPadding ? '1px 6px' : '0px 3px',
            }}
          >
            userId:
          </span>
        )}
        <span style={{ color: '#ce9178' }}>"ada"</span>,{' '}
        {enabled && (
          <span
            className="ms-live-inlay-chip"
            style={{
              fontSize: `${chipFontSize}px`,
              fontFamily,
              padding: hintPadding ? '1px 6px' : '0px 3px',
            }}
          >
            strict:
          </span>
        )}
        <span style={{ color: '#569cd6' }}>true</span>)
        {enabled && (
          <span
            className="ms-live-inlay-chip"
            style={{
              fontSize: `${chipFontSize}px`,
              fontFamily,
              padding: hintPadding ? '1px 6px' : '0px 3px',
            }}
          >
            : Promise&lt;User&gt;
          </span>
        )}
      </div>
    </div>
  );
};

// ─── Live Code Lens Preview ─────────────────────────────────────────────────

export const CodeLensLivePreview: React.FC = () => {
  const enabled = useSettingsStore((s) => s.settings['editor.codeLens']) !== false;
  const editorFontSize = Number(useSettingsStore((s) => s.settings['editor.fontSize']) ?? 10) || 10;
  const lensFontSetting = Number(useSettingsStore((s) => s.settings['editor.codeLensFontSize']) ?? 0);
  const lensFontSize =
    lensFontSetting > 0 ? Math.max(8, Math.min(26, lensFontSetting)) : Math.max(9, Math.round(editorFontSize * 0.85));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Code Lens annotation')}</span>
        <strong>{enabled ? `${lensFontSize}px` : t('Disabled')}</strong>
      </div>
      <div className="ms-live-code-strip" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '2px' }}>
        {enabled && (
          <span style={{ fontSize: `${lensFontSize}px`, color: SVG_FADED, fontFamily: 'sans-serif' }}>
            3 references &nbsp;|&nbsp; 1 implementation
          </span>
        )}
        <span style={{ fontSize: `${Math.max(11, Math.min(18, editorFontSize))}px` }}>
          <span style={{ color: '#c586c0' }}>export</span>{' '}
          <span style={{ color: '#569cd6' }}>function</span>{' '}
          <span style={{ color: '#dcdcaa' }}>compileModule</span>() {'{ ... }'}
        </span>
      </div>
    </div>
  );
};

// ─── Exact Interactive Live Suggest Widget Demo (@monostudio/editor Spec) ───────────

interface DemoSuggestItem {
  id: string;
  label: string;
  kind: 'method' | 'function' | 'property' | 'class' | 'variable' | 'snippet' | 'keyword';
  iconColor: string;
  detail: string;
  doc: string;
  ghostSuffix: string;
}

const DEMO_SUGGEST_ITEMS: DemoSuggestItem[] = [
  {
    id: 'querySelector',
    label: 'querySelector',
    kind: 'method',
    iconColor: '#b180d7',
    detail: '(method) Document.querySelector(selectors: string): Element | null',
    doc: 'Returns the first Element within the document that matches the specified selector, or null if none match.',
    ghostSuffix: "erySelector('.card')",
  },
  {
    id: 'querySelectorAll',
    label: 'querySelectorAll',
    kind: 'method',
    iconColor: '#b180d7',
    detail: '(method) Document.querySelectorAll(selectors: string): NodeListOf<Element>',
    doc: 'Returns a static NodeList representing the list of elements matching the specified group of selectors.',
    ghostSuffix: "erySelectorAll('.row')",
  },
  {
    id: 'qusaSnippet',
    label: 'qusa',
    kind: 'snippet',
    iconColor: '#cccccc',
    detail: 'Snippet · Query & loop elements',
    doc: "document.querySelectorAll('$1').forEach((el) => {\n  $0\n});",
    ghostSuffix: "sa -> querySelectorAll loop",
  },
  {
    id: 'queryState',
    label: 'queryState',
    kind: 'property',
    iconColor: '#75beff',
    detail: '(property) queryState: QueryState',
    doc: 'Reactive DOM query snapshot holding active matched elements and timings.',
    ghostSuffix: 'eryState',
  },
  {
    id: 'QueryEngine',
    label: 'QueryEngine',
    kind: 'class',
    iconColor: '#ee9d28',
    detail: 'class QueryEngine<T extends Element>',
    doc: 'Constructs compiled CSS selector matchers with zero-allocation subtree caching.',
    ghostSuffix: 'eryEngine',
  },
  {
    id: 'quickLookup',
    label: 'quickLookup',
    kind: 'function',
    iconColor: '#b180d7',
    detail: 'function quickLookup(key: string): HTMLElement | null',
    doc: 'Looks up an indexed DOM node by its cached lookup key.',
    ghostSuffix: "ickLookup('main')",
  },
  {
    id: 'queueSize',
    label: 'queueSize',
    kind: 'variable',
    iconColor: '#75beff',
    detail: 'const queueSize: number',
    doc: 'Pending number of deferred DOM updates waiting for the next animation frame.',
    ghostSuffix: 'eueSize',
  },
  {
    id: 'queryAsync',
    label: 'queryAsync',
    kind: 'keyword',
    iconColor: '#c586c0',
    detail: 'keyword',
    doc: '',
    ghostSuffix: 'eryAsync',
  },
];

const SuggestKindGlyph: React.FC<{ kind: DemoSuggestItem['kind']; color: string; size: number }> = ({
  kind,
  color,
  size,
}) => {
  switch (kind) {
    case 'method':
    case 'function':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.5L13.5 4.7V11.3L8 14.5L2.5 11.3V4.7L8 1.5Z" stroke={color} strokeWidth="1.4" />
          <circle cx="8" cy="8" r="2" fill={color} />
        </svg>
      );
    case 'class':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="5" height="5" stroke={color} strokeWidth="1.3" />
          <rect x="8.5" y="8.5" width="5" height="5" stroke={color} strokeWidth="1.3" />
          <path d="M7.5 5H11V8.5" stroke={color} strokeWidth="1.3" />
        </svg>
      );
    case 'property':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4.5 11.5L11.2 4.8M9.5 3.5a2.5 2.5 0 1 1 3 3" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'snippet':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="9" rx="1" stroke={color} strokeWidth="1.3" />
          <path d="M2.5 13.5H13.5" stroke={color} strokeWidth="1.3" strokeDasharray="2 1.5" />
        </svg>
      );
    case 'keyword':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="3" width="11" height="2.2" fill={color} />
          <rect x="2.5" y="7" width="7.5" height="2.2" fill={color} />
          <rect x="2.5" y="11" width="9.5" height="2.2" fill={color} />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.5" y="4" width="11" height="8" rx="1.5" stroke={color} strokeWidth="1.3" />
          <path d="M5 8H11" stroke={color} strokeWidth="1.3" />
        </svg>
      );
  }
};

function renderMatchedPrefixLabel(label: string, filter: string, highlightColor: string): React.ReactNode {
  const lower = label.toLowerCase();
  const f = filter.toLowerCase();
  const idx = lower.indexOf(f);
  if (idx < 0 || !f) return label;
  const before = label.slice(0, idx);
  const match = label.slice(idx, idx + f.length);
  const after = label.slice(idx + f.length);
  return (
    <>
      {before}
      <span style={{ color: highlightColor, fontWeight: 700 }}>{match}</span>
      {after}
    </>
  );
}

export const SuggestWidgetLiveDemo: React.FC = memo(() => {
  useLocale();
  const settings = useSettingsStore((s) => s.settings);
  const [selectedId, setSelectedId] = useState<string>('querySelector');
  const [docsOpen, setDocsOpen] = useState<boolean>(true);
  const [manualTriggerOnOff, setManualTriggerOnOff] = useState<boolean>(false);

  const editorFontSize = Number(settings['editor.fontSize'] ?? 13) || 13;
  const fontFamily =
    (typeof settings['editor.fontFamily'] === 'string' && String(settings['editor.fontFamily']).trim()) ||
    "'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

  const quickSuggestions = String(settings['editor.quickSuggestions'] ?? 'on');
  const suggestMode = String(settings['editor.suggest.mode'] ?? 'palette');
  const docsMode = String(settings['editor.suggest.docs'] ?? 'auto');
  const suggestFontSizeRaw = Number(settings['editor.suggestFontSize'] ?? 0);
  const suggestLineHeightRaw = Number(settings['editor.suggestLineHeight'] ?? 0);
  const showIcons = settings['editor.suggest.showIcons'] !== false;
  const showStatusBar = settings['editor.suggest.showStatusBar'] === true;
  const suggestPreview = settings['editor.suggest.preview'] === true;
  const snippetSuggestions = String(settings['editor.snippetSuggestions'] ?? 'inline');
  const inlineSuggestEnabled = settings['editor.inlineSuggest.enabled'] !== false;
  const inlineSuggestItalic = settings['editor.inlineSuggest.italic'] !== false;

  const fontSize =
    suggestFontSizeRaw > 0
      ? Math.max(10, Math.min(24, Math.round(suggestFontSizeRaw)))
      : Math.max(10, Math.min(20, Math.round(editorFontSize)));

  const rowHeight =
    suggestLineHeightRaw > 0
      ? Math.max(18, Math.min(48, Math.round(suggestLineHeightRaw)))
      : Math.max(20, Math.round(fontSize * 1.48));

  const iconPx = Math.max(12, Math.round(fontSize * 1.08));

  const visibleItems = useMemo(() => {
    const allowed = DEMO_SUGGEST_ITEMS.filter((item) => {
      if (item.kind === 'method' && settings['editor.suggest.showMethods'] === false) return false;
      if (item.kind === 'function' && settings['editor.suggest.showFunctions'] === false) return false;
      if (item.kind === 'property' && settings['editor.suggest.showProperties'] === false) return false;
      if (item.kind === 'variable' && settings['editor.suggest.showVariables'] === false) return false;
      if (item.kind === 'class' && settings['editor.suggest.showClasses'] === false) return false;
      if (item.kind === 'keyword' && settings['editor.suggest.showKeywords'] === false) return false;
      if (item.kind === 'snippet') {
        if (snippetSuggestions === 'none' || settings['editor.suggest.showSnippets'] === false) {
          return false;
        }
      }
      return true;
    });

    if (snippetSuggestions === 'top') {
      return [...allowed].sort((a, b) => (a.kind === 'snippet' ? -1 : b.kind === 'snippet' ? 1 : 0));
    }
    if (snippetSuggestions === 'bottom') {
      return [...allowed].sort((a, b) => (a.kind === 'snippet' ? 1 : b.kind === 'snippet' ? -1 : 0));
    }
    return allowed;
  }, [settings, snippetSuggestions]);

  const activeItem = useMemo(
    () => visibleItems.find((i) => i.id === selectedId) ?? visibleItems[0] ?? null,
    [visibleItems, selectedId],
  );

  const isInlineOnly =
    quickSuggestions === 'inline' || (suggestMode === 'ghost' && !manualTriggerOnOff);
  const isQuickOff = quickSuggestions === 'off' && !manualTriggerOnOff;
  const showPopup = !isQuickOff && !isInlineOnly && visibleItems.length > 0;
  const showGhostText =
    Boolean(activeItem) &&
    (isInlineOnly || suggestPreview || (inlineSuggestEnabled && quickSuggestions === 'inline'));

  const canShowDocs =
    showPopup &&
    docsMode !== 'off' &&
    docsOpen &&
    Boolean(activeItem && (activeItem.doc || activeItem.detail) && activeItem.kind !== 'keyword');

  const docsLayoutBelow = docsMode === 'below';

  return (
    <div className="ms-suggest-demo-card">
      <div className="ms-suggest-demo-header">
        <span>{t('Live Suggest Widget Demo')}</span>
        <div className="ms-suggest-demo-chips">
          <span className="ms-suggest-demo-chip">
            {isQuickOff ? t('Auto: Off') : isInlineOnly ? t('Ghost Text') : t('Palette')}
          </span>
          <span className="ms-suggest-demo-chip">{t('Docs: {0}', docsMode)}</span>
          <span className="ms-suggest-demo-chip">
            {fontSize}px · {t('row {0}px', rowHeight)}
          </span>
          {quickSuggestions === 'off' && (
            <button
              type="button"
              className="ms-suggest-demo-trigger-btn"
              onClick={() => setManualTriggerOnOff((v) => !v)}
            >
              {manualTriggerOnOff ? t('Reset') : t('Simulate Ctrl+Space')}
            </button>
          )}
        </div>
      </div>

      {/* Simulated Editor Line */}
      <div
        className="ms-suggest-demo-editor-line"
        style={{
          fontFamily,
          fontSize: `${Math.max(11, Math.min(18, editorFontSize))}px`,
        }}
      >
        <span style={{ color: '#c586c0' }}>const</span>{' '}
        <span style={{ color: '#9cdcfe' }}>el</span>{' '}
        <span style={{ color: 'var(--ms-accent)' }}>=</span>{' '}
        <span style={{ color: '#9cdcfe' }}>document</span>.
        <span style={{ color: 'var(--ms-text-bright, #fff)' }}>qu</span>
        <span className="ms-suggest-demo-caret" aria-hidden="true" />
        {showGhostText && activeItem && (
          <span
            className="ms-suggest-demo-ghost"
            style={{ fontStyle: inlineSuggestItalic ? 'italic' : 'normal' }}
          >
            {activeItem.ghostSuffix}
          </span>
        )}
      </div>

      {isQuickOff && (
        <div className="ms-suggest-demo-muted-banner">
          {t('Quick suggestions are turned off while typing — press Ctrl+Space to open completions manually.')}
        </div>
      )}

      {isInlineOnly && !isQuickOff && (
        <div className="ms-suggest-demo-muted-banner">
          {t('Inline ghost completion shown directly at the caret without opening a popup list.')}
        </div>
      )}

      {showPopup && (
        <div className={`ms-suggest-demo-stage${docsLayoutBelow ? ' ms-suggest-demo-stage--below' : ''}`}>
          {/* Suggest List Box mirroring .mono-suggest-widget */}
          <div
            className="ms-suggest-demo-widget"
            role="listbox"
            aria-label={t('Live Completion Preview')}
            style={{ fontFamily, fontSize: `${fontSize}px` }}
          >
            <div className="ms-suggest-demo-list">
              {visibleItems.slice(0, 4).map((item) => {
                const selected = item.id === activeItem?.id;
                const hasDoc = Boolean(item.doc || item.detail) && item.kind !== 'keyword';
                return (
                  <div
                    key={item.id}
                    role="option"
                    aria-selected={selected}
                    className={`ms-suggest-demo-row${selected ? ' ms-suggest-demo-row--selected' : ''}`}
                    style={{ height: `${rowHeight}px`, lineHeight: `${rowHeight}px` }}
                    onClick={() => setSelectedId(item.id)}
                  >
                    {showIcons && (
                      <span className="ms-suggest-demo-icon">
                        <SuggestKindGlyph kind={item.kind} color={item.iconColor} size={iconPx} />
                      </span>
                    )}
                    <span className="ms-suggest-demo-label">
                      {renderMatchedPrefixLabel(
                        item.label,
                        'qu',
                        selected ? 'var(--ms-accent, #2aaaff)' : '#2aaaff',
                      )}
                    </span>
                    <span className="ms-suggest-demo-detail">{item.detail}</span>
                    {hasDoc && selected && docsMode !== 'off' && (
                      <button
                        type="button"
                        className="ms-suggest-demo-info-btn"
                        aria-pressed={docsOpen}
                        title={t('Toggle Documentation')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDocsOpen((prev) => !prev);
                        }}
                      >
                        i
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {showStatusBar && (
              <div className="ms-suggest-demo-statusbar">
                <span>{t('Insert (Tab / Enter)')}</span>
                <span>{t('Docs ({0})', docsMode)}</span>
              </div>
            )}
          </div>

          {/* Suggest Details Pane mirroring SuggestDetailsPane */}
          {canShowDocs && activeItem && (
            <div
              className={`ms-suggest-demo-docs${docsLayoutBelow ? ' ms-suggest-demo-docs--below' : ''}`}
              style={{ fontSize: `${Math.max(10, Math.round(fontSize * 0.92))}px` }}
            >
              {activeItem.detail && (
                <div className="ms-suggest-demo-docs-sig" style={{ fontFamily }}>
                  {activeItem.detail}
                </div>
              )}
              {activeItem.doc && (
                <div className="ms-suggest-demo-docs-body">{activeItem.doc}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// ─── Global Context Menu Live Interactive Preview ───────────────────────────

export const GlobalContextMenuLivePreview: React.FC = memo(() => {
  useLocale();
  const settings = useSettingsStore((s) => s.settings);
  const userOverrides = useSettingsStore((s) => s.userOverrides);
  const workspaceOverrides = useSettingsStore((s) => s.workspaceOverrides);
  const [replayNonce, setReplayNonce] = useState(0);

  const overriddenKeys = useMemo(
    () => new Set([...Object.keys(userOverrides), ...Object.keys(workspaceOverrides)]),
    [userOverrides, workspaceOverrides],
  );
  const metrics = useMemo(
    () => resolveContextMenuMetrics(settings, overriddenKeys),
    [settings, overriddenKeys],
  );
  const animation = String(settings['workbench.contextMenu.animation'] ?? 'spring');
  const durationMs = Number(settings['workbench.contextMenu.animationDuration'] ?? 180) || 180;

  const previewItems = [
    { id: 'new-file', label: t('New File…'), icon: 'new-file', shortcut: 'Ctrl+N' },
    { id: 'rename', label: t('Rename'), icon: 'edit', shortcut: 'F2', active: true },
    { id: 'sep', separator: true },
    { id: 'install', label: t('Install Extension'), icon: 'extensions' },
    { id: 'delete', label: t('Delete Permanently'), icon: 'trash', shortcut: 'Del' },
  ];

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Global Context Menu Preview')}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <strong>
            {metrics.style} · {animation} · {metrics.fontSize}px · {metrics.itemHeight}px
          </strong>
          <button
            type="button"
            onClick={() => setReplayNonce((n) => n + 1)}
            style={{
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-accent)',
              border: '1px solid var(--ms-border-light)',
              borderRadius: '4px',
              padding: '2px 8px',
              fontSize: '11px',
              cursor: 'pointer',
            }}
          >
            {t('Replay')}
          </button>
        </div>
      </div>

      <div
        style={{
          padding: '12px',
          background: SVG_BG,
          borderRadius: '6px',
          border: '1px solid var(--ms-border-light)',
          overflowX: 'auto',
          display: 'flex',
          justifyContent: 'flex-start',
        }}
      >
        <div
          key={`${metrics.style}-${animation}-${durationMs}-${replayNonce}`}
          data-menu-anim={animation}
          data-menu-style={metrics.style}
          className="ms-context-menu"
          style={{
            position: 'relative',
            minWidth: `${Math.min(metrics.minWidth, 320)}px`,
            maxWidth: `${Math.min(metrics.maxWidth, 380)}px`,
            fontSize: `${metrics.fontSize}px`,
            borderRadius: `${metrics.borderRadius}px`,
            padding: `${metrics.containerPadding}px ${Math.min(12, Math.floor(metrics.containerPadding / 2))}px`,
            pointerEvents: 'auto',
            transformOrigin: 'top left',
            border: 'none',
          }}
        >
          <div className="ms-context-menu-scroll" style={{ gap: `${metrics.itemGap}px` }}>
            {previewItems.map((it) =>
              it.separator ? (
                <div key={it.id} className="ms-menu-separator" />
              ) : (
                <div
                  key={it.id}
                  className={`ms-context-menu-item ms-touch-item${it.active ? ' active-sub' : ''}`}
                  style={{
                    minHeight: `${metrics.itemHeight}px`,
                    padding: `${metrics.itemPaddingY}px ${metrics.itemPaddingX}px`,
                    borderRadius: `${metrics.itemRadius}px`,
                  }}
                >
                  <div
                    className="ms-menu-icon-slot"
                    style={{ width: `${Math.max(20, metrics.iconSize + 4)}px`, flexShrink: 0 }}
                  >
                    <Icon name={it.icon || 'file'} size={metrics.iconSize} />
                  </div>
                  <div className="ms-menu-label" style={{ marginInlineStart: `${metrics.iconGap}px` }}>
                    {it.label}
                  </div>
                  {it.shortcut && <div className="ms-menu-shortcut">{it.shortcut}</div>}
                </div>
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

// ─── Built-in Monospace Font Family Picker + Live Code Sample ───────────────

export const BuiltinFontFamilyPickerControl: React.FC<{
  value: unknown;
  onChange: (next: string) => void;
}> = memo(({ value, onChange }) => {
  useLocale();
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');
  const fontSize = Number(useSettingsStore((s) => s.settings['editor.fontSize']) ?? 13) || 13;
  const ligatures = useSettingsStore((s) => s.settings['editor.fontLigatures']) !== false;

  const currentValue = typeof value === 'string' && value.trim() ? value.trim() : 'Fira Code';
  const primaryName = currentValue.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || 'Fira Code';

  useEffect(() => {
    ensureBuiltinFontLoaded(currentValue);
  }, [currentValue]);

  useEffect(() => {
    if (expanded) ensureAllBuiltinFontsLoaded();
  }, [expanded]);

  const filteredFonts = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return BUILTIN_FONTS;
    return BUILTIN_FONTS.filter(
      (f) => f.name.toLowerCase().includes(q) || f.tag.toLowerCase().includes(q),
    );
  }, [filter]);

  return (
    <div className="ms-setting-live-svg-card" style={{ gap: '8px' }}>
      <div className="ms-setting-live-meta">
        <span>{t('Built-in Font Preview ({0} fonts)', BUILTIN_FONTS.length)}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <strong>{primaryName}</strong>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            style={{
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-accent)',
              border: '1px solid var(--ms-border-light)',
              borderRadius: '4px',
              padding: '2px 8px',
              fontSize: '11px',
              cursor: 'pointer',
            }}
          >
            {expanded ? t('Hide Fonts') : t('Browse {0} Fonts', BUILTIN_FONTS.length)}
          </button>
        </div>
      </div>

      {/* Live typography & ligature sample */}
      <div
        className="ms-live-code-strip"
        style={{
          fontFamily: currentValue.includes(',') ? currentValue : `'${primaryName}', monospace`,
          fontSize: `${Math.max(11, Math.min(20, fontSize))}px`,
          fontVariantLigatures: ligatures ? 'contextual common-ligatures' : 'none',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '3px',
          padding: '8px 10px',
        }}
      >
        <div>
          <span style={{ color: '#c586c0' }}>const</span>{' '}
          <span style={{ color: '#9cdcfe' }}>fn</span> = (a, b) {'=>'} a !== b &amp;&amp; a &lt;= b;
        </div>
        <div style={{ opacity: 0.78, fontSize: '0.9em' }}>
          0O1lI | {'->'} {'=>'} {'==='} {'!=='} {'<='} {'>='} {'::'} {'/* Mono Studio */'}
        </div>
      </div>

      {/* Custom font stack input */}
      <input
        type="text"
        value={currentValue}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('Font family or comma-separated stack...')}
        style={{
          width: '100%',
          maxWidth: '380px',
          boxSizing: 'border-box',
          background: 'var(--ms-bg-main)',
          color: 'var(--ms-text-main)',
          border: '1px solid var(--ms-border-light)',
          padding: '5px 8px',
          fontSize: '12.5px',
          fontFamily: 'monospace',
          outline: 'none',
        }}
      />

      {/* Quick top font chips when collapsed */}
      {!expanded && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
          {BUILTIN_FONTS.slice(0, 10).map((f) => {
            const active = primaryName.toLowerCase() === f.name.toLowerCase();
            return (
              <button
                key={f.name}
                type="button"
                onClick={() => {
                  ensureBuiltinFontLoaded(f.name);
                  onChange(f.name);
                }}
                style={{
                  background: active ? 'var(--ms-accent)' : 'var(--ms-bg-main)',
                  color: active ? '#ffffff' : 'var(--ms-text-main)',
                  border: `1px solid ${active ? 'var(--ms-accent)' : 'var(--ms-border-light)'}`,
                  borderRadius: '4px',
                  padding: '3px 8px',
                  fontSize: '11.5px',
                  fontFamily: f.stack,
                  cursor: 'pointer',
                }}
              >
                {f.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Full searchable built-in font grid */}
      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('Search built-in fonts (e.g. JetBrains, ligatures, IBM, Victor)...')}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              background: 'var(--ms-bg-main)',
              color: 'var(--ms-text-main)',
              border: '1px solid var(--ms-border-light)',
              padding: '5px 8px',
              fontSize: '12px',
              outline: 'none',
            }}
          />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
              gap: '6px',
              maxHeight: '240px',
              overflowY: 'auto',
              paddingRight: '2px',
            }}
          >
            {filteredFonts.map((f) => {
              const active = primaryName.toLowerCase() === f.name.toLowerCase();
              return (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => {
                    ensureBuiltinFontLoaded(f.name);
                    onChange(f.name);
                  }}
                  style={{
                    textAlign: 'start',
                    background: active ? 'rgba(0, 122, 204, 0.18)' : 'var(--ms-bg-main)',
                    border: `1px solid ${active ? 'var(--ms-accent)' : 'var(--ms-border-light)'}`,
                    borderRadius: '5px',
                    padding: '6px 8px',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                  }}
                >
                  <span
                    style={{
                      fontFamily: f.stack,
                      fontSize: '12.5px',
                      fontWeight: 600,
                      color: active ? 'var(--ms-text-bright)' : 'var(--ms-text-main)',
                    }}
                  >
                    {f.name}
                  </span>
                  <span
                    style={{
                      fontFamily: f.stack,
                      fontSize: '11px',
                      color: SVG_FADED,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {'fn(x) => x !== 0'}
                  </span>
                  <span style={{ fontSize: '10px', color: active ? 'var(--ms-accent)' : SVG_FADED }}>
                    {f.tag}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

export const TeardropTimingControl: React.FC<{
  value: unknown;
  defaultSeconds: number;
  onChange: (val: string) => void;
}> = memo(({ value, defaultSeconds, onChange }) => {
  useLocale();
  const raw = String(value ?? defaultSeconds).trim().toLowerCase();
  const isNever = raw === 'never' || raw === 'off' || raw === 'none' || raw === '0';
  const numericVal = isNever ? '' : String(Math.max(1, Math.min(600, Number.parseFloat(raw) || defaultSeconds)));

  const presets: Array<{ label: string; val: string }> = [
    { label: t('Never'), val: 'never' },
    { label: '5s', val: '5' },
    { label: '10s', val: '10' },
    { label: '20s', val: '20' },
    { label: '30s', val: '30' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px', maxWidth: '340px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: 'var(--ms-bg-main)',
            border: '1px solid var(--ms-border-light)',
            borderRadius: '4px',
            padding: '0 8px',
            height: '30px',
            opacity: isNever ? 0.5 : 1,
          }}
        >
          <input
            type="number"
            min={1}
            max={600}
            step={1}
            disabled={isNever}
            value={isNever ? '' : numericVal}
            placeholder={isNever ? t('Never') : String(defaultSeconds)}
            onChange={(e) => {
              const v = e.target.value.trim();
              if (!v) return;
              const n = Math.max(1, Math.min(600, Math.round(Number(v))));
              if (Number.isFinite(n)) onChange(String(n));
            }}
            style={{
              width: '68px',
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--ms-text-main)',
              fontSize: '13px',
            }}
          />
          <span style={{ fontSize: '11.5px', color: 'var(--ms-text-faded)', marginLeft: '2px' }}>
            {t('sec')}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onChange(isNever ? String(defaultSeconds) : 'never')}
          style={{
            height: '30px',
            padding: '0 10px',
            borderRadius: '4px',
            fontSize: '12px',
            fontWeight: 500,
            cursor: 'pointer',
            border: `1px solid ${isNever ? 'var(--ms-accent)' : 'var(--ms-border-light)'}`,
            background: isNever ? 'rgba(0, 122, 204, 0.2)' : 'var(--ms-bg-main)',
            color: isNever ? 'var(--ms-text-bright)' : 'var(--ms-text-main)',
          }}
        >
          {t('Never')}
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
        {presets.map((p) => {
          const active = (isNever && p.val === 'never') || (!isNever && numericVal === p.val);
          return (
            <button
              key={p.val}
              type="button"
              onClick={() => onChange(p.val)}
              style={{
                padding: '3px 8px',
                borderRadius: '4px',
                fontSize: '11px',
                cursor: 'pointer',
                border: `1px solid ${active ? 'var(--ms-accent)' : 'var(--ms-border-light)'}`,
                background: active ? 'rgba(0, 122, 204, 0.18)' : 'transparent',
                color: active ? 'var(--ms-text-bright)' : 'var(--ms-text-faded)',
              }}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const TeardropHitboxLivePreview: React.FC<{
  activeSide: 'left' | 'bottom' | 'right';
  value: unknown;
  onChange: (val: number) => void;
}> = memo(({ activeSide, value, onChange }) => {
  useLocale();
  const padLeftSetting = useSettingsStore((s) => s.settings['editor.teardrops.hitbox.left']);
  const padBottomSetting = useSettingsStore((s) => s.settings['editor.teardrops.hitbox.bottom']);
  const padRightSetting = useSettingsStore((s) => s.settings['editor.teardrops.hitbox.right']);

  const clampPad = (v: unknown, fallback: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(48, Math.round(n)));
  };

  const padLeft = activeSide === 'left' ? clampPad(value, 10) : clampPad(padLeftSetting, 10);
  const padBottom = activeSide === 'bottom' ? clampPad(value, 12) : clampPad(padBottomSetting, 12);
  const padRight = activeSide === 'right' ? clampPad(value, 10) : clampPad(padRightSetting, 10);
  const activeVal = activeSide === 'left' ? padLeft : activeSide === 'bottom' ? padBottom : padRight;

  // Visual geometry in SVG coordinates (1:1 CSS px scale) matching MonoEditor's teardropsPass.ts
  // Selected text occupies x=[106..234], y=[16..38]
  const selX1 = 106;
  const selX2 = 234;
  const tipY = 38;
  const tdW = 26;
  const tdH = 34;

  // Start handle (left, rotated +28deg)
  const startLeft = selX1 - tdW * 0.42;
  const startBox = { x: startLeft - 9, y: tipY, w: tdW + 7, h: tdH - 2 };
  // End handle (right, rotated -28deg)
  const endLeft = selX2 - tdW * 0.58;
  const endBox = { x: endLeft + 2, y: tipY, w: tdW + 7, h: tdH - 2 };

  const padTop = 1;
  const startHit = {
    x: startBox.x - padLeft,
    y: startBox.y - padTop,
    w: startBox.w + padLeft + padRight,
    h: startBox.h + padTop + padBottom,
  };
  const endHit = {
    x: endBox.x - padLeft,
    y: endBox.y - padTop,
    w: endBox.w + padLeft + padRight,
    h: endBox.h + padTop + padBottom,
  };

  const teardropPath =
    'M 12 0 C 18 6 24 12 24 18 A 12 12 0 1 1 0 18 C 0 12 6 6 12 0 Z';

  return (
    <div
      style={{
        border: '1px solid var(--ms-border-light)',
        borderRadius: '6px',
        background: 'var(--ms-bg-main)',
        padding: '8px 10px',
        maxWidth: '380px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '11px',
          color: 'var(--ms-text-faded)',
          gap: '8px',
        }}
      >
        <span style={{ fontWeight: 600, color: 'var(--ms-text-main)' }}>
          {t('Live Touch Hitbox Preview')}
        </span>
        <span style={{ fontFamily: 'monospace', fontSize: '10.5px' }}>
          <span style={{ color: activeSide === 'left' ? 'var(--ms-accent)' : undefined, fontWeight: activeSide === 'left' ? 700 : 400 }}>
            L:{padLeft}px
          </span>
          {' · '}
          <span style={{ color: activeSide === 'bottom' ? 'var(--ms-accent)' : undefined, fontWeight: activeSide === 'bottom' ? 700 : 400 }}>
            B:{padBottom}px
          </span>
          {' · '}
          <span style={{ color: activeSide === 'right' ? 'var(--ms-accent)' : undefined, fontWeight: activeSide === 'right' ? 700 : 400 }}>
            R:{padRight}px
          </span>
        </span>
      </div>

      <svg
        viewBox="0 0 340 132"
        width="100%"
        style={{
          display: 'block',
          height: '132px',
          borderRadius: '5px',
          background: 'var(--ms-editor-bg, #1e1e1e)',
          border: '1px solid rgba(255,255,255,0.06)',
        }}
        aria-label={t('Teardrop touch hitbox preview')}
      >
        <defs>
          <radialGradient id={`ms-td-halo-grad-${activeSide}`} cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="var(--ms-accent, #38bdf8)" stopOpacity="0.34" />
            <stop offset="72%" stopColor="var(--ms-accent, #38bdf8)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--ms-accent, #38bdf8)" stopOpacity="0.06" />
          </radialGradient>
        </defs>

        {/* Subtle editor line highlight */}
        <rect x="0" y="15" width="340" height="24" fill="rgba(255,255,255,0.03)" />

        {/* Selected word highlight */}
        <rect
          x={selX1}
          y="16"
          width={selX2 - selX1}
          height="22"
          rx="2"
          fill="rgba(56, 189, 248, 0.24)"
        />

        {/* Sample code text */}
        <text
          x="32"
          y="31"
          fill="var(--ms-text-faded, #8c8c8c)"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="12.5"
        >
          val total ={' '}
        </text>
        <text
          x={selX1 + 4}
          y="31"
          fill="var(--ms-text-bright, #e5e7eb)"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="12.5"
        >
          calculatePrice
        </text>
        <text
          x={selX2 + 4}
          y="31"
          fill="var(--ms-text-faded, #8c8c8c)"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="12.5"
        >
          (99)
        </text>

        {/* Selection carets */}
        <rect x={selX1 - 1} y="16" width="2" height="22" fill="var(--ms-accent, #38bdf8)" />
        <rect x={selX2 - 1} y="16" width="2" height="22" fill="var(--ms-accent, #38bdf8)" />

        {/* Translucent soft rounded touch hitbox — LEFT (start) handle */}
        <rect
          x={startHit.x}
          y={startHit.y}
          width={startHit.w}
          height={startHit.h}
          rx={Math.min(20, Math.max(10, Math.min(startHit.w, startHit.h) * 0.34))}
          fill={`url(#ms-td-halo-grad-${activeSide})`}
          stroke="var(--ms-accent, #38bdf8)"
          strokeOpacity="0.45"
          strokeWidth="1"
          strokeDasharray="3 2.5"
        />

        {/* Translucent soft rounded touch hitbox — RIGHT (end) handle */}
        <rect
          x={endHit.x}
          y={endHit.y}
          width={endHit.w}
          height={endHit.h}
          rx={Math.min(20, Math.max(10, Math.min(endHit.w, endHit.h) * 0.34))}
          fill={`url(#ms-td-halo-grad-${activeSide})`}
          stroke="var(--ms-accent, #38bdf8)"
          strokeOpacity="0.45"
          strokeWidth="1"
          strokeDasharray="3 2.5"
        />

        {/* Highlighted edge indicator for the currently edited side */}
        {activeSide === 'left' && (
          <>
            <line
              x1={startHit.x}
              y1={startHit.y + 6}
              x2={startHit.x}
              y2={startHit.y + startHit.h - 6}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <line
              x1={endHit.x}
              y1={endHit.y + 6}
              x2={endHit.x}
              y2={endHit.y + endHit.h - 6}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </>
        )}
        {activeSide === 'right' && (
          <>
            <line
              x1={startHit.x + startHit.w}
              y1={startHit.y + 6}
              x2={startHit.x + startHit.w}
              y2={startHit.y + startHit.h - 6}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <line
              x1={endHit.x + endHit.w}
              y1={endHit.y + 6}
              x2={endHit.x + endHit.w}
              y2={endHit.y + endHit.h - 6}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </>
        )}
        {activeSide === 'bottom' && (
          <>
            <line
              x1={startHit.x + 8}
              y1={startHit.y + startHit.h}
              x2={startHit.x + startHit.w - 8}
              y2={startHit.y + startHit.h}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <line
              x1={endHit.x + 8}
              y1={endHit.y + endHit.h}
              x2={endHit.x + endHit.w - 8}
              y2={endHit.y + endHit.h}
              stroke="var(--ms-accent, #38bdf8)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </>
        )}

        {/* Start teardrop (+28deg) */}
        <g
          transform={`translate(${startLeft + tdW / 2}, ${tipY}) rotate(28) scale(${tdW / 24}, ${tdH / 32}) translate(-12, 0)`}
        >
          <path d={teardropPath} fill="var(--ms-accent, #38bdf8)" />
          <circle cx="9" cy="16" r="4" fill="rgba(255,255,255,0.24)" />
        </g>

        {/* End teardrop (-28deg) */}
        <g
          transform={`translate(${endLeft + tdW / 2}, ${tipY}) rotate(-28) scale(${tdW / 24}, ${tdH / 32}) translate(-12, 0)`}
        >
          <path d={teardropPath} fill="var(--ms-accent, #38bdf8)" />
          <circle cx="9" cy="16" r="4" fill="rgba(255,255,255,0.24)" />
        </g>
      </svg>

      {/* Smooth live slider for the active side */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontSize: '11px', color: 'var(--ms-text-faded)', minWidth: '46px', textTransform: 'capitalize' }}>
          {t(activeSide)}
        </span>
        <input
          type="range"
          min={0}
          max={48}
          step={1}
          value={activeVal}
          onChange={(e) => onChange(Math.max(0, Math.min(48, Number(e.target.value) || 0)))}
          style={{
            flex: 1,
            accentColor: 'var(--ms-accent, #007acc)',
            cursor: 'pointer',
          }}
        />
        <span style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--ms-text-main)', minWidth: '32px', textAlign: 'right' }}>
          {activeVal}px
        </span>
      </div>
    </div>
  );
});

// ─── Live Activity Bar: Inside Sidebar Preview ─────────────────────────────

export const ActivityBarInsideSidebarLivePreview: React.FC<{ value: unknown }> = ({ value }) => {
  const yAxisRaw = String(useSettingsStore((s) => s.settings['workbench.activityBar.yAxisPosition']) ?? 'side');
  const barPos = useSettingsStore((s) => s.settings['workbench.activityBar.position']) === 'right' ? 'right' : 'left';
  const isHorizontal = yAxisRaw !== 'side';
  const inside = Boolean(value) && isHorizontal;
  const isSplit = yAxisRaw === 'split-top-bottom' || yAxisRaw === 'split-bottom-top';
  const topIsSecondary = yAxisRaw === 'split-bottom-top';
  const showTop = yAxisRaw === 'top' || isSplit;
  const showBottom = yAxisRaw === 'bottom' || isSplit;
  const sideW = 104;
  const sideX = barPos === 'right' ? 280 - sideW : 0;
  const editorX = barPos === 'right' ? 12 : sideW + 14;
  const stripX = inside ? sideX : 0;
  const stripW = inside ? sideW : 280;

  return (
    <div className="ms-setting-live-svg-card" style={{ opacity: isHorizontal ? 1 : 0.65 }}>
      <div className="ms-setting-live-meta">
        <span>{t('Horizontal Activity Bar placement')}</span>
        <strong>
          {!isHorizontal
            ? t('Vertical Side Mode')
            : inside
              ? t('Inside Sidebar Drawer')
              : t('Full-Width Outer Strip')}
        </strong>
      </div>
      <svg
        viewBox="0 0 280 96"
        style={{ width: '100%', maxWidth: '340px', height: '96px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height="96" rx="6" fill={SVG_BG} stroke="var(--ms-border-light, #3a3a3a)" strokeWidth="1" />
        {/* Sidebar drawer */}
        <rect x={sideX} y="0" width={sideW} height="96" fill={SVG_SIDE} opacity="0.72" />
        <line
          x1={barPos === 'right' ? sideX : sideW}
          y1="0"
          x2={barPos === 'right' ? sideX : sideW}
          y2="96"
          stroke="var(--ms-border-light, #3a3a3a)"
          strokeWidth="1"
        />

        {/* Explorer lines */}
        {[34, 46, 58].map((y, idx) => (
          <rect key={y} x={sideX + 10} y={y} width={66 - idx * 12} height="5" rx="2" fill={SVG_TEXT} opacity="0.55" />
        ))}

        {/* Editor lines */}
        {[30, 44, 58, 72].map((y, idx) => (
          <rect key={y} x={editorX} y={y} width={132 - (idx % 3) * 28} height="5.5" rx="2" fill={SVG_TEXT} opacity="0.45" />
        ))}

        {isHorizontal ? (
          <>
            {showTop && (
              <g>
                <rect x={stripX} y="0" width={stripW} height="20" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
                <rect x={stripX + 8} y="5" width="10" height="10" rx="2" fill={topIsSecondary ? SVG_FADED : SVG_ACCENT} />
                <rect x={stripX + 24} y="5" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.7" />
                <rect x={stripX + 40} y="5" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.55" />
                <circle cx={stripX + stripW - 12} cy="10" r="4" fill={SVG_ACCENT} opacity="0.9" />
              </g>
            )}
            {showBottom && (
              <g>
                <rect x={stripX} y="76" width={stripW} height="20" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
                {topIsSecondary ? (
                  <>
                    <rect x={stripX + 8} y="81" width="10" height="10" rx="2" fill={SVG_ACCENT} />
                    <rect x={stripX + 24} y="81" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.7" />
                    <rect x={stripX + 40} y="81" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.55" />
                  </>
                ) : (
                  <>
                    <circle cx={stripX + stripW - 26} cy="86" r="4" fill={SVG_FADED} opacity="0.8" />
                    <circle cx={stripX + stripW - 12} cy="86" r="4" fill={SVG_ACCENT} opacity="0.9" />
                  </>
                )}
              </g>
            )}
          </>
        ) : (
          <g>
            <rect x={barPos === 'right' ? 256 : 0} y="0" width="24" height="96" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1" strokeDasharray="3 2" />
            <text x="140" y="52" textAnchor="middle" fill={SVG_FADED} fontSize="10" fontFamily="monospace">
              Switch Y-Axis to Top/Bottom/Split
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};

// ─── Live Activity Bar: Width / Thickness Preview ──────────────────────────

export const ActivityBarWidthLivePreview: React.FC<{
  value: unknown;
  onChange: (nextVal: number) => void;
}> = ({ value, onChange }) => {
  const yAxisRaw = String(useSettingsStore((s) => s.settings['workbench.activityBar.yAxisPosition']) ?? 'side');
  const iconSizeSetting = Math.max(12, Math.min(32, Math.round(Number(useSettingsStore((s) => s.settings['workbench.activityBar.iconSize']) ?? 16))));
  const isHorizontal = yAxisRaw !== 'side';
  const px = Math.max(28, Math.min(72, Math.round(Number(value) || 44)));
  const scaledThick = Math.round(20 + ((px - 28) / (72 - 28)) * 30);
  const glyph = Math.max(10, Math.min(scaledThick - 8, Math.round(iconSizeSetting * 0.85)));

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{isHorizontal ? t('Strip height (horizontal mode)') : t('Rail width (vertical mode)')}</span>
        <strong>{px}px</strong>
      </div>
      <svg
        viewBox="0 0 280 78"
        style={{ width: '100%', maxWidth: '340px', height: '78px', display: 'block' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="280" height="78" rx="6" fill={SVG_BG} stroke="var(--ms-border-light, #3a3a3a)" strokeWidth="1" />
        {isHorizontal ? (
          <>
            <rect x="0" y="0" width="280" height={scaledThick} fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
            {[0, 1, 2, 3].map((i) => (
              <rect
                key={i}
                x={14 + i * (glyph + 16)}
                y={(scaledThick - glyph) / 2}
                width={glyph}
                height={glyph}
                rx={3}
                fill={i === 0 ? SVG_ACCENT : SVG_FADED}
                opacity={i === 0 ? 0.95 : 0.65}
              />
            ))}
            <text x="268" y={scaledThick / 2 + 3.5} textAnchor="end" fill={SVG_ACCENT} fontSize="10" fontWeight="700" fontFamily="monospace">
              {px}px
            </text>
          </>
        ) : (
          <>
            <rect x="0" y="0" width={scaledThick} height="78" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
            {[0, 1, 2].map((i) => (
              <rect
                key={i}
                x={(scaledThick - glyph) / 2}
                y={10 + i * (glyph + 10)}
                width={glyph}
                height={glyph}
                rx={3}
                fill={i === 0 ? SVG_ACCENT : SVG_FADED}
                opacity={i === 0 ? 0.95 : 0.65}
              />
            ))}
            <line x1={scaledThick + 8} y1="12" x2={scaledThick + 8} y2="66" stroke={SVG_ACCENT} strokeWidth="1.2" strokeDasharray="3 2" />
            <text x={scaledThick + 18} y="43" fill={SVG_ACCENT} fontSize="10" fontWeight="700" fontFamily="monospace">
              ← {px}px wide
            </text>
          </>
        )}
      </svg>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
        <span style={{ fontSize: '11px', color: SVG_FADED }}>28px</span>
        <input
          type="range"
          min={28}
          max={72}
          step={1}
          value={px}
          onChange={(e) => onChange(Math.max(28, Math.min(72, Number(e.target.value) || 44)))}
          aria-label={t('Activity Bar Width (px)')}
          style={{ flex: 1, accentColor: 'var(--ms-accent, #007acc)', cursor: 'pointer' }}
        />
        <span style={{ fontSize: '11px', color: SVG_FADED }}>72px</span>
      </div>
    </div>
  );
};

// ─── Live Activity Bar: Icon Size Preview ──────────────────────────────────

export const ActivityBarIconSizeLivePreview: React.FC<{
  value: unknown;
  onChange: (nextVal: number) => void;
}> = ({ value, onChange }) => {
  const px = Math.max(12, Math.min(32, Math.round(Number(value) || 16)));
  const iconNames: Array<'files' | 'search' | 'source-control' | 'extensions' | 'settings'> = [
    'files',
    'search',
    'source-control',
    'extensions',
    'settings',
  ];

  return (
    <div className="ms-setting-live-svg-card">
      <div className="ms-setting-live-meta">
        <span>{t('Live icon scale')}</span>
        <strong>{px}px</strong>
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-around',
          minHeight: '56px',
          padding: '8px 12px',
          background: SVG_SIDE,
          border: '1px solid var(--ms-border-light, #3a3a3a)',
          borderRadius: '6px',
        }}
      >
        {iconNames.map((name, idx) => (
          <div
            key={name}
            style={{
              width: `${Math.max(32, px + 14)}px`,
              height: `${Math.max(32, px + 14)}px`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '6px',
              background: idx === 0 ? 'rgba(0, 122, 204, 0.16)' : 'transparent',
              borderBottom: idx === 0 ? `2px solid ${SVG_ACCENT}` : '2px solid transparent',
              transition: 'width 120ms ease, height 120ms ease',
            }}
          >
            <Icon
              name={name}
              size={px}
              color={idx === 0 ? SVG_ACCENT : SVG_TEXT}
            />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
        <span style={{ fontSize: '11px', color: SVG_FADED }}>12px</span>
        <input
          type="range"
          min={12}
          max={32}
          step={1}
          value={px}
          onChange={(e) => onChange(Math.max(12, Math.min(32, Number(e.target.value) || 16)))}
          aria-label={t('Activity Bar Icon Size (px)')}
          style={{ flex: 1, accentColor: 'var(--ms-accent, #007acc)', cursor: 'pointer' }}
        />
        <span style={{ fontSize: '11px', color: SVG_FADED }}>32px</span>
      </div>
    </div>
  );
};
