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

const SVG_BG = 'var(--ms-bg-main, #1e1e1e)';
const SVG_SIDE = 'var(--ms-bg-side, #252526)';
const SVG_TEXT = 'var(--ms-text-main, #d4d4d4)';
const SVG_FADED = 'var(--ms-text-faded, #858585)';
const SVG_BRIGHT = 'var(--ms-text-bright, #ffffff)';
const SVG_ACCENT = 'var(--ms-accent, #007acc)';
const SVG_BORDER = 'var(--ms-border-light, #3a3a3a)';

// ─── Dynamic Option SVGs for 18 ImageSelect Settings ────────────────────────

export const SettingOptionVisualSvg: React.FC<{
  settingId: string;
  value: string | number | boolean;
}> = ({ settingId, value: rawValue }) => {
  const val = String(rawValue);

  switch (settingId) {
    case 'editor.indentSize': {
      const cols = val === 'tabSize' ? 4 : Math.max(1, Math.min(8, Number(val) || 4));
      const indentPx = cols * 6;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="10" y="14" width="60" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          {/* Indent block guide */}
          <rect x="10" y="27" width={indentPx} height="48" fill={SVG_ACCENT} opacity="0.16" />
          {Array.from({ length: cols }).map((_, i) => (
            <circle key={i} cx={13 + i * 6} cy="36" r="1.4" fill={SVG_FADED} opacity="0.8" />
          ))}
          <line x1={10 + indentPx} y1="27" x2={10 + indentPx} y2="75" stroke={SVG_ACCENT} strokeWidth="1.2" opacity="0.7" />
          <rect x={12 + indentPx} y="32" width="52" height="7" rx="2" fill={SVG_TEXT} opacity="0.9" />
          <rect x={12 + indentPx * 1.4} y="47" width="44" height="7" rx="2" fill={SVG_TEXT} opacity="0.65" />
          <rect x={12 + indentPx} y="62" width="38" height="7" rx="2" fill={SVG_TEXT} opacity="0.85" />
          <rect x="10" y="80" width="22" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          <text x="10" y="106" fill={SVG_FADED} fontSize="10" fontFamily="monospace">
            {val === 'tabSize' ? 'tabSize' : `${cols} sp`}
          </text>
        </svg>
      );
    }

    case 'editor.renderWhitespace': {
      const showLeading = val === 'all';
      const showMid = val === 'all' || val === 'selection';
      const showTrailing = val === 'all' || val === 'trailing' || val === 'boundary';
      const showBoundary = val === 'boundary' || val === 'all';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {val === 'selection' && (
            <rect x="34" y="42" width="56" height="22" rx="3" fill={SVG_ACCENT} opacity="0.24" />
          )}
          {/* Leading spaces */}
          {[14, 22, 30].map((x) => (
            <circle key={x} cx={x} cy="53" r="1.8" fill={showLeading ? SVG_ACCENT : 'transparent'} />
          ))}
          {/* Word 1 */}
          <rect x="36" y="49" width="22" height="8" rx="2" fill={SVG_TEXT} opacity="0.9" />
          {/* Middle spaces */}
          {[62, 68].map((x) => (
            <circle key={x} cx={x} cy="53" r="1.8" fill={showMid || showBoundary ? SVG_ACCENT : 'transparent'} />
          ))}
          {/* Word 2 */}
          <rect x="74" y="49" width="18" height="8" rx="2" fill={SVG_TEXT} opacity="0.9" />
          {/* Trailing spaces */}
          {[96, 102, 108].map((x) => (
            <circle key={x} cx={x} cy="53" r="1.8" fill={showTrailing ? SVG_ACCENT : 'transparent'} />
          ))}
          <rect x="14" y="28" width="44" height="7" rx="2" fill={SVG_FADED} opacity="0.45" />
          <rect x="14" y="74" width="58" height="7" rx="2" fill={SVG_FADED} opacity="0.45" />
          <text x="12" y="106" fill={SVG_FADED} fontSize="10" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'editor.matchBrackets': {
      const highlightOpen = val !== 'never';
      const nearOnly = val === 'near';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <text x="14" y="42" fill={SVG_FADED} fontSize="11" fontFamily="monospace">if (ok)</text>
          {highlightOpen && (
            <>
              <rect x="65" y="29" width="12" height="17" rx="2" fill={SVG_ACCENT} opacity="0.28" stroke={SVG_ACCENT} strokeWidth="1" />
              <rect x="14" y="73" width="12" height="17" rx="2" fill={SVG_ACCENT} opacity="0.28" stroke={SVG_ACCENT} strokeWidth="1" />
            </>
          )}
          <text x="67" y="42" fill={highlightOpen ? SVG_BRIGHT : SVG_TEXT} fontSize="13" fontWeight="700" fontFamily="monospace">{'{'}</text>
          {/* Cursor indicator */}
          <rect x={nearOnly ? 77 : 54} y={nearOnly ? 30 : 52} width="2" height="14" fill={SVG_ACCENT} />
          <rect x="26" y="54" width="52" height="7" rx="2" fill={SVG_TEXT} opacity="0.6" />
          <text x="16" y="86" fill={highlightOpen ? SVG_BRIGHT : SVG_TEXT} fontSize="13" fontWeight="700" fontFamily="monospace">{'}'}</text>
        </svg>
      );
    }

    case 'editor.foldingStrategy': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="24" height="120" fill={SVG_SIDE} />
          {/* Fold chevron */}
          <path d="M9 26 L15 26 L12 31 Z" fill={SVG_ACCENT} />
          <line x1="12" y1="34" x2="12" y2="82" stroke={SVG_ACCENT} strokeWidth="1.4" strokeDasharray={val === 'indentation' ? '3 2' : undefined} />
          <rect x="30" y="24" width="56" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          <rect x="42" y="40" width="52" height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
          <rect x="42" y="54" width="60" height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
          <rect x="42" y="68" width="40" height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
          <rect x="30" y="82" width="20" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          <text x="30" y="106" fill={SVG_FADED} fontSize="10" fontFamily="monospace">
            {val === 'auto' ? 'LSP/AST' : val}
          </text>
        </svg>
      );
    }

    case 'editor.glyphMargin': {
      const enabled = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width={enabled ? 36 : 22} height="120" fill={SVG_SIDE} />
          {enabled && (
            <>
              <circle cx="9" cy="34" r="4.5" fill="#e51400" />
              <circle cx="9" cy="68" r="4.5" fill={SVG_ACCENT} />
              <line x1="18" y1="0" x2="18" y2="120" stroke={SVG_BORDER} strokeWidth="1" />
            </>
          )}
          {[37, 54, 71, 88].map((y, idx) => (
            <text key={y} x={enabled ? 22 : 7} y={y} fill={SVG_FADED} fontSize="9" fontFamily="monospace">{idx + 1}</text>
          ))}
          {[30, 47, 64, 81].map((y, idx) => (
            <rect key={y} x={enabled ? 44 : 30} y={y} width={54 - idx * 6} height="7" rx="2" fill={SVG_TEXT} opacity="0.78" />
          ))}
        </svg>
      );
    }

    case 'editor.showUnused': {
      const dim = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <text x="12" y="34" fill={SVG_ACCENT} fontSize="10" fontFamily="monospace">const</text>
          <text x="48" y="34" fill={SVG_BRIGHT} fontSize="10" fontFamily="monospace">used</text>
          <text x="12" y="58" fill={SVG_FADED} opacity={dim ? 0.35 : 0.95} fontSize="10" fontFamily="monospace">const</text>
          <text x="48" y="58" fill={SVG_TEXT} opacity={dim ? 0.32 : 0.95} fontSize="10" fontFamily="monospace">unused</text>
          {dim && <line x1="48" y1="61" x2="86" y2="61" stroke={SVG_FADED} strokeWidth="1" strokeDasharray="2 2" />}
          <text x="12" y="84" fill={SVG_TEXT} fontSize="10" fontFamily="monospace">return used;</text>
        </svg>
      );
    }

    case 'editor.lightbulb.enabled': {
      const show = val !== 'off';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="26" height="120" fill={SVG_SIDE} />
          {show && (
            <g transform="translate(6, 26)">
              <circle cx="7" cy="6" r="5" fill="#f5c542" />
              <rect x="4.5" y="11" width="5" height="3" rx="1" fill="#d4a017" />
              {val === 'onCode' && <circle cx="14" cy="2" r="2.2" fill={SVG_ACCENT} />}
            </g>
          )}
          <rect x="34" y="30" width="66" height="7" rx="2" fill={SVG_TEXT} opacity="0.88" />
          <line x1="34" y1="40" x2="72" y2="40" stroke="#e5b822" strokeWidth="1.4" strokeDasharray="2 1" />
          <rect x="34" y="56" width="54" height="7" rx="2" fill={SVG_FADED} opacity="0.65" />
          <rect x="34" y="72" width="46" height="7" rx="2" fill={SVG_FADED} opacity="0.5" />
          <text x="34" y="102" fill={SVG_FADED} fontSize="10" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'editor.fontLigatures': {
      const on = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <text x="60" y="46" textAnchor="middle" fill={SVG_ACCENT} fontSize="22" fontWeight="700" fontFamily="monospace">
            {on ? '➔' : '=>'}
          </text>
          <text x="60" y="78" textAnchor="middle" fill={SVG_TEXT} fontSize="20" fontWeight="600" fontFamily="monospace">
            {on ? '≢' : '!=='}
          </text>
          <text x="60" y="104" textAnchor="middle" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">
            {on ? 'ligatures on' : 'raw glyphs'}
          </text>
        </svg>
      );
    }

    case 'editor.cursorStyle': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <text x="20" y="64" fill={SVG_FADED} fontSize="18" fontFamily="monospace">fn</text>
          {val === 'line' && <rect x="48" y="44" width="3" height="26" fill={SVG_ACCENT} />}
          {val === 'line-thin' && <rect x="48" y="44" width="1.3" height="26" fill={SVG_ACCENT} />}
          {val === 'block' && <rect x="48" y="44" width="14" height="26" fill={SVG_ACCENT} opacity="0.85" />}
          {val === 'block-outline' && <rect x="48" y="44" width="14" height="26" fill="none" stroke={SVG_ACCENT} strokeWidth="2" />}
          {val === 'underline' && <rect x="48" y="67" width="14" height="3.2" fill={SVG_ACCENT} />}
          {val === 'underline-thin' && <rect x="48" y="69" width="14" height="1.4" fill={SVG_ACCENT} />}
          <text x="50" y="64" fill={val === 'block' ? '#ffffff' : SVG_BRIGHT} fontSize="18" fontFamily="monospace">x</text>
          <text x="66" y="64" fill={SVG_FADED} fontSize="18" fontFamily="monospace">()</text>
        </svg>
      );
    }

    case 'editor.minimap.enabled': {
      const enabled = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {[20, 34, 48, 62, 76, 90].map((y, i) => (
            <rect key={y} x="12" y={y} width={48 + (i % 3) * 10} height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
          ))}
          {enabled && (
            <>
              <rect x="88" y="0" width="32" height="120" fill={SVG_SIDE} />
              <rect x="88" y="16" width="32" height="34" fill={SVG_ACCENT} opacity="0.18" />
              {[12, 20, 28, 36, 44, 52, 60, 68, 76, 84, 92, 100].map((y, i) => (
                <rect key={y} x="93" y={y} width={12 + (i % 4) * 3} height="3" rx="1" fill={i % 3 === 0 ? SVG_ACCENT : SVG_FADED} opacity="0.8" />
              ))}
            </>
          )}
        </svg>
      );
    }

    case 'editor.bracketPairColorization.enabled': {
      const colored = val === 'true';
      const c1 = colored ? '#ffd700' : SVG_TEXT;
      const c2 = colored ? '#da70d6' : SVG_TEXT;
      const c3 = colored ? '#179fff' : SVG_TEXT;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <text x="14" y="42" fill={c1} fontSize="14" fontWeight="700" fontFamily="monospace">{'{'}</text>
          <text x="28" y="42" fill={c2} fontSize="14" fontWeight="700" fontFamily="monospace">{'('}</text>
          <text x="42" y="42" fill={c3} fontSize="14" fontWeight="700" fontFamily="monospace">{'['}</text>
          <text x="58" y="42" fill={SVG_FADED} fontSize="12" fontFamily="monospace">i</text>
          <text x="70" y="42" fill={c3} fontSize="14" fontWeight="700" fontFamily="monospace">{']'}</text>
          <text x="84" y="42" fill={c2} fontSize="14" fontWeight="700" fontFamily="monospace">{')'}</text>
          <text x="98" y="42" fill={c1} fontSize="14" fontWeight="700" fontFamily="monospace">{'}'}</text>
          <rect x="18" y="64" width="84" height="6" rx="2" fill={SVG_FADED} opacity="0.4" />
          <rect x="26" y="78" width="60" height="6" rx="2" fill={colored ? SVG_ACCENT : SVG_FADED} opacity="0.6" />
        </svg>
      );
    }

    case 'editor.parameterHints.enabled': {
      const enabled = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {enabled && (
            <>
              <rect x="14" y="24" width="92" height="32" rx="4" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1" />
              <text x="20" y="39" fill={SVG_BRIGHT} fontSize="9.5" fontFamily="monospace">sum(</text>
              <text x="45" y="39" fill={SVG_ACCENT} fontSize="9.5" fontWeight="700" fontFamily="monospace">a: int</text>
              <text x="80" y="39" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">, b)</text>
              <rect x="20" y="45" width="54" height="4" rx="1.5" fill={SVG_FADED} opacity="0.6" />
            </>
          )}
          <text x="16" y="78" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">sum(12, |)</text>
        </svg>
      );
    }

    case 'editor.inlayHints.onClick': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {val === 'bubble' && (
            <>
              <rect x="22" y="22" width="76" height="26" rx="4" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1" />
              <text x="28" y="38" fill={SVG_BRIGHT} fontSize="9" fontFamily="monospace">type: number</text>
            </>
          )}
          <text x="12" y="70" fill={SVG_TEXT} fontSize="10.5" fontFamily="monospace">fn(</text>
          <rect x="33" y="57" width="38" height="16" rx="3" fill={SVG_ACCENT} opacity="0.22" stroke={val === 'none' ? 'transparent' : SVG_ACCENT} strokeWidth="0.8" />
          <text x="37" y="69" fill={SVG_ACCENT} fontSize="9.5" fontFamily="monospace">count:</text>
          <text x="75" y="70" fill={SVG_BRIGHT} fontSize="10.5" fontFamily="monospace">5)</text>
          {val === 'placeCursor' && <rect x="72" y="56" width="2" height="18" fill={SVG_BRIGHT} />}
          <text x="12" y="102" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'editor.scrollbar.vertical': {
      const hidden = val === 'hidden';
      const visible = val === 'visible';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {[18, 34, 50, 66, 82, 98].map((y, i) => (
            <rect key={y} x="12" y={y} width={58 + (i % 2) * 14} height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
          ))}
          {!hidden && (
            <>
              <rect x="104" y="6" width="10" height="108" rx="4" fill={SVG_SIDE} opacity={visible ? 0.9 : 0.45} />
              <rect x="105" y="18" width="8" height="38" rx="4" fill={visible ? SVG_ACCENT : SVG_FADED} opacity={visible ? 0.95 : 0.65} />
            </>
          )}
          <text x="12" y="112" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">v:{val}</text>
        </svg>
      );
    }

    case 'editor.scrollbar.horizontal': {
      const hidden = val === 'hidden';
      const visible = val === 'visible';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {[22, 38, 54, 70].map((y, i) => (
            <rect key={y} x="12" y={y} width={88 - i * 8} height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
          ))}
          {!hidden && (
            <>
              <rect x="6" y="102" width="108" height="10" rx="4" fill={SVG_SIDE} opacity={visible ? 0.9 : 0.45} />
              <rect x="16" y="103" width="44" height="8" rx="4" fill={visible ? SVG_ACCENT : SVG_FADED} opacity={visible ? 0.95 : 0.65} />
            </>
          )}
          <text x="12" y="92" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">h:{val}</text>
        </svg>
      );
    }

    case 'breadcrumbs.enabled': {
      const enabled = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="22" fill={SVG_SIDE} />
          <rect x="8" y="4" width="38" height="14" rx="2" fill={SVG_ACCENT} opacity="0.28" />
          {enabled && (
            <>
              <rect x="0" y="23" width="120" height="18" fill={SVG_SIDE} opacity="0.8" />
              <text x="8" y="35" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">src › ui › App.tsx</text>
            </>
          )}
          {[enabled ? 52 : 34, enabled ? 68 : 50, enabled ? 84 : 66].map((y, i) => (
            <rect key={y} x="12" y={y} width={72 - i * 12} height="6" rx="2" fill={SVG_TEXT} opacity="0.65" />
          ))}
        </svg>
      );
    }

    case 'workbench.statusBar.visible': {
      const visible = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
          {[28, 44, 60, 76].map((y, i) => (
            <rect key={y} x="12" y={y} width={68 - i * 8} height="6" rx="2" fill={SVG_TEXT} opacity="0.6" />
          ))}
          {visible && (
            <>
              <rect x="0" y="100" width="120" height="20" fill={SVG_ACCENT} opacity="0.88" />
              <circle cx="12" cy="110" r="3" fill="#ffffff" />
              <rect x="20" y="108" width="26" height="4" rx="1.5" fill="#ffffff" />
              <rect x="86" y="108" width="24" height="4" rx="1.5" fill="#ffffff" opacity="0.85" />
            </>
          )}
        </svg>
      );
    }

    case 'workbench.topBar.actions': {
      const iconCount = val === 'full' ? 5 : val === 'minimal' ? 2 : val === 'save-only' ? 1 : 0;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="18" width="120" height="24" fill={SVG_SIDE} />
          {/* Left hamburger + filename */}
          <rect x="8" y="26" width="10" height="2" fill={SVG_FADED} />
          <rect x="8" y="30" width="10" height="2" fill={SVG_FADED} />
          <rect x="24" y="27" width="32" height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
          {/* Right quick actions */}
          {Array.from({ length: iconCount }).map((_, idx) => (
            <rect
              key={idx}
              x={110 - (iconCount - idx) * 11}
              y="25"
              width="8"
              height="10"
              rx="2"
              fill={idx === 0 ? SVG_ACCENT : SVG_BRIGHT}
              opacity="0.88"
            />
          ))}
          {[56, 72, 88].map((y, i) => (
            <rect key={y} x="12" y={y} width={76 - i * 14} height="6" rx="2" fill={SVG_TEXT} opacity="0.45" />
          ))}
        </svg>
      );
    }

    default:
      return null;
  }
};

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
    description: 'Save, Rename, Terminal, Word Wrap, Sticky Scroll.',
    actions: [
      { id: 'title.actions.save_file', label: 'Save', icon: 'save', command: 'workbench.action.files.save', order: 9, when: "activeTabType == 'code'" },
      { id: 'title.actions.rename_file', label: 'Rename', icon: 'edit', command: 'workbench.action.renameActiveFile', order: 10, when: "activeTabType == 'code'" },
      { id: 'title.actions.open_terminal', label: 'Terminal', icon: 'terminal', command: 'termis.open.terminal', order: 11 },
      { id: 'title.actions.word_wrap', label: 'Word Wrap', icon: 'word-wrap', setting: 'editor.wordWrap', order: 12 },
      { id: 'title.actions.sticky_scroll', label: 'Sticky Scroll', icon: '', setting: 'editor.stickyScroll.enabled', order: 13 },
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
        renderOptionVisual={(opt) => (
          <SettingOptionVisualSvg settingId="workbench.topBar.actions" value={opt.value} />
        )}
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
