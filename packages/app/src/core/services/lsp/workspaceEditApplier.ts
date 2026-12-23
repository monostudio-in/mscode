// src/core/services/lsp/workspaceEditApplier.ts
// Unified applier for LSP & Mono WorkspaceEdits: supports multi-file edits,
// open editors, background tab viewStates, unopened disk files, and
// CreateFile / RenameFile / DeleteFile resource operations with undo stops.

import { Capacitor } from '@capacitor/core';
import { getActiveMonoEditors, Uri, type IMonoEditor, type IRange } from '@monostudio/editor';
import { fs } from '@/core/fileSystem';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { toMonacoRange } from './providers/helpers';
import { fileUriToPath, fromLspUri } from './utils/uriHelpers';

export interface WorkspaceEditApplyResult {
  applied: boolean;
  failureReason?: string;
  touchedFiles: string[];
}

export interface NormalizedTextEdit {
  range: IRange;
  text: string;
}

const DISALLOWED_SCHEMES = /^(?:untitled|mscode|git|diff|inmemory|javascript|data|vbscript|http|https):/i;

function normalizeComparePath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/storage\/emulated\/0/i, '/sdcard');
}

function toDiskPath(canonicalSdcardPath: string): string {
  if (Capacitor.isNativePlatform()) {
    return canonicalSdcardPath.replace(/^\/sdcard(?=\/|$)/i, '/storage/emulated/0');
  }
  return canonicalSdcardPath;
}

export function resolveSafeWorkspacePath(
  rawUriOrPath: unknown,
): { fsPath: string; diskPath: string; fileUri: string } | null {
  if (rawUriOrPath == null) return null;
  const raw = typeof rawUriOrPath === 'string'
    ? rawUriOrPath.trim()
    : typeof (rawUriOrPath as { toString(): string }).toString === 'function'
      ? (rawUriOrPath as { toString(): string }).toString().trim()
      : '';
  if (!raw) return null;
  if (DISALLOWED_SCHEMES.test(raw)) return null;

  // Reject any non-file scheme (e.g. foo://)
  const schemeMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch && schemeMatch[1]!.toLowerCase() !== 'file') {
    return null;
  }

  let decoded = raw;
  if (/^file:/i.test(raw)) {
    decoded = fileUriToPath(raw);
  }
  decoded = decoded.replace(/\\/g, '/');

  // Block path traversal segments before normalization
  const rawSegments = decoded.split('/');
  if (rawSegments.some((seg) => seg === '..')) {
    return null;
  }

  const normalized = normalizeComparePath(decoded.startsWith('/') ? decoded : `/${decoded}`);
  const diskPath = /^file:/i.test(raw) ? fileUriToPath(fromLspUri(raw)) : toDiskPath(normalized);
  const fileUri = Uri.file(diskPath).toString();
  return { fsPath: normalized, diskPath, fileUri };
}

function computeLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function positionToOffset(text: string, starts: number[], lineNumber: number, column: number): number {
  const lineIdx = Math.max(0, Math.min(starts.length - 1, (lineNumber || 1) - 1));
  const lineStart = starts[lineIdx] ?? 0;
  let lineEnd = lineIdx + 1 < starts.length ? starts[lineIdx + 1]! - 1 : text.length;
  if (lineEnd > lineStart && text.charCodeAt(lineEnd - 1) === 13 /* \r */) {
    lineEnd--;
  }
  const colOff = Math.max(0, (column || 1) - 1);
  return Math.min(lineEnd, lineStart + colOff);
}

/**
 * Applies 1-based text edits to a raw string cleanly in reverse document order.
 */
export function applyTextEditsToString(
  content: string,
  edits: readonly NormalizedTextEdit[],
): string {
  if (!edits.length) return content;
  const starts = computeLineStarts(content);
  const indexed = edits.map((e, index) => ({
    index,
    start: positionToOffset(content, starts, e.range.startLineNumber, e.range.startColumn),
    end: positionToOffset(content, starts, e.range.endLineNumber, e.range.endColumn),
    text: e.text ?? '',
  }));

  // Apply from bottom of file to top; for identical offsets, later edits go first so earlier ones precede them.
  indexed.sort((a, b) => {
    if (b.start !== a.start) return b.start - a.start;
    if (b.end !== a.end) return b.end - a.end;
    return b.index - a.index;
  });

  let next = content;
  for (const item of indexed) {
    const s = Math.min(item.start, next.length);
    const e = Math.max(s, Math.min(item.end, next.length));
    next = next.slice(0, s) + item.text + next.slice(e);
  }
  return next;
}

function findMatchingEditor(fsPath: string): { editor: IMonoEditor; tabId?: string } | null {
  const store = useActiveEditorStore.getState();
  const candidates: Array<{ editor: IMonoEditor; tabId?: string }> = [];

  for (const [tabId, ed] of Object.entries(store.editorsByTab)) {
    if (ed) candidates.push({ editor: ed, tabId });
  }
  for (const ed of getActiveMonoEditors()) {
    if (!candidates.some((c) => c.editor === ed)) {
      candidates.push({ editor: ed });
    }
  }

  for (const item of candidates) {
    const ed = item.editor;
    if ((ed as any).isDisposed?.()) continue;
    const model = ed.getModel?.();
    const rawUri = model?.uri?.toString?.() ?? (model as any)?.uriString ?? '';
    const resolved = rawUri ? resolveSafeWorkspacePath(rawUri) : null;
    if (resolved && resolved.fsPath === fsPath) {
      return item;
    }
    if (item.tabId) {
      const tabResolved = resolveSafeWorkspacePath(item.tabId);
      if (tabResolved && tabResolved.fsPath === fsPath) {
        return item;
      }
    }
  }
  return null;
}

function findMatchingTab(fsPath: string) {
  const tabs = useTabStore.getState().tabs;
  return tabs.find((t) => {
    const target = t.filePath ?? t.id;
    const resolved = resolveSafeWorkspacePath(target);
    return resolved?.fsPath === fsPath;
  });
}

function normalizeIncomingTextEdit(rawEdit: any): NormalizedTextEdit {
  if (rawEdit?.textEdit) {
    return {
      range: rawEdit.textEdit.range,
      text: rawEdit.textEdit.text ?? '',
    };
  }
  if (rawEdit?.range && ('newText' in rawEdit || !('text' in rawEdit))) {
    return {
      range: toMonacoRange(rawEdit.range),
      text: rawEdit.newText ?? '',
    };
  }
  return {
    range: rawEdit?.range ?? { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
    text: rawEdit?.text ?? '',
  };
}

async function fileExistsOnDisk(diskPath: string): Promise<boolean> {
  try {
    await fs.readFile(diskPath);
    return true;
  } catch {
    return false;
  }
}

async function applyTextEditGroup(
  rawUri: unknown,
  edits: readonly NormalizedTextEdit[],
  versionId: number | null | undefined,
  sourceLabel: string,
): Promise<{ ok: boolean; failureReason?: string; diskPath?: string }> {
  if (!edits.length) return { ok: true };

  const target = resolveSafeWorkspacePath(rawUri);
  if (!target) {
    return { ok: false, failureReason: `Disallowed or invalid target path: ${String(rawUri)}` };
  }

  const matched = findMatchingEditor(target.fsPath);
  if (matched) {
    const model = matched.editor.getModel?.();
    if (versionId != null && model?.getVersionId && model.getVersionId() !== versionId) {
      return { ok: false, failureReason: `Stale document version for ${target.diskPath}` };
    }
    const modelUri = model?.uri ?? Uri.file(target.diskPath);
    matched.editor.pushUndoStop?.();
    try {
      const workspaceEditFn = (matched.editor as any).applyWorkspaceEdit;
      let ok = false;
      if (typeof workspaceEditFn === 'function') {
        ok = workspaceEditFn.call(
          matched.editor,
          {
            edits: edits.map((te) => ({
              resource: modelUri,
              textEdit: { range: te.range, text: te.text },
            })),
          },
          sourceLabel,
        );
      } else {
        ok = matched.editor.executeEdits(
          sourceLabel,
          edits.map((te) => ({ range: te.range, text: te.text })),
        );
      }
      if (!ok && model && typeof model.getValue === 'function' && typeof model.setValue === 'function') {
        const nextVal = applyTextEditsToString(model.getValue(), edits);
        model.setValue(nextVal);
      }
    } finally {
      matched.editor.pushUndoStop?.();
    }

    const updatedVal = model?.getValue?.();
    if (typeof updatedVal === 'string') {
      const tab = findMatchingTab(target.fsPath);
      const tabId = matched.tabId ?? tab?.id;
      if (tabId) {
        useEditorViewStateStore.getState().updateViewState(tabId, { content: updatedVal, isDirty: true });
        useEditorViewStateStore.getState().setTabDirty(tabId, true);
      }
    }
    return { ok: true, diskPath: target.diskPath };
  }

  // Open background tab with cached content in editorViewStateStore
  const tab = findMatchingTab(target.fsPath);
  if (tab) {
    const vs = useEditorViewStateStore.getState().viewStates[tab.id];
    if (typeof vs?.content === 'string') {
      const nextContent = applyTextEditsToString(vs.content, edits);
      useEditorViewStateStore.getState().updateViewState(tab.id, { content: nextContent, isDirty: true });
      useEditorViewStateStore.getState().setTabDirty(tab.id, true);
      return { ok: true, diskPath: target.diskPath };
    }
  }

  // Unopened file on disk
  let diskContent = '';
  try {
    diskContent = await fs.readFile(target.diskPath);
  } catch (err) {
    return { ok: false, failureReason: `Failed to read ${target.diskPath}: ${String(err)}` };
  }
  const updatedDiskContent = applyTextEditsToString(diskContent, edits);
  await fs.writeFile(target.diskPath, updatedDiskContent);
  return { ok: true, diskPath: target.diskPath };
}

async function applyResourceOperation(
  op: any,
): Promise<{ ok: boolean; failureReason?: string; touched?: string[]; didMutateFs?: boolean }> {
  const kind = op?.kind;
  if (kind === 'create') {
    const target = resolveSafeWorkspacePath(op.uri);
    if (!target) return { ok: false, failureReason: 'Invalid create file path' };
    const exists = await fileExistsOnDisk(target.diskPath);
    if (exists) {
      if (op.options?.ignoreIfExists && !op.options?.overwrite) {
        return { ok: true };
      }
      if (!op.options?.overwrite) {
        return { ok: false, failureReason: `File already exists: ${target.diskPath}` };
      }
    }
    await fs.writeFile(target.diskPath, '');
    return { ok: true, touched: [target.diskPath], didMutateFs: true };
  }

  if (kind === 'rename') {
    const oldTarget = resolveSafeWorkspacePath(op.oldUri);
    const newTarget = resolveSafeWorkspacePath(op.newUri);
    if (!oldTarget || !newTarget) return { ok: false, failureReason: 'Invalid rename path' };
    const destExists = await fileExistsOnDisk(newTarget.diskPath);
    if (destExists) {
      if (op.options?.ignoreIfExists && !op.options?.overwrite) {
        return { ok: true };
      }
      if (!op.options?.overwrite) {
        return { ok: false, failureReason: `Target already exists: ${newTarget.diskPath}` };
      }
    }
    await fs.rename(oldTarget.diskPath, newTarget.diskPath);
    const tab = findMatchingTab(oldTarget.fsPath);
    if (tab) {
      useTabStore.getState().updateTabPaths(tab.filePath ?? tab.id, newTarget.diskPath);
      useEditorViewStateStore.getState().migrateViewState(tab.id, newTarget.diskPath);
    }
    return { ok: true, touched: [oldTarget.diskPath, newTarget.diskPath], didMutateFs: true };
  }

  if (kind === 'delete') {
    const target = resolveSafeWorkspacePath(op.uri);
    if (!target) return { ok: false, failureReason: 'Invalid delete path' };
    const exists = await fileExistsOnDisk(target.diskPath);
    if (!exists) {
      if (op.options?.ignoreIfNotExists !== false) return { ok: true };
      return { ok: false, failureReason: `File does not exist: ${target.diskPath}` };
    }
    await fs.delete(target.diskPath);
    const tab = findMatchingTab(target.fsPath);
    if (tab) {
      useTabStore.getState().closeTab(tab.id);
    }
    return { ok: true, touched: [target.diskPath], didMutateFs: true };
  }

  return { ok: true };
}

/**
 * Applies either an LSP WorkspaceEdit (`documentChanges` / `changes`) or a
 * Mono WorkspaceEdit (`edits` / `resourceOperations`) across open and disk files.
 */
export async function applyLspWorkspaceEdit(
  edit: any,
  sourceLabel = 'lsp.workspaceEdit',
): Promise<WorkspaceEditApplyResult> {
  if (!edit || typeof edit !== 'object') {
    return { applied: false, failureReason: 'Empty WorkspaceEdit', touchedFiles: [] };
  }

  const touched = new Set<string>();
  let didMutateFs = false;
  let anyApplied = false;

  try {
    // 1. Ordered LSP `documentChanges` (interleaved edits & resource operations)
    if (Array.isArray(edit.documentChanges)) {
      for (const entry of edit.documentChanges) {
        if (!entry || typeof entry !== 'object') continue;
        if (entry.kind === 'create' || entry.kind === 'rename' || entry.kind === 'delete') {
          const res = await applyResourceOperation(entry);
          if (!res.ok) {
            return { applied: false, failureReason: res.failureReason, touchedFiles: [...touched] };
          }
          res.touched?.forEach((p) => touched.add(p));
          if (res.didMutateFs) didMutateFs = true;
          anyApplied = true;
          continue;
        }
        if (entry.textDocument?.uri && Array.isArray(entry.edits)) {
          const normEdits = entry.edits.map(normalizeIncomingTextEdit);
          const version = typeof entry.textDocument.version === 'number' ? entry.textDocument.version : undefined;
          const res = await applyTextEditGroup(entry.textDocument.uri, normEdits, version, sourceLabel);
          if (!res.ok) {
            return { applied: false, failureReason: res.failureReason, touchedFiles: [...touched] };
          }
          if (res.diskPath) touched.add(res.diskPath);
          if (normEdits.length) anyApplied = true;
        }
      }
    }

    // 2. Map-style LSP `changes`: Record<uri, TextEdit[]>
    if (!Array.isArray(edit.documentChanges) && edit.changes && typeof edit.changes === 'object') {
      for (const [uri, rawList] of Object.entries(edit.changes as Record<string, any[]>)) {
        if (!Array.isArray(rawList) || !rawList.length) continue;
        const normEdits = rawList.map(normalizeIncomingTextEdit);
        const res = await applyTextEditGroup(uri, normEdits, undefined, sourceLabel);
        if (!res.ok) {
          return { applied: false, failureReason: res.failureReason, touchedFiles: [...touched] };
        }
        if (res.diskPath) touched.add(res.diskPath);
        anyApplied = true;
      }
    }

    // 3. Mono WorkspaceEdit (`edits` + optional `resourceOperations`)
    if (Array.isArray(edit.resourceOperations)) {
      for (const op of edit.resourceOperations) {
        const res = await applyResourceOperation(op);
        if (!res.ok) {
          return { applied: false, failureReason: res.failureReason, touchedFiles: [...touched] };
        }
        res.touched?.forEach((p) => touched.add(p));
        if (res.didMutateFs) didMutateFs = true;
        anyApplied = true;
      }
    }

    if (Array.isArray(edit.edits) && edit.edits.length > 0) {
      const grouped = new Map<string, { rawUri: unknown; versionId?: number; edits: NormalizedTextEdit[] }>();
      for (const item of edit.edits) {
        const rawUri = item?.resource;
        if (!rawUri) continue;
        const key = typeof rawUri === 'string' ? rawUri : rawUri.toString();
        const bucket = grouped.get(key) ?? { rawUri, versionId: item.versionId, edits: [] };
        bucket.edits.push(normalizeIncomingTextEdit(item));
        grouped.set(key, bucket);
      }

      for (const bucket of grouped.values()) {
        const res = await applyTextEditGroup(bucket.rawUri, bucket.edits, bucket.versionId, sourceLabel);
        if (!res.ok) {
          return { applied: false, failureReason: res.failureReason, touchedFiles: [...touched] };
        }
        if (res.diskPath) touched.add(res.diskPath);
        anyApplied = true;
      }
    }

    if (didMutateFs) {
      try {
        useExplorerStore.getState().triggerRefresh();
      } catch { /* non-UI env */ }
    }

    return { applied: anyApplied || touched.size > 0, touchedFiles: [...touched] };
  } catch (err: any) {
    return {
      applied: false,
      failureReason: err?.message || String(err),
      touchedFiles: [...touched],
    };
  }
}
