// src/features/workbench/components/EditorViewResolver.tsx
import React, { Suspense, useSyncExternalStore } from 'react';
import type { Tab } from '@/store/tabStore';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { customEditorRegistry, DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';
import { t, useLocale } from '@/core/l10n';
import type { GroupBounds, GroupId, SizeClass } from '../types';

export interface EditorViewResolverProps {
  tab: Tab;
  groupId: GroupId;
  isActive: boolean;
  isVisible: boolean;
  sizeClass: SizeClass;
  bounds?: GroupBounds;
}

/**
 * Shared tab view router used by the non-reparenting Editor Host Layer.
 * Resolves Layer 1 (legacy inline content), Layer 1.25 (explicit Custom Editor switcher),
 * Layer 1.5 (custom previewer), Layer 2 (registered core/extension tab view), and Layer 3 fallback.
 */
export const EditorViewResolver: React.FC<EditorViewResolverProps> = React.memo(
  ({ tab, groupId, isActive, isVisible, sizeClass, bounds }) => {
    useLocale();
    // Re-render automatically whenever core bootstrap or extensions register/unregister tab views, previewers, or editors
    useSyncExternalStore(tabRegistry.subscribe, tabRegistry.getVersion);
    useSyncExternalStore(customPreviewerRegistry.subscribe, customPreviewerRegistry.getVersion);
    useSyncExternalStore(customEditorRegistry.subscribe, customEditorRegistry.getVersion);

    // LAYER 1: Direct Content Injection (Legacy support)
    if ((tab as any).content) {
      return <>{(tab as any).content}</>;
    }

    // LAYER 1.25: Explicit Custom Editor selected by user (Markdown Editor, Search Editor, Extension editors)
    if (tab.customEditorId && tab.customEditorId !== DEFAULT_TEXT_EDITOR_ID) {
      const customEditor = customEditorRegistry.getEditor(tab.customEditorId);
      if (customEditor) {
        const CustomEditorComponent = customEditor.component;
        return (
          <Suspense fallback={null}>
            <CustomEditorComponent
              tabId={tab.id}
              filePath={tab.filePath || tab.id}
              tab={tab}
              groupId={groupId}
              isActive={isActive}
              isVisible={isVisible}
              sizeClass={sizeClass}
              bounds={bounds}
            />
          </Suspense>
        );
      }
    }

    // LAYER 1.5: Custom Previewer Registry (Images, PDFs, etc.) — bypassed if user explicitly selected default Text Editor
    if (tab.type !== 'fallback_text' && tab.customEditorId !== DEFAULT_TEXT_EDITOR_ID) {
      const CustomPreviewer = customPreviewerRegistry.getPreviewerForExtension(
        tab.filePath || tab.id,
      );
      if (CustomPreviewer) {
        const PreviewerComponent = CustomPreviewer.component as React.ComponentType<any>;
        return (
          <Suspense fallback={null}>
            <PreviewerComponent
              tabId={tab.id}
              filePath={tab.filePath || tab.id}
              groupId={groupId}
              isActive={isActive}
              isVisible={isVisible}
              sizeClass={sizeClass}
              bounds={bounds}
            />
          </Suspense>
        );
      }
    }

    // LAYER 2: Extension API & Core Registry (The Standard Way)
    const resolveType = tab.type === 'fallback_text' ? 'code' : tab.type;
    const RegisteredCustomView = tabRegistry.getTab(resolveType);

    if (RegisteredCustomView) {
      return (
        <Suspense fallback={null}>
          <RegisteredCustomView
            {...((tab as any).props || {})}
            tabId={tab.id}
            filePath={tab.filePath || tab.id}
            tab={tab}
            groupId={groupId}
            isActive={isActive}
            isVisible={isVisible}
            sizeClass={sizeClass}
            bounds={bounds}
            extensionId={tab.filePath}
            mode={resolveType === 'termis' ? 'fullscreen' : undefined}
          />
        </Suspense>
      );
    }

    // LAYER 3: Ultimate Fallback if view isn't registered
    return (
      <div style={{ padding: '20px', color: 'var(--ms-text-faded)' }}>
        {t('No view registered for tab type: {0}', tab.type)}
      </div>
    );
  },
);
