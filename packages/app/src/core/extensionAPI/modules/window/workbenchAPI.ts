// src/core/extensionAPI/modules/window/workbenchAPI.ts
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import type {
  DeviceChangeEvent,
  EditorGroupLayout,
  EditorLayoutResult,
  GroupId,
} from '@/features/workbench/types';

/**
 * Exposes `window.layout`, `window.parts`, `window.zenMode`, `window.device`,
 * and `window.sizeClass` for extensions.
 */
export const createWorkbenchAPI = () => {
  const layout = {
    getEditorLayout: (): EditorGroupLayout => {
      return useEditorPartStore.getState().getEditorLayout();
    },

    setEditorLayout: (nextLayout: EditorGroupLayout): EditorLayoutResult => {
      const allow =
        useSettingsStore.getState().settings['workbench.editor.mobile.allowExtensionLayout'] ??
        true;
      const store = useEditorPartStore.getState();
      if (!allow) {
        return {
          applied: false,
          clamped: false,
          maxColumns: 1,
          maxRows: 1,
          layout: store.getEditorLayout(),
        };
      }
      return store.setEditorLayout(nextLayout);
    },

    onDidChangeEditorLayout: (handler: (layout: EditorGroupLayout) => void) => ({
      dispose: msEvents.on('onDidChangeEditorLayout', handler),
    }),

    maximizeGroup: (group?: GroupId | number) => {
      const store = useEditorPartStore.getState();
      const targetId =
        typeof group === 'number'
          ? store.getGroupByViewColumn(group)?.id
          : group;
      store.maximizeGroup(targetId);
    },

    restoreGroup: () => {
      useEditorPartStore.getState().restoreGroup();
    },

    evenSizes: () => {
      useEditorPartStore.getState().evenGroupSizes();
    },
  };

  const parts = {
    sidebar: {
      get visible(): boolean {
        return useSidebarStore.getState().state === 'expanded';
      },
      get state(): 'hidden' | 'collapsed' | 'expanded' {
        return useSidebarStore.getState().state;
      },
      get width(): number {
        return useSidebarStore.getState().width;
      },
      show: () => useSidebarStore.getState().setState('expanded'),
      hide: () => useSidebarStore.getState().setState('hidden'),
      toggle: () => {
        const s = useSidebarStore.getState();
        s.setState(s.state === 'expanded' ? 'hidden' : 'expanded');
      },
      focus: () => {
        useSidebarStore.getState().setState('expanded');
      },
    },

    panel: {
      get visible(): boolean {
        return useTermisStore.getState().isOpen;
      },
      get location(): string {
        return useTermisStore.getState().location;
      },
      show: () => {
        const t = useTermisStore.getState() as any;
        if (typeof t.setIsOpen === 'function') t.setIsOpen(true);
        else useTermisStore.setState({ isOpen: true });
      },
      hide: () => {
        const t = useTermisStore.getState() as any;
        if (typeof t.setIsOpen === 'function') t.setIsOpen(false);
        else useTermisStore.setState({ isOpen: false });
      },
      toggle: () => {
        const cur = useTermisStore.getState().isOpen;
        useTermisStore.setState({ isOpen: !cur });
      },
      focus: () => {
        useTermisStore.setState({ isOpen: true });
      },
    },

    activityBar: {
      get visible(): boolean {
        return useSidebarStore.getState().state !== 'hidden';
      },
      show: () => {
        const s = useSidebarStore.getState();
        if (s.state === 'hidden') s.setState('collapsed');
      },
      hide: () => useSidebarStore.getState().setState('hidden'),
      toggle: () => {
        const s = useSidebarStore.getState();
        s.setState(s.state === 'hidden' ? 'collapsed' : 'hidden');
      },
    },

    statusBar: {
      get visible(): boolean {
        return useSettingsStore.getState().settings['workbench.statusBar.visible'] !== false;
      },
      get position(): string {
        return useSettingsStore.getState().settings['workbench.statusBar.position'] || 'bottom';
      },
      show: () => {
        useSettingsStore.getState().updateSetting('workbench.statusBar.visible', true);
      },
      hide: () => {
        useSettingsStore.getState().updateSetting('workbench.statusBar.visible', false);
      },
      toggle: () => {
        const cur = useSettingsStore.getState().settings['workbench.statusBar.visible'] !== false;
        useSettingsStore.getState().updateSetting('workbench.statusBar.visible', !cur);
      },
    },

    editorArea: {
      get visible(): boolean {
        return true;
      },
      get groupCount(): number {
        return useEditorPartStore.getState().getOrderedGroups().length;
      },
      get activeGroupId(): GroupId {
        return useEditorPartStore.getState().activeGroupId;
      },
      focus: () => {
        useActiveEditorStore.getState().activeEditor?.focus?.();
      },
    },

    focus: (part: 'editor' | 'sidebar' | 'panel' | 'terminal') => {
      if (part === 'sidebar') {
        useSidebarStore.getState().setState('expanded');
      } else if (part === 'panel' || part === 'terminal') {
        useTermisStore.setState({ isOpen: true });
      } else {
        useActiveEditorStore.getState().activeEditor?.focus?.();
      }
    },
  };

  const zenMode = {
    get active(): boolean {
      return useDeviceStore.getState().zenMode;
    },
    set: (active: boolean) => {
      useDeviceStore.getState().setZenMode(Boolean(active));
    },
    toggle: () => {
      useDeviceStore.getState().toggleZenMode();
    },
    onDidChange: (handler: (active: boolean) => void) => ({
      dispose: msEvents.on('onDidChangeZenMode', handler),
    }),
  };

  const device = {
    get sizeClass() {
      return useDeviceStore.getState().sizeClass;
    },
    get formFactor() {
      return useDeviceStore.getState().formFactor;
    },
    get orientation() {
      return useDeviceStore.getState().orientation;
    },
    get pointer() {
      return useDeviceStore.getState().pointer;
    },
    get hasHardwareKeyboard() {
      return useDeviceStore.getState().hasHardwareKeyboard;
    },
    get posture() {
      return useDeviceStore.getState().posture;
    },
    get safeArea() {
      return { ...useDeviceStore.getState().safeArea };
    },
    get keyboard() {
      return { ...useDeviceStore.getState().keyboard };
    },
    onDidChange: (handler: (event: DeviceChangeEvent) => void) => ({
      dispose: msEvents.on('onDidChangeDevice', handler),
    }),
  };

  return {
    layout,
    parts,
    zenMode,
    device,
    get sizeClass() {
      return useDeviceStore.getState().sizeClass;
    },
  };
};
