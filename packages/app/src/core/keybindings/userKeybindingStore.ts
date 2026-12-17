// src/core/keybindings/userKeybindingStore.ts

import { loadUserKeybindingsText, saveUserKeybindingsText } from '../services/storageService';
import {
  notifyVirtualDocumentChanged,
  registerVirtualDocument,
} from '../services/virtualDocumentRegistry';
import { keybindingManager, type Keybinding } from './keybindingManager';
import { defaultKeybindings } from './defaultKeybindings';

export const KEYBINDINGS_VIRTUAL_URI = 'mscode://internal/keybindings.json';

/**
 * Strips both single-line (//) and multi-line (/* *\/) comment markers out of raw text streams.
 * Allows configuration assets to be safely specified using human-readable JSONC formats.
 * 
 * @param text Raw content string read from underlying persistence layers.
 */
const parseJSONC = (text: string): Keybinding[] => {
  try {
    const cleanText = text.replace(/\/\*[\s\S]*?\*\/|([^\\:]|^)\/\/.*$/gm, '$1');
    return JSON.parse(cleanText);
  } catch (e) {
    console.error('[KeybindingStore] Failed to parse keybindings.json. Falling back to empty layout []', e);
    return [];
  }
};

/**
 * UserKeybindingStore Subsystem Engine
 * Manages user-defined custom key macro adjustments and serialization pipelines.
 * Synchronizes file modifications dynamically back into running environment engines.
 */
class UserKeybindingStore {
  /** Internal context cache tracking processed user key configuration records */
  private userKeybindings: Keybinding[] = [];
  /** Unparsed string payload mirroring the exact status of files on disk slots */
  private rawText: string = '[]';

  constructor() {
    registerVirtualDocument(KEYBINDINGS_VIRTUAL_URI, {
      title: 'keybindings.json',
      language: 'jsonc',
      read: () => this.getRawText(),
      write: async (text: string) => {
        await this.saveRawText(text);
      },
    });
  }

  /**
   * Initializes state by fetching stored shortcut profiles from peripheral storage.
   * Creates a structured stub file if no existing definitions are discovered.
   */
  public async initialize(): Promise<void> {
    const text = await loadUserKeybindingsText();
    
    if (text) {
      this.rawText = text;
      this.userKeybindings = parseJSONC(text);
    } else {
      // Establish an annotated file blueprint on fresh deployments
      this.rawText = '[\n  // Place your key bindings in this file to override the defaults\n]';
      await saveUserKeybindingsText(this.rawText);
    }

    this.syncToManager();
    console.log('[KeybindingStore] User keybindings loaded and synchronized successfully.');
  }

  public getUserKeybindings(): Keybinding[] {
    return this.userKeybindings;
  }

  public getRawText(): string {
    return this.rawText;
  }

  /**
   * Re-evaluates configurations and persists changes following manual text adjustments.
   * Instantly refreshes runtime managers without requiring application recycling.
   * 
   * @param text Validated JSON/JSONC structural text configuration string.
   */
  public async saveRawText(text: string): Promise<void> {
    this.rawText = text;
    this.userKeybindings = parseJSONC(text);
    
    await saveUserKeybindingsText(text);
    this.syncToManager();
    notifyVirtualDocumentChanged(KEYBINDINGS_VIRTUAL_URI, text);
  }

  /**
   * Chains framework default parameters alongside localized personalization matrices, 
   * re-seeding active shortcut execution hierarchies.
   */
  private syncToManager(): void {
    keybindingManager.loadKeybindings(defaultKeybindings, this.userKeybindings);
  }

  private async persistBindings(bindings: Keybinding[]): Promise<void> {
    const jsonString =
      bindings.length > 0
        ? `[\n  // User custom keybindings\n` +
          bindings.map((kb) => `  ${JSON.stringify(kb)}`).join(',\n') +
          `\n]`
        : `[\n  // Place your key bindings in this file to override the defaults\n]`;
    await this.saveRawText(jsonString);
  }

  /**
   * Updates or replaces a keybinding for `commandId`. When replacing an existing base
   * (Default / Mono Editor / Extension) binding, inserts a `-commandId` unbind entry
   * for `previousKey` so the old shortcut no longer triggers hiddenly.
   */
  public async updateKeybinding(
    commandId: string,
    newKey: string,
    when?: string,
    previousKey?: string,
  ): Promise<void> {
    const normNew = keybindingManager.normalizeKeyCombo(newKey);
    if (!normNew) return;
    const normPrev = previousKey ? keybindingManager.normalizeKeyCombo(previousKey) : '';

    let currentBindings = [...this.userKeybindings];

    // Remove previous positive user override for this command (+ key if specified)
    currentBindings = currentBindings.filter((kb) => {
      if (kb.command !== commandId) return true;
      if (!normPrev) return false;
      return keybindingManager.normalizeKeyCombo(kb.key) !== normPrev;
    });

    // Clear any prior unbind entry targeting the newly assigned key
    currentBindings = currentBindings.filter((kb) => {
      if (kb.command !== `-${commandId}`) return true;
      if (!kb.key) return false;
      return keybindingManager.normalizeKeyCombo(kb.key) !== normNew;
    });

    // If previousKey is provided by a base layer (Core / Mono / Extension), unbind it explicitly
    const hasBaseForPrev =
      !!normPrev &&
      keybindingManager
        .getBaseBindings()
        .some((b) => b.command === commandId && b.key === normPrev);
    if (hasBaseForPrev && normPrev !== normNew) {
      const alreadyRemoved = currentBindings.some(
        (kb) =>
          kb.command === `-${commandId}` &&
          (!kb.key || keybindingManager.normalizeKeyCombo(kb.key) === normPrev),
      );
      if (!alreadyRemoved) {
        currentBindings.push({ command: `-${commandId}`, key: normPrev });
      }
    }

    currentBindings.push({
      command: commandId,
      key: normNew,
      ...(when && when !== '—' ? { when } : {}),
    });

    await this.persistBindings(currentBindings);
  }

  /**
   * Removes a keybinding completely (even if provided by Mono Editor, Core Defaults, or an Extension).
   */
  public async removeKeybinding(commandId: string, targetKey?: string): Promise<void> {
    const normTarget = targetKey ? keybindingManager.normalizeKeyCombo(targetKey) : '';
    let currentBindings = [...this.userKeybindings].filter((kb) => {
      if (kb.command !== commandId) return true;
      if (!normTarget) return false;
      return keybindingManager.normalizeKeyCombo(kb.key) !== normTarget;
    });

    const hasBase = keybindingManager
      .getBaseBindings()
      .some((b) => b.command === commandId && (!normTarget || b.key === normTarget));
    if (hasBase) {
      const alreadyRemoved = currentBindings.some(
        (kb) =>
          kb.command === `-${commandId}` &&
          (!kb.key || !normTarget || keybindingManager.normalizeKeyCombo(kb.key) === normTarget),
      );
      if (!alreadyRemoved) {
        currentBindings.push({
          command: `-${commandId}`,
          key: normTarget || '',
        });
      }
    }

    await this.persistBindings(currentBindings);
  }

  /**
   * Resets all user overrides and unbind rules for `commandId` back to defaults.
   */
  public async resetKeybinding(commandId: string): Promise<void> {
    const currentBindings = this.userKeybindings.filter(
      (kb) => kb.command !== commandId && kb.command !== `-${commandId}`,
    );
    await this.persistBindings(currentBindings);
  }
}

export const userKeybindingStore = new UserKeybindingStore();
