// src/core/debug/consoleSyncMediator.ts
// Lightweight mediator coordinating mutual Debug Console exclusivity between
// TermisPanel and PhoneDebugSheet without introducing circular imports.

export interface ConsolePeerAdapter {
  isConsoleOpen: () => boolean;
  isAutoMinimized: () => boolean;
  autoMinimize: () => void;
  autoExpand: () => void;
}

let termisPeer: ConsolePeerAdapter | null = null;
let debugPanelPeer: ConsolePeerAdapter | null = null;

export function registerTermisConsolePeer(adapter: ConsolePeerAdapter): void {
  termisPeer = adapter;
}

export function registerDebugPanelConsolePeer(adapter: ConsolePeerAdapter): void {
  debugPanelPeer = adapter;
}

export function notifyTermisDebugConsoleActivated(): void {
  if (debugPanelPeer?.isConsoleOpen()) {
    debugPanelPeer.autoMinimize();
  }
}

export function notifyTermisDebugConsoleDeactivated(): void {
  if (debugPanelPeer?.isAutoMinimized()) {
    debugPanelPeer.autoExpand();
  }
}

export function notifyDebugPanelConsoleActivated(): void {
  if (termisPeer?.isConsoleOpen()) {
    termisPeer.autoMinimize();
  }
}

export function notifyDebugPanelConsoleDeactivated(): void {
  if (termisPeer?.isAutoMinimized()) {
    termisPeer.autoExpand();
  }
}
