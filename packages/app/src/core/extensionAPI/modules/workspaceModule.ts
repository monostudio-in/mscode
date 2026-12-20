// src/core/extensionAPI/modules/workspaceModule.ts

// Workspace configuration access, state, and history.
import { createConfigurationAPI } from './workspace/configurationAPI';
import { createRecentAPI }        from './workspace/recentAPI';
import { createWorkspaceAPI } from './workspace/workspaceAPI';

type CombinedWorkspaceModule =
  ReturnType<typeof createConfigurationAPI> &
  ReturnType<typeof createRecentAPI> &
  ReturnType<typeof createWorkspaceAPI>;

export const createWorkspaceModule = (extId: string): CombinedWorkspaceModule => {
  const combined = {};
  const apis = [
    createConfigurationAPI(extId),
    createRecentAPI(),
    createWorkspaceAPI(extId),
  ];
  for (const api of apis) {
    // Use defineProperties instead of object spread (...) so getters like
    // `workspacePath`, `workspaceFolders`, `name`, `isTrusted`, `recentWorkspaces`,
    // and `bookmarks` remain live instead of freezing at extension activation time.
    Object.defineProperties(combined, Object.getOwnPropertyDescriptors(api));
  }
  return combined as CombinedWorkspaceModule;
};

export type WorkspaceModule = ReturnType<typeof createWorkspaceModule>;