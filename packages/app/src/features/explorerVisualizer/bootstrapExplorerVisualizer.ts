// packages/app/src/features/explorerVisualizer/bootstrapExplorerVisualizer.ts
// Registers Explorer Visualizer commands, optional Activity Bar item, and dynamic host syncing.
// Component code is lazy-loaded so startup bundle parse cost stays zero.

import React, { Suspense, lazy } from 'react';
import { commands, type CommandHandler } from '@/core/extensionAPI/registry/commandRegistry';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useActivityBarStore } from '@/store/activityBarStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { t } from '@/core/l10n';
import { useVisualizerStore } from './useVisualizerStore';
import type { VizColorBy, VizHost, VizLayoutMode } from './types';

const LazyExplorerVisualizer = lazy(() =>
  import('./ExplorerVisualizer').then((m) => ({ default: m.ExplorerVisualizer })),
);

export const ExplorerVisualizerSidebarView: React.FC = () =>
  React.createElement(
    Suspense,
    { fallback: null },
    React.createElement(LazyExplorerVisualizer, { host: 'sidebar' }),
  );

const EXPLORER_PANEL_ID = 'explorer';
const EXPLORER_SECTION_ID = 'explorer-visualizer';
const DEDICATED_ACTIVITY_ID = 'explorer-visualizer';

const VALID_LAYOUTS: ReadonlySet<string> = new Set([
  'tidyH',
  'tidyV',
  'radial',
  'mindmap',
  'indented',
  'treemap',
  'sunburst',
]);

const VALID_COLOR_BY: ReadonlySet<string> = new Set([
  'type',
  'git',
  'size',
  'mtime',
  'diagnostics',
  'open',
  'bookmarks',
  'depth',
]);

let initialized = false;
let unsubscribeSettings: (() => void) | null = null;
let explorerSectionWasVisible = false;

function isEnabled(): boolean {
  return useSettingsStore.getState().settings['explorerVisualizer.enabled'] !== false;
}

function showInActivityBar(): boolean {
  return Boolean(useSettingsStore.getState().settings['explorerVisualizer.activityBar.show']);
}

function getDefaultHost(): VizHost {
  const raw = useSettingsStore.getState().settings['explorerVisualizer.defaultHost'];
  if (raw === 'tab' || raw === 'modal' || raw === 'sidebar') return raw;
  return 'sidebar';
}

function openInSidebar(): void {
  if (!isEnabled()) return;
  useVisualizerStore.getState().setModalOpen(false);
  useVisualizerStore.getState().setLastHost('sidebar');

  if (showInActivityBar()) {
    useSidebarStore.setState({
      activePanel: DEDICATED_ACTIVITY_ID,
      state: 'expanded',
      lastActiveState: 'expanded',
    });
    return;
  }

  // Ensure the Explorer section is visible and expanded inside Explorer panel
  if (!sidebarRegistry.getPanel(EXPLORER_PANEL_ID)?.sections.some((s) => s.id === EXPLORER_SECTION_ID)) {
    sidebarRegistry.addSection(EXPLORER_PANEL_ID, {
      id: EXPLORER_SECTION_ID,
      title: 'Explorer Visualizer',
      hidden: false,
      content: ExplorerVisualizerSidebarView,
      showGuideLine: false,
      scrollBody: false,
      defaultExpanded: true,
      defaultHeight: 320,
      minHeight: 160,
    });
  } else {
    sidebarRegistry.updateSection(EXPLORER_PANEL_ID, EXPLORER_SECTION_ID, {
      hidden: false,
      defaultExpanded: true,
    });
  }
  explorerSectionWasVisible = true;

  useSidebarStore.setState({
    activePanel: EXPLORER_PANEL_ID,
    state: 'expanded',
    lastActiveState: 'expanded',
  });

  requestAnimationFrame(() => {
    window.dispatchEvent(
      new CustomEvent('ms-sidebar-expand-section', {
        detail: {
          activityBarId: EXPLORER_PANEL_ID,
          sectionId: EXPLORER_SECTION_ID,
          expanded: true,
        },
      }),
    );
  });
}

function openInTab(): void {
  if (!isEnabled()) return;
  useVisualizerStore.getState().setModalOpen(false);
  useVisualizerStore.getState().setLastHost('tab');
  useTabStore.getState().addTab({
    id: 'explorer-visualizer',
    type: 'explorer_visualizer',
    title: t('Explorer Visualizer'),
    icon: 'type-hierarchy',
    showBreadcrumb: false,
    showStatusBar: true,
  });
}

function openInModal(): void {
  if (!isEnabled()) return;
  useVisualizerStore.getState().setLastHost('modal');
  useVisualizerStore.getState().setModalOpen(true);
}

function openInDefaultHost(): void {
  const host = getDefaultHost();
  if (host === 'tab') openInTab();
  else if (host === 'modal') openInModal();
  else openInSidebar();
}

function toggleVisualizer(): void {
  if (!isEnabled()) return;
  const host = getDefaultHost();
  if (host === 'modal') {
    const store = useVisualizerStore.getState();
    store.setModalOpen(!store.modalOpen);
    return;
  }
  if (host === 'tab') {
    const tabs = useTabStore.getState();
    const existing = tabs.tabs.find((tab) => tab.type === 'explorer_visualizer');
    if (existing && tabs.activeTabId === existing.id) {
      tabs.closeTab(existing.id);
    } else {
      openInTab();
    }
    return;
  }
  if (showInActivityBar()) {
    const sb = useSidebarStore.getState();
    if (sb.activePanel === DEDICATED_ACTIVITY_ID && sb.state === 'expanded') {
      useSidebarStore.setState({ state: 'collapsed', lastActiveState: 'collapsed' });
    } else {
      openInSidebar();
    }
    return;
  }
  const panel = sidebarRegistry.getPanel(EXPLORER_PANEL_ID);
  const section = panel?.sections.find((s) => s.id === EXPLORER_SECTION_ID);
  const sb = useSidebarStore.getState();
  if (section && !section.hidden && sb.activePanel === EXPLORER_PANEL_ID && sb.state === 'expanded') {
    explorerSectionWasVisible = false;
    sidebarRegistry.setSectionVisibility(EXPLORER_PANEL_ID, EXPLORER_SECTION_ID, false);
  } else {
    openInSidebar();
  }
}

function syncHostRegistration(): void {
  const enabled = isEnabled();
  const dedicated = showInActivityBar();
  const activityStore = useActivityBarStore.getState();

  if (!enabled) {
    activityStore.unregisterItem(DEDICATED_ACTIVITY_ID);
    sidebarRegistry.unregisterPanel(DEDICATED_ACTIVITY_ID);
    const explorerPanel = sidebarRegistry.getPanel(EXPLORER_PANEL_ID);
    const existingSec = explorerPanel?.sections.find((s) => s.id === EXPLORER_SECTION_ID);
    if (existingSec) {
      explorerSectionWasVisible = !existingSec.hidden;
      sidebarRegistry.removeSection(EXPLORER_PANEL_ID, EXPLORER_SECTION_ID);
    }
    useVisualizerStore.getState().setModalOpen(false);
    return;
  }

  if (dedicated) {
    // Dedicated Activity Bar icon + panel; remove Explorer section to avoid duplicates
    const explorerPanel = sidebarRegistry.getPanel(EXPLORER_PANEL_ID);
    const existingSec = explorerPanel?.sections.find((s) => s.id === EXPLORER_SECTION_ID);
    if (existingSec) {
      explorerSectionWasVisible = !existingSec.hidden;
      sidebarRegistry.removeSection(EXPLORER_PANEL_ID, EXPLORER_SECTION_ID);
    }

    activityStore.registerItem({
      id: DEDICATED_ACTIVITY_ID,
      icon: 'type-hierarchy',
      label: 'Explorer Visualizer',
      priority: 15,
      position: 'top',
      openSidebarContent: true,
    });

    sidebarRegistry.registerPanel({
      activityBarId: DEDICATED_ACTIVITY_ID,
      header: {
        title: 'Explorer Visualizer',
      },
      sections: [
        {
          id: 'viz-main',
          title: 'Tree Canvas',
          content: ExplorerVisualizerSidebarView,
          fillHeight: true,
          scrollBody: false,
          showGuideLine: false,
          defaultExpanded: true,
          permanent: true,
        },
      ],
    });
  } else {
    // Default mode: lives inside Explorer panel Views menu
    activityStore.unregisterItem(DEDICATED_ACTIVITY_ID);
    sidebarRegistry.unregisterPanel(DEDICATED_ACTIVITY_ID);

    const sb = useSidebarStore.getState();
    if (sb.activePanel === DEDICATED_ACTIVITY_ID) {
      useSidebarStore.setState({ activePanel: EXPLORER_PANEL_ID });
    }

    const explorerPanel = sidebarRegistry.getPanel(EXPLORER_PANEL_ID);
    if (!explorerPanel?.sections.some((s) => s.id === EXPLORER_SECTION_ID)) {
      sidebarRegistry.addSection(EXPLORER_PANEL_ID, {
        id: EXPLORER_SECTION_ID,
        title: 'Explorer Visualizer',
        hidden: !explorerSectionWasVisible,
        content: ExplorerVisualizerSidebarView,
        showGuideLine: false,
        scrollBody: false,
        defaultExpanded: true,
        defaultHeight: 320,
        minHeight: 160,
      });
    }
  }
}

let registeredCommandIds: string[] = [];

function registerVizCommand(
  id: string,
  handler: CommandHandler,
  meta: { title: string; category: string; icon: string },
): void {
  commands.registerCommand(id, handler, meta);
  if (!registeredCommandIds.includes(id)) registeredCommandIds.push(id);
}

export function disposeExplorerVisualizer(): void {
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  initialized = false;

  const activityStore = useActivityBarStore.getState();
  activityStore.unregisterItem(DEDICATED_ACTIVITY_ID);
  sidebarRegistry.unregisterPanel(DEDICATED_ACTIVITY_ID);
  sidebarRegistry.removeSection(EXPLORER_PANEL_ID, EXPLORER_SECTION_ID);

  const sb = useSidebarStore.getState();
  if (sb.activePanel === DEDICATED_ACTIVITY_ID) {
    useSidebarStore.setState({ activePanel: EXPLORER_PANEL_ID });
  }

  useVisualizerStore.getState().setModalOpen(false);
  const tabStore = useTabStore.getState();
  for (const tab of [...tabStore.tabs]) {
    if (tab.type === 'explorer_visualizer') {
      tabStore.closeTab(tab.id);
    }
  }

  for (const id of registeredCommandIds) {
    try {
      commands.unregisterCommand(id);
    } catch {
      /* ignore */
    }
  }
  registeredCommandIds = [];
}

export function bootstrapExplorerVisualizer(): void {
  if (initialized) {
    syncHostRegistration();
    return;
  }
  initialized = true;

  syncHostRegistration();

  let prevEnabled = isEnabled();
  let prevActivityBar = showInActivityBar();
  unsubscribeSettings = useSettingsStore.subscribe((state) => {
    const nextEnabled = state.settings['explorerVisualizer.enabled'] !== false;
    const nextActivityBar = Boolean(state.settings['explorerVisualizer.activityBar.show']);
    if (nextEnabled !== prevEnabled || nextActivityBar !== prevActivityBar) {
      prevEnabled = nextEnabled;
      prevActivityBar = nextActivityBar;
      syncHostRegistration();
    }
  });

  if (typeof window !== 'undefined') {
    (window as Window & { __msExplorerVizDispose?: () => void }).__msExplorerVizDispose =
      disposeExplorerVisualizer;
  }

  // Register commands
  registerVizCommand('explorerVisualizer.open', openInDefaultHost, {
    title: 'Explorer Visualizer: Open',
    category: 'Explorer Visualizer',
    icon: 'type-hierarchy',
  });
  registerVizCommand('explorerVisualizer.openInSidebar', openInSidebar, {
    title: 'Explorer Visualizer: Open in Sidebar',
    category: 'Explorer Visualizer',
    icon: 'layout-sidebar-left',
  });
  registerVizCommand('explorerVisualizer.openInTab', openInTab, {
    title: 'Explorer Visualizer: Open in Editor Tab',
    category: 'Explorer Visualizer',
    icon: 'go-to-file',
  });
  registerVizCommand('explorerVisualizer.openInModal', openInModal, {
    title: 'Explorer Visualizer: Open in Modal Sheet',
    category: 'Explorer Visualizer',
    icon: 'screen-full',
  });
  registerVizCommand('explorerVisualizer.toggle', toggleVisualizer, {
    title: 'Explorer Visualizer: Toggle',
    category: 'Explorer Visualizer',
    icon: 'type-hierarchy',
  });
  registerVizCommand(
    'explorerVisualizer.fit',
    () => useVisualizerStore.getState().requestFit(),
    { title: 'Explorer Visualizer: Fit to View', category: 'Explorer Visualizer', icon: 'screen-full' },
  );
  registerVizCommand(
    'explorerVisualizer.centerOnActiveFile',
    () => {
      const active = useTabStore.getState().tabs.find((tab) => tab.id === useTabStore.getState().activeTabId);
      const path = active && 'filePath' in active && typeof active.filePath === 'string' ? active.filePath : null;
      openInDefaultHost();
      useVisualizerStore.getState().requestCenterPath(path);
    },
    {
      title: 'Explorer Visualizer: Center on Active File',
      category: 'Explorer Visualizer',
      icon: 'target',
    },
  );
  registerVizCommand(
    'explorerVisualizer.refresh',
    () => useVisualizerStore.getState().requestRefresh(),
    { title: 'Explorer Visualizer: Refresh', category: 'Explorer Visualizer', icon: 'refresh' },
  );
  registerVizCommand(
    'explorerVisualizer.toggleHidden',
    () => useVisualizerStore.getState().toggleShowHidden(),
    {
      title: 'Explorer Visualizer: Toggle Hidden Files',
      category: 'Explorer Visualizer',
      icon: 'eye',
    },
  );
  registerVizCommand(
    'explorerVisualizer.setLayout',
    (layout?: string) => {
      if (layout && VALID_LAYOUTS.has(layout)) {
        useVisualizerStore.getState().setLayout(layout as VizLayoutMode);
        return;
      }
      const order: VizLayoutMode[] = ['tidyH', 'tidyV', 'radial', 'mindmap', 'indented', 'treemap', 'sunburst'];
      const cur = useVisualizerStore.getState().layout;
      const next = order[(order.indexOf(cur) + 1) % order.length]!;
      useVisualizerStore.getState().setLayout(next);
    },
    { title: 'Explorer Visualizer: Switch Layout', category: 'Explorer Visualizer', icon: 'layout' },
  );
  registerVizCommand(
    'explorerVisualizer.colorBy',
    (mode?: string) => {
      if (mode && VALID_COLOR_BY.has(mode)) {
        useVisualizerStore.getState().setColorBy(mode as VizColorBy);
        return;
      }
      const order: VizColorBy[] = ['type', 'git', 'size', 'mtime', 'diagnostics', 'open', 'bookmarks', 'depth'];
      const cur = useVisualizerStore.getState().colorBy;
      const next = order[(order.indexOf(cur) + 1) % order.length]!;
      useVisualizerStore.getState().setColorBy(next);
    },
    { title: 'Explorer Visualizer: Cycle Color By', category: 'Explorer Visualizer', icon: 'symbol-color' },
  );
  registerVizCommand(
    'explorerVisualizer.focusBranch',
    (path?: string) => {
      const store = useVisualizerStore.getState();
      const target = typeof path === 'string' && path ? path : store.selectedId;
      if (target) store.setIsolateRoot(store.isolateRoot === target ? null : target);
    },
    { title: 'Explorer Visualizer: Focus / Isolate Branch', category: 'Explorer Visualizer', icon: 'telescope' },
  );
  registerVizCommand(
    'explorerVisualizer.fadeBranch',
    (path?: string) => {
      const store = useVisualizerStore.getState();
      const target = typeof path === 'string' && path ? path : store.selectedId;
      if (target) store.toggleFaded(target);
    },
    { title: 'Explorer Visualizer: Fade / Unfade Branch', category: 'Explorer Visualizer', icon: 'eye-closed' },
  );
  registerVizCommand(
    'explorerVisualizer.resetView',
    () => useVisualizerStore.getState().resetView(),
    { title: 'Explorer Visualizer: Reset View', category: 'Explorer Visualizer', icon: 'discard' },
  );
  registerVizCommand(
    'explorerVisualizer.exportImage',
    (format?: 'png' | 'svg' | 'markdown' | 'mermaid' | 'json') => {
      useVisualizerStore.getState().requestExport(format);
    },
    { title: 'Explorer Visualizer: Export', category: 'Explorer Visualizer', icon: 'export' },
  );
  registerVizCommand(
    'explorerVisualizer.saveView',
    (name?: string) => {
      useVisualizerStore.getState().saveView(typeof name === 'string' ? name : '');
    },
    { title: 'Explorer Visualizer: Save View Snapshot', category: 'Explorer Visualizer', icon: 'bookmark' },
  );
  registerVizCommand(
    'explorerVisualizer.search',
    () => {
      openInDefaultHost();
      useVisualizerStore.getState().requestSearchFocus();
    },
    { title: 'Explorer Visualizer: Filter / Search Tree', category: 'Explorer Visualizer', icon: 'search' },
  );

  // Honor openOnStartup once UI settles
  if (isEnabled() && Boolean(useSettingsStore.getState().settings['explorerVisualizer.openOnStartup'])) {
    setTimeout(() => {
      if (isEnabled()) openInDefaultHost();
    }, 900);
  }
}
