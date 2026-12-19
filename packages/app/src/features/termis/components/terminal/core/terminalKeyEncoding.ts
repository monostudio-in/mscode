// src/features/termis/components/terminal/core/terminalKeyEncoding.ts
// Shared terminal Ctrl/Alt key encoder used by both XtermAdapter (hardware &
// Android soft keyboards like Unexpected Keyboard / Hacker's Keyboard) and
// TerminalExtraKeys (sticky soft-key modifiers).

const SPECIAL_KEY_SEQUENCES: Record<string, string> = {
  Enter: '\r',
  Tab: '\t',
  Escape: '\x1b',
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  ArrowRight: '\x1b[C',
  ArrowLeft: '\x1b[D',
  Home: '\x1b[H',
  End: '\x1b[F',
  PageUp: '\x1b[5~',
  PageDown: '\x1b[6~',
  Delete: '\x1b[3~',
};

export interface TerminalKeyEventLike {
  type?: string;
  key?: string;
  code?: string;
  keyCode?: number;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
}

/** Map a printable character under Ctrl → C0 control byte (Termux/xterm). */
export function ctrlChar(ch: string): string | null {
  if (!ch || ch.length !== 1) return null;
  const c = ch.toLowerCase().charCodeAt(0);
  // a–z → 1–26 (Ctrl+C = \x03, Ctrl+X = \x18, etc.)
  if (c >= 97 && c <= 122) return String.fromCharCode(c - 96);
  if (ch === '@') return '\x00';
  if (ch === '[') return '\x1b';
  if (ch === '\\') return '\x1c';
  if (ch === ']') return '\x1d';
  if (ch === '^') return '\x1e';
  if (ch === '_') return '\x1f';
  if (ch === ' ') return '\x00';
  if (ch === '?') return '\x7f';
  return null;
}

/** Apply Ctrl/Alt modifiers to a raw terminal sequence before PTY write. */
export function applyModifiers(seq: string, ctrl: boolean, alt: boolean): string {
  let out = seq;
  if (ctrl && seq.length === 1) {
    const cc = ctrlChar(seq);
    if (cc != null) out = cc;
  }
  if (alt) out = `\x1b${out}`;
  return out;
}

/**
 * Resolve the base character/key name from a KeyboardEvent, handling Android
 * WebView quirks where `e.key` may be `'Unidentified'` or empty while `e.code`
 * (`KeyC`, `KeyX`) or `e.keyCode` (`67`, `88`) is populated.
 */
export function resolveTerminalKeyChar(e: TerminalKeyEventLike): string | null {
  const key = e.key ?? '';
  if (key.length === 1) return key;

  const code = e.code ?? '';
  if (/^Key[A-Z]$/.test(code)) {
    const letter = code.slice(3);
    return e.shiftKey ? letter : letter.toLowerCase();
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  if (code === 'Space') return ' ';
  if (code === 'BracketLeft') return '[';
  if (code === 'BracketRight') return ']';
  if (code === 'Backslash') return '\\';
  if (code === 'Minus') return e.shiftKey ? '_' : '-';
  if (code === 'Slash') return e.shiftKey ? '?' : '/';

  const kc = e.keyCode ?? 0;
  if (kc >= 65 && kc <= 90) {
    const letter = String.fromCharCode(kc + (e.shiftKey ? 0 : 32));
    return letter;
  }
  if (kc === 32) return ' ';
  if (kc === 219) return '[';
  if (kc === 220) return '\\';
  if (kc === 221) return ']';
  if (kc === 189) return e.shiftKey ? '_' : '-';
  if (kc === 191) return e.shiftKey ? '?' : '/';

  return null;
}

/**
 * Encode a KeyboardEvent with explicit or event-level Ctrl/Alt modifiers into
 * its exact ANSI/C0 byte sequence. Returns `null` when the event should fall
 * through to xterm's default handling.
 */
export function encodeTerminalKeyEvent(
  e: TerminalKeyEventLike,
  opts?: { forceCtrl?: boolean; forceAlt?: boolean },
): string | null {
  if (e.type && e.type !== 'keydown') return null;

  const key = e.key ?? '';
  if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta') {
    return null;
  }

  const ctrl = Boolean(e.ctrlKey || opts?.forceCtrl);
  const alt = Boolean(e.altKey || opts?.forceAlt);
  if (!ctrl && !alt) return null;

  // Leave browser/desktop Meta shortcuts untouched unless Alt/Ctrl was forced.
  if (e.metaKey && !opts?.forceCtrl && !opts?.forceAlt) return null;

  // Keep Ctrl+Shift+C / Ctrl+Shift+V for clipboard copy/paste shortcuts.
  if (ctrl && e.shiftKey && !alt && !opts?.forceCtrl) {
    const ch = resolveTerminalKeyChar(e)?.toLowerCase();
    if (ch === 'c' || ch === 'v') return null;
  }

  // Handle Ctrl+Shift+symbol keys like Ctrl+@, Ctrl+^, Ctrl+_, Ctrl+?
  const char = resolveTerminalKeyChar(e);
  if (ctrl && char) {
    // Allow Shift only for symbol control bytes (@, ^, _, ?) or forced sticky Ctrl
    if (!e.shiftKey || opts?.forceCtrl || char === '@' || char === '^' || char === '_' || char === '?') {
      const cc = ctrlChar(char);
      if (cc != null) {
        return alt ? `\x1b${cc}` : cc;
      }
    }
  }

  if (key === 'Backspace') {
    const base = ctrl ? '\x08' : '\x7f';
    return alt ? `\x1b${base}` : base;
  }

  const special = SPECIAL_KEY_SEQUENCES[key];
  if (special) {
    if (key === 'Escape') return '\x1b';
    return alt ? `\x1b${special}` : special;
  }

  if (alt && !ctrl && char) {
    return `\x1b${char}`;
  }

  return null;
}
