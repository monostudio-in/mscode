// src/core/extensionAPI/modules/commandsModule.ts

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import type { CommandMeta, CommandHandler } from '@/core/extensionAPI/registry/commandRegistry';

export const createCommandsModule = (_extId: string) => {
  void _extId;
  return {
    /**
     * Register a new command.
     * Supports both simple ID/Handler syntax and full Metadata object syntax.
     */
    registerCommand: (
      idOrCommand: string | (CommandMeta & { execute: CommandHandler }),
      handler?: CommandHandler,
      meta?: Omit<CommandMeta, 'id'>
    ) => {
      if (typeof idOrCommand === 'string') {
        return commands.registerCommand(idOrCommand, handler!, meta);
      } else {
        return commands.registerCommand(idOrCommand);
      }
    },

    /**
     * Programmatically execute a registered command or a native Monaco action.
     */
    executeCommand: <T = unknown>(id: string, ...args: unknown[]): Promise<T> => {
      return commands.executeCommand(id, ...args) as Promise<T>;
    },

    /**
     * Checks whether a command ID is currently registered in the app command registry.
     */
    hasCommand: (id: string): boolean => {
      return commands.hasCommand(id);
    },
  };
};

export type CommandsModule = ReturnType<typeof createCommandsModule>;