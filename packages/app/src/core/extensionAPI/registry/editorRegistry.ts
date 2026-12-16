// src/core/extensionAPI/registry/editorRegistry.ts
import type React from 'react';

export interface CustomEditorComponentProps {
  tabId: string;
  filePath: string;
  tab?: any;
  groupId?: string;
  isActive?: boolean;
  isVisible?: boolean;
  sizeClass?: string;
  bounds?: any;
}

export interface EditorContribution {
  /** Unique editor provider id (e.g., 'default', 'mscode.markdownEditor', 'mscode.searchEditor', 'ms-toolsai.jupyter') */
  id: string;
  /** Human-readable name displayed in Select an editor switcher */
  displayName: string;
  /** Optional short subtitle shown in the QuickPick switcher */
  description?: string;
  /** Codicon name for UI */
  icon?: string;
  /** Glob/extension selector (e.g. ['.md', '.markdown'], ['*.ipynb'], or ['*'] for any file). Defaults to ['*']. */
  selector?: string[];
  /** Higher priority sorts higher after Text Editor (default). Default 50. */
  priority?: number;
  /** Owning extension ID if contributed by an extension */
  extensionId?: string;
  /** React component rendering this custom editor view */
  component: React.ComponentType<CustomEditorComponentProps>;
}

export const DEFAULT_TEXT_EDITOR_ID = 'default';

function matchesSelector(selector: string[] | undefined, filePath?: string | null): boolean {
  if (!selector || selector.length === 0) return true;
  if (selector.includes('*') || selector.includes('*.*')) return true;
  if (!filePath) return true;

  const trimmed = filePath.trim();
  if (!trimmed || trimmed.startsWith('untitled')) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  const baseName = lower.split(/[\\/]/).pop() || '';
  const dotIdx = baseName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx) : '';

  return selector.some((pat) => {
    const p = pat.trim().toLowerCase();
    if (!p || p === '*' || p === '*.*') return true;
    if (p.startsWith('*.')) return ext === p.slice(1);
    if (p.startsWith('.')) return ext === p;
    return baseName === p || lower.endsWith(`/${p}`);
  });
}

class CustomEditorRegistry {
  private editors = new Map<string, EditorContribution>();
  private listeners = new Set<() => void>();
  private version = 0;

  private notify(): void {
    this.version += 1;
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch {
        /* ignore subscriber errors */
      }
    });
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getVersion = (): number => this.version;

  public registerEditor(contribution: EditorContribution): { dispose: () => void } {
    this.editors.set(contribution.id, {
      ...contribution,
      selector: contribution.selector?.length ? contribution.selector : ['*'],
      priority: contribution.priority ?? 50,
    });
    this.notify();
    return {
      dispose: () => this.unregisterEditor(contribution.id),
    };
  }

  public unregisterEditor(id: string): void {
    if (this.editors.delete(id)) {
      this.notify();
    }
  }

  public unregisterByExtension(extensionId: string): void {
    let changed = false;
    for (const [id, ed] of this.editors.entries()) {
      if (ed.extensionId === extensionId) {
        this.editors.delete(id);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  public getEditor(id: string): EditorContribution | null {
    return this.editors.get(id) ?? null;
  }

  public listEditorsForFile(filePath?: string | null): EditorContribution[] {
    const matching = Array.from(this.editors.values()).filter((ed) =>
      ed.id === DEFAULT_TEXT_EDITOR_ID || matchesSelector(ed.selector, filePath),
    );
    return matching.sort((a, b) => {
      if (a.id === DEFAULT_TEXT_EDITOR_ID) return -1;
      if (b.id === DEFAULT_TEXT_EDITOR_ID) return 1;
      return (b.priority ?? 50) - (a.priority ?? 50);
    });
  }

  public list(): EditorContribution[] {
    return this.listEditorsForFile(undefined);
  }
}

export const customEditorRegistry = new CustomEditorRegistry();
