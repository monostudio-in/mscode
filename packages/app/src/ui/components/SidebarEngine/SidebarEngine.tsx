// src/ui/components/SidebarEngine/SidebarEngine.tsx

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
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
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import {
  getCachedPanelLayout,
  loadWorkspaceSidebarLayout,
  persistPanelLayoutPatch,
} from '@/core/services/sidebarLayoutPersistence';

const SECTION_HEADER_HEIGHT = 26;

function fitSectionHeights(
  sections: SidebarSectionDef[],
  desires: number[],
  budget: number
): number[] {
  if (sections.length === 0) return [];
  const safeBudget = Math.max(0, Math.floor(budget));
  const totalDesire = desires.reduce((a, b) => a + b, 0);
  if (totalDesire <= safeBudget) return desires;

  const mins = sections.map(s => s.minHeight ?? 50);
  const totalMin = mins.reduce((a, b) => a + b, 0);

  if (totalMin >= safeBudget) {
    if (totalDesire <= 0) return sections.map(() => 0);
    let remaining = safeBudget;
    return desires.map((d, idx) => {
      if (idx === desires.length - 1) return Math.max(0, remaining);
      const h = Math.floor((d * safeBudget) / totalDesire);
      remaining -= h;
      return Math.max(0, h);
    });
  }

  const extraBudget = safeBudget - totalMin;
  const extras = desires.map((d, i) => Math.max(0, d - mins[i]));
  const totalExtra = extras.reduce((a, b) => a + b, 0);
  if (totalExtra <= 0) return mins;

  let remainingExtra = extraBudget;
  return desires.map((_, i) => {
    if (i === desires.length - 1) return mins[i] + Math.max(0, remainingExtra);
    const share = Math.floor((extras[i] * extraBudget) / totalExtra);
    remainingExtra -= share;
    return mins[i] + Math.max(0, share);
  });
}

function resolveContent(content: SidebarSectionContent, ctx: SidebarSectionContext): React.ReactNode {
  if (typeof content === 'function') {
    const Component = content as React.FC<SidebarSectionContext>;
    return <Component {...ctx} />;
  }
  return content as React.ReactNode;
}

export const SidebarEngine: React.FC<{ panelDef: SidebarPanelDef }> = ({ panelDef }) => {
  useLocale();
  const resizeControl = useSettingsStore(s => s.settings['workbench.sidebar.resizeControl']) ?? 'header';
  const workspacePath = useExplorerStore(s => s.workspacePath);

  const headerMenuId = sidebarMenuId?.header 
    ? sidebarMenuId.header(panelDef.activityBarId) 
    : `sidebar/${panelDef.activityBarId}/header/actions`;

  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>(() => {
    return getCachedPanelLayout(useExplorerStore.getState().workspacePath, panelDef.activityBarId).expanded ?? {};
  });
  const [heightMap, setHeightMap] = useState<Record<string, number | 'auto'>>(() => {
    return getCachedPanelLayout(useExplorerStore.getState().workspacePath, panelDef.activityBarId).heights ?? {};
  });
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>(() => {
    return getCachedPanelLayout(useExplorerStore.getState().workspacePath, panelDef.activityBarId).hidden ?? {};
  });
  const [containerHeight, setContainerHeight] = useState(0);
  const [autoContentHeights, setAutoContentHeights] = useState<Record<string, number>>({});

  const sectionsContainerRef = useRef<HTMLDivElement>(null);
  const contentRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    let alive = true;
    const cached = getCachedPanelLayout(workspacePath, panelDef.activityBarId);
    setExpandedMap(cached.expanded ?? {});
    setHeightMap(cached.heights ?? {});
    setHiddenMap(cached.hidden ?? {});

    void loadWorkspaceSidebarLayout(workspacePath, panelDef.activityBarId).then((loaded) => {
      if (!alive) return;
      setExpandedMap(loaded.expanded ?? {});
      setHeightMap(loaded.heights ?? {});
      setHiddenMap(loaded.hidden ?? {});
    });

    return () => {
      alive = false;
    };
  }, [workspacePath, panelDef.activityBarId]);

  useEffect(() => {
    const onExpand = (e: Event) => {
      const detail = (e as CustomEvent<{ activityBarId?: string; sectionId: string; expanded?: boolean }>).detail;
      if (!detail?.sectionId) return;
      if (detail.activityBarId && detail.activityBarId !== panelDef.activityBarId) return;
      setExpandedMap(prev => {
        const next = { ...prev, [detail.sectionId]: detail.expanded ?? true };
        persistPanelLayoutPatch(workspacePath, panelDef.activityBarId, { expanded: next });
        return next;
      });
    };
    window.addEventListener('ms-sidebar-expand-section', onExpand);
    return () => window.removeEventListener('ms-sidebar-expand-section', onExpand);
  }, [panelDef.activityBarId, workspacePath]);

  const isExpanded = useCallback((s: SidebarSectionDef) => {
    const isBlock = !s.title || s.title === '';
    if (isBlock) return true;
    return expandedMap[s.id] ?? s.defaultExpanded ?? true;
  }, [expandedMap]);

  const getHeight = useCallback((s: SidebarSectionDef) => {
    return heightMap[s.id] ?? s.defaultHeight ?? 150;
  }, [heightMap]);

  const handleToggle = useCallback((id: string, state: boolean) => {
    setExpandedMap(prev => {
      const next = { ...prev, [id]: state };
      persistPanelLayoutPatch(workspacePath, panelDef.activityBarId, { expanded: next });
      return next;
    });
  }, [workspacePath, panelDef.activityBarId]);

  const isSectionHidden = useCallback((s: SidebarSectionDef): boolean => {
    if (s.permanent) return false;
    if (Object.prototype.hasOwnProperty.call(hiddenMap, s.id)) {
      return Boolean(hiddenMap[s.id]);
    }
    return Boolean(s.hidden);
  }, [hiddenMap]);

  const visibleSections = useMemo(() => {
    return panelDef.sections.filter(s => {
      // If it's explicitly hidden by user or default, return false immediately
      if (isSectionHidden(s)) return false;
      
      if (s.when === undefined) return true;
      if (typeof s.when === 'boolean') return s.when;
      return contextKeyService.evaluate(s.when);
    });
  }, [panelDef.sections, isSectionHidden]);
  
  const expandedSections = useMemo(() => visibleSections.filter(s => isExpanded(s)), [visibleSections, isExpanded]);
  const lastExpandedId = expandedSections[expandedSections.length - 1]?.id;

  // Observe sections container height + intrinsic heights of expanded 'auto' sections
  useEffect(() => {
    const containerEl = sectionsContainerRef.current;
    if (!containerEl || typeof ResizeObserver === 'undefined') return;

    const measure = () => {
      const nextContainerH = Math.round(containerEl.clientHeight);
      setContainerHeight(prev => (prev === nextContainerH ? prev : nextContainerH));

      const nextAuto: Record<string, number> = {};
      let changed = false;
      for (const s of expandedSections) {
        const isBlock = !s.title || s.title === '';
        const shouldFill = s.id === lastExpandedId && (!isBlock ? s.fillHeight !== false : s.fillHeight === true);
        const h = heightMap[s.id] ?? s.defaultHeight ?? 150;
        const isAuto = !shouldFill && (h === 'auto' || (isBlock && !s.defaultHeight));
        if (!isAuto) continue;
        const el = contentRefs.current[s.id];
        if (el) {
          const measured = Math.round(el.scrollHeight || el.offsetHeight);
          nextAuto[s.id] = measured;
        }
      }

      setAutoContentHeights(prev => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(nextAuto);
        if (prevKeys.length !== nextKeys.length) {
          changed = true;
        } else {
          for (const k of nextKeys) {
            if (prev[k] !== nextAuto[k]) {
              changed = true;
              break;
            }
          }
        }
        return changed ? nextAuto : prev;
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(containerEl);
    for (const s of expandedSections) {
      const isBlock = !s.title || s.title === '';
      const shouldFill = s.id === lastExpandedId && (!isBlock ? s.fillHeight !== false : s.fillHeight === true);
      const h = heightMap[s.id] ?? s.defaultHeight ?? 150;
      if (!shouldFill && (h === 'auto' || (isBlock && !s.defaultHeight))) {
        const el = contentRefs.current[s.id];
        if (el) ro.observe(el);
      }
    }

    return () => ro.disconnect();
  }, [expandedSections, lastExpandedId, heightMap]);

  // Budget expanded sections so multiple open panels adjust within available height
  // and collapsed sections below (e.g. Tags) always stay visible at the bottom.
  const { effectiveHeightMap, autoMaxMap } = useMemo(() => {
    const eff: Record<string, number> = {};
    const autoMax: Record<string, number> = {};
    if (containerHeight <= 0) {
      return { effectiveHeightMap: eff, autoMaxMap: autoMax };
    }

    const titledCount = visibleSections.filter(s => Boolean(s.title && s.title !== '')).length;
    const totalHeadersHeight = titledCount * SECTION_HEADER_HEIGHT;

    let fillSection: SidebarSectionDef | null = null;
    const fixedNumericSections: SidebarSectionDef[] = [];
    const fixedNumericDesires: number[] = [];
    const autoSections: { section: SidebarSectionDef; desired: number }[] = [];
    let blockNumericTotal = 0;

    for (const s of expandedSections) {
      const isBlock = !s.title || s.title === '';
      const shouldFill = s.id === lastExpandedId && (!isBlock ? s.fillHeight !== false : s.fillHeight === true);
      if (shouldFill) {
        fillSection = s;
        continue;
      }

      const rawH = getHeight(s);
      if (isBlock) {
        if (typeof rawH === 'number' && s.defaultHeight) {
          blockNumericTotal += rawH;
        } else {
          autoSections.push({ section: s, desired: autoContentHeights[s.id] ?? 36 });
        }
      } else if (rawH === 'auto') {
        const measured = autoContentHeights[s.id] ?? 48;
        const capped = s.maxHeight ? Math.min(measured, s.maxHeight) : measured;
        autoSections.push({ section: s, desired: capped });
      } else {
        fixedNumericSections.push(s);
        fixedNumericDesires.push(typeof rawH === 'number' ? rawH : 150);
      }
    }

    const fillReserve = fillSection ? (fillSection.minHeight ?? 50) : 0;
    const availableForNonFill = Math.max(0, containerHeight - totalHeadersHeight - blockNumericTotal - fillReserve);

    const minNeededForNumeric = fixedNumericSections.reduce((sum, s) => sum + (s.minHeight ?? 50), 0);
    const totalAutoDesire = autoSections.reduce((sum, a) => sum + a.desired, 0);
    const autoCapTotal = Math.max(0, availableForNonFill - minNeededForNumeric);

    let usedAuto = totalAutoDesire;
    if (totalAutoDesire > autoCapTotal && autoSections.length > 0) {
      usedAuto = autoCapTotal;
      const fittedAuto = fitSectionHeights(
        autoSections.map(a => a.section),
        autoSections.map(a => a.desired),
        autoCapTotal
      );
      autoSections.forEach((a, idx) => {
        autoMax[a.section.id] = fittedAuto[idx];
      });
    }

    const numericBudget = Math.max(0, availableForNonFill - usedAuto);
    const fittedNumeric = fitSectionHeights(fixedNumericSections, fixedNumericDesires, numericBudget);
    fixedNumericSections.forEach((s, idx) => {
      eff[s.id] = fittedNumeric[idx];
    });

    return { effectiveHeightMap: eff, autoMaxMap: autoMax };
  }, [containerHeight, visibleSections, expandedSections, lastExpandedId, getHeight, autoContentHeights]);

  const handleResize = useCallback((resizerOwnerId: string, delta: number) => {
    const ownerIndex = expandedSections.findIndex(s => s.id === resizerOwnerId);
    if (ownerIndex <= 0) return;

    const targetSection = expandedSections[ownerIndex - 1];
    const belowSection = expandedSections[ownerIndex];

    setHeightMap(prev => {
      const targetDefault = targetSection.defaultHeight ?? 150;
      const targetStored = prev[targetSection.id] ?? targetDefault;
      const targetRendered = contentRefs.current[targetSection.id]?.offsetHeight;
      const targetOld = targetRendered && targetRendered > 0
        ? targetRendered
        : (effectiveHeightMap[targetSection.id] ?? (typeof targetStored === 'number' ? targetStored : 150));

      const belowDefault = belowSection.defaultHeight ?? 150;
      const belowStored = prev[belowSection.id] ?? belowDefault;
      const belowRendered = contentRefs.current[belowSection.id]?.offsetHeight;
      const belowOld = belowRendered && belowRendered > 0
        ? belowRendered
        : (effectiveHeightMap[belowSection.id] ?? (typeof belowStored === 'number' ? belowStored : 150));

      const targetMin = targetSection.minHeight ?? (targetSection.defaultHeight === 'auto' ? Math.min(28, targetOld) : 50);
      const belowMin = belowSection.minHeight ?? (belowSection.defaultHeight === 'auto' ? Math.min(28, belowOld) : 50);

      const minDelta = Math.min(0, targetMin - targetOld);
      const maxDelta = Math.max(0, belowOld - belowMin);
      const clampedDelta = Math.max(minDelta, Math.min(maxDelta, delta));
      if (clampedDelta === 0) return prev;

      const next: Record<string, number | 'auto'> = {
        ...prev,
        [targetSection.id]: Math.max(targetMin, Math.round(targetOld + clampedDelta)),
      };

      const belowIsBlock = !belowSection.title || belowSection.title === '';
      const belowShouldFill = belowSection.id === lastExpandedId && (!belowIsBlock ? belowSection.fillHeight !== false : belowSection.fillHeight === true);
      if (!belowShouldFill) {
        next[belowSection.id] = Math.max(belowMin, Math.round(belowOld - clampedDelta));
      }

      persistPanelLayoutPatch(workspacePath, panelDef.activityBarId, { heights: next });
      return next;
    });
  }, [expandedSections, effectiveHeightMap, lastExpandedId, workspacePath, panelDef.activityBarId]);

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

            const fallbackTitle = typeof sec.title === 'string'
              ? sec.title
              : (sec.viewLabel || sec.id);
            const isPermanent = Boolean(override.disabled ?? sec.permanent);

            const effectiveHidden = isSectionHidden(sec);

            generatedItems.push({
              id: `toggle-${sec.id}`,
              label: override.label || fallbackTitle,
              checked: isPermanent ? true : !effectiveHidden,
              disabled: isPermanent,
              order: override.order ?? 10, 
              onClick: (e) => {
                if (isPermanent) return;
                if (override.onClick) override.onClick(e);
                const nextHidden = !effectiveHidden;
                setHiddenMap(prev => {
                  const next = { ...prev, [sec.id]: nextHidden };
                  persistPanelLayoutPatch(workspacePath, panelDef.activityBarId, { hidden: next });
                  return next;
                });
                sidebarRegistry.setSectionVisibility(panelDef.activityBarId, sec.id, !nextHidden);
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
  }, [panelDef.sections, panelDef.activityBarId, isSectionHidden, workspacePath]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {panelDef.header && !panelDef.hideHeader && (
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

      <div
        ref={sectionsContainerRef}
        style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}
      >
        {visibleSections.map((section) => {
          const expanded = isExpanded(section);
          const isLastExpanded = section.id === lastExpandedId;
          const isBlock = !section.title || section.title === '';
          const rawHeight = getHeight(section);
          const effectiveHeight = effectiveHeightMap[section.id] ?? rawHeight;
          const autoMaxCap = autoMaxMap[section.id];

          const ownerIndex = expandedSections.findIndex(s => s.id === section.id);
          const canResizeWithPrevious = expanded && ownerIndex > 0 && !isBlock;
          const showResizerHandle = canResizeWithPrevious && resizeControl === 'handle';
          const enableHeaderResize = canResizeWithPrevious && resizeControl === 'header';

          const ctx: SidebarSectionContext = { height: effectiveHeight, expanded };

          // Check if user explicitly set fillHeight to false
          const shouldFill = expanded && isLastExpanded && (!isBlock ? section.fillHeight !== false : section.fillHeight === true);

          const computedMaxHeight = !shouldFill && effectiveHeight === 'auto'
            ? (section.maxHeight && autoMaxCap
                ? `${Math.min(section.maxHeight, autoMaxCap)}px`
                : section.maxHeight
                  ? `${section.maxHeight}px`
                  : autoMaxCap
                    ? `${autoMaxCap}px`
                    : undefined)
            : undefined;

          const disableOuterScroll = section.scrollBody === false;
          const contentArea = (
            <div
              ref={(el) => { contentRefs.current[section.id] = el; }}
              style={{
                flex: shouldFill ? '1 1 0%' : (isBlock ? undefined : '1 1 auto'),
                minHeight: 0,
                height: shouldFill ? '100%' : (effectiveHeight === 'auto' || (isBlock && !section.defaultHeight) ? 'auto' : `${effectiveHeight}px`),
                maxHeight: disableOuterScroll && shouldFill ? '100%' : computedMaxHeight,
                overflowY: disableOuterScroll ? 'hidden' : ((isBlock && !shouldFill && effectiveHeight === 'auto') ? 'visible' : 'auto'),
                overflowX: disableOuterScroll ? 'hidden' : (section.scrollX ? 'auto' : 'hidden'),
                touchAction: disableOuterScroll ? undefined : 'pan-x pan-y',
                display: disableOuterScroll ? 'flex' : undefined,
                flexDirection: disableOuterScroll ? 'column' : undefined,
              }}
            >
              <div style={{
                ...(section.scrollX ? { minWidth: '100%' } : {}),
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                minHeight: disableOuterScroll ? 0 : '100%',
                height: disableOuterScroll ? '100%' : undefined,
                overflow: disableOuterScroll ? 'hidden' : undefined,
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
              {showResizerHandle && <Resizer onResize={(delta) => handleResize(section.id, delta)} />}
              <div style={{
                display: 'flex', flexDirection: 'column',
                flexGrow: shouldFill ? 1 : 0,
                flexShrink: (!expanded || (isBlock && !shouldFill)) ? 0 : 1,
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
                    constrainHeight={expanded && !shouldFill}
                    showGuideLine={section.showGuideLine !== false}
                    makeSticky={section.sticky}
                    stickyTop={section.stickyTop ?? 0}
                    stickyZIndex={section.stickyZIndex ?? 10}
                    headerClassName="ms-sidebar-section-header"
                    onHeaderDragResize={enableHeaderResize ? (delta) => handleResize(section.id, delta) : undefined}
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
                    actionIconGap="8px"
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