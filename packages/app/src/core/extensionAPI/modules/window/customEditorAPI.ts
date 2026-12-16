// src/core/extensionAPI/modules/window/customEditorAPI.ts
import type React from 'react';
import {
  customEditorRegistry,
  type CustomEditorComponentProps,
  type EditorContribution,
} from '../../registry/editorRegistry';

export interface RegisterCustomEditorOptions {
  id: string;
  displayName: string;
  description?: string;
  icon?: string;
  selector?: string[];
  priority?: number;
  component: React.ComponentType<CustomEditorComponentProps>;
}

export const createCustomEditorAPI = (extId: string) => ({
  /**
   * Register a custom editor provider selectable via "Select an editor" / Reopen Editor With...
   * Example: extensions like Jupyter Notebook can register `.ipynb` or general editors here.
   */
  registerCustomEditor: (opts: RegisterCustomEditorOptions) => {
    const fullId = opts.id.includes('.') ? opts.id : `${extId}.${opts.id}`;
    const contribution: EditorContribution = {
      id: fullId,
      displayName: opts.displayName,
      description: opts.description,
      icon: opts.icon ?? 'preview',
      selector: opts.selector?.length ? opts.selector : ['*'],
      priority: opts.priority ?? 50,
      extensionId: extId,
      component: opts.component,
    };
    return customEditorRegistry.registerEditor(contribution);
  },

  listCustomEditors: () => customEditorRegistry.list(),
});

export function installCustomEditorGlobal(): void {
  if (typeof window === 'undefined') return;
  (window as any).registerCustomEditor = (opts: RegisterCustomEditorOptions) => {
    const extId = 'external';
    const fullId = opts.id.includes('.') ? opts.id : `${extId}.${opts.id}`;
    return customEditorRegistry.registerEditor({
      id: fullId,
      displayName: opts.displayName,
      description: opts.description,
      icon: opts.icon ?? 'preview',
      selector: opts.selector?.length ? opts.selector : ['*'],
      priority: opts.priority ?? 50,
      component: opts.component,
    });
  };
}
