// src/features/settings/config/branchs/terminal/terminalSettings.ts
//
// All terminal settings live here (moved out of workbench).
// Includes: integrated UI + exclusive native/proot policy + reserved LSP flags.

import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const terminalSection: IConfigurationSection = {
  id: 'terminal',
  title: 'Terminal',
  order: 25,
  properties: {
    // ── Termis Layout ────────────────────────────────────────────────────────
    'termis.defaultLocation': {
      title: 'Termis Default Location',
      subCategory: 'Layout',
      type: 'image_select_option',
      defaultValue: 'bottom-floating',
      order: 0,
      tags: ['terminal', 'termis', 'layout', 'bottom', 'top', 'left', 'right', 'floating', 'dock', 'panel', 'tablet', 'desktop'],
      enum: ['bottom-floating', 'tab', 'bottom', 'top', 'left', 'right'],
      enumItemLabels: [
        'Bottom Floating (default)',
        'Editor Tab',
        'Bottom Docked (Space)',
        'Top Docked (Space)',
        'Left Side Panel',
        'Right Side Panel',
      ],
      enumDescriptions: [
        'Float a resizable bottom panel over the editor without resizing or reflowing editor content. (default)',
        'Open Terminal, Output, and Problems as a full editor tab.',
        'Dock Termis below the editor with dedicated space so the editor resizes cleanly above it (great for tablets & desktops).',
        'Dock Termis at the top below the tab bar with a bottom resizer, taking real layout space above the editor (great for tablets & desktops).',
        'Dock Termis on the left side of the editor with left/right resizing alongside the editor (great for tablets & desktops).',
        'Dock Termis on the right side of the IDE with left/right resizing alongside the editor (great for tablets & desktops).',
      ],
      markdownDescription:
        'Choose where Termis (Terminal, Output, Problems) opens by default. You can switch between Editor Tab, Bottom Floating, Bottom Docked, Top Docked, Left Side Panel, and Right Side Panel anytime from the Termis header or Command Palette.',
    },

    'termis.minimizeMode': {
      title: 'Termis Minimize Style',
      subCategory: 'Layout',
      type: 'image_select_option',
      defaultValue: 'bar',
      order: 0.5,
      tags: ['terminal', 'termis', 'minimize', 'collapse', 'floating', 'layout'],
      enum: ['bar', 'floating'],
      enumItemLabels: ['Bottom Tab Bar (Default)', 'Draggable Floating Icon'],
      enumDescriptions: [
        'Collapse Termis to a slim bottom header bar showing PROBLEMS / OUTPUT / TERMINAL. Tap anywhere on the bar to restore its previous height.',
        'Hide the bottom bar completely and show a tiny draggable floating icon. Drag it anywhere on screen and tap to restore Termis.',
      ],
      markdownDescription:
        'Controls what appears when you minimize the bottom resizable Termis panel using the Collapse button.',
    },

    'termis.resizeControl': {
      title: 'Termis Resize Control',
      subCategory: 'Layout',
      type: 'image_select_option',
      defaultValue: 'header',
      order: 0.7,
      tags: ['terminal', 'termis', 'resize', 'header', 'handle', 'layout'],
      enum: ['header', 'handle'],
      enumItemLabels: ['Header Drag (Default)', 'Dedicated Resize Handle'],
      enumDescriptions: [
        'Drag the Termis header bar directly to resize the panel without an extra resizer strip.',
        'Show a dedicated narrow grip handle along the panel border for resizing.',
      ],
      markdownDescription:
        'Choose whether to resize docked/floating Termis panels by dragging the header bar directly or using a dedicated resize grip handle.',
    },

    'termis.onOverflowTabs': {
      title: 'On Overflow Tabs',
      subCategory: 'Layout',
      type: 'select',
      defaultValue: 'keep',
      order: 0.75,
      tags: ['terminal', 'termis', 'tabs', 'overflow', 'select', 'layout'],
      enum: ['keep', 'makeSelect'],
      enumItemLabels: ['Keep as it is (Default)', 'Make select option'],
      markdownDescription:
        'Controls how Termis header tabs (Problems, Output, Debug Console, Terminal) behave when they overflow horizontally. Very narrow panel widths automatically force a Select dropdown.',
    },

    'termis.minimizeFloatingOnErrorClick': {
      title: 'Minimize Floating Terminal on Problem Click',
      subCategory: 'Layout',
      type: 'boolean',
      defaultValue: true,
      order: 0.8,
      tags: ['terminal', 'termis', 'floating', 'minimize', 'problems', 'error', 'goto', 'line', 'layout'],
      markdownDescription:
        'When Termis is in **Bottom Floating** mode, automatically minimize the panel after clicking an error/problem or using **Go to Problem** so the target line in the editor is immediately visible.',
    },

    'termis.smartFloatingCollapse': {
      title: 'Smart Floating Terminal Collapse',
      subCategory: 'Layout',
      type: 'boolean',
      defaultValue: false,
      order: 0.85,
      tags: ['terminal', 'termis', 'floating', 'collapse', 'smart', 'keyboard', 'editor', 'layout'],
      markdownDescription:
        'When Termis is open in **Bottom Floating** mode, tapping into the editor automatically minimizes it to give full editing space, and closing the keyboard automatically restores it (unless minimized manually).',
    },

    // ── Prompt / identity ────────────────────────────────────────────────────
    'terminal.integrated.username': {
      title: 'Terminal Username',
      subCategory: 'Prompt',
      type: 'string',
      defaultValue: 'mscode',
      order: 1,
      tags: ['terminal', 'prompt'],
      markdownDescription:
        'Controls the hostname/username displayed in the terminal prompt.\n\n**Example:** If set to `hacker`, the prompt becomes `ide@hacker:~$`.\n\n> **Note:** Changes apply to new sessions; some shells pick it up instantly.',
    },

    // ── Font / display ───────────────────────────────────────────────────────
    'terminal.integrated.fontFamily': {
      title: 'Font Family',
      type: 'string',
      subCategory: 'Appearance',
      defaultValue: '',
      order: 10,
      tags: ['terminal', 'font'],
      markdownDescription:
        'Controls the font family of the terminal.\n\n> **Note:** Leave blank to inherit `#editor.fontFamily#`.',
    },

    'terminal.integrated.fontSize': {
      title: 'Font Size',
      type: 'number',
      subCategory: 'Appearance',
      defaultValue: 13,
      minimum: 6,
      maximum: 100,
      order: 11,
      tags: ['terminal', 'font'],
      markdownDescription: 'Controls the font size in pixels of the terminal.',
    },

    'terminal.integrated.fontWeight': {
      title: 'Font Weight',
      type: 'select',
      subCategory: 'Appearance',
      defaultValue: 'normal',
      order: 12,
      tags: ['terminal', 'font'],
      markdownDescription: 'Font weight for non-bold terminal text.',
      enum: ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
      enumItemLabels: [
        'Normal',
        'Bold',
        '100 — Thin',
        '200 — Extra Light',
        '300 — Light',
        '400 — Regular',
        '500 — Medium',
        '600 — Semi Bold',
        '700 — Bold',
        '800 — Extra Bold',
        '900 — Black',
      ],
    },

    'terminal.integrated.letterSpacing': {
      title: 'Letter Spacing',
      type: 'number',
      subCategory: 'Appearance',
      defaultValue: 0,
      order: 13,
      tags: ['terminal', 'font'],
      markdownDescription: 'Letter spacing in the terminal. `0` = default.',
    },

    'terminal.integrated.theme': {
      title: 'Terminal Theme',
      type: 'image_select_option',
      subCategory: 'Appearance',
      defaultValue: 'mscode',
      order: 15,
      tags: ['terminal', 'theme'],
      markdownDescription:
        'Color theme for the integrated terminal.\n\n**MS Code Dark** is the default polished look. Other built-in themes: VS Code Dark, Light, Dracula, Nord, One Dark, Solarized Dark.',
      enum: ['mscode', 'vscode', 'light', 'dracula', 'nord', 'onedark', 'solarized'],
      enumItemLabels: [
        'MS Code Dark',
        'VS Code Dark',
        'Light',
        'Dracula',
        'Nord',
        'One Dark',
        'Solarized Dark',
      ],
    },

    'terminal.integrated.showLens': {
      title: 'Show Selection Lens',
      type: 'boolean',
      subCategory: 'Appearance',
      defaultValue: false,
      order: 16,
      tags: ['terminal', 'selection'],
      markdownDescription:
        'When dragging terminal selection teardrops, show a magnifier-style lens (Android-like) above or below the finger for precise adjustment.',
    },

    'terminal.integrated.fontLigatures': {
      title: 'Font Ligatures',
      type: 'boolean',
      subCategory: 'Appearance',
      defaultValue: false,
      order: 14,
      tags: ['terminal', 'font'],
      markdownDescription:
        'Enables font ligatures (requires a ligature font + `@xterm/addon-ligatures`).',
    },

    'terminal.integrated.cursorStyle': {
      title: 'Cursor Style',
      type: 'image_select_option',
      subCategory: 'Cursor',
      defaultValue: 'bar',
      order: 20,
      tags: ['terminal', 'cursor'],
      markdownDescription: 'Style of the terminal cursor: block / underline / bar.',
      enum: ['block', 'underline', 'bar'],
      enumItemLabels: ['Block', 'Underline', 'Bar'],
      enumDescriptions: [
        'Solid filled block cursor covering the active character.',
        'Horizontal underline bar beneath the active character.',
        'Thin vertical bar cursor (I-beam) before the character.',
      ],
    },

    'terminal.integrated.cursorBlink': {
      title: 'Cursor Blink',
      type: 'image_select_option',
      subCategory: 'Cursor',
      defaultValue: true,
      order: 21,
      tags: ['terminal', 'cursor'],
      markdownDescription: 'Whether the terminal cursor blinks.',
      options: [
        { value: true, label: 'Blinking', description: 'Animate the terminal cursor with steady blink cycles.' },
        { value: false, label: 'Solid', description: 'Keep the terminal cursor steadily visible without blinking.' },
      ],
    },

    'terminal.integrated.cursorWidth': {
      title: 'Cursor Width',
      type: 'number',
      subCategory: 'Cursor',
      defaultValue: 2,
      minimum: 1,
      maximum: 5,
      order: 22,
      tags: ['terminal', 'cursor'],
      markdownDescription: 'Width of the bar cursor.',
    },

    'terminal.integrated.scrollback': {
      title: 'Scrollback',
      type: 'number',
      subCategory: 'Buffer',
      defaultValue: 10000,
      minimum: 100,
      maximum: 50000,
      order: 30,
      tags: ['terminal', 'history'],
      markdownDescription: 'Maximum lines kept in the terminal buffer.',
    },

    'terminal.integrated.tabStopWidth': {
      title: 'Tab Stop Width',
      type: 'number',
      subCategory: 'Buffer',
      defaultValue: 8,
      minimum: 1,
      maximum: 16,
      order: 31,
      tags: ['terminal'],
      markdownDescription: 'Number of cells in a tab stop.',
    },

    'output.maxLogLines': {
      title: 'Output Max Log Lines',
      type: 'number',
      subCategory: 'Output',
      defaultValue: 2000,
      minimum: 200,
      maximum: 50000,
      order: 32,
      tags: ['output', 'logs', 'lsp', 'extension', 'tasks', 'limit', 'buffer', 'performance'],
      markdownDescription:
        'Maximum number of lines kept per Output channel (Extension Host, Tasks, Git, Language Servers). Older lines are trimmed automatically using batched ring retention to keep memory usage and UI scrolling smooth.',
    },

    'terminal.integrated.mouseWheelZoom': {
      title: 'Mouse Wheel Zoom',
      type: 'boolean',
      subCategory: 'Interaction',
      defaultValue: false,
      order: 40,
      tags: ['terminal', 'interaction'],
      markdownDescription: 'Zoom font with Ctrl + mouse wheel.',
    },

    'terminal.integrated.macOptionIsMeta': {
      title: 'Mac Option Is Meta',
      type: 'boolean',
      subCategory: 'Interaction',
      defaultValue: true,
      order: 41,
      tags: ['terminal', 'keyboard', 'mac'],
      markdownDescription: 'Treat the Option key as Meta on macOS.',
    },

    'terminal.integrated.rightClickSelectsWord': {
      title: 'Right Click Selects Word',
      type: 'boolean',
      subCategory: 'Interaction',
      defaultValue: false,
      order: 42,
      tags: ['terminal', 'mouse'],
      markdownDescription: 'Right-click selects the word under the cursor.',
    },

    'terminal.integrated.fastScrollModifier': {
      title: 'Fast Scroll Modifier',
      type: 'select',
      subCategory: 'Interaction',
      defaultValue: 'alt',
      order: 43,
      tags: ['terminal', 'mouse', 'scroll'],
      markdownDescription: 'Modifier key that multiplies scroll speed.',
      enum: ['alt', 'ctrl', 'shift'],
      enumItemLabels: ['Alt', 'Ctrl', 'Shift'],
    },


    'terminal.integrated.pinchZoom': {
      title: 'Pinch to Zoom',
      type: 'boolean',
      subCategory: 'Interaction',
      defaultValue: true,
      order: 44,
      tags: ['terminal', 'interaction', 'zoom'],
      markdownDescription:
        'Enable two-finger pinch-to-zoom on the terminal font size. Disable if it conflicts with scroll gestures.',
    },

    'terminal.notifyOnWorkspaceChange': {
      title: 'Notify on Workspace Change for Active Terminal',
      type: 'boolean',
      subCategory: 'Interaction',
      defaultValue: true,
      order: 44.5,
      tags: ['terminal', 'workspace', 'notify', 'notification', 'change', 'cwd', 'path'],
      markdownDescription:
        'Show a 3-second notification with **Cancel** and **Open** buttons when you switch workspaces while an active terminal is open at the old folder.',
    },

    'terminal.integrated.extraKeys.enabled': {
      title: 'Extra Keys Panel',
      type: 'boolean',
      subCategory: 'Keyboard',
      defaultValue: true,
      order: 45,
      tags: ['terminal', 'keyboard'],
      markdownDescription:
        'Show the soft-key bar above the keyboard (ESC, CTRL, arrows, HOME/END, PGUP/PGDN, etc.). Turn off to hide the panel completely.',
    },

    'terminal.integrated.extraKeys.layout': {
      title: 'Extra Keys Layout',
      type: 'object',
      subCategory: 'Keyboard',
      defaultValue: null,
      order: 46,
      tags: ['terminal', 'keyboard'],
      markdownDescription:
        'Optional custom layout for the extra-keys panel.\n\nArray of rows; each key is `{ id, label, seq?, modifier? }`.\n\nLeave empty/null for the default Termux-style 2×7 grid matching the product UI.',
    },

    // ── Backend / exclusive native ↔ proot ───────────────────────────────────
    'terminal.defaultExecMode': {
      title: 'Default Terminal Backend',
      type: 'image_select',
      subCategory: 'Backend',
      defaultValue: 'proot',
      order: 50,
      tags: ['terminal', 'backend', 'alpine', 'android', 'native', 'proot'],
      markdownDescription:
        'Choose the default Linux/Android shell backend for **New Terminal**, Git, and extensions.\n\n**Alpine Linux (Recommended)** gives full `apk` Linux packages, Node.js, Python wheels, and standard POSIX tooling.\n**Android Native** runs direct bionic binaries (`pkg`) faster with lower overhead, best for lightweight shell workflows.',
      options: [
        {
          value: 'proot',
          label: 'Alpine Linux',
          markdownDescription:
            '**Recommended default.** Full Linux userspace (`apk`) with reliable Python, Node.js, Git, C/C++, and language server support.',
        },
        {
          value: 'native',
          label: 'Android Native',
          markdownDescription:
            'Direct Android bionic execution (`pkg`) with minimal startup latency. Some Linux packages or wheels may still fall back to Alpine.',
        },
      ],
    },

    'terminal.exclusiveMode': {
      title: 'Exclusive Native / PRoot',
      type: 'boolean',
      subCategory: 'Backend',
      defaultValue: true,
      order: 51,
      tags: ['terminal', 'backend'],
      markdownDescription:
        '**ON (default):** only one backend type may have live sessions. Opening the other type closes existing sessions of the previous type (see Confirm Before Exclusive Kill).\n\n**OFF:** both native and proot may run side-by-side. The Termis `+` button then shows a picker (Android bionic / Linux proot) instead of spawning the default only.',
    },

    'terminal.alpine.autoCheckUpdates': {
      title: 'Alpine Linux: Auto-Check Stable Updates',
      type: 'boolean',
      subCategory: 'Backend',
      defaultValue: true,
      order: 51.5,
      tags: ['terminal', 'alpine', 'update', 'proot'],
      markdownDescription:
        'Automatically check for newer **Alpine Linux stable** releases and notify you when an upgrade is available.',
    },

    'terminal.alpine.checkUpdatesNow': {
      title: 'Check for Alpine Linux Updates',
      type: 'button',
      subCategory: 'Backend',
      defaultValue: null,
      order: 51.6,
      tags: ['terminal', 'alpine', 'update', 'upgrade', 'proot'],
      buttonLabel: 'Check Updates',
      buttonAction: 'terminal.alpine.checkForUpdates',
      markdownDescription:
        'Check your installed **Alpine Linux** release against the latest official Alpine stable release and upgrade packages if a newer version is available.',
    },

    'terminal.clearDataProot': {
      title: 'Clear Linux (Alpine) Data',
      type: 'button',
      subCategory: 'Data',
      defaultValue: null,
      order: 60,
      tags: ['terminal', 'clear', 'proot', 'alpine'],
      buttonLabel: 'Clear Data…',
      buttonAction: 'terminal.clearData.proot',
      markdownDescription:
        'Permanently wipe the **Linux Alpine (proot)** rootfs, or open a dialog to remove individual packages.\n\nThis is not a session clear — the next proot terminal will download/setup Alpine again.\n\nUse only when you want a full reset.',
    },

    'terminal.clearDataNative': {
      title: 'Clear Native Terminal Data',
      type: 'button',
      subCategory: 'Data',
      defaultValue: null,
      order: 61,
      tags: ['terminal', 'clear', 'native'],
      buttonLabel: 'Clear Data…',
      buttonAction: 'terminal.clearData.native',
      markdownDescription:
        'Permanently wipe the **Android bionic** `$PREFIX` bootstrap (installed packages), or remove selected packages.\n\nThe next native terminal will reinstall bootstrap as needed.\n\nUse only when you want a full reset.',
    },

    'terminal.resetFallbacks': {
      title: 'Reset Runtime Fallbacks',
      type: 'button',
      subCategory: 'Backend',
      defaultValue: null,
      order: 54,
      tags: ['terminal', 'backend', 'fallback', 'native', 'proot', 'reset'],
      buttonLabel: 'Reset fallbacks',
      buttonAction: 'terminal.resetFallbacks',
      markdownDescription:
        'Clear all saved **per-runtime Alpine fallback overrides** so every toolchain (JS/TS, Python, SQL, C/C++, Java/Kotlin, Android) re-tests native bionic execution on next launch.\n\nOverrides also reset automatically after each app update.',
    },

    'terminal.runDoctor': {
      title: 'Run Toolchain Doctor',
      type: 'button',
      subCategory: 'Backend',
      defaultValue: null,
      order: 55,
      tags: ['terminal', 'doctor', 'diagnostics', 'native', 'libc++'],
      buttonLabel: 'Run Doctor',
      buttonAction: 'terminal.runDoctor',
      markdownDescription:
        'Run the **4-step Native Toolchain Doctor** (binary + `readelf -d`/`LD_DEBUG=libs`, version probe, hello-world execution, and child-process `exec` test) across all developer toolchains.',
    },

    'terminal.confirmBeforeKill': {
      title: 'Confirm Before Exclusive Kill',
      type: 'boolean',
      subCategory: 'Backend',
      defaultValue: true,
      order: 52,
      tags: ['terminal', 'backend'],
      markdownDescription: 'Show a confirmation dialog before killing the other backend’s sessions.',
    },

    'terminal.skipConfirmIfIdle': {
      title: 'Skip Confirm If Idle',
      type: 'boolean',
      subCategory: 'Backend',
      defaultValue: true,
      order: 53,
      tags: ['terminal', 'backend'],
      markdownDescription: 'Skip the confirm dialog when no session of the other type is marked busy.',
    },

    'terminal.maxTotalTabs': {
      title: 'Max Total Tabs',
      type: 'number',
      subCategory: 'Backend',
      defaultValue: 8,
      minimum: 1,
      maximum: 32,
      order: 54,
      tags: ['terminal', 'backend'],
      markdownDescription: 'Hard cap on native + proot terminal tabs combined.',
    },

    'terminal.maxConcurrentNative': {
      title: 'Max Concurrent Native',
      type: 'number',
      subCategory: 'Backend',
      defaultValue: 6,
      minimum: 1,
      maximum: 16,
      order: 55,
      tags: ['terminal', 'backend'],
      markdownDescription: 'Max concurrent **native** sessions (also applied under exclusive mode).',
    },

    'terminal.maxConcurrentProot': {
      title: 'Max Concurrent PRoot',
      type: 'number',
      subCategory: 'Backend',
      defaultValue: 2,
      minimum: 1,
      maximum: 8,
      order: 56,
      tags: ['terminal', 'backend'],
      markdownDescription: 'Max concurrent **proot / Alpine** sessions.',
    },

    'terminal.killGraceMs': {
      title: 'Kill Grace Period (ms)',
      type: 'number',
      subCategory: 'Backend',
      defaultValue: 1500,
      minimum: 0,
      maximum: 10000,
      order: 57,
      tags: ['terminal', 'backend'],
      markdownDescription:
        'After sending Ctrl+C / `exit`, wait this many milliseconds before force-killing sessions during exclusive switch.',
    },

    // ── Terminal & Security ──────────────────────────────────────────────────
    'terminal.security.askSensitiveCommands': {
      title: 'Sensitive Command Prompt',
      subCategory: 'Terminal & Security',
      type: 'image_select_option',
      defaultValue: false,
      order: 70,
      tags: ['terminal', 'security', 'permission', 'background', 'commands', 'safety'],
      options: [
        {
          value: false,
          label: 'Always Allow (Default)',
          description: 'Execute background commands from tasks, extensions, and installers without prompting. You can enable prompts anytime for extra security.',
        },
        {
          value: true,
          label: 'Ask Before Sensitive Commands',
          description: 'Show a confirmation modal with risk badge and command docs before running moderate/critical background commands.',
        },
      ],
      markdownDescription:
        'Controls whether MS Code asks for explicit confirmation before running sensitive background shell commands triggered by **tasks, extensions, or runtime installers**. Defaults to **Always Allow** for a smoother onboarding experience; enable anytime for extra security.',
    },

    'terminal.security.clearSessionPermissions': {
      title: 'Clear Session Permissions',
      subCategory: 'Terminal & Security',
      type: 'button',
      defaultValue: null,
      order: 71,
      tags: ['terminal', 'security', 'permission', 'reset', 'session', 'cache'],
      buttonLabel: 'Clear Session Permissions',
      buttonAction: 'terminal.security.clearSessionPermissions',
      markdownDescription:
        'Reset all background command patterns previously approved with **Allow this session**.',
    },

    // ── LSP placeholders (not wired) ─────────────────────────────────────────
    'terminal.lsp.enabled': {
      title: 'Terminal LSP Integration',
      type: 'boolean',
      subCategory: 'Language Servers',
      defaultValue: false,
      order: 90,
      tags: ['terminal', 'lsp'],
      markdownDescription: '**Reserved.** Enable when LSP modules are shipped.',
    },

    'terminal.lsp.killWithExclusiveSwitch': {
      title: 'Kill LSP on Exclusive Switch',
      type: 'boolean',
      subCategory: 'Language Servers',
      defaultValue: true,
      order: 91,
      tags: ['terminal', 'lsp'],
      markdownDescription: '**Reserved.** Tear down proot-context LSP servers when switching backend.',
    },
  },
};