// src/core/extensionAPI/modules/keybindingsModule.ts

import { keybindingManager, type Keybinding } from '@/core/keybindings/keybindingManager';

export interface ExtensionKeybindingInput {
  key: string;
  command: string;
  when?: string;
  args?: any;
}

export const createKeybindingsModule = (extId: string) => ({
  /**
   * Registers a shortcut managed centrally by MS Code's keybindingManager.
   * Users can inspect, edit, disable, or reset this keybinding from the Keybindings UI.
   */
  registerKeybinding: (binding: ExtensionKeybindingInput) => {
    const entry: Keybinding = {
      key: binding.key,
      command: binding.command,
      when: binding.when,
      args: binding.args,
      source: extId,
    };
    keybindingManager.addDynamicBinding(entry);
    return {
      dispose: () => {
        keybindingManager.removeDynamicBinding(binding.command, binding.key, extId);
      },
    };
  },

  removeExtensionKeybindings: () => {
    keybindingManager.removeDynamicBindingsBySource(extId);
  },
});

export type KeybindingsModule = ReturnType<typeof createKeybindingsModule>;
