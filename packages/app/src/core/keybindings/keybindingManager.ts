// src/core/keybindings/keybindingManager.ts

import { contextKeyService } from './contextKeyService';
import { commands } from '../extensionAPI/registry/commandRegistry';

/**
 * Structural definition matching keybinding tracking configurations.
 */
export interface Keybinding {
  /** The compound key macro configuration descriptor sequence (e.g., "ctrl+k ctrl+s"). */
  key: string;
  /** The targeted target framework identity pointer (or "-command" to unbind base/extension entries). */
  command: string;
  /** Dynamic context criterion matching system status requirements before executing actions. */
  when?: string;
  /** Optional runtime predicate evaluated in addition to `when` (e.g. MonoEditor widget state). */
  whenEvaluator?: () => boolean;
  /** Supplemental contextual payload arguments dispatched directly into command executions. */
  args?: any;
  /** Optional owner identifier (e.g. 'Default', 'Mono Editor', 'User', or extension ID). */
  source?: string;
  /** Whether to call e.preventDefault() on match (defaults to true; false allows native OS paste on Ctrl+V). */
  preventDefault?: boolean;
  /** Optional human-readable display title (populated for Mono Editor / extension actions). */
  title?: string;
  /** Optional display category (e.g. 'Edit', 'Navigation'). */
  category?: string;
}

/**
 * KeybindingManager Subsystem Engine
 * Single master keybinding dispatcher unifying Mono Editor, Workbench, Extension, and User shortcuts.
 */
class KeybindingManager {
  private monoDefaults: Keybinding[] = [];
  private coreDefaults: Keybinding[] = [];
  private dynamicBindings: Keybinding[] = [];
  private userOverrides: Keybinding[] = [];

  /** Effective active execution stack rebuilt cleanly across layers */
  private keybindings: Keybinding[] = [];
  /** Unfiltered base stack (Mono + Core + Extensions) prior to user removals/overrides */
  private baseBindings: Keybinding[] = [];

  private listeners = new Set<() => void>();
  private paused = false;

  // ── STATE MACHINE SECTOR ──
  private activeChordPrefix: string | null = null;
  private chordTimeoutId: any = null;
  private readonly CHORD_TIMEOUT_MS = 3000;

  constructor() {
    this.handleKeyDown = this.handleKeyDown.bind(this);
  }

  public initialize(): void {
    window.addEventListener('keydown', this.handleKeyDown, { capture: true });
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown, { capture: true });
    this.clearChordState();
  }

  /** Pause global interception temporarily (e.g. while capturing keys in the Keybindings modal). */
  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.clearChordState();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  }

  public loadKeybindings(defaultBindings: Keybinding[], userOverrides: Keybinding[]): void {
    this.coreDefaults = defaultBindings.map((kb) => ({
      ...kb,
      key: this.normalizeKeyCombo(kb.key),
      source: kb.source ?? 'Default',
    }));
    this.userOverrides = userOverrides.map((kb) => ({
      ...kb,
      key: this.normalizeKeyCombo(kb.key),
      source: 'User',
    }));
    this.rebuildBindings();
  }

  public setMonoDefaults(monoBindings: Keybinding[]): void {
    const seen = new Set<string>();
    const next: Keybinding[] = [];
    for (const kb of monoBindings) {
      const key = this.normalizeKeyCombo(kb.key);
      if (!key || !kb.command) continue;
      const dedupeKey = `${kb.command}::${key}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      next.push({
        ...kb,
        key,
        source: kb.source ?? 'Mono Editor',
      });
    }
    this.monoDefaults = next;
    this.rebuildBindings();
  }

  public setUserOverrides(userOverrides: Keybinding[]): void {
    this.userOverrides = userOverrides.map((kb) => ({
      ...kb,
      key: this.normalizeKeyCombo(kb.key),
      source: 'User',
    }));
    this.rebuildBindings();
  }

  private rebuildBindings(): void {
    // 1. Merge base layers cleanly (Mono Editor < Core Defaults < Extensions)
    const combinedBase = [...this.monoDefaults, ...this.coreDefaults, ...this.dynamicBindings];
    const baseByKey = new Map<string, Keybinding>();
    for (const kb of combinedBase) {
      const normalizedKey = this.normalizeKeyCombo(kb.key);
      if (!normalizedKey || !kb.command) continue;
      const compositeKey = `${kb.command}::${normalizedKey}::${kb.when ?? ''}`;
      const existing = baseByKey.get(compositeKey);
      baseByKey.set(compositeKey, {
        ...(existing ?? {}),
        ...kb,
        key: normalizedKey,
        source: kb.source ?? existing?.source ?? 'Default',
        whenEvaluator: kb.whenEvaluator ?? existing?.whenEvaluator,
        preventDefault: kb.preventDefault !== undefined ? kb.preventDefault : existing?.preventDefault,
        title: kb.title ?? existing?.title,
        category: kb.category ?? existing?.category,
      });
    }
    this.baseBindings = Array.from(baseByKey.values());

    // 2. Apply user removals (`-command`) and positive user overrides (`User`)
    const removalRules: { command: string; key: string }[] = [];
    const activeUserEntries: Keybinding[] = [];
    for (const entry of this.userOverrides) {
      if (!entry.command) continue;
      if (entry.command.startsWith('-')) {
        removalRules.push({
          command: entry.command.slice(1),
          key: entry.key ? this.normalizeKeyCombo(entry.key) : '',
        });
      } else if (entry.key) {
        // Carry over matching command metadata (title/category/preventDefault/whenEvaluator) from base if omitted
        const baseMatch = this.baseBindings.find((b) => b.command === entry.command);
        activeUserEntries.push({
          ...entry,
          key: this.normalizeKeyCombo(entry.key),
          source: 'User',
          preventDefault: entry.preventDefault !== undefined ? entry.preventDefault : baseMatch?.preventDefault,
          whenEvaluator: entry.whenEvaluator ?? baseMatch?.whenEvaluator,
          title: entry.title ?? baseMatch?.title,
          category: entry.category ?? baseMatch?.category,
        });
      }
    }

    const filteredBase = this.baseBindings.filter((kb) => {
      return !removalRules.some(
        (rule) => rule.command === kb.command && (!rule.key || rule.key === kb.key),
      );
    });

    this.keybindings = [...filteredBase, ...activeUserEntries];
    this.emitChange();
  }

  public getEffectiveBindings(): Keybinding[] {
    return this.keybindings.map((kb) => ({ ...kb }));
  }

  public getBaseBindings(): Keybinding[] {
    return this.baseBindings.map((kb) => ({ ...kb }));
  }

  private isExternalTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false;
    const active = document.activeElement as HTMLElement | null;
    if (!active) return false;
    // Allow Mono Editor's internal textarea; block external inputs/textareas/overlays (Command Palette, Modals, Settings, Search).
    if (active.closest('.mono-editor, [data-mono-editor="true"], [data-engine="mono-editor"]')) return false;
    if (active.closest('.ms-palette-overlay, .ms-modal-backdrop')) return true;
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return active.isContentEditable;
  }

  /**
   * Captures raw input strokes, evaluates sequence variations against focus properties, 
   * and blocks operational defaults to safely divert instruction signals.
   */
  private handleKeyDown(e: KeyboardEvent): void {
    if (this.paused) return;
    if (e.defaultPrevented) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'OS', 'Fn'].includes(e.key)) return;

    const pressedCombo = this.getEventString(e);
    if (!pressedCombo) return;

    const externalInputFocused = this.isExternalTextInputFocused();
    const wasInChordMode = !!this.activeChordPrefix;
    const sequenceToTest = this.activeChordPrefix
      ? `${this.activeChordPrefix} ${pressedCombo}`
      : pressedCombo;

    let matchFound = false;

    // Evaluate backwards (Right-to-Left) so User > Extension > Core > Mono precedence applies cleanly
    for (let i = this.keybindings.length - 1; i >= 0; i--) {
      const kb = this.keybindings[i];

      if (externalInputFocused) {
        if (kb.when && (kb.when.includes('editorTextFocus') || kb.when.includes('editorHasSelection'))) {
          continue;
        }
        if (
          kb.command.startsWith('editor.action.clipboard') ||
          kb.command === 'editor.action.selectAll' ||
          kb.command === 'editor.action.undo' ||
          kb.command === 'editor.action.redo'
        ) {
          continue;
        }
      }

      if (kb.when && !contextKeyService.evaluate(kb.when)) continue;
      if (kb.whenEvaluator && !kb.whenEvaluator()) continue;

      if (kb.key === sequenceToTest) {
        if (kb.preventDefault !== false) {
          e.preventDefault();
        }
        e.stopImmediatePropagation();
        e.stopPropagation();

        void commands.executeCommand(kb.command, kb.args);
        this.clearChordState();
        matchFound = true;
        break;
      }

      if (!this.activeChordPrefix && kb.key.startsWith(`${pressedCombo} `)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();

        this.enterChordState(pressedCombo);
        matchFound = true;
        break;
      }
    }

    if (wasInChordMode && !matchFound) {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      console.warn(`[Keybinding] The key combination (${sequenceToTest}) does not map to an active command.`);
      this.clearChordState();
    }
  }

  /** Shifts active tracking loops over into chained execution monitoring steps */
  private enterChordState(prefix: string): void {
    this.activeChordPrefix = prefix;
    console.log(`[Keybinding] Multi-stroke chord sequence sequence initialized: ${prefix}`);
    
    if (this.chordTimeoutId) clearTimeout(this.chordTimeoutId);
    
    this.chordTimeoutId = setTimeout(() => {
      this.clearChordState();
      console.log(`[Keybinding] Chord execution timing out on sequence: ${prefix}`);
    }, this.CHORD_TIMEOUT_MS);
  }

  /** Clears chained memory flags and terminates outstanding scheduling hooks */
  private clearChordState(): void {
    this.activeChordPrefix = null;
    if (this.chordTimeoutId) {
      clearTimeout(this.chordTimeoutId);
      this.chordTimeoutId = null;
    }
  }

  /**
   * Sanitizes random layout formatting styles into standardized framework strings.
   * Re-orders modifier parameters symmetrically: ctrl + cmd + alt + shift + targetKey.
   */
  public normalizeKeyCombo(combo: string): string {
    const keyAlias: Record<string, string> = {
      arrowup: 'up',
      arrowdown: 'down',
      arrowleft: 'left',
      arrowright: 'right',
      esc: 'escape',
      del: 'delete',
      spacebar: 'space',
      '+': 'plus',
    };
    return combo.toLowerCase().trim().split(/\s+/).filter(Boolean).map(part => {
      // Preserve literal `+` key (e.g. `ctrl++` or `+`) before splitting modifier tokens on `+`.
      const safePart = part === '+' ? 'plus' : part.replace(/\+\+$/, '+plus').replace(/\+\+/g, '+plus+');
      const keys = safePart.split('+').filter(Boolean);
      const modifiers = { ctrl: false, shift: false, alt: false, cmd: false };
      let mainKey = '';

      keys.forEach(k => {
        if (k === 'ctrl') modifiers.ctrl = true;
        else if (k === 'shift') modifiers.shift = true;
        else if (k === 'alt') modifiers.alt = true;
        else if (k === 'cmd' || k === 'meta') modifiers.cmd = true;
        else mainKey = keyAlias[k] ?? k;
      });

      const result = [];
      if (modifiers.ctrl) result.push('ctrl');
      if (modifiers.cmd) result.push('cmd');
      if (modifiers.alt) result.push('alt');
      if (modifiers.shift) result.push('shift');
      if (mainKey) result.push(mainKey);
      
      return result.join('+');
    }).join(' ');
  }

  public eventToKeyCombo(e: KeyboardEvent): string {
    return this.getEventString(e);
  }

  /** Extracts atomic token descriptions directly out of active DOM event elements (mobile soft keyboard safe) */
  private getEventString(e: KeyboardEvent): string {
    const shiftedSymbolToBase: Record<string, string> = {
      '{': '[', '}': ']', '|': '\\', '?': '/', '<': ',', '>': '.', '~': '`', ':': ';', '"': "'", '_': '-',
    };

    const altGraph = typeof e.getModifierState === 'function' ? e.getModifierState('AltGraph') : false;
    const alt = e.altKey || (!e.ctrlKey && !e.metaKey && altGraph);
    let shift = e.shiftKey;
    const rawKey = e.key || '';

    // Mobile soft keyboards (Hacker's Keyboard, Unexpected Keyboard) can encode Shift into
    // uppercase `e.key` (e.g. 'K') or shifted punctuation while leaving `e.shiftKey === false`.
    if (!shift && (e.ctrlKey || e.metaKey || alt) && rawKey.length === 1) {
      const capsLock = typeof e.getModifierState === 'function' ? e.getModifierState('CapsLock') : false;
      if (rawKey >= 'A' && rawKey <= 'Z' && !capsLock) shift = true;
      else if (shiftedSymbolToBase[rawKey]) shift = true;
    }

    let key = this.extractKeyToken(e, shiftedSymbolToBase);
    if (!key) return '';

    const result: string[] = [];
    if (e.ctrlKey) result.push('ctrl');
    if (e.metaKey) result.push('cmd');
    if (alt) result.push('alt');
    if (shift) result.push('shift');
    result.push(key);

    return result.join('+');
  }

  private extractKeyToken(e: KeyboardEvent, shiftedSymbolToBase: Record<string, string>): string {
    const code = e.code || '';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();
    switch (code) {
      case 'Space': return 'space';
      case 'ArrowUp': return 'up';
      case 'ArrowDown': return 'down';
      case 'ArrowLeft': return 'left';
      case 'ArrowRight': return 'right';
      case 'Enter':
      case 'NumpadEnter': return 'enter';
      case 'Tab':
      case 'Backspace':
      case 'Delete':
      case 'Escape':
      case 'Home':
      case 'End':
      case 'PageUp':
      case 'PageDown': return code.toLowerCase();
      case 'Slash': return '/';
      case 'Period': return '.';
      case 'Comma': return ',';
      case 'Backquote': return '`';
      case 'BracketLeft': return '[';
      case 'BracketRight': return ']';
      case 'Backslash': return '\\';
      case 'Minus':
      case 'NumpadSubtract': return '-';
      case 'NumpadAdd': return 'plus';
      case 'Numpad0': return '0';
      case 'Equal': return '=';
      default: break;
    }

    const rawKey = e.key || '';
    const lower = rawKey.toLowerCase();
    const kc = e.keyCode || e.which || 0;

    if (['control', 'shift', 'alt', 'meta', 'altgraph', 'capslock', 'numlock', 'scrolllock', 'os', 'fn'].includes(lower)) {
      return '';
    }

    if (lower && lower !== 'unidentified' && lower !== 'process' && lower !== 'dead') {
      if (lower === ' ' || lower === 'spacebar') return 'space';
      if (lower === '+') return 'plus';
      if (lower === 'arrowup') return 'up';
      if (lower === 'arrowdown') return 'down';
      if (lower === 'arrowleft') return 'left';
      if (lower === 'arrowright') return 'right';
      if (lower === 'esc') return 'escape';
      if (lower === 'del') return 'delete';

      if (rawKey.length === 1) {
        const cc = rawKey.charCodeAt(0);
        if (cc >= 1 && cc <= 26 && (e.ctrlKey || e.metaKey)) {
          if (kc === 8) return 'backspace';
          if (kc === 9) return 'tab';
          if (kc === 13) return 'enter';
          return String.fromCharCode(96 + cc);
        }
        if ((e.ctrlKey || e.metaKey || e.altKey) && shiftedSymbolToBase[rawKey]) {
          return shiftedSymbolToBase[rawKey];
        }
        return lower;
      }

      return lower;
    }

    if (kc && kc !== 229) {
      if (kc >= 65 && kc <= 90) return String.fromCharCode(kc + 32);
      if (kc >= 48 && kc <= 57) return String.fromCharCode(kc);
      if (kc >= 112 && kc <= 135) return `f${kc - 111}`;
      const map: Record<number, string> = {
        8: 'backspace', 9: 'tab', 13: 'enter', 27: 'escape', 32: 'space',
        33: 'pageup', 34: 'pagedown', 35: 'end', 36: 'home',
        37: 'left', 38: 'up', 39: 'right', 40: 'down', 46: 'delete',
        186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`',
        219: '[', 220: '\\', 221: ']', 222: "'",
      };
      if (map[kc]) return map[kc];
    }

    return '';
  }
  
  /** Registers a standalone dynamic macro configuration (e.g. from an extension) */
  public addDynamicBinding(binding: Keybinding): void {
    const normalizedTarget = this.normalizeKeyCombo(binding.key);
    if (!normalizedTarget || !binding.command) return;
    const exists = this.dynamicBindings.some(
      (kb) =>
        kb.key === normalizedTarget &&
        kb.command === binding.command &&
        kb.source === binding.source &&
        (kb.when ?? '') === (binding.when ?? ''),
    );

    if (!exists) {
      this.dynamicBindings.push({
        ...binding,
        key: normalizedTarget,
        source: binding.source ?? 'Extension',
      });
      this.rebuildBindings();
    }
  }

  /** Removes a dynamic binding matching command (and optionally key and/or source). */
  public removeDynamicBinding(command: string, key?: string, source?: string): void {
    const normalizedKey = key ? this.normalizeKeyCombo(key) : undefined;
    const next = this.dynamicBindings.filter((kb) => {
      if (kb.command !== command) return true;
      if (normalizedKey && kb.key !== normalizedKey) return true;
      if (source !== undefined && kb.source !== source) return true;
      return false;
    });
    if (next.length !== this.dynamicBindings.length) {
      this.dynamicBindings = next;
      this.rebuildBindings();
    }
  }

  /** Removes all dynamic keybindings registered by a given owner source (e.g. extension ID). */
  public removeDynamicBindingsBySource(source: string): void {
    const next = this.dynamicBindings.filter((kb) => kb.source !== source);
    if (next.length !== this.dynamicBindings.length) {
      this.dynamicBindings = next;
      this.rebuildBindings();
    }
  }
  
  /**
   * Looks up high-priority active shortcuts assigned against localized execution markers.
   * Returns a parsed display label, or null if no valid configuration matches.
   * 
   * @param commandId Specific unique workspace process token string.
   */
  public getShortcutLabel(commandId: string): string | null {
    for (let i = this.keybindings.length - 1; i >= 0; i--) {
      if (this.keybindings[i].command === commandId) {
        return this.formatKeyForDisplay(this.keybindings[i].key);
      }
    }
    return null;
  }

  /** Reformats base configuration strings into clean, user-facing presentation tokens */
  private formatKeyForDisplay(key: string): string {
    return key.split(' ').map(chord => 
      chord.split('+').map(k => {
        if (k === 'cmd') return 'Cmd';
        if (k === 'up') return '↑';
        if (k === 'down') return '↓';
        return k.charAt(0).toUpperCase() + k.slice(1);
      }).join('+')
    ).join(' ');
  }
}

/**
 * Shared central singleton engine processing keyboard events, key chords, and shortcut mappings.
 */
export const keybindingManager = new KeybindingManager();
