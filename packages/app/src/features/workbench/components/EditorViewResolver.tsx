// src/features/workbench/components/EditorViewResolver.tsx
import React, { useSyncExternalStore } from 'react';
import type { Tab } from '@/store/tabStore';
import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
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
 * Resolves Layer 1 (legacy inline content), Layer 1.5 (custom previewer),
 * Layer 2 (registered core/extension tab view), and Layer 3 fallback.
 */
export const EditorViewResolver: React.FC<EditorViewResolverProps> = React.memo(
  ({ tab, groupId, isActive, isVisible, sizeClass, bounds }) => {
    // Re-render automatically whenever core bootstrap or extensions register/unregister tab views or previewers
    useSyncExternalStore(tabRegistry.subscribe, tabRegistry.getVersion);
    useSyncExternalStore(customPreviewerRegistry.subscribe, customPreviewerRegistry.getVersion);

    // LAYER 1: Direct Content Injection (Legacy support)
    if ((tab as any).content) {
      return <>{(tab as any).content}</>;
    }

    // LAYER 1.5: Custom Previewer Registry (Images, PDFs, etc.)
    if (tab.type !== 'fallback_text') {
      const CustomPreviewer = customPreviewerRegistry.getPreviewerForExtension(
        tab.filePath || tab.id,
      );
      if (CustomPreviewer) {
        const PreviewerComponent = CustomPreviewer.component as React.ComponentType<any>;
        return (
          <PreviewerComponent
            tabId={tab.id}
            filePath={tab.filePath || tab.id}
            groupId={groupId}
            isActive={isActive}
            isVisible={isVisible}
            sizeClass={sizeClass}
            bounds={bounds}
          />
        );
      }
    }

    // LAYER 2: Extension API & Core Registry (The Standard Way)
    const resolveType = tab.type === 'fallback_text' ? 'code' : tab.type;
    const RegisteredCustomView = tabRegistry.getTab(resolveType);

    if (RegisteredCustomView) {
      return (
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
      );
    }

    // LAYER 3: Ultimate Fallback if view isn't registered
    return (
      <div style={{ padding: '20px', color: 'var(--ms-text-faded)' }}>
        No view registered for tab type: <b>{tab.type}</b>
      </div>
    );
  },
);
