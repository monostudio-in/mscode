// src/features/termis/components/terminal/components/TerminalExtraKeys.tsx
//
// Soft-key row (Termux-style). CTRL/ALT are sticky modifiers:
//   1) Tap CTRL → stays active (accent color)
//   2) Next key (extra-keys OR soft keyboard) is sent with the modifier
//   3) Modifier clears after one key (unless toggled off earlier)
//
// Reference: Termux ExtraKeysView (META_CTRL_ON + inputCodePoint),
// and Acode quickTools sticky modifiers for the UX pattern.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { terminalProcessRegistry } from '../core/TerminalRegistry';
import { applyModifiers, encodeTerminalKeyEvent } from '../core/terminalKeyEncoding';
import { t, useLocale } from '@/core/l10n';
import './TerminalExtraKeys.css';

export type ExtraKeyId =
  | 'esc' | 'slash' | 'minus' | 'home' | 'up' | 'end' | 'pgup'
  | 'tab' | 'ctrl' | 'alt' | 'left' | 'down' | 'right' | 'pgdn'
  | string;

export interface ExtraKeyDef {
  id: ExtraKeyId;
  label: string;
  seq?: string;
  modifier?: 'ctrl' | 'alt';
}

export const DEFAULT_EXTRA_KEYS: ExtraKeyDef[][] = [
  [
    { id: 'esc', label: 'ESC', seq: '\x1b' },
    { id: 'slash', label: '/', seq: '/' },
    { id: 'minus', label: '\u2212', seq: '-' },
    { id: 'home', label: 'HOME', seq: '\x1b[H' },
    { id: 'up', label: '\u2191', seq: '\x1b[A' },
    { id: 'end', label: 'END', seq: '\x1b[F' },
    { id: 'pgup', label: 'PGUP', seq: '\x1b[5~' },
  ],
  [
    { id: 'tab', label: '\u21b9', seq: '\t' },
    { id: 'ctrl', label: 'CTRL', modifier: 'ctrl' },
    { id: 'alt', label: 'ALT', modifier: 'alt' },
    { id: 'left', label: '\u2190', seq: '\x1b[D' },
    { id: 'down', label: '\u2193', seq: '\x1b[B' },
    { id: 'right', label: '\u2192', seq: '\x1b[C' },
    { id: 'pgdn', label: 'PGDN', seq: '\x1b[6~' },
  ],
];



interface Props {
  terminalId: string;
}

export const TerminalExtraKeys: React.FC<Props> = ({ terminalId }) => {
  useLocale();
  const settings = useSettingsStore(s => s.settings);
  const enabled = settings['terminal.integrated.extraKeys.enabled'] !== false;
  const custom = settings['terminal.integrated.extraKeys.layout'] as ExtraKeyDef[][] | undefined;
  const rows = Array.isArray(custom) && custom.length ? custom : DEFAULT_EXTRA_KEYS;

  const [ctrl, setCtrl] = useState(false);
  const [alt, setAlt] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  // Swipe-down gesture tracking on the quick keys bar
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipedRef = useRef(false);

  // Swipe-left gesture tracking on the collapsed right-docked < button
  const pillSwipeRef = useRef<{ x: number; y: number } | null>(null);

  const focusTerminal = useCallback(() => {
    requestAnimationFrame(() => {
      const host = document.querySelector('.ms-terminal-container') as HTMLElement | null;
      const ta = host?.querySelector('textarea') as HTMLTextAreaElement | null;
      if (ta) ta.focus();
      else host?.focus?.();
    });
  }, []);

  const write = useCallback(
    (seq: string, withMods = true) => {
      const proc = terminalProcessRegistry.get(terminalId);
      if (!proc?.write) return;
      const out = withMods ? applyModifiers(seq, ctrl, alt) : seq;
      void Promise.resolve(proc.write(out)).catch(() => {});
      if (withMods) {
        if (ctrl) setCtrl(false);
        if (alt) setAlt(false);
      }
      focusTerminal();
    },
    [terminalId, ctrl, alt, focusTerminal],
  );

  // Soft-keyboard intercept while CTRL/ALT sticky is on (Termux inputCodePoint path).
  // Handles both standard keydown events and Android IMEs (Gboard, Unexpected Keyboard,
  // Hacker's Keyboard) that emit keyCode 229 / 'Unidentified' on keydown and deliver the
  // character via beforeinput / input.
  useEffect(() => {
    if (!ctrl && !alt) return;

    let handledAt = 0;
    const consumeWithPayload = (payload: string, e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      handledAt = performance.now();

      const proc = terminalProcessRegistry.get(terminalId);
      if (proc?.write) {
        void Promise.resolve(proc.write(payload)).catch(() => {});
      }
      if (ctrl) setCtrl(false);
      if (alt) setAlt(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!ctrl && !alt) return;
      const key = e.key;
      if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta') return;
      if (key === 'Unidentified' && (!e.code || e.code === '') && (e.keyCode === 229 || !e.keyCode)) {
        return; // Let beforeinput/input catch the composed character
      }

      const payload = encodeTerminalKeyEvent(e, { forceCtrl: ctrl, forceAlt: alt });
      if (!payload) return;
      consumeWithPayload(payload, e);
    };

    const onBeforeInput = (e: Event) => {
      if (!ctrl && !alt) return;
      if (performance.now() - handledAt < 30) return;
      const ie = e as InputEvent;
      if (!ie.data || ie.data.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (!target || !target.closest('.ms-terminal-container')) return;

      const payload = applyModifiers(ie.data, ctrl, alt);
      if (payload === ie.data) return;
      consumeWithPayload(payload, e);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforeinput', onBeforeInput, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforeinput', onBeforeInput, true);
    };
  }, [ctrl, alt, terminalId]);

  const onKey = (k: ExtraKeyDef) => {
    if (k.modifier === 'ctrl') {
      setCtrl(v => !v);
      focusTerminal();
      return;
    }
    if (k.modifier === 'alt') {
      setAlt(v => !v);
      focusTerminal();
      return;
    }
    if (k.seq) write(k.seq, true);
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
    swipedRef.current = false;
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || swipedRef.current) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (dy > 24 && Math.abs(dy) > Math.abs(dx)) {
      swipedRef.current = true;
      swipeStartRef.current = null;
      haptic('soft');
      setCollapsed(true);
      focusTerminal();
    }
  };

  const handleBarPointerEnd = () => {
    swipeStartRef.current = null;
  };

  const handleRestoreExpand = (e: React.MouseEvent | React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    haptic('soft');
    setCollapsed(false);
    focusTerminal();
  };

  const handleRestorePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    pillSwipeRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleRestorePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const start = pillSwipeRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (dx < -18 && Math.abs(dx) > Math.abs(dy)) {
      pillSwipeRef.current = null;
      handleRestoreExpand(e);
    }
  };

  const handleRestorePointerUp = () => {
    pillSwipeRef.current = null;
  };

  if (!enabled) return null;

  return (
    <>
      <div
        className={`ms-term-extra-keys${collapsed ? ' collapsed' : ''}`}
        role="toolbar"
        aria-label={t('Terminal extra keys')}
        aria-hidden={collapsed}
        onPointerDown={handleBarPointerDown}
        onPointerMove={handleBarPointerMove}
        onPointerUp={handleBarPointerEnd}
        onPointerCancel={handleBarPointerEnd}
      >
        {rows.map((row, ri) => (
          <div className="ms-term-extra-keys-row" key={ri}>
            {row.map(k => {
              const active =
                (k.modifier === 'ctrl' && ctrl) || (k.modifier === 'alt' && alt);
              return (
                <button
                  key={k.id}
                  type="button"
                  tabIndex={-1}
                  className={`ms-term-extra-key${active ? ' active' : ''}`}
                  aria-pressed={k.modifier ? active : undefined}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    haptic('soft');
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (swipedRef.current) {
                      swipedRef.current = false;
                      return;
                    }
                    onKey(k);
                  }}
                >
                  {k.label}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <button
        type="button"
        tabIndex={-1}
        aria-label={t('Show terminal quick keys')}
        title={t('Show terminal quick keys')}
        className={`ms-term-extra-keys-toggle${collapsed ? ' visible' : ''}`}
        onPointerDown={handleRestorePointerDown}
        onPointerMove={handleRestorePointerMove}
        onPointerUp={handleRestorePointerUp}
        onPointerCancel={handleRestorePointerUp}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={handleRestoreExpand}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
    </>
  );
};