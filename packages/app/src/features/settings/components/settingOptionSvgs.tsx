// src/features/settings/components/settingOptionSvgs.tsx
// Theme-aware dynamic inline option SVGs for visual ImageSelect settings.

import React from 'react';

const SVG_BG = 'var(--ms-bg-main, #1e1e1e)';
const SVG_SIDE = 'var(--ms-bg-side, #252526)';
const SVG_TEXT = 'var(--ms-text-main, #d4d4d4)';
const SVG_FADED = 'var(--ms-text-faded, #858585)';
const SVG_BRIGHT = 'var(--ms-text-bright, #ffffff)';
const SVG_ACCENT = 'var(--ms-accent, #007acc)';
const SVG_BORDER = 'var(--ms-border-light, #3a3a3a)';

export function getSettingOptionSvg(
  settingId: string,
  rawValue: string | number | boolean,
): React.ReactNode | null {
  const val = String(rawValue);

  switch (settingId) {
    case 'editor.indentSize': {
      const cols = val === 'tabSize' ? 2 : Math.max(1, Math.min(8, Number(val) || 2));
      const indentPx = cols * 6;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="10" y="14" width="60" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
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
          {[14, 22, 30].map((x) => (
            <circle key={x} cx={x} cy="53" r="1.8" fill={showLeading ? SVG_ACCENT : 'transparent'} />
          ))}
          <rect x="36" y="49" width="22" height="8" rx="2" fill={SVG_TEXT} opacity="0.9" />
          {[62, 68].map((x) => (
            <circle key={x} cx={x} cy="53" r="1.8" fill={showMid || showBoundary ? SVG_ACCENT : 'transparent'} />
          ))}
          <rect x="74" y="49" width="18" height="8" rx="2" fill={SVG_TEXT} opacity="0.9" />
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
          <rect x="8" y="26" width="10" height="2" fill={SVG_FADED} />
          <rect x="8" y="30" width="10" height="2" fill={SVG_FADED} />
          <rect x="24" y="27" width="32" height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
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

    case 'termis.defaultLocation': {
      if (val === 'bottom-floating') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            {[24, 36, 48, 60, 72, 84].map((y, i) => (
              <rect key={y} x="10" y={y} width={78 - (i % 3) * 14} height="5" rx="1.5" fill={SVG_TEXT} opacity={y >= 60 ? 0.25 : 0.55} />
            ))}
            <rect x="6" y="64" width="108" height="52" rx="6" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.4" />
            <rect x="48" y="68" width="24" height="3" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
            <text x="14" y="86" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">$ float</text>
            <rect x="14" y="94" width="60" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="14" y="103" width="44" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
          </svg>
        );
      }
      if (val === 'bottom') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            {[24, 34, 44].map((y, i) => (
              <rect key={y} x="10" y={y} width={70 - i * 12} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.6" />
            ))}
            <rect x="0" y="60" width="120" height="60" fill={SVG_SIDE} />
            <line x1="0" y1="60" x2="120" y2="60" stroke={SVG_ACCENT} strokeWidth="1.6" />
            <rect x="48" y="63" width="24" height="3" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
            <text x="10" y="82" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">$ dock</text>
            <rect x="10" y="91" width="62" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="10" y="101" width="46" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
          </svg>
        );
      }
      if (val === 'top') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            <rect x="0" y="16" width="120" height="52" fill={SVG_SIDE} />
            <text x="10" y="34" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">$ top</text>
            <rect x="10" y="42" width="62" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="10" y="51" width="46" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
            <line x1="0" y1="68" x2="120" y2="68" stroke={SVG_ACCENT} strokeWidth="1.6" />
            <rect x="48" y="63" width="24" height="3" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
            {[78, 90, 102].map((y, i) => (
              <rect key={y} x="10" y={y} width={72 - i * 12} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.6" />
            ))}
          </svg>
        );
      }
      if (val === 'right') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="68" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="28" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            {[26, 38, 50, 62, 74, 86].map((y, i) => (
              <rect key={y} x="8" y={y} width={48 - (i % 3) * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.58" />
            ))}
            <rect x="68" y="0" width="52" height="120" fill={SVG_SIDE} />
            <line x1="68" y1="0" x2="68" y2="120" stroke={SVG_ACCENT} strokeWidth="1.6" />
            <rect x="70" y="48" width="3" height="24" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
            <text x="77" y="26" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">$ ide</text>
            <rect x="77" y="36" width="34" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="77" y="46" width="26" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
            <rect x="77" y="56" width="30" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
          </svg>
        );
      }
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
          <rect x="6" y="4" width="32" height="10" rx="2" fill={SVG_FADED} opacity="0.22" />
          <rect x="42" y="4" width="36" height="10" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          <rect x="6" y="24" width="108" height="88" rx="4" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
          <text x="14" y="42" fill={SVG_ACCENT} fontSize="9.5" fontWeight="700" fontFamily="monospace">$ npm run dev</text>
          <rect x="14" y="50" width="70" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
          <rect x="14" y="61" width="52" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
          <rect x="14" y="72" width="64" height="5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
        </svg>
      );
    }

    case 'termis.minimizeMode': {
      const isFloating = val === 'floating';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
          {[24, 38, 52, 66, 80].map((y, i) => (
            <rect key={y} x="10" y={y} width={72 - (i % 3) * 14} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.52" />
          ))}
          {!isFloating ? (
            <>
              <rect x="0" y="96" width="120" height="24" fill={SVG_SIDE} />
              <line x1="0" y1="96" x2="120" y2="96" stroke={SVG_ACCENT} strokeWidth="1.4" />
              <text x="8" y="111" fill={SVG_FADED} fontSize="7" fontFamily="monospace">PROB</text>
              <text x="33" y="111" fill={SVG_FADED} fontSize="7" fontFamily="monospace">OUT</text>
              <text x="54" y="111" fill={SVG_BRIGHT} fontSize="7" fontWeight="700" fontFamily="monospace">TERM</text>
              <line x1="53" y1="115" x2="74" y2="115" stroke={SVG_ACCENT} strokeWidth="1.5" />
              <path d="M104 110 L108 106 L112 110" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <rect x="78" y="76" width="32" height="32" rx="10" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.6" />
              <text x="86" y="96" fill={SVG_ACCENT} fontSize="13" fontWeight="700" fontFamily="monospace">&gt;_</text>
              <circle cx="104" cy="82" r="2.5" fill="#4ec9b0" />
            </>
          )}
        </svg>
      );
    }

    case 'terminal.integrated.theme': {
      const palettes: Record<string, { bg: string; bar: string; prompt: string; fg: string; ok: string; err: string }> = {
        mscode:    { bg: '#14161c', bar: '#1c1f28', prompt: '#569cd6', fg: '#d4d4d4', ok: '#4ec9b0', err: '#f14c4c' },
        vscode:    { bg: '#1e1e1e', bar: '#252526', prompt: '#3b8eea', fg: '#cccccc', ok: '#23d18b', err: '#f14c4c' },
        light:     { bg: '#ffffff', bar: '#f3f3f3', prompt: '#0451a5', fg: '#333333', ok: '#008000', err: '#cd3131' },
        dracula:   { bg: '#282a36', bar: '#21222c', prompt: '#bd93f9', fg: '#f8f8f2', ok: '#50fa7b', err: '#ff5555' },
        nord:      { bg: '#2e3440', bar: '#3b4252', prompt: '#88c0d0', fg: '#d8dee9', ok: '#a3be8c', err: '#bf616a' },
        onedark:   { bg: '#282c34', bar: '#21252b', prompt: '#61afef', fg: '#abb2bf', ok: '#98c379', err: '#e06c75' },
        solarized: { bg: '#002b36', bar: '#073642', prompt: '#268bd2', fg: '#839496', ok: '#859900', err: '#dc322f' },
      };
      const p = palettes[val] ?? palettes.mscode!;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={p.bg} />
          <rect x="0" y="0" width="120" height="20" fill={p.bar} />
          <circle cx="12" cy="10" r="3" fill={p.err} opacity="0.85" />
          <circle cx="22" cy="10" r="3" fill="#e5b822" opacity="0.85" />
          <circle cx="32" cy="10" r="3" fill={p.ok} opacity="0.85" />
          <text x="10" y="40" fill={p.prompt} fontSize="10" fontWeight="700" fontFamily="monospace">~$</text>
          <text x="27" y="40" fill={p.fg} fontSize="10" fontFamily="monospace">git status</text>
          <rect x="10" y="50" width="62" height="6" rx="2" fill={p.ok} opacity="0.88" />
          <rect x="10" y="62" width="48" height="6" rx="2" fill={p.fg} opacity="0.55" />
          <rect x="10" y="74" width="38" height="6" rx="2" fill={p.err} opacity="0.85" />
          <text x="10" y="98" fill={p.prompt} fontSize="10" fontWeight="700" fontFamily="monospace">~$</text>
          <rect x="27" y="88" width="6" height="12" fill={p.prompt} />
        </svg>
      );
    }

    case 'terminal.integrated.cursorStyle': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
          <text x="10" y="56" fill={SVG_ACCENT} fontSize="14" fontWeight="700" fontFamily="monospace">$</text>
          <text x="24" y="56" fill={SVG_TEXT} fontSize="14" fontFamily="monospace">ls </text>
          {val === 'block' && <rect x="52" y="40" width="12" height="22" fill={SVG_ACCENT} opacity="0.88" />}
          {val === 'underline' && <rect x="52" y="59" width="12" height="3.2" fill={SVG_ACCENT} />}
          {val === 'bar' && <rect x="52" y="40" width="3" height="22" fill={SVG_ACCENT} />}
          <text x="54" y="56" fill={val === 'block' ? '#ffffff' : SVG_BRIGHT} fontSize="14" fontFamily="monospace">-</text>
          <text x="66" y="56" fill={SVG_TEXT} fontSize="14" fontFamily="monospace">la</text>
          <text x="10" y="96" fill={SVG_FADED} fontSize="10" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'workbench.statusBar.position': {
      const isTop = val === 'top';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
          <rect x="0" y={isTop ? 19 : 102} width="120" height="18" fill={SVG_ACCENT} opacity="0.9" />
          <circle cx="12" cy={isTop ? 28 : 111} r="3" fill="#ffffff" />
          <rect x="20" y={isTop ? 26 : 109} width="26" height="4" rx="1.5" fill="#ffffff" />
          <rect x="88" y={isTop ? 26 : 109} width="22" height="4" rx="1.5" fill="#ffffff" opacity="0.85" />
          {[isTop ? 50 : 32, isTop ? 66 : 48, isTop ? 82 : 64].map((y, i) => (
            <rect key={y} x="12" y={y} width={68 - i * 10} height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
          ))}
        </svg>
      );
    }

    case 'workbench.sidebar.clickOutsideAction': {
      const isAuto = val === 'auto';
      const rail = val === 'collapse';
      const keep = val === 'none' || isAuto;
      const sideW = keep ? 44 : rail ? 16 : 0;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {sideW > 0 && <rect x="0" y="0" width={sideW} height="120" fill={SVG_SIDE} />}
          {keep && (
            <>
              <rect x="6" y="18" width="28" height="5" rx="1.5" fill={SVG_ACCENT} opacity="0.8" />
              <rect x="6" y="30" width="22" height="5" rx="1.5" fill={SVG_FADED} opacity="0.6" />
              <rect x="6" y="42" width="26" height="5" rx="1.5" fill={SVG_FADED} opacity="0.6" />
              {isAuto && (
                <text x="22" y="106" textAnchor="middle" fill={SVG_ACCENT} fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">
                  AUTO
                </text>
              )}
            </>
          )}
          {rail && (
            <>
              <rect x="4" y="18" width="8" height="8" rx="2" fill={SVG_ACCENT} opacity="0.85" />
              <rect x="4" y="32" width="8" height="8" rx="2" fill={SVG_FADED} opacity="0.6" />
              <rect x="4" y="46" width="8" height="8" rx="2" fill={SVG_FADED} opacity="0.6" />
            </>
          )}
          {[22, 38, 54, 70].map((y, i) => (
            <rect key={y} x={sideW + 10} y={y} width={Math.max(24, 92 - sideW - i * 8)} height="6" rx="2" fill={SVG_TEXT} opacity="0.6" />
          ))}
          <circle cx={sideW + 46} cy="88" r="7" fill={SVG_ACCENT} opacity="0.22" stroke={SVG_ACCENT} strokeWidth="1.2" />
          <circle cx={sideW + 46} cy="88" r="2.2" fill={SVG_ACCENT} />
        </svg>
      );
    }

    case 'editor.cursorBlinking': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="56" y="22" width="4" height="32" rx="1" fill={SVG_ACCENT} />
          {val === 'expand' && (
            <>
              <rect x="46" y="28" width="3" height="20" rx="1" fill={SVG_ACCENT} opacity="0.35" />
              <rect x="67" y="28" width="3" height="20" rx="1" fill={SVG_ACCENT} opacity="0.35" />
            </>
          )}
          {val === 'blink' && (
            <path d="M16 82 L36 82 L36 66 L58 66 L58 82 L80 82 L80 66 L104 66" fill="none" stroke={SVG_ACCENT} strokeWidth="2" />
          )}
          {val === 'smooth' && (
            <path d="M16 82 C30 82, 34 66, 48 66 C62 66, 66 82, 80 82 C94 82, 96 66, 104 66" fill="none" stroke={SVG_ACCENT} strokeWidth="2" />
          )}
          {val === 'phase' && (
            <path d="M16 82 L28 82 C36 82, 40 66, 48 66 L68 66 C76 66, 80 82, 88 82 L104 82" fill="none" stroke={SVG_ACCENT} strokeWidth="2" />
          )}
          {val === 'expand' && (
            <path d="M16 74 L38 64 L60 74 L82 84 L104 74" fill="none" stroke={SVG_ACCENT} strokeWidth="2" />
          )}
          {val === 'solid' && (
            <line x1="16" y1="68" x2="104" y2="68" stroke={SVG_ACCENT} strokeWidth="2.4" />
          )}
          <text x="60" y="106" textAnchor="middle" fill={SVG_FADED} fontSize="10" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'editor.renderLineHighlight': {
      const hlGutter = val === 'gutter' || val === 'all';
      const hlLine = val === 'line' || val === 'all';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="24" height="120" fill={SVG_SIDE} />
          {hlGutter && <rect x="0" y="45" width="24" height="18" fill={SVG_ACCENT} opacity="0.28" />}
          {hlLine && <rect x="24" y="45" width="96" height="18" fill={SVG_ACCENT} opacity="0.18" />}
          {hlLine && <line x1="24" y1="45" x2="120" y2="45" stroke={SVG_ACCENT} strokeWidth="0.9" opacity="0.6" />}
          {hlLine && <line x1="24" y1="63" x2="120" y2="63" stroke={SVG_ACCENT} strokeWidth="0.9" opacity="0.6" />}
          {[28, 57, 86].map((y, idx) => (
            <text key={y} x="12" y={y} textAnchor="middle" fill={idx === 1 && hlGutter ? SVG_BRIGHT : SVG_FADED} fontSize="9.5" fontFamily="monospace">
              {idx + 1}
            </text>
          ))}
          {[21, 50, 79].map((y, idx) => (
            <rect key={y} x="32" y={y} width={idx === 1 ? 74 : 52} height="7" rx="2" fill={idx === 1 ? SVG_BRIGHT : SVG_TEXT} opacity={idx === 1 ? 0.9 : 0.6} />
          ))}
        </svg>
      );
    }

    case 'editor.guides.indentation': {
      const on = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="12" y="16" width="56" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
          {on && (
            <>
              <line x1="16" y1="26" x2="16" y2="94" stroke={SVG_FADED} strokeWidth="1" opacity="0.55" />
              <line x1="34" y1="42" x2="34" y2="80" stroke={SVG_ACCENT} strokeWidth="1.4" opacity="0.85" />
            </>
          )}
          <rect x="28" y="32" width="58" height="7" rx="2" fill={SVG_TEXT} opacity="0.85" />
          <rect x="44" y="48" width="54" height="7" rx="2" fill={SVG_TEXT} opacity="0.7" />
          <rect x="44" y="64" width="42" height="7" rx="2" fill={SVG_TEXT} opacity="0.7" />
          <rect x="28" y="80" width="28" height="7" rx="2" fill={SVG_TEXT} opacity="0.85" />
          <rect x="12" y="96" width="18" height="7" rx="2" fill={SVG_ACCENT} opacity="0.85" />
        </svg>
      );
    }

    case 'editor.errorLens.enabled': {
      const on = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {on && <rect x="0" y="42" width="120" height="22" fill="#e51400" opacity="0.16" />}
          <rect x="10" y="24" width="56" height="6" rx="2" fill={SVG_TEXT} opacity="0.6" />
          <rect x="10" y="48" width="38" height="7" rx="2" fill={SVG_BRIGHT} opacity="0.9" />
          <path d="M10 58 Q14 55 18 58 T26 58 T34 58 T42 58 T48 58" fill="none" stroke="#f14c4c" strokeWidth="1.5" />
          {on && (
            <text x="53" y="56" fill="#ff7b72" fontSize="8.5" fontFamily="monospace">Missing ';'</text>
          )}
          <rect x="10" y="74" width="64" height="6" rx="2" fill={SVG_TEXT} opacity="0.55" />
        </svg>
      );
    }

    case 'editor.wrappingIndent': {
      const wrapX = val === 'none' ? 12 : val === 'same' ? 28 : 44;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="12" y="18" width="44" height="6" rx="2" fill={SVG_FADED} opacity="0.6" />
          <rect x="28" y="34" width="80" height="7" rx="2" fill={SVG_ACCENT} opacity="0.9" />
          <rect x={wrapX} y="49" width={Math.max(36, 104 - wrapX)} height="7" rx="2" fill={SVG_TEXT} opacity="0.8" />
          <rect x={wrapX} y="64" width="46" height="7" rx="2" fill={SVG_TEXT} opacity="0.65" />
          <line x1={wrapX} y1="45" x2={wrapX} y2="75" stroke={SVG_ACCENT} strokeWidth="1.2" strokeDasharray="2 2" />
          <text x="12" y="102" fill={SVG_FADED} fontSize="10" fontFamily="monospace">{val}</text>
        </svg>
      );
    }

    case 'files.externalChangeDiffBase': {
      if (val === 'disk') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="8" y="14" width="104" height="28" rx="4" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
            <text x="14" y="25" fill={SVG_FADED} fontSize="8" fontFamily="monospace">BASE: DISK</text>
            <text x="14" y="37" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">abc</text>
            <path d="M60 45 L60 55 M56 51 L60 56 L64 51" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
            <rect x="8" y="60" width="104" height="32" rx="4" fill={SVG_SIDE} stroke="#3fb950" strokeWidth="1.2" />
            <text x="14" y="72" fill="#3fb950" fontSize="8" fontWeight="700" fontFamily="monospace">UPDATED: EDITOR</text>
            <text x="14" y="85" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">abc</text>
            <rect x="35" y="74" width="14" height="14" rx="2" fill="#3fb950" opacity="0.28" />
            <text x="38" y="85" fill="#56d364" fontSize="11" fontWeight="700" fontFamily="monospace">+d</text>
            <text x="60" y="109" textAnchor="middle" fill={SVG_FADED} fontSize="9" fontFamily="monospace">Disk → Editor</text>
          </svg>
        );
      }
      if (val === 'timestamp') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <circle cx="60" cy="34" r="18" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.6" />
            <line x1="60" y1="34" x2="60" y2="23" stroke={SVG_BRIGHT} strokeWidth="1.8" strokeLinecap="round" />
            <line x1="60" y1="34" x2="69" y2="38" stroke={SVG_ACCENT} strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="60" cy="34" r="2" fill={SVG_ACCENT} />
            <rect x="8" y="62" width="44" height="26" rx="4" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
            <text x="30" y="73" textAnchor="middle" fill={SVG_FADED} fontSize="7.5" fontFamily="monospace">OLDER</text>
            <text x="30" y="83" textAnchor="middle" fill={SVG_TEXT} fontSize="8.5" fontWeight="700" fontFamily="monospace">BASE</text>
            <path d="M55 75 L64 75 M61 71 L65 75 L61 79" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
            <rect x="68" y="62" width="44" height="26" rx="4" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
            <text x="90" y="73" textAnchor="middle" fill={SVG_ACCENT} fontSize="7.5" fontWeight="700" fontFamily="monospace">LATEST</text>
            <text x="90" y="83" textAnchor="middle" fill={SVG_BRIGHT} fontSize="8.5" fontWeight="700" fontFamily="monospace">NEW</text>
            <text x="60" y="109" textAnchor="middle" fill={SVG_FADED} fontSize="9" fontFamily="monospace">by mtime</text>
          </svg>
        );
      }
      // Default: 'editor' (Editor as Base, Disk as Updated)
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="14" width="104" height="28" rx="4" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
          <text x="14" y="25" fill={SVG_FADED} fontSize="8" fontFamily="monospace">BASE: EDITOR</text>
          <text x="14" y="37" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">abcd</text>
          <path d="M60 45 L60 55 M56 51 L60 56 L64 51" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
          <rect x="8" y="60" width="104" height="32" rx="4" fill={SVG_SIDE} stroke="#f14c4c" strokeWidth="1.2" />
          <text x="14" y="72" fill="#f48771" fontSize="8" fontWeight="700" fontFamily="monospace">UPDATED: DISK</text>
          <text x="14" y="85" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">ab</text>
          <rect x="30" y="74" width="14" height="14" rx="2" fill="#f14c4c" opacity="0.28" />
          <text x="33" y="85" fill="#ff7b72" fontSize="11" fontWeight="700" fontFamily="monospace">-c</text>
          <text x="47" y="85" fill={SVG_TEXT} fontSize="11" fontFamily="monospace">d</text>
          <text x="60" y="109" textAnchor="middle" fill={SVG_FADED} fontSize="9" fontFamily="monospace">Editor → Disk</text>
        </svg>
      );
    }

    case 'editor.diagnostics.underlineStyle': {
      const errColor = '#f14c4c';
      const warnColor = '#cca700';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect width="18" height="120" fill={SVG_SIDE} />
          <text x="9" y="28" textAnchor="middle" fill={SVG_FADED} fontSize="8" fontFamily="monospace">1</text>
          <text x="9" y="54" textAnchor="middle" fill={SVG_FADED} fontSize="8" fontFamily="monospace">2</text>
          <text x="9" y="80" textAnchor="middle" fill={SVG_FADED} fontSize="8" fontFamily="monospace">3</text>
          <text x="26" y="28" fill={SVG_FADED} fontSize="9.5" fontFamily="monospace">let ok = 1;</text>

          {val === 'highlight' && (
            <>
              <rect x="24" y="42" width="76" height="16" rx="2.5" fill={errColor} opacity="0.22" stroke={errColor} strokeWidth="0.9" strokeOpacity="0.65" />
              <rect x="24" y="68" width="56" height="16" rx="2.5" fill={warnColor} opacity="0.18" stroke={warnColor} strokeWidth="0.8" strokeOpacity="0.6" />
            </>
          )}

          <text x="26" y="54" fill={SVG_BRIGHT} fontSize="10.5" fontFamily="monospace">badToken()</text>
          <text x="26" y="80" fill={SVG_TEXT} fontSize="10" fontFamily="monospace">unusedVar</text>

          {val === 'squiggle-xs' && (
            <>
              <path
                d="M26 58 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2 l2 -2 l2 2"
                fill="none"
                stroke={errColor}
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M26 84 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8 l2 1.8 l2 -1.8"
                fill="none"
                stroke={warnColor}
                strokeWidth="1.15"
              />
            </>
          )}

          {val === 'squiggle-sm' && (
            <>
              <path
                d="M26 58 q2 -2.5 4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0"
                fill="none"
                stroke={errColor}
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M26 84 q2 -2 4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0 t4 0"
                fill="none"
                stroke={warnColor}
                strokeWidth="1.35"
              />
            </>
          )}

          {val === 'squiggle' && (
            <>
              <path
                d="M26 58 Q30 54 34 58 T42 58 T50 58 T58 58 T66 58 T74 58 T82 58 T90 58 T98 58"
                fill="none"
                stroke={errColor}
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M26 84 Q30 81 34 84 T42 84 T50 84 T58 84 T66 84 T74 84 T82 84"
                fill="none"
                stroke={warnColor}
                strokeWidth="1.6"
              />
            </>
          )}

          {val === 'solid' && (
            <>
              <line x1="26" y1="58" x2="98" y2="58" stroke={errColor} strokeWidth="2.1" strokeLinecap="round" />
              <line x1="26" y1="84" x2="82" y2="84" stroke={warnColor} strokeWidth="1.8" strokeLinecap="round" />
            </>
          )}

          {val === 'double' && (
            <>
              <line x1="26" y1="57" x2="98" y2="57" stroke={errColor} strokeWidth="1.45" />
              <line x1="26" y1="60.5" x2="98" y2="60.5" stroke={errColor} strokeWidth="1.45" />
              <line x1="26" y1="83" x2="82" y2="83" stroke={warnColor} strokeWidth="1.3" />
              <line x1="26" y1="86" x2="82" y2="86" stroke={warnColor} strokeWidth="1.3" />
            </>
          )}

          {val === 'dashed' && (
            <>
              <line x1="26" y1="58" x2="98" y2="58" stroke={errColor} strokeWidth="2" strokeDasharray="6 3.5" />
              <line x1="26" y1="84" x2="82" y2="84" stroke={warnColor} strokeWidth="1.8" strokeDasharray="5 3" />
            </>
          )}

          <text x="60" y="106" textAnchor="middle" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
            {val}
          </text>
        </svg>
      );
    }

    case 'editor.showFoldingControls': {
      const never = val === 'never';
      const hover = val === 'mouseover';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect width="28" height="120" fill={SVG_SIDE} />
          {[24, 48, 72, 96].map((y, idx) => (
            <g key={y}>
              <text x="9" y={y + 4} textAnchor="middle" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
                {idx + 1}
              </text>
              {!never && (idx === 0 || !hover) && (
                <path
                  d={idx === 0 ? `M18 ${y - 2} l3 4 l3 -4` : `M19 ${y - 3} l3 3 l-3 3`}
                  fill="none"
                  stroke={idx === 0 ? SVG_ACCENT : SVG_FADED}
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  opacity={hover ? 0.95 : 0.85}
                />
              )}
              <rect x="34" y={y - 3} width={idx === 1 ? 58 : idx === 2 ? 48 : 66} height="6" rx="2" fill={SVG_TEXT} opacity="0.7" />
            </g>
          ))}
          {hover && (
            <circle cx="21" cy="24" r="8" fill={SVG_ACCENT} opacity="0.16" />
          )}
        </svg>
      );
    }

    case 'editor.cursorSurroundingLinesStyle': {
      const isAll = val === 'all';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="12" width="104" height="22" rx="3" fill={SVG_ACCENT} opacity={isAll ? 0.2 : 0.1} />
          <rect x="8" y="86" width="104" height="22" rx="3" fill={SVG_ACCENT} opacity={isAll ? 0.2 : 0.1} />
          <rect x="14" y="49" width="92" height="22" rx="3" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
          <rect x="20" y="55" width="2.2" height="10" fill={SVG_ACCENT} />
          <rect x="26" y="57" width="54" height="6" rx="2" fill={SVG_TEXT} opacity="0.85" />
          <text x="60" y="26" textAnchor="middle" fill={SVG_ACCENT} fontSize="8" fontFamily="monospace">
            {isAll ? 'ALWAYS BUFFER' : 'CMD BUFFER'}
          </text>
          <text x="60" y="100" textAnchor="middle" fill={SVG_FADED} fontSize="8" fontFamily="monospace">
            {isAll ? 'scroll & keys' : 'keys only'}
          </text>
        </svg>
      );
    }

    case 'editor.cursorSmoothCaretAnimation': {
      const isOff = val === 'off';
      const isExplicit = val === 'explicit';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="12" y="42" width="96" height="28" rx="4" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
          {!isOff && (
            <>
              <rect x="28" y="48" width="2" height="16" fill={SVG_ACCENT} opacity="0.22" />
              <rect x="46" y="48" width="2" height="16" fill={SVG_ACCENT} opacity="0.48" />
              <path
                d={isExplicit ? 'M32 56 H64' : 'M26 56 Q46 46 66 56'}
                fill="none"
                stroke={SVG_ACCENT}
                strokeWidth="1.3"
                strokeDasharray="2.5 2"
              />
            </>
          )}
          <rect x="68" y="47" width="3" height="18" rx="1" fill={SVG_ACCENT} />
          <text x="60" y="94" textAnchor="middle" fill={SVG_FADED} fontSize="9" fontFamily="monospace">
            {val}
          </text>
        </svg>
      );
    }

    case 'editor.minimap.side': {
      const left = val === 'left';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x={left ? 6 : 94} y="6" width="20" height="108" rx="3" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" />
          <rect x={left ? 8 : 96} y="24" width="16" height="24" rx="2" fill={SVG_ACCENT} opacity="0.28" />
          {[18, 30, 42, 54, 66, 78].map((y, idx) => (
            <rect
              key={y}
              x={left ? 34 : 12}
              y={y}
              width={idx % 2 === 0 ? 58 : 42}
              height="5.5"
              rx="2"
              fill={SVG_TEXT}
              opacity="0.65"
            />
          ))}
        </svg>
      );
    }

    case 'editor.minimap.showSlider': {
      const always = val === 'always';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="86" y="6" width="28" height="108" rx="3" fill={SVG_SIDE} />
          <rect
            x="88"
            y="28"
            width="24"
            height="34"
            rx="3"
            fill={SVG_ACCENT}
            opacity={always ? 0.42 : 0.16}
            stroke={SVG_ACCENT}
            strokeWidth={always ? 1.4 : 0.8}
            strokeDasharray={always ? undefined : '2.5 2'}
          />
          {[18, 32, 46, 60, 74, 88].map((y) => (
            <rect key={y} x="12" y={y} width="62" height="5.5" rx="2" fill={SVG_TEXT} opacity="0.55" />
          ))}
          <text x="43" y="108" textAnchor="middle" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
            {always ? 'always' : 'hover'}
          </text>
        </svg>
      );
    }

    case 'terminal.integrated.cursorBlink': {
      const blinking = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="18" width="104" height="84" rx="5" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
          <text x="16" y="42" fill={SVG_ACCENT} fontSize="10" fontFamily="monospace">~/app $</text>
          <text x="16" y="66" fill={SVG_BRIGHT} fontSize="11" fontFamily="monospace">$ dev</text>
          <rect x="54" y="54" width="8" height="14" rx="1" fill={SVG_ACCENT} opacity={blinking ? 0.55 : 0.95} />
          {blinking && (
            <rect x="52" y="52" width="12" height="18" rx="2" fill="none" stroke={SVG_ACCENT} strokeWidth="1" strokeDasharray="2 2" />
          )}
          <text x="60" y="90" textAnchor="middle" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
            {blinking ? 'blinking' : 'steady solid'}
          </text>
        </svg>
      );
    }

    case 'workbench.statusBar.overflow': {
      const more = val === 'more';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="76" width="104" height="22" rx="3" fill={SVG_ACCENT} opacity="0.9" />
          <rect x="14" y="83" width="24" height="8" rx="2" fill="#ffffff" opacity="0.85" />
          <rect x="44" y="83" width="22" height="8" rx="2" fill="#ffffff" opacity="0.65" />
          {more ? (
            <>
              <circle cx="92" cy="87" r="1.8" fill="#ffffff" />
              <circle cx="98" cy="87" r="1.8" fill="#ffffff" />
              <circle cx="104" cy="87" r="1.8" fill="#ffffff" />
              <rect x="66" y="40" width="44" height="32" rx="3" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
              <rect x="72" y="48" width="32" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.7" />
              <rect x="72" y="59" width="24" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.7" />
            </>
          ) : (
            <>
              <rect x="72" y="83" width="22" height="8" rx="2" fill="#ffffff" opacity="0.55" />
              <path d="M98 87 H108 M104 83 l4 4 l-4 4" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
              <text x="60" y="52" textAnchor="middle" fill={SVG_FADED} fontSize="9" fontFamily="monospace">← scroll →</text>
            </>
          )}
        </svg>
      );
    }

    case 'workbench.explorer.dragAndDropWithoutSelection': {
      const direct = val === 'true';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="10" width="104" height="100" rx="5" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
          {/* Folder destination */}
          <rect x="14" y="18" width="92" height="22" rx="3" fill={SVG_BG} stroke={SVG_ACCENT} strokeOpacity="0.45" strokeDasharray="3 2" />
          <path d="M22 25 h7 l2 2 h9 v9 h-18 z" fill={SVG_ACCENT} opacity="0.7" />
          <rect x="46" y="27" width="34" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.75" />

          {/* Source file row */}
          <rect
            x="14"
            y="48"
            width="92"
            height="24"
            rx="3"
            fill={direct ? SVG_BG : SVG_ACCENT}
            fillOpacity={direct ? 1 : 0.2}
            stroke={SVG_ACCENT}
            strokeWidth={direct ? 1 : 1.4}
          />
          {!direct ? (
            <>
              <rect x="20" y="54" width="11" height="11" rx="2" fill={SVG_ACCENT} />
              <path d="M22.5 59.5 l2 2 l4 -4.5" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </>
          ) : (
            <>
              <circle cx="23" cy="57" r="1.3" fill={SVG_ACCENT} />
              <circle cx="27" cy="57" r="1.3" fill={SVG_ACCENT} />
              <circle cx="23" cy="62" r="1.3" fill={SVG_ACCENT} />
              <circle cx="27" cy="62" r="1.3" fill={SVG_ACCENT} />
            </>
          )}
          <rect x="37" y="57" width="44" height="6" rx="1.5" fill={SVG_BRIGHT} opacity="0.9" />
          {/* Move arrow up to folder */}
          <path d="M94 56 V31 M90 35 l4 -4 l4 4" fill="none" stroke={SVG_ACCENT} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />

          {/* Second idle row */}
          <rect x="14" y="78" width="92" height="18" rx="3" fill={SVG_BG} opacity="0.65" />
          <rect x="22" y="85" width="48" height="5" rx="1.5" fill={SVG_FADED} opacity="0.6" />
          <text x="60" y="106" textAnchor="middle" fill={SVG_FADED} fontSize="8" fontFamily="monospace">
            {direct ? 'drag any item' : 'select first'}
          </text>
        </svg>
      );
    }

    case 'workbench.contextMenu.animation': {
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {/* Anchor dot */}
          <circle cx="22" cy="18" r="3" fill={SVG_ACCENT} />

          {val === 'scale' && (
            <>
              <rect x="24" y="20" width="52" height="44" rx="4" fill="none" stroke={SVG_ACCENT} strokeWidth="1" strokeDasharray="3 2" opacity="0.45" />
              <rect x="24" y="20" width="76" height="68" rx="5" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.4" />
              <path d="M84 72 L94 82 M94 74 L94 82 L86 82" fill="none" stroke={SVG_ACCENT} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </>
          )}

          {val === 'slide' && (
            <>
              <rect x="22" y="16" width="76" height="62" rx="5" fill={SVG_SIDE} opacity="0.3" stroke={SVG_BORDER} strokeWidth="1" strokeDasharray="3 2" />
              <rect x="22" y="28" width="76" height="64" rx="5" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.4" />
              <path d="M60 12 V24 M56 20 L60 25 L64 20" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </>
          )}

          {val === 'fade' && (
            <>
              <rect x="22" y="22" width="76" height="68" rx="5" fill={SVG_SIDE} opacity="0.4" />
              <rect x="22" y="22" width="76" height="68" rx="5" fill={SVG_SIDE} opacity="0.92" stroke={SVG_ACCENT} strokeWidth="1.3" strokeDasharray="4 2" />
              <circle cx="88" cy="32" r="5" fill={SVG_ACCENT} opacity="0.22" />
              <circle cx="88" cy="32" r="2.6" fill={SVG_ACCENT} opacity="0.65" />
            </>
          )}

          {val === 'spring' && (
            <>
              <rect x="20" y="19" width="80" height="72" rx="6" fill="none" stroke={SVG_ACCENT} strokeWidth="1" opacity="0.35" />
              <rect x="23" y="22" width="74" height="66" rx="5" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.5" />
              <path d="M74 78 Q80 68 86 76 T94 72" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
            </>
          )}

          {val === 'none' && (
            <>
              <rect x="22" y="22" width="76" height="68" rx="5" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1.3" />
              <path d="M84 30 L90 30 L85 38 L91 38 L83 47" fill="none" stroke={SVG_ACCENT} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </>
          )}

          {/* Menu rows inside preview panel */}
          <rect x="30" y="34" width="44" height="6" rx="2" fill={SVG_BRIGHT} opacity="0.88" />
          <rect x="30" y="48" width="54" height="11" rx="2.5" fill={SVG_ACCENT} opacity="0.24" />
          <rect x="34" y="51" width="36" height="5" rx="1.5" fill={SVG_BRIGHT} opacity="0.95" />
          <rect x="30" y="66" width="40" height="5.5" rx="2" fill={SVG_TEXT} opacity="0.65" />
          <rect x="30" y="77" width="32" height="5.5" rx="2" fill={SVG_TEXT} opacity="0.5" />

          <text x="60" y="108" textAnchor="middle" fill={SVG_FADED} fontSize="8.5" fontFamily="monospace">
            {val}
          </text>
        </svg>
      );
    }

    case 'workbench.settings.layout': {
      const isMenu = val === 'paginated';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="8" y="10" width="104" height="100" rx="6" fill={SVG_SIDE} stroke={SVG_BORDER} strokeWidth="1" />
          {/* Top search header */}
          <rect x="14" y="16" width="92" height="10" rx="3" fill={SVG_BG} stroke={SVG_BORDER} strokeWidth="0.8" />
          {isMenu ? (
            <>
              {/* Secondary menu sidebar + page pane */}
              <rect x="14" y="31" width="32" height="72" rx="3" fill={SVG_BG} opacity="0.85" />
              <rect x="17" y="36" width="26" height="9" rx="2" fill={SVG_ACCENT} opacity="0.28" />
              <rect x="19" y="39" width="18" height="3" rx="1" fill={SVG_ACCENT} />
              <rect x="19" y="51" width="20" height="3" rx="1" fill={SVG_FADED} opacity="0.7" />
              <rect x="19" y="61" width="16" height="3" rx="1" fill={SVG_FADED} opacity="0.7" />
              <rect x="19" y="71" width="22" height="3" rx="1" fill={SVG_FADED} opacity="0.7" />
              {/* Page content */}
              <rect x="51" y="31" width="55" height="72" rx="3" fill={SVG_BG} />
              <rect x="56" y="37" width="32" height="5" rx="1.5" fill={SVG_BRIGHT} opacity="0.9" />
              <rect x="56" y="48" width="44" height="14" rx="2.5" fill={SVG_SIDE} />
              <rect x="56" y="67" width="44" height="14" rx="2.5" fill={SVG_SIDE} />
              <rect x="56" y="86" width="34" height="10" rx="2.5" fill={SVG_SIDE} />
            </>
          ) : (
            <>
              {/* Unified scrollable list */}
              <rect x="14" y="31" width="92" height="72" rx="3" fill={SVG_BG} />
              <rect x="20" y="37" width="38" height="5" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
              <rect x="20" y="47" width="80" height="12" rx="2.5" fill={SVG_SIDE} />
              <rect x="20" y="63" width="80" height="12" rx="2.5" fill={SVG_SIDE} />
              <rect x="20" y="80" width="30" height="4.5" rx="1.5" fill={SVG_FADED} opacity="0.85" />
              <rect x="20" y="88" width="80" height="10" rx="2.5" fill={SVG_SIDE} />
            </>
          )}
        </svg>
      );
    }

    case 'workbench.contextMenu.style': {
      const isMaterial = val === 'android-material';
      const isTablet = val === 'mono-tablet';
      const rx = isMaterial ? 12 : isTablet ? 8 : 4;
      const w = isTablet ? 90 : isMaterial ? 82 : 74;
      const x = (120 - w) / 2;
      const rowH = isMaterial ? 18 : isTablet ? 15 : 12;
      const gap = isMaterial ? 6 : 4;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x={x} y="16" width={w} height="86" rx={rx} fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.2" opacity="0.96" />
          {[0, 1, 2].map((i) => {
            const ry = 26 + i * (rowH + gap);
            const active = i === 1;
            return (
              <g key={i}>
                {active && (
                  <rect
                    x={x + 6}
                    y={ry - 2}
                    width={w - 12}
                    height={rowH}
                    rx={isMaterial ? 7 : 4}
                    fill={SVG_ACCENT}
                    opacity="0.22"
                  />
                )}
                <circle
                  cx={x + (isMaterial ? 16 : 13)}
                  cy={ry + rowH / 2 - 2}
                  r={isMaterial ? 4 : 3}
                  fill={active ? SVG_ACCENT : SVG_TEXT}
                  opacity={active ? 1 : 0.72}
                />
                <rect
                  x={x + (isMaterial ? 25 : 21)}
                  y={ry + rowH / 2 - 4.5}
                  width={w - (isMaterial ? 37 : 31)}
                  height={isMaterial ? 5.5 : 4.5}
                  rx="2"
                  fill={active ? SVG_BRIGHT : SVG_TEXT}
                  opacity={active ? 0.95 : 0.72}
                />
              </g>
            );
          })}
        </svg>
      );
    }

    case 'workbench.statusBar.clickAction': {
      const isPanel = val === 'panel';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="10" y="96" width="100" height="14" rx="3" fill={SVG_ACCENT} opacity="0.9" />
          {isPanel ? (
            <>
              <rect x="14" y="28" width="92" height="64" rx="12" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.3" />
              <rect x="50" y="34" width="20" height="3" rx="1.5" fill={SVG_FADED} />
              <rect x="22" y="45" width="36" height="16" rx="5" fill={SVG_ACCENT} opacity="0.25" />
              <rect x="62" y="45" width="36" height="16" rx="5" fill={SVG_BG} opacity="0.85" />
              <rect x="22" y="66" width="76" height="16" rx="5" fill={SVG_BG} opacity="0.85" />
            </>
          ) : (
            <>
              <rect x="16" y="100" width="20" height="6" rx="2" fill={SVG_BRIGHT} opacity="0.9" />
              <rect x="44" y="100" width="22" height="6" rx="2" fill={SVG_BRIGHT} opacity="0.9" />
              <rect x="74" y="100" width="28" height="6" rx="2" fill={SVG_BRIGHT} opacity="0.9" />
              <circle cx="55" cy="96" r="10" fill={SVG_ACCENT} opacity="0.22" />
              <path d="M55 76 V88 M51 84 L55 89 L59 84" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </>
          )}
        </svg>
      );
    }

    case 'terminal.defaultExecMode': {
      const isNative = val === 'native';
      if (isNative) {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <rect width="120" height="120" fill={SVG_BG} />
            <circle cx="60" cy="52" r="34" fill="#3DDC84" opacity="0.1" />
            {/* Android antennas */}
            <line
              x1="44"
              y1="26"
              x2="49.5"
              y2="35.5"
              stroke="#3DDC84"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <line
              x1="76"
              y1="26"
              x2="70.5"
              y2="35.5"
              stroke="#3DDC84"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            {/* Android robot head dome */}
            <path
              d="M34 62 C34 45.5 45.6 34 60 34 C74.4 34 86 45.5 86 62 L86 66 C86 67.7 84.7 69 83 69 L37 69 C35.3 69 34 67.7 34 66 Z"
              fill="#3DDC84"
            />
            {/* Eyes */}
            <circle cx="49" cy="52" r="3.4" fill={SVG_BG} />
            <circle cx="71" cy="52" r="3.4" fill={SVG_BG} />
            {/* Subtle shell prompt bar */}
            <line x1="22" y1="84" x2="98" y2="84" stroke={SVG_BORDER} strokeWidth="1" opacity="0.7" />
            <text
              x="60"
              y="102"
              textAnchor="middle"
              fill={SVG_FADED}
              fontSize="10"
              fontFamily="monospace"
            >
              pkg · bionic
            </text>
          </svg>
        );
      }

      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <rect width="120" height="120" fill={SVG_BG} />
          <circle cx="60" cy="52" r="34" fill="#0D597F" opacity="0.16" />
          {/* Alpine Linux geometric crest */}
          <polygon
            points="60,20 88,36 88,68 60,80 32,68 32,36"
            fill="#0D597F"
            stroke="#38BDF8"
            strokeWidth="1.5"
          />
          {/* Twin Alpine mountain peaks */}
          <path
            d="M36 64 L52.5 39 L63 54.5 L71 44 L84 64 Z"
            fill="#FFFFFF"
            opacity="0.95"
          />
          {/* Left mountain shadow facet */}
          <path
            d="M52.5 39 L63 54.5 L57 64 L47 64 Z"
            fill="#7DD3FC"
            opacity="0.55"
          />
          {/* Secondary peak ridge detail */}
          <path
            d="M71 44 L76.5 64 L68.5 64 Z"
            fill="#38BDF8"
            opacity="0.45"
          />
          {/* Subtle shell prompt divider */}
          <line x1="22" y1="88" x2="98" y2="88" stroke={SVG_BORDER} strokeWidth="1" opacity="0.7" />
          <text
            x="60"
            y="104"
            textAnchor="middle"
            fill={SVG_FADED}
            fontSize="10"
            fontFamily="monospace"
          >
            apk · linux
          </text>
        </svg>
      );
    }

    case 'debug.panel.defaultLocation': {
      if (val === 'bottom-floating') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            {[24, 36, 48, 60, 72, 84].map((y, i) => (
              <rect key={y} x="10" y={y} width={78 - (i % 3) * 14} height="5" rx="1.5" fill={SVG_TEXT} opacity={y >= 60 ? 0.25 : 0.55} />
            ))}
            <rect x="6" y="64" width="108" height="52" rx="6" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.4" />
            <rect x="48" y="68" width="24" height="3" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
            <text x="14" y="86" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">VAR · WATCH</text>
            <rect x="14" y="94" width="60" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="14" y="103" width="44" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
          </svg>
        );
      }
      if (val === 'top') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            <rect x="0" y="16" width="120" height="52" fill={SVG_SIDE} />
            <text x="10" y="34" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">DBG TOP</text>
            <rect x="10" y="42" width="62" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="10" y="51" width="46" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
            <line x1="0" y1="68" x2="120" y2="68" stroke={SVG_ACCENT} strokeWidth="1.6" />
            {[78, 90, 102].map((y, i) => (
              <rect key={y} x="10" y={y} width={72 - i * 12} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.6" />
            ))}
          </svg>
        );
      }
      if (val === 'left') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="52" height="120" fill={SVG_SIDE} />
            <line x1="52" y1="0" x2="52" y2="120" stroke={SVG_ACCENT} strokeWidth="1.6" />
            <text x="8" y="24" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">VAR</text>
            <rect x="8" y="34" width="34" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="8" y="44" width="26" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
            <rect x="52" y="0" width="68" height="16" fill={SVG_SIDE} />
            {[26, 38, 50, 62, 74, 86].map((y, i) => (
              <rect key={y} x="60" y={y} width={48 - (i % 3) * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.58" />
            ))}
          </svg>
        );
      }
      if (val === 'right') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="68" height="16" fill={SVG_SIDE} />
            <rect x="6" y="4" width="28" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
            {[26, 38, 50, 62, 74, 86].map((y, i) => (
              <rect key={y} x="8" y={y} width={48 - (i % 3) * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.58" />
            ))}
            <rect x="68" y="0" width="52" height="120" fill={SVG_SIDE} />
            <line x1="68" y1="0" x2="68" y2="120" stroke={SVG_ACCENT} strokeWidth="1.6" />
            <text x="76" y="26" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">VAR</text>
            <rect x="76" y="36" width="34" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
            <rect x="76" y="46" width="26" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
          </svg>
        );
      }
      // Default: 'bottom'
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
          <rect x="6" y="4" width="32" height="8" rx="2" fill={SVG_ACCENT} opacity="0.4" />
          {[24, 34, 44].map((y, i) => (
            <rect key={y} x="10" y={y} width={70 - i * 12} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.6" />
          ))}
          <rect x="0" y="60" width="120" height="60" fill={SVG_SIDE} />
          <line x1="0" y1="60" x2="120" y2="60" stroke={SVG_ACCENT} strokeWidth="1.6" />
          <text x="10" y="80" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">VAR · STACK</text>
          <rect x="10" y="89" width="62" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
          <rect x="10" y="99" width="46" height="4.5" rx="1.5" fill="#4ec9b0" opacity="0.8" />
        </svg>
      );
    }

    case 'debug.panel.minimizeMode': {
      const isFloating = val === 'floating';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="120" height="16" fill={SVG_SIDE} />
          {[24, 38, 52, 66, 80].map((y, i) => (
            <rect key={y} x="10" y={y} width={72 - (i % 3) * 14} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.52" />
          ))}
          {!isFloating ? (
            <>
              <rect x="0" y="96" width="120" height="24" fill={SVG_SIDE} />
              <line x1="0" y1="96" x2="120" y2="96" stroke={SVG_ACCENT} strokeWidth="1.4" />
              <text x="8" y="111" fill={SVG_BRIGHT} fontSize="6.5" fontWeight="700" fontFamily="monospace">VAR</text>
              <text x="30" y="111" fill={SVG_FADED} fontSize="6.5" fontFamily="monospace">WATCH</text>
              <text x="58" y="111" fill={SVG_FADED} fontSize="6.5" fontFamily="monospace">STACK</text>
              <line x1="8" y1="115" x2="24" y2="115" stroke={SVG_ACCENT} strokeWidth="1.5" />
              <path d="M104 110 L108 106 L112 110" fill="none" stroke={SVG_ACCENT} strokeWidth="1.5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <circle cx="94" cy="92" r="16" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1.6" />
              <circle cx="94" cy="93" r="6" fill={SVG_ACCENT} opacity="0.85" />
              <circle cx="105" cy="81" r="2.5" fill="#4ec9b0" />
            </>
          )}
        </svg>
      );
    }

    case 'debug.panel.resizeControl':
    case 'termis.resizeControl': {
      const isHandle = val === 'handle';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          {[22, 34, 46].map((y, i) => (
            <rect key={y} x="10" y={y} width={72 - i * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
          ))}
          <rect x="0" y="64" width="120" height="56" fill={SVG_SIDE} />
          {isHandle ? (
            <>
              <rect x="0" y="64" width="120" height="9" fill={SVG_ACCENT} opacity="0.24" />
              <rect x="44" y="67" width="32" height="3" rx="1.5" fill={SVG_ACCENT} />
            </>
          ) : (
            <>
              <line x1="0" y1="64" x2="120" y2="64" stroke={SVG_ACCENT} strokeWidth="1.5" />
              <path d="M96 71 V77 M93 73 L96 70 L99 73 M93 76 L96 79 L99 76" fill="none" stroke={SVG_ACCENT} strokeWidth="1.3" strokeLinecap="round" />
            </>
          )}
          <rect x="10" y="84" width="48" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
          <rect x="10" y="96" width="66" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
        </svg>
      );
    }

    case 'workbench.activityBar.position': {
      const isRight = val === 'right';
      const barX = isRight ? 100 : 0;
      const sideX = isRight ? 66 : 20;
      const editorX = isRight ? 10 : 62;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x={sideX} y="0" width="34" height="120" fill={SVG_SIDE} opacity="0.7" />
          <rect x={barX} y="0" width="20" height="120" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1" strokeOpacity="0.6" />
          {/* Hamburger */}
          <rect x={barX + 5} y="10" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
          <rect x={barX + 5} y="14" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
          <rect x={barX + 5} y="18" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
          {/* Primary icons */}
          <rect x={barX + 5} y="30" width="10" height="10" rx="2" fill={SVG_ACCENT} />
          <rect x={barX + 5} y="46" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.65" />
          <rect x={barX + 5} y="62" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.5" />
          {/* Secondary icons */}
          <circle cx={barX + 10} cy="94" r="4.5" fill={SVG_FADED} opacity="0.7" />
          <circle cx={barX + 10} cy="108" r="4.5" fill={SVG_TEXT} opacity="0.75" />
          {/* Code lines */}
          {[26, 40, 54, 68, 82].map((y, i) => (
            <rect key={y} x={editorX} y={y} width={44 - (i % 3) * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
          ))}
          <text x={isRight ? 10 : 62} y="108" fill={SVG_ACCENT} fontSize="9" fontWeight="700" fontFamily="monospace">
            {isRight ? 'RIGHT' : 'LEFT'}
          </text>
        </svg>
      );
    }

    case 'workbench.activityBar.yAxisPosition': {
      const renderStripIcons = (y: number, kind: 'primary' | 'secondary' | 'all') => (
        <g>
          {/* Hamburger on left */}
          {(kind === 'primary' || kind === 'all') && (
            <g>
              <rect x="6" y={y + 5} width="8" height="1.3" rx="0.6" fill={SVG_BRIGHT} />
              <rect x="6" y={y + 8} width="8" height="1.3" rx="0.6" fill={SVG_BRIGHT} />
              <rect x="6" y={y + 11} width="8" height="1.3" rx="0.6" fill={SVG_BRIGHT} />
            </g>
          )}
          {(kind === 'primary' || kind === 'all') && (
            <g>
              <rect x="20" y={y + 4.5} width="9" height="9" rx="2" fill={SVG_ACCENT} />
              <rect x="33" y={y + 4.5} width="9" height="9" rx="2" fill={SVG_FADED} opacity="0.7" />
              <rect x="46" y={y + 4.5} width="9" height="9" rx="2" fill={SVG_FADED} opacity="0.55" />
            </g>
          )}
          {(kind === 'secondary' || kind === 'all') && (
            <g>
              <circle cx="96" cy={y + 9} r="4" fill={SVG_FADED} opacity="0.85" />
              <circle cx="109" cy={y + 9} r="4" fill={SVG_BRIGHT} opacity="0.9" />
            </g>
          )}
          {kind === 'primary' && (
            <text x="110" y={y + 12} textAnchor="end" fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">1</text>
          )}
          {kind === 'secondary' && (
            <text x="8" y={y + 12} fill={SVG_ACCENT} fontSize="8" fontWeight="700" fontFamily="monospace">2</text>
          )}
        </g>
      );

      if (val === 'split-top-bottom') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="18" x2="120" y2="18" stroke={SVG_ACCENT} strokeWidth="1.2" />
            {renderStripIcons(0, 'primary')}
            <rect x="0" y="18" width="32" height="84" fill={SVG_SIDE} opacity="0.55" />
            {[34, 48, 62, 76].map((y, i) => (
              <rect key={y} x="40" y={y} width={62 - (i % 2) * 18} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
            ))}
            <rect x="0" y="102" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="102" x2="120" y2="102" stroke={SVG_ACCENT} strokeWidth="1.2" />
            {renderStripIcons(102, 'secondary')}
          </svg>
        );
      }

      if (val === 'split-bottom-top') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="18" x2="120" y2="18" stroke={SVG_ACCENT} strokeWidth="1.2" />
            {renderStripIcons(0, 'secondary')}
            <rect x="0" y="18" width="32" height="84" fill={SVG_SIDE} opacity="0.55" />
            {[34, 48, 62, 76].map((y, i) => (
              <rect key={y} x="40" y={y} width={62 - (i % 2) * 18} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
            ))}
            <rect x="0" y="102" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="102" x2="120" y2="102" stroke={SVG_ACCENT} strokeWidth="1.2" />
            {renderStripIcons(102, 'primary')}
          </svg>
        );
      }

      if (val === 'top') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="18" x2="120" y2="18" stroke={SVG_ACCENT} strokeWidth="1.4" />
            {renderStripIcons(0, 'all')}
            <rect x="0" y="18" width="32" height="102" fill={SVG_SIDE} opacity="0.55" />
            {[38, 52, 66, 80].map((y, i) => (
              <rect key={y} x="40" y={y} width={62 - (i % 2) * 18} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
            ))}
            <text x="40" y="106" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">ALL TOP</text>
          </svg>
        );
      }

      if (val === 'bottom') {
        return (
          <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
            <rect width="120" height="120" fill={SVG_BG} />
            <rect x="0" y="0" width="32" height="102" fill={SVG_SIDE} opacity="0.55" />
            {[20, 34, 48, 62].map((y, i) => (
              <rect key={y} x="40" y={y} width={62 - (i % 2) * 18} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
            ))}
            <text x="40" y="88" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">ALL BOTTOM</text>
            <rect x="0" y="102" width="120" height="18" fill={SVG_SIDE} />
            <line x1="0" y1="102" x2="120" y2="102" stroke={SVG_ACCENT} strokeWidth="1.4" />
            {renderStripIcons(102, 'all')}
          </svg>
        );
      }

      // Default: 'side'
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="20" height="120" fill={SVG_SIDE} stroke={SVG_ACCENT} strokeWidth="1" strokeOpacity="0.6" />
          <rect x="20" y="0" width="32" height="120" fill={SVG_SIDE} opacity="0.55" />
          <rect x="5" y="10" width="10" height="1.5" rx="0.7" fill={SVG_BRIGHT} />
          <rect x="5" y="14" width="10" height="1.5" rx="0.7" fill={SVG_BRIGHT} />
          <rect x="5" y="18" width="10" height="1.5" rx="0.7" fill={SVG_BRIGHT} />
          <rect x="5" y="30" width="10" height="10" rx="2" fill={SVG_ACCENT} />
          <rect x="5" y="46" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.65" />
          <rect x="5" y="62" width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.5" />
          <circle cx="10" cy="95" r="4.2" fill={SVG_FADED} opacity="0.75" />
          <circle cx="10" cy="109" r="4.2" fill={SVG_BRIGHT} opacity="0.85" />
          {[26, 40, 54, 68].map((y, i) => (
            <rect key={y} x="62" y={y} width={46 - (i % 2) * 14} height="5.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
          ))}
          <text x="62" y="106" fill={SVG_ACCENT} fontSize="8.5" fontWeight="700" fontFamily="monospace">SIDE</text>
        </svg>
      );
    }

    case 'workbench.sidebar.position': {
      const isRight = val === 'right';
      const sideX = isRight ? 72 : 0;
      const codeX = isRight ? 10 : 58;
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x={sideX} y="0" width="48" height="120" fill={SVG_SIDE} />
          <line x1={isRight ? 72 : 48} y1="0" x2={isRight ? 72 : 48} y2="120" stroke={SVG_ACCENT} strokeWidth="1.6" />
          <rect x={sideX + 8} y="16" width="28" height="5" rx="1.5" fill={SVG_ACCENT} opacity="0.9" />
          <rect x={sideX + 12} y="30" width="26" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.65" />
          <rect x={sideX + 12} y="42" width="20" height="4.5" rx="1.5" fill={SVG_FADED} opacity="0.65" />
          <rect x={sideX + 8} y="56" width="26" height="4.5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
          {[24, 38, 52, 66, 80].map((y, i) => (
            <rect key={y} x={codeX} y={y} width={48 - (i % 3) * 10} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.55" />
          ))}
          <text x={codeX} y="106" fill={SVG_ACCENT} fontSize="9" fontWeight="700" fontFamily="monospace">
            {isRight ? 'RIGHT' : 'LEFT'}
          </text>
        </svg>
      );
    }

    case 'workbench.sidebar.hamburgerOnOpen': {
      const show = val === 'show';
      return (
        <svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
          <rect width="120" height="120" fill={SVG_BG} />
          <rect x="0" y="0" width="22" height="120" fill={SVG_SIDE} />
          <rect x="22" y="0" width="44" height="120" fill={SVG_SIDE} opacity="0.62" />
          <line x1="66" y1="0" x2="66" y2="120" stroke={SVG_BORDER} strokeWidth="1" />
          {show ? (
            <g>
              <rect x="3" y="6" width="16" height="16" rx="3" fill={SVG_ACCENT} opacity="0.22" stroke={SVG_ACCENT} strokeWidth="1" />
              <rect x="6" y="10" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
              <rect x="6" y="13.5" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
              <rect x="6" y="17" width="10" height="1.6" rx="0.8" fill={SVG_BRIGHT} />
            </g>
          ) : (
            <g opacity="0.22">
              <rect x="6" y="10" width="10" height="1.6" rx="0.8" fill={SVG_FADED} strokeDasharray="2 2" />
              <rect x="6" y="17" width="10" height="1.6" rx="0.8" fill={SVG_FADED} strokeDasharray="2 2" />
            </g>
          )}
          <rect x="6" y={show ? 32 : 14} width="10" height="10" rx="2" fill={SVG_ACCENT} />
          <rect x="6" y={show ? 48 : 30} width="10" height="10" rx="2" fill={SVG_FADED} opacity="0.65" />
          <rect x="30" y="18" width="26" height="5" rx="1.5" fill={SVG_TEXT} opacity="0.7" />
          <rect x="30" y="32" width="22" height="4.5" rx="1.5" fill={SVG_FADED} opacity="0.55" />
          <rect x="30" y="46" width="28" height="4.5" rx="1.5" fill={SVG_FADED} opacity="0.55" />
          {[28, 44, 60].map((y, i) => (
            <rect key={y} x="76" y={y} width={34 - i * 6} height="5" rx="1.5" fill={SVG_TEXT} opacity="0.45" />
          ))}
          <text x="74" y="106" fill={show ? SVG_ACCENT : SVG_FADED} fontSize="8.5" fontWeight="700" fontFamily="monospace">
            {show ? 'SHOWN' : 'HIDDEN'}
          </text>
        </svg>
      );
    }

    default:
      return null;
  }
}
