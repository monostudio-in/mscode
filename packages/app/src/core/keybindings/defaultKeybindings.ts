// JSON array of default shortcuts
// src/core/keybindings/defaultKeybindings.ts

import type { Keybinding } from './keybindingManager';

export const defaultKeybindings: Keybinding[] = [
  // ════════════════════════════════════════════════════════════════════════
  // WORKBENCH & GLOBAL ACTIONS (From any place)
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+shift+p', command: 'workbench.action.showCommands' },
  { key: 'ctrl+p',       command: 'workbench.action.quickOpen' },
  { key: 'ctrl+,',       command: 'workbench.action.openSettings' },
  { key: 'ctrl+b',       command: 'workbench.action.toggleSidebarVisibility' },
  { key: 'ctrl+w',       command: 'workbench.action.closeActiveEditor' },

  // ════════════════════════════════════════════════════════════════════════
  // FILE OPERATIONS 
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+n', command: 'workbench.action.files.newUntitledFile' },
  { key: 'ctrl+o', command: 'workbench.action.files.openFile' },
  
  { key: 'ctrl+s', command: 'workbench.action.files.save', when: 'editorTextFocus' },
  { key: 'Ctrl+K Ctrl+O', command: 'workbench.action.files.openFolder' },

  // ════════════════════════════════════════════════════════════════════════
  // EDITOR ACTIONS
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+f',       command: 'actions.find', when: 'editorTextFocus' },
  { key: 'ctrl+h',       command: 'editor.action.startFindReplaceAction', when: 'editorTextFocus' },
  
  { key: 'ctrl+z',       command: 'editor.action.undo', when: 'editorTextFocus' },
  { key: 'ctrl+y',       command: 'editor.action.redo', when: 'editorTextFocus' },
  { key: 'ctrl+shift+z', command: 'editor.action.redo', when: 'editorTextFocus' },
  
  { key: 'ctrl+/',       command: 'editor.action.commentLine', when: 'editorTextFocus' },
  { key: 'shift+alt+f',  command: 'editor.action.formatDocument', when: 'editorTextFocus' },
  { key: 'ctrl+d',       command: 'editor.action.addSelectionToNextFindMatch', when: 'editorTextFocus' },
  { key: 'ctrl+space',   command: 'editor.action.triggerSuggest', when: 'editorTextFocus' },
  { key: 'alt+backspace', command: 'deleteAllLeft', when: 'editorTextFocus' },

  // Emmet expand (HTML) — type p>li*3 then Ctrl+E
  { key: 'ctrl+e', command: 'html.expandEmmet', when: 'editorTextFocus' },
  { key: 'ctrl+e', command: 'editor.emmet.action.expandAbbreviation', when: 'editorTextFocus' },

  // ════════════════════════════════════════════════════════════════════════
  // TERMINAL ACTIONS
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+c',       command: 'workbench.action.terminal.copySelection', when: 'terminalFocus' },
  { key: 'ctrl+v',       command: 'workbench.action.terminal.paste', when: 'terminalFocus' },

  // ════════════════════════════════════════════════════════════════════════
  // CHORD KEYBINDINGS & NAVIGATION
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+k ctrl+s', command: 'workbench.action.openGlobalKeybindings' },
  { key: 'ctrl+k ctrl+w', command: 'workbench.action.closeAllEditors' },
  { key: 'ctrl+k v',      command: 'markdown.showPreviewToSide', when: 'editorTextFocus' },
  
  { key: 'ctrl+k ctrl+l', command: 'editor.toggleFold', when: 'editorTextFocus' },
  { key: 'ctrl+k ctrl+0', command: 'editor.foldAll', when: 'editorTextFocus' },
  { key: 'ctrl+k ctrl+j', command: 'editor.unfoldAll', when: 'editorTextFocus' },
  
  { key: 'ctrl+g',         command: 'workbench.action.gotoLine' },
  { key: 'ctrl+shift+o',   command: 'workbench.action.gotoSymbol' },
  { key: 'ctrl+t',         command: 'workbench.action.showAllSymbols' },
  { key: 'ctrl+r',         command: 'workbench.action.openRecent' },
  
  // ════════════════════════════════════════════════════════════════════════
  // VIEW & PANEL ACTIONS
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl+`',       command: 'termis.open.terminal' },
  { key: 'ctrl+shift+u', command: 'termis.open.output' },
  { key: 'ctrl+shift+m', command: 'termis.open.problems' },

  { key: 'f2', command: 'workbench.action.renameActiveFile', when: "activeTabType == 'code'" },
  { key: 'ctrl+k ctrl+t', command: 'workbench.action.selectTheme' },

  // ════════════════════════════════════════════════════════════════════════
  // DEBUG ACTIONS (DAP)
  // ════════════════════════════════════════════════════════════════════════
  { key: 'f5',             command: 'workbench.action.debug.start',       when: '!inDebugMode' },
  { key: 'f5',             command: 'workbench.action.debug.continue',    when: "debugState == 'stopped'" },
  { key: 'ctrl+f5',        command: 'workbench.action.debug.run',         when: '!inDebugMode' },
  { key: 'shift+f5',       command: 'workbench.action.debug.stop',        when: 'inDebugMode' },
  { key: 'ctrl+shift+f5',  command: 'workbench.action.debug.restart',     when: 'inDebugMode' },
  { key: 'f6',             command: 'workbench.action.debug.pause',       when: "debugState == 'running'" },
  { key: 'f9',             command: 'editor.debug.action.toggleBreakpoint', when: 'editorTextFocus' },
  { key: 'f10',            command: 'workbench.action.debug.stepOver',    when: "debugState == 'stopped'" },
  { key: 'f11',            command: 'workbench.action.debug.stepInto',    when: "debugState == 'stopped'" },
  { key: 'shift+f11',      command: 'workbench.action.debug.stepOut',     when: "debugState == 'stopped'" },
  { key: 'ctrl+shift+y',   command: 'workbench.debug.action.toggleRepl' },
  // ════════════════════════════════════════════════════════════════════════
  // EDITOR FONT ZOOM & DISPLAY
  // ════════════════════════════════════════════════════════════════════════
  { key: 'ctrl++',          command: 'editor.action.fontZoomIn' },
  { key: 'ctrl+shift+plus', command: 'editor.action.fontZoomIn' },
  { key: 'ctrl+shift+=',    command: 'editor.action.fontZoomIn' },
  { key: 'ctrl+-',          command: 'editor.action.fontZoomOut' },
  { key: 'ctrl+0',          command: 'editor.action.fontZoomReset' },
  { key: 'alt+z',           command: 'editor.action.toggleWordWrap', when: 'editorTextFocus' },

  // ════════════════════════════════════════════════════════════════════════
  // EDITOR GROUP, TAB & NAVIGATION SHORTCUTS
  // ════════════════════════════════════════════════════════════════════════
  { key: 'f1',             command: 'workbench.action.showCommands' },
  { key: 'ctrl+\\',        command: 'workbench.action.splitEditor' },
  { key: 'ctrl+shift+t',   command: 'workbench.action.reopenClosedEditor' },
  { key: 'ctrl+tab',       command: 'workbench.action.openNextRecentlyUsedEditorInGroup' },
  { key: 'ctrl+shift+tab', command: 'workbench.action.openPreviousRecentlyUsedEditorInGroup' },
  { key: 'ctrl+pagedown',  command: 'workbench.action.nextEditor' },
  { key: 'ctrl+pageup',    command: 'workbench.action.previousEditor' },
  { key: 'ctrl+j',         command: 'termis.toggleBottomBar' },
  { key: 'alt+left',       command: 'workbench.action.navigateBack' },
  { key: 'alt+right',      command: 'workbench.action.navigateForward' },
  { key: 'ctrl+k z',       command: 'workbench.action.toggleZenMode' },
  { key: 'ctrl+shift+s',   command: 'workbench.action.files.saveAll' },
  { key: 'f12',            command: 'editor.action.revealDefinition', when: 'editorTextFocus' },

  // .. MONO STUDIO ADDING MORE 
];

