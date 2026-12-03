// src/ui/components/SidebarEngine/SidebarEngine.tsx

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { SidebarHeader }  from '@/ui/components/SidebarHeader/SidebarHeader';
import { Collapsible }    from '@/ui/components/Collapsible/Collapsible';
import { Resizer }        from '@/ui/components/Resizer/Resizer';
import { SidebarActions } from './SidebarActions';
import { sidebarMenuId, sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import type { MenuItem } from '@/store/menuStore';
import type {
  SidebarPanelDef,
  SidebarSectionDef,
  SidebarSectionContent,
  SidebarSectionContext,
} from '@/core/extensionAPI/registry/sidebarRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { t, useLocale } from '@/core/l10n';


function resolveContent(content: SidebarSectionContent, ctx: SidebarSectionContext): React.ReactNode {
  if (typeof content === 'function') {
    const Component = content as React.FC<SidebarSectionContext>;
    return <Component {...ctx} />;
  }
  return content as React.ReactNode;
}

export const SidebarEngine: React.FC<{ panelDef: SidebarPanelDef }> = ({ panelDef }) => {
  useLocale();
  const headerMenuId = sidebarMenuId?.header 
    ? sidebarMenuId.header(panelDef.activityBarId) 
    : `sidebar/${panelDef.activityBarId}/header/actions`;

  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [heightMap, setHeightMap] = useState<Record<string, number | 'auto'>>({});

  useEffect(() => {
    const onExpand = (e: Event) => {
      const detail = (e as CustomEvent<{ activityBarId?: string; sectionId: string; expanded?: boolean }>).detail;
      if (!detail?.sectionId) return;
      if (detail.activityBarId && detail.activityBarId !== panelDef.activityBarId) return;
      setExpandedMap(prev => ({ ...prev, [detail.sectionId]: detail.expanded ?? true }));
    };
    window.addEventListener('ms-sidebar-expand-section', onExpand);
    return () => window.removeEventListener('ms-sidebar-expand-section', onExpand);
  }, [panelDef.activityBarId]);

  const isExpanded = useCallback((s: SidebarSectionDef) => {
    const isBlock = !s.title || s.title === '';
    if (isBlock) return true;
    return expandedMap[s.id] ?? s.defaultExpanded ?? true;
  }, [expandedMap]);

  const getHeight = useCallback((s: SidebarSectionDef) => {
    return heightMap[s.id] ?? s.defaultHeight ?? 150;
  }, [heightMap]);

  const handleToggle = useCallback((id: string, state: boolean) => {
    setExpandedMap(prev => ({ ...prev, [id]: state }));
  }, []);

  const visibleSections = useMemo(() => {
    return panelDef.sections.filter(s => {
      // If it's explicitly hidden by user, return false immediately
      if (s.hidden) return false;
      
      if (s.when === undefined) return true;
      if (typeof s.when === 'boolean') return s.when;
      return contextKeyService.evaluate(s.when);
    });
  }, [panelDef.sections]);
  
  const expandedSections = useMemo(() => visibleSections.filter(s => isExpanded(s)), [visibleSections, isExpanded]);
  const lastExpandedId = expandedSections[expandedSections.length - 1]?.id;

  const handleResize = useCallback((resizerOwnerId: string, delta: number) => {
    const ownerIndex = expandedSections.findIndex(s => s.id === resizerOwnerId);
    if (ownerIndex > 0) {
      const targetSection = expandedSections[ownerIndex - 1]; 
      setHeightMap(prev => {
        const currentVal = prev[targetSection.id] ?? targetSection.defaultHeight ?? 150;
        const oldHeight = typeof currentVal === 'number' ? currentVal : 150;
        const newHeight = Math.max(targetSection.minHeight ?? 50, oldHeight + delta);
        return { ...prev, [targetSection.id]: newHeight };
      });
    }
  }, [expandedSections]);

  const enhanceActionsWithViews = useCallback((rawActions?: MenuItem[] | (() => MenuItem[])): MenuItem[] => {
    const actions = typeof rawActions === 'function' ? rawActions() : rawActions;
    if (!actions) return [];

    const validActions = actions.filter(a => {
      if (a.when === undefined) return true;
      if (typeof a.when === 'boolean') return a.when;
      return contextKeyService.evaluate(a.when);
    });

    return validActions.flatMap(action => {
      const newAction = { ...action };

      if (newAction.children) {
        newAction.children = enhanceActionsWithViews(newAction.children);
      }

      if (newAction.views) {
        const allGenerated: MenuItem[] = [];

        newAction.views.forEach((viewConfig: any) => {
          const overrides = viewConfig.children || [];
          const generatedItems: MenuItem[] = [];

          panelDef.sections.forEach(sec => {
            const isBlock = !sec.title || sec.title === '';
            if (isBlock) return; 
            
            const override = overrides.find((o: any) => o.id === sec.id) || {};
            if (override.keep === false) return; 

            generatedItems.push({
              id: `toggle-${sec.id}`,
              label: override.label || sec.title,
              checked: !sec.hidden,
              disabled: override.disabled || false,
              order: override.order ?? 1, 
              onClick: (e) => {
                if (override.onClick) override.onClick(e);
                sidebarRegistry.setSectionVisibility(panelDef.activityBarId, sec.id, !!sec.hidden);
              }
            });
          });

          overrides.forEach((override: any) => {
            if (!panelDef.sections.some(sec => sec.id === override.id)) {
              generatedItems.push(override);
            }
          });

          if (viewConfig.packIn) {
            allGenerated.push({
              id: `pack-${viewConfig.id || 'auto'}`,
              label: viewConfig.packIn,
              children: generatedItems,
              order: viewConfig.order ?? 0
            });
          } else {
            allGenerated.push(...generatedItems);
          }
        });

        if (!newAction.label && !newAction.icon) {
          return [...allGenerated, ...(newAction.children || [])];
        } else {
          newAction.children = [...(newAction.children || []), ...allGenerated];
        }
      }
      
      const isAutoFlat = newAction.children && newAction.children.length === 1 && newAction.flat !== false;
      if (newAction.flat || isAutoFlat) {
        return newAction.children || [];
      }
      
      return newAction;
    });
  }, [panelDef.sections, panelDef.activityBarId]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {panelDef.header && (
        <SidebarHeader
          title={panelDef.header.title}
          rightActions={
            panelDef.header.actions ? (
              <SidebarActions
                actions={
                  typeof panelDef.header.actions === 'function'
                    ? () => enhanceActionsWithViews(panelDef.header!.actions)
                    : enhanceActionsWithViews(panelDef.header.actions)
                }
                menuId={headerMenuId}
                maxOverflow={panelDef.header.maxOverflow}
                menuOrigin={panelDef.header.menuOrigin ?? 'top-right'}
              />
            ) : undefined
          }
        />
      )}

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
        {visibleSections.map((section) => {
          const expanded = isExpanded(section);
          const isLastExpanded = section.id === lastExpandedId;
          const isBlock = !section.title || section.title === '';
          const height = getHeight(section);

          const ownerIndex = expandedSections.findIndex(s => s.id === section.id);
          const showResizer = expanded && ownerIndex > 0 && !isBlock;

          const ctx: SidebarSectionContext = { height, expanded };

          // Check if user explicitly set fillHeight to false
          const shouldFill = expanded && isLastExpanded && !isBlock && section.fillHeight !== false;

          const contentArea = (
            <div style={{
              height:    shouldFill ? '100%' : (height === 'auto' || (isBlock && !section.defaultHeight) ? 'auto' : `${height}px`),
              maxHeight: !shouldFill && height === 'auto' && section.maxHeight ? `${section.maxHeight}px` : undefined,
              overflowY: (isBlock && !shouldFill && height === 'auto') ? 'visible' : 'auto',
              overflowX: section.scrollX ? 'auto' : 'hidden',
              touchAction: 'pan-x pan-y',
            }}>
              <div style={{
                ...(section.scrollX ? { minWidth: '100%' } : {}),
                flex: 1, display: 'flex', flexDirection: 'column', minHeight: '100%'
              }}>
                {resolveContent(section.content, ctx)}
              </div>
            </div>
          );

          const sectionMenuId = sidebarMenuId?.section 
            ? sidebarMenuId.section(panelDef.activityBarId, section.id) 
            : `sidebar/${panelDef.activityBarId}/${section.id}/actions`;

          return (
            <React.Fragment key={section.id}>
              {showResizer && <Resizer onResize={(delta) => handleResize(section.id, delta)} />}
              <div style={{
                display: 'flex', flexDirection: 'column',
                flexGrow: shouldFill ? 1 : 0,
                flexShrink: isBlock && !shouldFill ? 0 : 1,
                flexBasis: shouldFill ? '0%' : 'auto',
                minHeight: 0,
                overflow: isBlock ? 'visible' : 'hidden',
              }}>
                {isBlock ? (
                  contentArea
                ) : (
                  <Collapsible
                    expanded={expanded}
                    onToggle={(state) => handleToggle(section.id, state)}
                    fillHeight={shouldFill}
                    showGuideLine={true}
                    makeSticky={section.sticky}
                    stickyTop={section.stickyTop ?? 0}
                    stickyZIndex={section.stickyZIndex ?? 10}
                    headerClassName="ms-sidebar-section-header"
                    title={
                      typeof section.title === 'string'
                        ? <span style={{ fontSize: '11.5px', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>{t(section.title)}</span>
                        : section.title
                    }
                    actions={
                      section.actions
                        ? (typeof section.actions === 'function'
                            ? () => enhanceActionsWithViews(section.actions)
                            : enhanceActionsWithViews(section.actions))
                        : undefined
                    }
                    actionMenuId={sectionMenuId}
                    maxOverflow={section.maxOverflow ?? 4}
                    actionIconSize={18}
                    actionIconGap="7px"
                    actionButtonPadding="4px"
                    menuOrigin={section.menuOrigin ?? 'top-right'}
                  >
                    {contentArea}
                  </Collapsible>
                )}
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};