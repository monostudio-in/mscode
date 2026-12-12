// src/core/bootstrap/actions/workbenchGroupActions.ts
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { toast } from '@/store/toastStore';
import type { EditorGroupLayout, GroupId, LayoutPreset } from '@/features/workbench/types';

export function registerWorkbenchGroupActions(): void {
  const part = () => useEditorPartStore.getState();

  // ── Split Commands ──────────────────────────────────────────────────────
  commands.registerCommand(
    'workbench.action.splitEditor',
    () => {
      const dir =
        useSettingsStore.getState().settings['workbench.editor.openSideBySideDirection'] === 'down'
          ? 'down'
          : 'right';
      return part().splitEditor(dir);
    },
    { title: 'Split Editor', category: 'View', shortcut: 'Ctrl+\\' },
  );

  commands.registerCommand(
    'workbench.action.splitEditorRight',
    () => part().splitEditor('right'),
    { title: 'Split Editor Right', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.splitEditorLeft',
    () => part().splitEditor('left'),
    { title: 'Split Editor Left', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.splitEditorDown',
    () => part().splitEditor('down'),
    { title: 'Split Editor Down', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.splitEditorUp',
    () => part().splitEditor('up'),
    { title: 'Split Editor Up', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.toggleEditorGroupLayout',
    () => part().toggleGroupOrientation(),
    { title: 'Flip Editor Group Layout', category: 'View', shortcut: 'Shift+Alt+0' },
  );

  // ── Editor Layout Presets ───────────────────────────────────────────────
  const presets: Array<{ id: string; preset: LayoutPreset; title: string }> = [
    { id: 'workbench.action.editorLayoutSingle', preset: 'single', title: 'Single Column Editor Layout' },
    { id: 'workbench.action.editorLayoutTwoColumns', preset: 'twoColumns', title: 'Two Columns Editor Layout' },
    { id: 'workbench.action.editorLayoutThreeColumns', preset: 'threeColumns', title: 'Three Columns Editor Layout' },
    { id: 'workbench.action.editorLayoutTwoRows', preset: 'twoRows', title: 'Two Rows Editor Layout' },
    { id: 'workbench.action.editorLayoutThreeRows', preset: 'threeRows', title: 'Three Rows Editor Layout' },
    { id: 'workbench.action.editorLayoutTwoByTwoGrid', preset: 'twoByTwo', title: 'Grid Editor Layout (2x2)' },
    { id: 'workbench.action.editorLayoutTwoRowsRight', preset: 'twoRowsRight', title: 'Two Rows Right Editor Layout' },
    { id: 'workbench.action.editorLayoutTwoColumnsBottom', preset: 'twoColumnsBottom', title: 'Two Columns Bottom Editor Layout' },
  ];

  for (const { id, preset, title } of presets) {
    commands.registerCommand(id, () => part().applyLayoutPreset(preset), {
      title,
      category: 'View',
    });
  }

  commands.registerCommand(
    'vscode.setEditorLayout',
    (layout?: EditorGroupLayout) => {
      if (!layout) return part().getEditorLayout();
      return part().setEditorLayout(layout);
    },
    { title: 'Set Editor Layout', category: 'View' },
  );

  // ── Focus Group Commands ────────────────────────────────────────────────
  const groupOrdinals = [
    'First',
    'Second',
    'Third',
    'Fourth',
    'Fifth',
    'Sixth',
    'Seventh',
    'Eighth',
  ] as const;

  groupOrdinals.forEach((word, i) => {
    const col = i + 1;
    commands.registerCommand(
      `workbench.action.focus${word}EditorGroup`,
      () => part().focusGroup(col),
      {
        title: `Focus ${word} Editor Group`,
        category: 'View',
        shortcut: col <= 3 ? `Ctrl+${col}` : undefined,
      },
    );
  });

  commands.registerCommand(
    'workbench.action.focusNextGroup',
    () => part().focusGroup('next'),
    { title: 'Focus Next Editor Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.focusPreviousGroup',
    () => part().focusGroup('previous'),
    { title: 'Focus Previous Editor Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.focusLeftGroup',
    () => part().focusGroup('left'),
    { title: 'Focus Editor Group Left', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.focusRightGroup',
    () => part().focusGroup('right'),
    { title: 'Focus Editor Group Right', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.focusAboveGroup',
    () => part().focusGroup('above'),
    { title: 'Focus Editor Group Above', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.focusBelowGroup',
    () => part().focusGroup('below'),
    { title: 'Focus Editor Group Below', category: 'View' },
  );

  // ── Move / Copy Active Editor Between Groups ────────────────────────────
  const moveActive = (target: 'next' | 'previous' | 'left' | 'right' | 'above' | 'below' | number) => {
    const s = part();
    const g = s.groups[s.activeGroupId];
    if (!g || !g.activeEditorId) return false;
    return s.moveEditor(g.activeEditorId, g.id, target);
  };

  const copyActive = (target: 'next' | 'previous' | 'left' | 'right' | 'above' | 'below' | number) => {
    const s = part();
    const g = s.groups[s.activeGroupId];
    if (!g || !g.activeEditorId) return false;
    return s.copyEditor(g.activeEditorId, g.id, target);
  };

  commands.registerCommand(
    'workbench.action.moveEditorToNextGroup',
    () => moveActive('next'),
    { title: 'Move Editor into Next Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveEditorToPreviousGroup',
    () => moveActive('previous'),
    { title: 'Move Editor into Previous Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveEditorToLeftGroup',
    () => moveActive('left'),
    { title: 'Move Editor into Left Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveEditorToRightGroup',
    () => moveActive('right'),
    { title: 'Move Editor into Right Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveEditorToAboveGroup',
    () => moveActive('above'),
    { title: 'Move Editor into Group Above', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveEditorToBelowGroup',
    () => moveActive('below'),
    { title: 'Move Editor into Group Below', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.copyEditorToNextGroup',
    () => copyActive('next'),
    { title: 'Copy Editor into Next Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.copyEditorToPreviousGroup',
    () => copyActive('previous'),
    { title: 'Copy Editor into Previous Group', category: 'View' },
  );

  // ── Move Group Position ─────────────────────────────────────────────────
  commands.registerCommand(
    'workbench.action.moveActiveEditorGroupLeft',
    () => part().moveGroup(part().activeGroupId, 'left'),
    { title: 'Move Editor Group Left', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveActiveEditorGroupRight',
    () => part().moveGroup(part().activeGroupId, 'right'),
    { title: 'Move Editor Group Right', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveActiveEditorGroupUp',
    () => part().moveGroup(part().activeGroupId, 'above'),
    { title: 'Move Editor Group Up', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.moveActiveEditorGroupDown',
    () => part().moveGroup(part().activeGroupId, 'below'),
    { title: 'Move Editor Group Down', category: 'View' },
  );

  // ── Join, Lock, Maximize, Even Sizes ────────────────────────────────────
  commands.registerCommand(
    'workbench.action.joinTwoGroups',
    () => {
      const s = part();
      const ordered = s.getOrderedGroups();
      if (ordered.length < 2) return false;
      const idx = ordered.findIndex((g) => g.id === s.activeGroupId);
      const next = ordered[(idx + 1) % ordered.length];
      if (!next || next.id === s.activeGroupId) return false;
      return s.joinGroups(next.id, s.activeGroupId);
    },
    { title: 'Join Two Editor Groups', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.joinAllGroups',
    () => {
      part().joinAllGroups();
      toast.info('Joined all editor groups');
    },
    { title: 'Join All Editor Groups', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.lockEditorGroup',
    () => part().setGroupLocked(part().activeGroupId, true),
    { title: 'Lock Editor Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.unlockEditorGroup',
    () => part().setGroupLocked(part().activeGroupId, false),
    { title: 'Unlock Editor Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.toggleEditorGroupLock',
    () => part().toggleGroupLocked(),
    { title: 'Toggle Editor Group Lock', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.toggleMaximizeEditorGroup',
    () => part().toggleMaximizeGroup(),
    { title: 'Maximize / Restore Editor Group', category: 'View' },
  );

  commands.registerCommand(
    'workbench.action.evenEditorWidths',
    () => part().evenGroupSizes(),
    { title: 'Reset Editor Group Sizes', category: 'View' },
  );

  // ── Editor Tab Cycling & MRU ────────────────────────────────────────────
  commands.registerCommand(
    'workbench.action.nextEditor',
    () => part().switchEditorGlobal(1),
    { title: 'Open Next Editor', category: 'View', shortcut: 'Ctrl+PageDown' },
  );
  commands.registerCommand(
    'workbench.action.previousEditor',
    () => part().switchEditorGlobal(-1),
    { title: 'Open Previous Editor', category: 'View', shortcut: 'Ctrl+PageUp' },
  );
  commands.registerCommand(
    'workbench.action.nextEditorInGroup',
    () => part().switchEditorInGroup(1),
    { title: 'Open Next Editor in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.previousEditorInGroup',
    () => part().switchEditorInGroup(-1),
    { title: 'Open Previous Editor in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.openNextRecentlyUsedEditor',
    () => part().openMruEditor(1, false),
    { title: 'Open Next Recently Used Editor', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.openPreviousRecentlyUsedEditor',
    () => part().openMruEditor(-1, false),
    { title: 'Open Previous Recently Used Editor', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.openNextRecentlyUsedEditorInGroup',
    () => part().openMruEditor(1, true),
    { title: 'Open Next Recently Used Editor in Group', category: 'View', shortcut: 'Ctrl+Tab' },
  );
  commands.registerCommand(
    'workbench.action.openPreviousRecentlyUsedEditorInGroup',
    () => part().openMruEditor(-1, true),
    { title: 'Open Previous Recently Used Editor in Group', category: 'View', shortcut: 'Ctrl+Shift+Tab' },
  );

  // ── Close & Reopen Commands ─────────────────────────────────────────────
  commands.registerCommand(
    'workbench.action.closeActiveEditor',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.closeEditor(g.activeEditorId, g.id);
    },
    { title: 'Close Editor', category: 'View', shortcut: 'Ctrl+W' },
  );
  commands.registerCommand(
    'workbench.action.closeEditorsInGroup',
    () => part().closeEditorsInGroup(),
    { title: 'Close All Editors in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeOtherEditors',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.closeOtherEditors(g.activeEditorId, g.id);
    },
    { title: 'Close Other Editors in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeEditorsToTheRight',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.closeEditorsToRight(g.activeEditorId, g.id);
    },
    { title: 'Close Editors to the Right in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeEditorsToTheLeft',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.closeEditorsToLeft(g.activeEditorId, g.id);
    },
    { title: 'Close Editors to the Left in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeUnmodifiedEditors',
    () => part().closeUnmodifiedEditors(),
    { title: 'Close Saved Editors in Group', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeAllGroups',
    () => part().closeAllGroups(),
    { title: 'Close All Editor Groups', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.closeEditorsInOtherGroups',
    () => part().closeEditorsInOtherGroups(),
    { title: 'Close Editors in Other Groups', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.reopenClosedEditor',
    () => {
      const reopened = part().reopenClosedEditor();
      if (!reopened) toast.info('No recently closed editors to reopen');
      return reopened;
    },
    { title: 'Reopen Closed Editor', category: 'View', shortcut: 'Ctrl+Shift+T' },
  );

  // ── Pin / Keep / Navigation History ─────────────────────────────────────
  commands.registerCommand(
    'workbench.action.pinEditor',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.pinEditor(g.activeEditorId, g.id);
    },
    { title: 'Pin Editor', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.unpinEditor',
    () => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      if (g?.activeEditorId) s.unpinEditor(g.activeEditorId, g.id);
    },
    { title: 'Unpin Editor', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.keepEditor',
    () => part().keepEditor(),
    { title: 'Keep Editor Open', category: 'View' },
  );
  commands.registerCommand(
    'workbench.action.navigateBack',
    () => part().navigateBack(),
    { title: 'Go Back', category: 'Go', shortcut: 'Alt+Left' },
  );
  commands.registerCommand(
    'workbench.action.navigateForward',
    () => part().navigateForward(),
    { title: 'Go Forward', category: 'Go', shortcut: 'Alt+Right' },
  );

  // ── Zen Mode & Mono Studio Mobile/Touch Commands ────────────────────────
  commands.registerCommand(
    'workbench.action.toggleZenMode',
    () => useDeviceStore.getState().toggleZenMode(),
    { title: 'Toggle Zen Mode', category: 'View' },
  );
  commands.registerCommand(
    'monostudio.action.toggleZenMode',
    () => useDeviceStore.getState().toggleZenMode(),
    { title: 'Toggle Zen Mode', category: 'Mono Studio' },
  );
  commands.registerCommand(
    'monostudio.action.toggleFocusMode',
    () => part().toggleMaximizeGroup(),
    { title: 'Toggle Editor Focus Mode', category: 'Mono Studio' },
  );
  commands.registerCommand(
    'monostudio.action.moveEditorToGroup',
    (tabId?: string, targetGroup?: GroupId | number) => {
      const s = part();
      const g = s.groups[s.activeGroupId];
      const tid = tabId || g?.activeEditorId;
      if (!tid || !g) return false;
      return s.moveEditor(tid, g.id, targetGroup ?? 'next');
    },
    { title: 'Move Editor to Group', category: 'Mono Studio' },
  );
  commands.registerCommand(
    'monostudio.action.switchGroup',
    (target?: GroupId | number) => {
      const s = part();
      return s.focusGroup(target ?? 'next');
    },
    { title: 'Switch Active Editor Group', category: 'Mono Studio' },
  );
}
