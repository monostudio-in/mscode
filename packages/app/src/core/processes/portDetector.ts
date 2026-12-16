// src/core/processes/portDetector.ts
// Stdout local listening port extraction & in-app browser launcher.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';

const PORT_PATTERNS: RegExp[] = [
  /Local:\s+https?:\/\/[^:\s]+:(\d{2,5})/gi,
  /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|::1):(\d{2,5})/gi,
  /listening\s+(?:on|at)\s+[^\n:]*:(\d{2,5})/gi,
  /serving\s+(?:at|on)\s+https?:\/\/[^:\s]+:(\d{2,5})/gi,
];

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function extractPortsFromText(text: string): number[] {
  if (!text) return [];
  const found = new Set<number>();
  for (const re of PORT_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const p = Number.parseInt(match[1] ?? '', 10);
      if (isValidPort(p)) {
        found.add(p);
      }
    }
  }
  return Array.from(found);
}

export function openPortInBrowser(port: number): void {
  const safePort = Math.floor(Number(port));
  if (!Number.isFinite(safePort) || safePort < 1 || safePort > 65535) return;
  const url = `http://127.0.0.1:${safePort}`;
  if (commands.hasCommand('mscode.browser.open')) {
    void commands.executeCommand('mscode.browser.open', url);
  }
}
