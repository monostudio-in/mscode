import { debugSessionManager } from '@/core/debug';
import { isInternalPath, isUntitledPath } from '@/core/services/fileSaveService';
import { detectLanguageIdFromFilePath } from '@/features/extensions/services/extensionHost';

const DEBUGGABLE_LANGUAGE_IDS = new Set([
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact',
  'python',
  'rust',
  'go',
  'c',
  'cpp',
  'objective-c',
  'objective-cpp',
  'java',
  'kotlin',
  'csharp',
  'fsharp',
  'php',
  'ruby',
  'lua',
  'dart',
  'swift',
  'shellscript',
  'powershell',
  'perl',
  'r',
  'scala',
  'elixir',
  'erlang',
  'clojure',
  'haskell',
  'zig',
  'nim',
  'wasm',
  'wat',
]);

const NON_DEBUGGABLE_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.log',
  '.json',
  '.jsonc',
  '.json5',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
  '.env',
  '.lock',
  '.csv',
  '.tsv',
  '.xml',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.css',
  '.scss',
  '.sass',
  '.less',
]);

export function isDebuggableSourceFile(
  filePath?: string | null,
  allowBreakpointsEverywhere = false,
): boolean {
  if (!filePath) return false;
  const trimmed = filePath.trim();
  if (!trimmed) return false;

  if (
    isUntitledPath(trimmed) ||
    isInternalPath(trimmed) ||
    trimmed.startsWith('debug-source://') ||
    trimmed.startsWith('settings://') ||
    trimmed.startsWith('search://') ||
    trimmed.startsWith('extension://')
  ) {
    return false;
  }

  if (allowBreakpointsEverywhere) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  const baseName = lower.split('/').pop() || '';
  const dotIdx = baseName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx) : '';

  const langId = detectLanguageIdFromFilePath(trimmed);
  if (langId) {
    if (debugSessionManager.configurations.getDebuggerForLanguage(langId)) {
      return true;
    }
    if (DEBUGGABLE_LANGUAGE_IDS.has(langId)) {
      return true;
    }
  }

  if (ext && NON_DEBUGGABLE_EXTS.has(ext)) {
    return false;
  }

  return false;
}

export function canToggleSourceBreakpoint(
  filePath?: string | null,
  lineNumber = 1,
  lineText?: string,
  allowBreakpointsEverywhere = false,
): boolean {
  if (!Number.isFinite(lineNumber) || lineNumber < 1) return false;
  if (!isDebuggableSourceFile(filePath, allowBreakpointsEverywhere)) return false;

  if (!allowBreakpointsEverywhere && typeof lineText === 'string') {
    if (lineText.trim().length === 0) {
      return false;
    }
  }

  return true;
}
