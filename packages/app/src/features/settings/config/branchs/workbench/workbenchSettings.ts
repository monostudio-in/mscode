// src/features/settings/config/branchs/workbench/workbenchSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';
import { getAvailableLocaleOptions } from '@/core/l10n';
import { TOUCH_EFFECT_OPTIONS } from '@/core/theme/touchEffects';
import {
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  getDefaultSidebarWidth,
} from '@/store/sidebarWidth';
import {
  DPI_SCALE_DEFAULT,
  DPI_SCALE_MAX,
  DPI_SCALE_MIN,
} from '@/core/display/dpiScale';
import { DEFAULT_EXPLORER_COPY_TREE_IGNORE } from '@/features/explorer/services/explorerSyncHelpers';

export function getDefaultExplorerInputMode(): 'inline' | 'modal' {
  if (
    typeof window !== 'undefined' &&
    typeof window.innerWidth === 'number' &&
    typeof window.innerHeight === 'number' &&
    window.innerWidth > 0 &&
    window.innerHeight > 0
  ) {
    return Math.min(window.innerWidth, window.innerHeight) < 600 ? 'modal' : 'inline';
  }
  return 'inline';
}

export const workbenchSection: IConfigurationSection = {
  id: 'workbench',
  title: 'Workbench',
  order: 20,
  properties: {
    
    // --- Language ---
    'workbench.language': {
      title: 'Display Language',
      subCategory: 'Language',
      type: 'select',
      defaultValue: 'auto',
      tags: ['language', 'locale', 'l10n', 'i18n', 'rtl'],
      markdownDescription:
        'Controls the display language for Mono Studio menus, Command Palette, Settings, Status Bar, and extensions.',
      options: getAvailableLocaleOptions().map((o) => ({ label: o.label, value: o.value })),
    },

    // --- Appearance ---
    'workbench.theme': {
      title: 'Color Theme',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'github-dark',
      markdownDescription: 'Specifies the color theme used in the workbench and editor.',
      options: [
        { label: 'GitHub Dark', value: 'github-dark' },
        { label: 'Mango Dark', value: 'mscode-dark' }
      ]
    },
    
    // File Icon Theme Setting
    'workbench.iconTheme': {
      title: 'File Icon Theme',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'mscode-icons',
      markdownDescription:
        'Specifies the file icon theme used in the file explorer, breadcrumbs, and editor tabs. Built-in themes use local TTF/WOFF icon fonts.\n\n> **Tip:** You can also load custom file icon themes via extensions.',
      options: [
        { label: 'Seti (Mono Default)', value: 'mscode-icons' },
        { label: 'Devicon (Vibrant TTF)', value: 'mono-devicon' },
        { label: 'Mono Vivid (Codicons Color TTF)', value: 'mono-vivid' },
        { label: 'Minimal (Codicons Monochrome TTF)', value: 'mono-minimal' },
      ]
    },

    // Product (App) Icon Theme Setting
    'workbench.productIconTheme': {
      title: 'Product Icon Theme',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'mscode-codicons',
      markdownDescription:
        'Specifies the product (app UI) icon theme used across the activity bar, menus, toolbars, and panels.\n\n> **Tip:** Extensions can also contribute custom TTF/WOFF or SVG product icon themes via `contributes.productIconThemes` or `mscode.themes.productIcon`.',
      options: [
        { label: 'Codicons (Default TTF)', value: 'mscode-codicons' },
        { label: 'Lucide (Minimal TTF)', value: 'mscode-lucide' },
        { label: 'Remix (Modern TTF)', value: 'mscode-remix' },
      ]
    },

    'workbench.fontWeight': {
      title: 'App Font Weight (Bold Control)',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: '500',
      tags: ['font', 'workbench', 'bold'],
      markdownDescription:
        'Controls the font weight across the application UI (menus, sidebar explorer, extensions, tabs, panels) while keeping the code editor, file icons, collapsible chevrons, and product icons separate.',
      enum: ['normal', '300', '400', '500', '600', '700', '800', 'bold'],
      enumItemLabels: [
        'Normal (400)',
        '300 — Light',
        '400 — Regular',
        '500 — Medium (Default)',
        '600 — Semi Bold',
        '700 — Bold',
        '800 — Extra Bold',
        'Bold',
      ],
    },

    'workbench.productIconWeight': {
      title: 'Product Icon Font Weight',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'normal',
      tags: ['icon', 'workbench', 'bold'],
      markdownDescription:
        'Controls the font weight (boldness) of all product icons across the workbench independently from App Font Weight.',
      enum: ['normal', '300', '400', '500', '600', '700', 'bold'],
      enumItemLabels: [
        'Normal (Default)',
        '300 — Light',
        '400 — Regular',
        '500 — Medium',
        '600 — Semi Bold',
        '700 — Bold',
        'Bold',
      ],
    },

    'workbench.topBar.position': {
      title: 'Top Bar Position',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'top',
      enum: ['top', 'bottom'],
      enumItemLabels: ['Top', 'Bottom'],
      enumDescriptions: [
        'Display the tab bar and top actions along the top of the editor area.',
        'Display the tab bar and top actions along the bottom of the editor area.',
      ],
      tags: ['workbench', 'layout', 'topBar', 'tabs', 'position'],
      markdownDescription: 'Controls whether the Top Bar (editor tabs and actions) is positioned at the top or bottom of the editor area.',
    },

    'workbench.settings.layout': {
      title: 'Settings Page Layout',
      subCategory: 'Appearance',
      type: 'image_select_option',
      defaultValue: 'paginated',
      order: 20,
      tags: ['settings', 'layout', 'menu', 'categories', 'pages'],
      markdownDescription:
        'Choose whether Settings opens as a single continuous list or uses a secondary category menu for page-by-page browsing.',
      options: [
        {
          label: 'Single List',
          value: 'all',
          description: 'Show all settings together in one continuous scrollable page.'
        },
        {
          label: 'Secondary Menu',
          value: 'paginated',
          description: 'Browse settings category by category with a dedicated secondary menu.'
        }
      ]
    },

    'workbench.list.touchEffect': {
      title: 'List & Menu Touch Effect',
      subCategory: 'Appearance',
      type: 'select',
      defaultValue: 'android',
      order: 21,
      tags: ['touch', 'android', 'effect', 'ripple', 'bounce', 'highlight', 'list', 'contextMenu', 'explorer', 'settings', 'notifications'],
      markdownDescription:
        'Selects the shared Android touch-press feedback effect reused across Settings, Context Menus, Explorer, Extensions, File Picker, and Notifications.',
      options: TOUCH_EFFECT_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        description: opt.description,
      })),
    },

    'workbench.display.dpiScale': {
      title: 'Mono Studio DPI (%)',
      subCategory: 'Appearance',
      type: 'number',
      defaultValue: DPI_SCALE_DEFAULT,
      minimum: DPI_SCALE_MIN,
      maximum: DPI_SCALE_MAX,
      order: 22,
      tags: ['dpi', 'scale', 'zoom', 'density', 'tablet', 'display', 'size'],
      markdownDescription:
        'Scales the entire Mono Studio interface (`60`–`150`, default `100`). Lower values fit more workspace on larger phones like a tablet; `100` keeps the exact default size.',
    },

    // --- Interaction & Haptics ---
    'workbench.haptics.enabled': {
      title: 'Use Haptic Feedback',
      subCategory: 'Haptics',
      type: 'boolean',
      defaultValue: true,
      order: 1,
      tags: ['haptic', 'haptics', 'vibration', 'touch', 'feedback'],
      markdownDescription:
        'Enable subtle haptic vibration feedback for buttons, Termis controls, tabs, file picker, and editor touch interactions. Disable to turn off all app haptic vibrations.',
    },

    // --- Global Context Menu (Mono Studio UI Chrome — not Mono Editor menu) ---
    'workbench.contextMenu.style': {
      title: 'Context Menu Style',
      subCategory: 'Context Menu',
      type: 'image_select_option',
      defaultValue: 'mono-compact',
      order: 0.5,
      tags: ['menu', 'contextMenu', 'style', 'preset', 'android', 'material', 'compact', 'tablet', 'workbench', 'ui'],
      markdownDescription:
        'Select the overall visual preset for Mono Studio context menus (icon size, spacing, corner radius, and row proportions).',
      options: [
        {
          value: 'android-material',
          label: 'Android Material',
          description: 'Material 3 spacious rows, larger icons, wide padding, and rounded 16px corners.',
        },
        {
          value: 'mono-compact',
          label: 'Mono Compact (Default)',
          description: 'Crisp, compact layout with balanced touch targets and subtle 6px corners.',
        },
        {
          value: 'mono-tablet',
          label: 'Mono Tablet',
          description: 'Roomy tablet proportions with wider menu bounds and comfortable spacing.',
        },
      ],
    },
    'workbench.contextMenu.animation': {
      title: 'Context Menu Animation',
      subCategory: 'Context Menu',
      type: 'image_select_option',
      defaultValue: 'spring',
      order: 1,
      tags: ['menu', 'contextMenu', 'animation', 'workbench', 'ui'],
      markdownDescription:
        'Controls the open/close animation style for Mono Studio global context menus (Explorer, Tabs, File Picker, Settings, Top Bar).',
      options: [
        {
          value: 'spring',
          label: 'Spring Bounce (Default)',
          description: 'Smooth hardware-accelerated Android spring overshoot with tactile pop.',
        },
        {
          value: 'scale',
          label: 'Scale Pop',
          description: 'Material-style smooth scale from the menu anchor origin.',
        },
        {
          value: 'slide',
          label: 'Slide Drop',
          description: 'Fluid vertical slide-down reveal with subtle vertical ease.',
        },
        {
          value: 'fade',
          label: 'Fade Dissolve',
          description: 'Minimal opacity dissolve without motion shift.',
        },
        {
          value: 'none',
          label: 'Instant (None)',
          description: 'Disable open and close animations for zero-latency menus.',
        },
      ],
    },
    'workbench.contextMenu.animationDuration': {
      title: 'Context Menu Animation Duration (ms)',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 180,
      minimum: 60,
      maximum: 500,
      order: 2,
      tags: ['menu', 'contextMenu', 'animation', 'speed'],
      markdownDescription: 'Controls the open animation duration in milliseconds (`60`–`500`).',
    },
    'workbench.contextMenu.fontSize': {
      title: 'Context Menu Font Size',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 13,
      minimum: 10,
      maximum: 22,
      order: 3,
      tags: ['menu', 'contextMenu', 'font', 'size'],
      markdownDescription: 'Controls the text and icon scale (in pixels) inside global context menus.',
    },
    'workbench.contextMenu.itemHeight': {
      title: 'Context Menu Item Height',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 40,
      minimum: 20,
      maximum: 56,
      order: 4,
      tags: ['menu', 'contextMenu', 'height', 'density'],
      markdownDescription: 'Minimum row height (in pixels) for each item inside global context menus.',
    },
    'workbench.contextMenu.itemPaddingY': {
      title: 'Context Menu Item Vertical Padding',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 4,
      minimum: 0,
      maximum: 20,
      order: 5,
      tags: ['menu', 'contextMenu', 'padding'],
      markdownDescription: 'Vertical padding (top & bottom, in pixels) inside each menu row.',
    },
    'workbench.contextMenu.itemPaddingX': {
      title: 'Context Menu Item Horizontal Padding',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 12,
      minimum: 4,
      maximum: 32,
      order: 6,
      tags: ['menu', 'contextMenu', 'padding'],
      markdownDescription: 'Horizontal padding (left & right, in pixels) inside each menu row.',
    },
    'workbench.contextMenu.containerPadding': {
      title: 'Context Menu Container Padding',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 4,
      minimum: 0,
      maximum: 20,
      order: 7,
      tags: ['menu', 'contextMenu', 'padding'],
      markdownDescription: 'Outer inner-margin padding (in pixels) around the menu panel container.',
    },
    'workbench.contextMenu.minWidth': {
      title: 'Context Menu Min Width',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 220,
      minimum: 140,
      maximum: 420,
      order: 8,
      tags: ['menu', 'contextMenu', 'width'],
      markdownDescription: 'Minimum width (in pixels) of global context menu panels.',
    },
    'workbench.contextMenu.maxWidth': {
      title: 'Context Menu Max Width',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 340,
      minimum: 180,
      maximum: 560,
      order: 9,
      tags: ['menu', 'contextMenu', 'width'],
      markdownDescription: 'Maximum width (in pixels) before long labels truncate with an ellipsis.',
    },
    'workbench.contextMenu.borderRadius': {
      title: 'Context Menu Border Radius',
      subCategory: 'Context Menu',
      type: 'number',
      defaultValue: 6,
      minimum: 0,
      maximum: 20,
      order: 10,
      tags: ['menu', 'contextMenu', 'radius', 'corners'],
      markdownDescription: 'Corner roundness (in pixels) for global context menu surfaces.',
    },

    // --- Editor Management ---
    'workbench.editor.maxCachedTabs': {
      title: 'Max Cached Tabs',
      subCategory: 'Editor Management',
      type: 'number',
      defaultValue: 10,
      markdownDescription: 'Maximum number of tabs to keep alive in the background (DOM).\n\n> **Note:** Exceeding this limit will unmount the least recently used tabs to save RAM.'
    },
        // --- Performance (MS Code Core Optimization) ---
    'workbench.editor.lightweightScrollbar': {
      title: 'Lightweight Scrollbar',
      subCategory: 'Editor Management > Performance',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Disables heavy DOM listeners for the native scrollbar to save CPU and RAM. \n\n> **Note:** Recommended for mobile devices. Requires reopening the file.'
    },

    'workbench.editor.enableOverviewRuler': {
      title: 'Enable Overview Ruler',
      subCategory: 'Editor Management > Performance',
      type: 'boolean',
      defaultValue: false,
      markdownDescription: 'Shows the right-side overview ruler for decorations, errors, and warnings. \n\n> **Warning:** Consumes extra RAM. Keep disabled for best performance.'
    },

    // --- Sidebar & Layout ---
    'workbench.sidebar.width': {
      title: 'Sidebar Width',
      subCategory: 'Sidebar',
      type: 'number',
      defaultValue: getDefaultSidebarWidth(),
      minimum: SIDEBAR_MIN_WIDTH,
      maximum: SIDEBAR_MAX_WIDTH,
      tags: ['sidebar', 'width', 'layout', 'mobile', 'size'],
      markdownDescription:
        'Controls the sidebar panel width in pixels (`180`–`600`). On mobile screens, the initial width is automatically sized proportionally to the screen width (310px on a 424px screen) and can be customized anytime.',
    },

    'workbench.sidebar.mode': {
      title: 'Sidebar Mode',
      subCategory: 'Sidebar',
      type: 'image_select_option',
      defaultValue: 'auto',
      tags: ['sidebar', 'mode', 'float', 'dock', 'overlay', 'layout', 'space'],
      markdownDescription:
        'Choose whether the primary sidebar floats over the editor or docks by reserving layout space.\n\n- **Auto (Default):** Float on compact mobile screens, dock on larger screens.\n- **Float:** Always overlay above the editor without taking layout space.\n- **Dock:** Always reserve layout space beside the editor like on big screens.',
      options: [
        {
          label: 'Auto (Default)',
          value: 'auto',
          description: 'Float on compact screens and dock on larger screens.',
        },
        {
          label: 'Float',
          value: 'float',
          description: 'Always overlay above the editor without shifting layout.',
        },
        {
          label: 'Dock',
          value: 'dock',
          description: 'Always take layout space beside the editor and resize via edge handle.',
        },
      ],
    },

    'workbench.sidebar.hamburgerAction': {
      title: 'Hamburger Button Action',
      subCategory: 'Sidebar',
      type: 'select',
      defaultValue: 'toggle-remember',
      markdownDescription:
        'Controls how the sidebar toggles when clicking the hamburger menu.\n\n> **Note:** `Icon only & Hide` is disabled when `#workbench.activityBar.insideSidebar#` is enabled in a horizontal Activity Bar mode.',
      options: [
        { label: 'Remember state & Hide', value: 'toggle-remember' },
        { label: 'Expanded & Hide', value: 'toggle-expanded' },
        { label: 'Icon only & Hide', value: 'toggle-collapsed' }
      ]
    },

    'workbench.sidebar.clickOutsideAction': {
      title: 'Click Outside Action',
      subCategory: 'Sidebar',
      type: 'image_select_option',
      defaultValue: 'auto',
      markdownDescription:
        'What happens when you click outside the sidebar in the editor area. **Auto** keeps the sidebar open when docked (taking layout space) and hides it when floating.',
      options: [
        { label: 'Auto (Default)', value: 'auto', description: 'Keep open when docked; hide when floating.' },
        { label: 'Hide Sidebar', value: 'hide', description: 'Completely hide the sidebar when tapping the editor.' },
        { label: 'Icon Only', value: 'collapse', description: 'Collapse to the slim icon rail when tapping the editor.' },
        { label: 'Keep Open', value: 'none', description: 'Leave the sidebar open until manually closed.' }
      ]
    },

    'workbench.sidebar.overlayEnabled': {
      title: 'Sidebar Overlay',
      subCategory: 'Sidebar',
      type: 'boolean',
      defaultValue: false,
      markdownDescription: 'Keep an overlay on the editor when the sidebar is expanded.'
    },

    'workbench.sidebar.position': {
      title: 'Sidebar Position',
      subCategory: 'Sidebar',
      type: 'image_select_option',
      defaultValue: 'left',
      options: [
        {
          label: 'Left (Default)',
          value: 'left',
          description: 'Dock the primary sidebar on the left side of the workbench.',
        },
        {
          label: 'Right',
          value: 'right',
          description: 'Dock the primary sidebar on the right side of the workbench.',
        },
      ],
      tags: ['sidebar', 'position', 'left', 'right', 'layout', 'workbench'],
      markdownDescription:
        'Controls whether the primary sidebar opens from the left or right edge of the workbench.',
    },

    'workbench.sidebar.hamburgerOnOpen': {
      title: 'Hamburger Menu on Open Sidebar',
      subCategory: 'Sidebar',
      type: 'image_select_option',
      defaultValue: 'show',
      options: [
        {
          label: 'Show (Default)',
          value: 'show',
          description: 'Keep the hamburger menu button visible while the sidebar is open.',
        },
        {
          label: 'Hide',
          value: 'hide',
          description: 'Hide the hamburger menu button while the sidebar is open (still shown when collapsed or hidden).',
        },
      ],
      tags: ['sidebar', 'hamburger', 'menu', 'visibility', 'open', 'hide', 'show'],
      markdownDescription:
        'Controls whether the hamburger menu icon remains visible in the Activity Bar when the sidebar is expanded.',
    },

    'workbench.sidebar.resizeControl': {
      title: 'Sidebar Resize Control',
      subCategory: 'Sidebar',
      type: 'image_select_option',
      defaultValue: 'header',
      markdownDescription: 'Choose how expanded sidebar sections are resized vertically.',
      options: [
        {
          label: 'Section Header Drag',
          value: 'header',
          description: 'Drag a section header vertically to resize; tapping still toggles and header actions stay clickable.'
        },
        {
          label: 'Narrow Handle',
          value: 'handle',
          description: 'Drag the thin divider handle between expanded sections.'
        }
      ]
    },

    // --- Activity Bar ---
    'workbench.activityBar.position': {
      title: 'Activity Bar Position',
      subCategory: 'Activity Bar',
      type: 'image_select_option',
      defaultValue: 'left',
      options: [
        {
          label: 'Left (Default)',
          value: 'left',
          description: 'Place the Activity Bar and hamburger menu on the left side.',
        },
        {
          label: 'Right',
          value: 'right',
          description: 'Place the Activity Bar and hamburger menu on the right side.',
        },
      ],
      order: 1,
      tags: ['activityBar', 'position', 'left', 'right', 'hamburger', 'layout', 'workbench'],
      markdownDescription:
        'Controls whether the Activity Bar sits on the left or right side. The hamburger menu automatically moves to match this side in both Activity Bar and Top Bar.',
    },

    'workbench.activityBar.yAxisPosition': {
      title: 'Activity Bar Y-Axis Position',
      subCategory: 'Activity Bar',
      type: 'image_select_option',
      defaultValue: 'side',
      options: [
        {
          label: 'Vertical Side (Default)',
          value: 'side',
          description: 'Classic vertical rail along the left or right edge of the sidebar.',
        },
        {
          label: 'Split: Top & Bottom (1 2)',
          value: 'split-top-bottom',
          description: 'Show primary items (Files, Search, Git…) at the top and Accounts/Settings (2) at the bottom right.',
        },
        {
          label: 'Split: Bottom to Top (2 1)',
          value: 'split-bottom-top',
          description: 'Show Accounts/Settings (2) at the top right and primary items (1) along the bottom.',
        },
        {
          label: 'Keep at Top (No Split)',
          value: 'top',
          description: 'Keep all Activity Bar items together horizontally at the top.',
        },
        {
          label: 'Keep at Bottom (No Split)',
          value: 'bottom',
          description: 'Keep all Activity Bar items together horizontally at the bottom.',
        },
      ],
      order: 2,
      tags: ['activityBar', 'yaxis', 'top', 'bottom', 'split', 'horizontal', 'vertical', 'layout'],
      markdownDescription:
        'Moves the Activity Bar horizontally to the top and/or bottom instead of the side of the sidebar. Overflowing items scroll horizontally.',
    },

    'workbench.activityBar.insideSidebar': {
      title: 'Show Activity Bar Inside Sidebar',
      subCategory: 'Activity Bar',
      type: 'boolean',
      defaultValue: false,
      order: 2.5,
      tags: ['activityBar', 'sidebar', 'inside', 'embed', 'horizontal', 'top', 'bottom', 'space', 'hamburger'],
      markdownDescription:
        'Show horizontal Activity Bar icons inside the sidebar drawer so they take no extra space when the sidebar is closed. Only available when `#workbench.activityBar.yAxisPosition#` is set to top, bottom, or split. Enabling this disables the `Icon only & Hide` option in `#workbench.sidebar.hamburgerAction#`.',
    },

    'workbench.activityBar.width': {
      title: 'Activity Bar Width (px)',
      subCategory: 'Activity Bar',
      type: 'number',
      defaultValue: 44,
      minimum: 28,
      maximum: 72,
      order: 3,
      tags: ['activityBar', 'width', 'height', 'thickness', 'size', 'layout'],
      markdownDescription:
        'Controls the Activity Bar width in pixels when vertical (`28`–`72`, default `44`). When placed at the top or bottom, this value is used internally as its height.',
    },

    'workbench.activityBar.iconSize': {
      title: 'Activity Bar Icon Size (px)',
      subCategory: 'Activity Bar',
      type: 'number',
      defaultValue: 16,
      minimum: 12,
      maximum: 32,
      order: 4,
      tags: ['activityBar', 'icon', 'size', 'scale'],
      markdownDescription:
        'Controls the size of icons inside the Activity Bar in pixels (`12`–`32`, default `16`).',
    },

    'workbench.activityBar.openSidebarOnBlankClick': {
      title: 'Toggle Sidebar on Activity Bar Blank Area Click',
      subCategory: 'Activity Bar',
      type: 'boolean',
      defaultValue: true,
      order: 5,
      tags: ['activityBar', 'sidebar', 'blank', 'click', 'open', 'toggle', 'collapse'],
      markdownDescription:
        'When enabled (default), clicking empty space on the Activity Bar toggles the sidebar between open and collapsed while keeping Activity Bar icons visible. Disable to ignore blank area clicks.',
    },

    // --- Templates ---
    'templates.startupPrompt': {
      title: 'Template Startup Prompt',
      subCategory: 'Templates',
      type: 'select',
      defaultValue: 'prompt',
      enum: ['prompt', 'never'],
      enumItemLabels: ['Ask on empty launch (Default)', 'Never show at startup'],
      enumDescriptions: [
        'Offer to start from a template when launching without a restored workspace.',
        'Do not show the template startup prompt automatically.',
      ],
      order: 1,
      tags: ['templates', 'startup', 'starter', 'prompt', 'new project'],
      markdownDescription:
        'Controls whether Mono Studio prompts to start from a template on launches when no workspace is restored.',
    },

    'templates.remoteUrl': {
      title: 'Template Registry URL',
      subCategory: 'Templates',
      type: 'string',
      defaultValue: 'https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/catalog/templates.json',
      order: 2,
      tags: ['templates', 'registry', 'remote', 'catalog', 'url'],
      markdownDescription:
        'URL of the remote Starter Templates catalog JSON. Bundled HTML and Vanilla JS templates remain available offline even if this URL cannot be reached.',
    },
    'templates.defaultSaveFolder': {
      title: 'Default Save Folder',
      subCategory: 'Templates',
      type: 'string',
      defaultValue: '',
      order: 3,
      tags: ['templates', 'folder', 'directory', 'save', 'path', 'projects', 'location'],
      markdownDescription:
        'Default folder path where new template projects are saved. Leave empty to use the app default MS Projects directory.',
    },
    // ── Quick Keyboard (Mobile) ──────────────────────────────────────────────
    'workbench.editor.quickKeyboard.singleRowKeys': {
      title: 'Quick Keyboard: Single Row Keys',
      type: 'array',
      subCategory: 'Quick Bar',
      tags: ['keyboard', 'mobile', 'quickKeyboard'],
      markdownDescription: 'Customize the keys shown when the mobile quick keyboard is in single-row mode. Each key supports `{ id, label?, icon?, action, repeatable? }` (all non-modifier keys repeat on long press unless `repeatable: false`).',
      defaultValue: [
        { id: 'shift', label: 'Shift', action: 'shift' },
        { id: 'tab', label: 'Tab', action: 'tab' },
        { id: 'alt', label: 'Alt', action: 'alt' },
        { id: 'ctrl', label: 'Ctrl', action: 'ctrl' },
        { id: 'save', icon: 'save', action: 'workbench.action.files.save', repeatable: false },
        { id: 'undo', icon: 'undo', action: 'undo' },
        { id: 'redo', icon: 'redo', action: 'redo' },
        { id: 'esc', label: 'Esc', action: 'esc' },
        { id: 'bracket1', label: '{', action: 'type_{' },
        { id: 'bracket2', label: '}', action: 'type_}' },
        { id: 'paren1', label: '(', action: 'type_(' },
        { id: 'paren2', label: ')', action: 'type_)' },
        { id: 'sqbracket1', label: '[', action: 'type_[' },
        { id: 'sqbracket2', label: ']', action: 'type_]' },
        { id: 'tag1', label: '<', action: 'type_<' },
        { id: 'tag2', label: '>', action: 'type_>' },
        { id: 'left', icon: 'chevron-left', action: 'cursorLeft' },
        { id: 'right', icon: 'chevron-right', action: 'cursorRight' },
        { id: 'down', icon: 'chevron-down', action: 'cursorDown' },
        { id: 'up', icon: 'chevron-up', action: 'cursorUp' },
        { id: 'squote', label: "'", action: "type_'" },
        { id: 'dquote', label: '"', action: 'type_"' },
        { id: 'semi', label: ';', action: 'type_;' },
        { id: 'colon', label: ':', action: 'type_:' },
        { id: 'slash', label: '/', action: 'type_/' },
        { id: 'bslash', label: '\\', action: 'type_\\' },
        { id: 'eq', label: '=', action: 'type_=' },
        { id: 'bang', label: '!', action: 'type_!' },
        { id: 'hash', label: '#', action: 'type_#' },
        { id: 'dot', label: '.', action: 'type_.' },
        { id: 'dollar', label: '$', action: 'type_$' },
        { id: 'star', label: '*', action: 'type_*' },
        { id: 'plus', label: '+', action: 'type_+' },
        { id: 'minus', label: '-', action: 'type_-' },
        { id: 'search', icon: 'search', action: 'actions.find', repeatable: false },
      ],
    },

    'workbench.editor.quickKeyboard.doubleRowKeys': {
      title: 'Quick Keyboard: Double Row Keys',
      type: 'object',
      subCategory: 'Quick Bar',
      tags: ['keyboard', 'mobile', 'quickKeyboard'],
      markdownDescription: 'Independent 2-row key layout (`{ row1: [...], row2: [...] }`) used when the mobile quick keyboard is expanded to double-row mode. Each key supports `{ id, label?, icon?, action, repeatable? }`.',
      defaultValue: {
        row1: [
          { id: 'd-shift', label: 'Shift', action: 'shift' },
          { id: 'd-tab', label: 'Tab', action: 'tab' },
          { id: 'd-save', icon: 'save', action: 'workbench.action.files.save', repeatable: false },
          { id: 'd-up', icon: 'chevron-up', action: 'cursorUp' },
          { id: 'd-undo', icon: 'undo', action: 'undo' },
          { id: 'd-redo', icon: 'redo', action: 'redo' },
          { id: 'd-move-up', label: '↑m', action: 'editor.action.moveLinesUpAction' },
          { id: 'd-esc', label: 'Esc', action: 'esc' },
          { id: 'd-bracket1', label: '{', action: 'type_{' },
          { id: 'd-bracket2', label: '}', action: 'type_}' },
          { id: 'd-paren1', label: '(', action: 'type_(' },
          { id: 'd-paren2', label: ')', action: 'type_)' },
          { id: 'd-sqbracket1', label: '[', action: 'type_[' },
          { id: 'd-sqbracket2', label: ']', action: 'type_]' },
          { id: 'd-tag1', label: '<', action: 'type_<' },
          { id: 'd-tag2', label: '>', action: 'type_>' },
          { id: 'd-squote', label: "'", action: "type_'" },
          { id: 'd-dquote', label: '"', action: 'type_"' },
          { id: 'd-semi', label: ';', action: 'type_;' },
          { id: 'd-colon', label: ':', action: 'type_:' },
          { id: 'd-slash', label: '/', action: 'type_/' },
          { id: 'd-bslash', label: '\\', action: 'type_\\' },
          { id: 'd-eq', label: '=', action: 'type_=' },
          { id: 'd-bang', label: '!', action: 'type_!' },
        ],
        row2: [
          { id: 'd-ctrl', label: 'Ctrl', action: 'ctrl' },
          { id: 'd-alt', label: 'Alt', action: 'alt' },
          { id: 'd-left', icon: 'chevron-left', action: 'cursorLeft' },
          { id: 'd-down', icon: 'chevron-down', action: 'cursorDown' },
          { id: 'd-right', icon: 'chevron-right', action: 'cursorRight' },
          { id: 'd-copy-down', label: '↓c', action: 'editor.action.copyLinesDownAction' },
          { id: 'd-move-down', label: '↓m', action: 'editor.action.moveLinesDownAction' },
          { id: 'd-search', icon: 'search', action: 'actions.find', repeatable: false },
          { id: 'd-hash', label: '#', action: 'type_#' },
          { id: 'd-dot', label: '.', action: 'type_.' },
          { id: 'd-dollar', label: '$', action: 'type_$' },
          { id: 'd-plus', label: '+', action: 'type_+' },
          { id: 'd-minus', label: '-', action: 'type_-' },
          { id: 'd-star', label: '*', action: 'type_*' },
          { id: 'd-under', label: '_', action: 'type__' },
          { id: 'd-amp', label: '&', action: 'type_&' },
          { id: 'd-pipe', label: '|', action: 'type_|' },
          { id: 'd-qmark', label: '?', action: 'type_?' },
          { id: 'd-at', label: '@', action: 'type_@' },
          { id: 'd-pct', label: '%', action: 'type_%' },
          { id: 'd-caret', label: '^', action: 'type_^' },
          { id: 'd-tilde', label: '~', action: 'type_~' },
          { id: 'd-backtick', label: '`', action: 'type_`' },
          { id: 'd-comma', label: ',', action: 'type_,' },
        ],
      },
    },

    'workbench.editor.quickKeyboard.visibleKeys': {
      title: 'Quick Keyboard: Visible Key Columns',
      type: 'number',
      subCategory: 'Quick Bar',
      tags: ['keyboard', 'mobile', 'quickKeyboard'],
      defaultValue: 8,
      minimum: 4,
      maximum: 16,
      markdownDescription: 'Number of key columns visible per page across the mobile quick keyboard width (default: 8).',
    },

    'workbench.editor.quickKeyboard.scrollMode': {
      title: 'Quick Keyboard: Horizontal Scroll Mode',
      type: 'select',
      subCategory: 'Quick Bar',
      tags: ['keyboard', 'mobile', 'quickKeyboard'],
      defaultValue: 'page',
      enum: ['page', 'normal'],
      enumItemLabels: ['Page by Page (Snap)', 'Normal (Continuous)'],
      enumDescriptions: [
        'Smoothly snap one full page of keys at a time (e.g. keys 1–8 to 9–16).',
        'Scroll horizontally continuously without page snapping.',
      ],
      markdownDescription: 'Controls whether horizontal swiping on the quick keyboard snaps page-by-page or scrolls continuously.',
    },

    'workbench.editor.quickKeyboard.repeatRate': {
      title: 'Quick Keyboard: Long-Press Repeat Rate (per second)',
      type: 'number',
      subCategory: 'Quick Bar',
      tags: ['keyboard', 'mobile', 'quickKeyboard'],
      defaultValue: 12,
      minimum: 2,
      maximum: 30,
      markdownDescription: 'How many times per second a non-modifier quick key repeats while held down (default: 12/sec). Individual keys can disable repeat by setting `"repeatable": false`.',
    },
  
  'workbench.statusBar.clickAction': {
    title: 'On Clicking Status Bar',
    subCategory: 'Status Bar',
    type: 'image_select_option',
    defaultValue: 'panel',
    order: 0.5,
    tags: ['workbench', 'layout', 'statusBar', 'activityBar', 'click', 'panel', 'bottomPanel', 'buttons'],
    markdownDescription:
      'Choose what happens when tapping anywhere on the Status Bar: open the swipeable Status Bottom Panel (default) or trigger each individual button.',
    options: [
      {
        value: 'panel',
        label: 'Open Status Bottom Panel (Default)',
        description: 'Clicking anywhere on the status bar opens the smooth swipeable bottom status sheet.',
      },
      {
        value: 'buttons',
        label: 'Work as Each Button',
        description: 'Each item on the status bar triggers its own individual action when tapped.',
      },
    ],
  },

  'workbench.statusBar.visible': {
    title: 'Status Bar Visibility',
    subCategory: 'Status Bar',
    type: 'image_select_option',
    defaultValue: true,
    order: 1,
    tags: ['workbench', 'layout', 'statusBar'],
    markdownDescription: 'Controls the visibility of the status bar of the workbench. You can still open the Status Hub modal from the top-right menu when hidden.',
    options: [
      { value: true, label: 'Visible', description: 'Display the status bar.' },
      { value: false, label: 'Hidden', description: 'Hide the status bar (use Top Bar → Status Hub instead).' },
    ],
  },

  'workbench.statusBar.position': {
    title: 'Status Bar Position',
    subCategory: 'Status Bar',
    type: 'select',
    defaultValue: 'bottom',
    enum: ['bottom', 'top', 'left', 'right'],
    enumItemLabels: ['Bottom', 'Top', 'Left', 'Right'],
    enumDescriptions: [
      'Dock the primary status bar along the bottom edge of the workbench.',
      'Dock the primary status bar along the top edge of the workbench.',
      'Dock the primary status bar vertically along the left edge.',
      'Dock the primary status bar vertically along the right edge.',
    ],
    order: 2,
    tags: ['workbench', 'layout', 'statusBar', 'position'],
    markdownDescription: 'Controls which edge of the workbench displays the primary status bar.',
  },

  'workbench.statusBar.split': {
    title: 'Split Status Bar',
    subCategory: 'Status Bar',
    type: 'select',
    defaultValue: 'noSplit',
    enum: ['noSplit', 'top', 'left', 'right'],
    enumItemLabels: ['No Split (Default)', 'Top', 'Left', 'Right'],
    enumDescriptions: [
      'Keep all items together on a single status bar.',
      'Move basic editor status controls (Quick Keys, EOL, Encoding, Indentation, Ln/Col) to a secondary top bar while keeping Git, Problems, LSP, Extensions, and custom commands on the primary bar.',
      'Move basic editor status controls to a secondary vertical bar on the left edge.',
      'Move basic editor status controls to a secondary vertical bar on the right edge.',
    ],
    order: 3,
    tags: ['workbench', 'layout', 'statusBar', 'split'],
    markdownDescription: 'Splits basic editor controls (`Quick Keys`, `CRLF/LF`, `UTF-8`, `Spc`, `Ln/Col`) onto a dedicated secondary bar while keeping Left items, LSP, extensions (Prettier, Go Live), and custom commands on the primary bar.',
  },

  'workbench.statusBar.overflow': {
    title: 'Status Bar Overflow',
    subCategory: 'Status Bar',
    type: 'image_select_option',
    defaultValue: 'scroll',
    enum: ['scroll', 'more'],
    enumItemLabels: ['Horizontal Scroll', 'Three Dot Menu (More)'],
    order: 4,
    tags: ['workbench', 'layout', 'statusBar', 'overflow'],
    markdownDescription: 'Controls how overflowing status bar items are handled on small screens. In `more` mode, overflowing items are hidden from the bar and placed cleanly inside the three-dot menu.',
  },

  'workbench.statusBar.height': {
    title: 'Status Bar Height / Thickness (px)',
    subCategory: 'Status Bar',
    type: 'number',
    defaultValue: 24,
    minimum: 18,
    maximum: 48,
    order: 5,
    tags: ['workbench', 'statusBar', 'height', 'size'],
    markdownDescription: 'Controls the height (for top/bottom) or thickness (for left/right) of the status bar in pixels.',
  },

  'workbench.statusBar.backgroundMode': {
    title: 'Status Bar Background Mode',
    subCategory: 'Status Bar',
    type: 'select',
    defaultValue: 'auto',
    enum: ['auto', 'custom'],
    enumItemLabels: ['Auto (Follow Theme)', 'Custom Color'],
    order: 6,
    tags: ['workbench', 'statusBar', 'background', 'color'],
    markdownDescription: 'Choose whether the status bar background automatically follows the active color theme or uses a custom color.',
  },

  'workbench.statusBar.customBackgroundColor': {
    title: 'Status Bar Custom Background Color',
    subCategory: 'Status Bar',
    type: 'string',
    defaultValue: '#007acc',
    order: 7,
    tags: ['workbench', 'statusBar', 'background', 'color'],
    markdownDescription: 'Custom background color (hex or CSS color) applied when `#workbench.statusBar.backgroundMode#` is set to `custom`.',
  },

  'workbench.statusBar.foregroundMode': {
    title: 'Status Bar Font Color Mode',
    subCategory: 'Status Bar',
    type: 'select',
    defaultValue: 'auto',
    enum: ['auto', 'custom'],
    enumItemLabels: ['Auto (Follow Theme)', 'Custom Color'],
    order: 8,
    tags: ['workbench', 'statusBar', 'foreground', 'font', 'color'],
    markdownDescription: 'Choose whether the status bar text & icon color automatically follows the active color theme or uses a custom color.',
  },

  'workbench.statusBar.customForegroundColor': {
    title: 'Status Bar Custom Font Color',
    subCategory: 'Status Bar',
    type: 'string',
    defaultValue: '#ffffff',
    order: 9,
    tags: ['workbench', 'statusBar', 'foreground', 'font', 'color'],
    markdownDescription: 'Custom text and icon color (hex or CSS color) applied when `#workbench.statusBar.foregroundMode#` is set to `custom`.',
  },

  // --- Status Bar Item Toggles & Custom Commands ---
  'workbench.statusBar.items.git': {
    title: 'Show Git Branch & Sync',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 1,
    tags: ['statusBar', 'git', 'branch', 'sync'],
    markdownDescription: 'Show Git branch and synchronize indicators on the status bar.',
  },
  'workbench.statusBar.items.problems': {
    title: 'Show Errors & Warnings',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 2,
    tags: ['statusBar', 'problems', 'errors', 'warnings'],
    markdownDescription: 'Show problem error and warning counters on the status bar.',
  },
  'workbench.statusBar.items.cursor': {
    title: 'Show Cursor Line & Column',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 3,
    tags: ['statusBar', 'cursor', 'line', 'column'],
    markdownDescription: 'Show the active cursor position (`Ln X, Col Y`) on the status bar.',
  },
  'workbench.statusBar.items.indentation': {
    title: 'Show Indentation (Spaces / Tabs)',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 4,
    tags: ['statusBar', 'indentation', 'spaces', 'tabs'],
    markdownDescription: 'Show indentation width (`Spc: 2` / `Tab: 2`) on the status bar.',
  },
  'workbench.statusBar.items.encoding': {
    title: 'Show File Encoding',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 5,
    tags: ['statusBar', 'encoding', 'utf-8'],
    markdownDescription: 'Show active file character encoding (`UTF-8`, etc.) on the status bar.',
  },
  'workbench.statusBar.items.eol': {
    title: 'Show End of Line (LF / CRLF)',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 6,
    tags: ['statusBar', 'eol', 'lf', 'crlf'],
    markdownDescription: 'Show line ending sequence (`LF` or `CRLF`) on the status bar.',
  },
  'workbench.statusBar.items.language': {
    title: 'Show Syntax / Language Mode',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 7,
    tags: ['statusBar', 'language', 'syntax'],
    markdownDescription: 'Show the active syntax highlight / language mode selector on the status bar.',
  },
  'workbench.statusBar.items.quickKeyboard': {
    title: 'Show Quick Keyboard Toggle',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 8,
    tags: ['statusBar', 'keyboard', 'quickBar'],
    markdownDescription: 'Show the quick keyboard action-bar toggle icon on the status bar.',
  },
  'workbench.statusBar.items.lsp': {
    title: 'Show Language Server (LSP) Status',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 9,
    tags: ['statusBar', 'lsp', 'languageServer'],
    markdownDescription: 'Show LSP server status indicator on the status bar.',
  },
  'workbench.statusBar.items.notifications': {
    title: 'Show Notifications Bell',
    subCategory: 'Status Bar > Items',
    type: 'boolean',
    defaultValue: true,
    order: 10,
    tags: ['statusBar', 'notifications', 'bell'],
    markdownDescription: 'Show the notifications bell button on the status bar.',
  },
  'workbench.statusBar.customItems': {
    title: 'Custom Status Bar Commands',
    subCategory: 'Status Bar > Items',
    type: 'array',
    defaultValue: [],
    order: 11,
    tags: ['statusBar', 'custom', 'commands', 'actions'],
    markdownDescription: 'Add custom command buttons to the status bar. Each entry accepts `{ "id", "label", "icon", "command", "alignment": "left" | "right", "tooltip", "priority" }`.',
  },

  // --- Session & State Restore ---
  'workbench.session.restoreEditorCursor': {
    title: 'Remember Editor Cursor & Selection',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 1,
    tags: ['session', 'restore', 'editor', 'cursor', 'selection'],
    markdownDescription: 'Save and restore cursor line, column, and active text selection for each open file across restarts.',
  },
  'workbench.session.restoreEditorScroll': {
    title: 'Remember Editor Scroll Position',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 2,
    tags: ['session', 'restore', 'editor', 'scroll'],
    markdownDescription: 'Save and restore vertical and horizontal editor scroll offsets for each open file across restarts.',
  },
  'workbench.session.restoreEditorZoom': {
    title: 'Remember Editor Zoom Level',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 3,
    tags: ['session', 'restore', 'editor', 'zoom', 'fontSize'],
    markdownDescription: 'Save and restore per-file pinch/wheel zoom font size across restarts.',
  },
  'workbench.session.restoreEditorFolds': {
    title: 'Remember Editor Code Folds',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 4,
    tags: ['session', 'restore', 'editor', 'fold', 'folding'],
    markdownDescription: 'Save and restore collapsed code folding regions for each open file across restarts.',
  },
  'workbench.session.restoreTabScroll': {
    title: 'Remember Tab Bar Scroll Position',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 5,
    tags: ['session', 'restore', 'tabs', 'scroll'],
    markdownDescription: 'Save and restore the horizontal scroll position of the editor tab bar across restarts.',
  },
  'workbench.session.restoreExplorerScroll': {
    title: 'Remember Explorer Scroll Position',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 6,
    tags: ['session', 'restore', 'explorer', 'scroll'],
    markdownDescription: 'Save and restore the File Explorer vertical and horizontal scroll offset across restarts.',
  },
  'workbench.session.restoreExpandedFolders': {
    title: 'Remember Explorer Expanded Folders',
    subCategory: 'Session & Restore',
    type: 'boolean',
    defaultValue: true,
    order: 7,
    tags: ['session', 'restore', 'explorer', 'folders'],
    markdownDescription: 'Save and restore which folders are expanded in the File Explorer when reopening a workspace.',
  },

  'workbench.topBar.actions': {
    title: 'Top Bar Quick Actions',
    type: 'array',
    markdownDescription: `Controls items shown in the Top Bar action area.
 
Each entry can be:
- **A string** — a setting ID (e.g. \`"editor.wordWrap"\`) or command ID (e.g. \`"workbench.action.files.save"\`)
- **A separator** — \`{ "id": "sep1", "type": "separator", "order": 150 }\`
- **A full item** — \`{ "id": "myAction", "label": "Do Thing", "icon": "zap", "command": "myExt.doThing", "order": 50 }\`
  - \`command\` is resolved to an \`onClick\` via the command registry
  - \`children\` array supported for submenus (same structure, recursive)
 
Order numbers control position. Leave gaps (10, 20, 30 …) so other items can insert between.`,
    defaultValue: [
      { "id": "title.actions.save_file", "label": "Save", "icon": "save", "command": "workbench.action.files.save", "order": 9, "when": "activeTabType == 'code'" },
      { "id": "title.actions.rename_file", "label": "Rename", "icon": "edit", "command": "workbench.action.renameActiveFile", "order": 10, "when": "activeTabType == 'code'" },
      { "id": "title.actions.new_file", "label": "Create New File", "icon": "new-file", "shortcut": "Ctrl+N", "command": "workbench.action.files.newUntitledFile", "order": 10.5 },
      { "id": "title.actions.new_template", "label": "Create new template", "icon": "new-folder", "command": "workbench.action.openTemplates", "order": 10.6 },
      { "id": "title.actions.syntax_highlight", "label": "Syntax Highlight", "icon": "symbol-color", "command": "workbench.action.editor.changeLanguageMode", "order": 11.5, "when": "activeTabType == 'code'" },
      { "id": "title.actions.compare", "label": "Compare", "icon": "files", "command": "workbench.action.compareActiveFile", "order": 11.8, "when": "activeTabType == 'code'" },
      { "id": "title.actions.word_wrap", "label": "Word Wrap", "icon": "word-wrap", "setting": "editor.wordWrap", "order": 12, "when": "activeTabType == 'code'" },
      { "id": "title.actions.sticky_scroll", "label": "Sticky Scroll", "icon": "pin", "setting": "editor.stickyScroll.enabled", "order": 13, "when": "activeTabType == 'code'" },
      { "id": "title.actions.status_hub", "label": "Status", "icon": "pulse", "command": "workbench.action.openStatusHub", "order": 13.5 },
      { "id": "title.actions.open_terminal", "label": "Terminal", "icon": "terminal", "command": "termis.open.terminal", "order": 13.6 },
      { "id": "title.actions.settings", "label": "Settings", "icon": "settings", "command": "workbench.action.openSettings", "order": 14 },
      { "id": "sep1", "type": "separator", "order": 30 }
    ]
  },
  'workbench.topBar.hideControlsOnTabScroll': {
    title: 'Auto-Hide Top Bar Controls on Tab Scroll (Mobile)',
    subCategory: 'Top Bar',
    type: 'boolean',
    defaultValue: true,
    order: 1,
    tags: ['topbar', 'tabs', 'scroll', 'mobile', 'hamburger', 'hide'],
    markdownDescription:
      'On mobile screens, smoothly hide the hamburger button and right-side top bar buttons while scrolling or holding the tab bar, and smoothly restore them 0.4 seconds after release.',
  },

  // --- File Picker ---
  'workbench.filePicker.rememberLastDirectory': {
    title: 'Remember Last Directory',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 1,
    tags: ['filePicker', 'files', 'navigation'],
    markdownDescription: 'Reopen the File Picker in the last directory you browsed instead of resetting to Storage Locations.',
  },
  'workbench.filePicker.showHiddenFiles': {
    title: 'Show Hidden Files',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 2,
    tags: ['filePicker', 'files', 'hidden'],
    markdownDescription: 'Display dotfiles and hidden folders (such as `.git` or `.env`) in the File Picker by default.',
  },
  'workbench.filePicker.showFileSize': {
    title: 'Show File Sizes',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 3,
    tags: ['filePicker', 'files', 'metadata'],
    markdownDescription: 'Display each file’s size on the right side of rows in the File Picker.',
  },
  'workbench.filePicker.showTimestamps': {
    title: 'Show Modified / Created Time',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 4,
    tags: ['filePicker', 'files', 'metadata', 'time'],
    markdownDescription: 'Display last modified time under files and creation/modified time under folders in the File Picker.',
  },
  'workbench.filePicker.showFolderCounts': {
    title: 'Show Folder Item Counts',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 5,
    tags: ['filePicker', 'folders', 'metadata'],
    markdownDescription: 'Display direct folder and file counts on the right side of folder rows in the File Picker.',
  },
  'workbench.filePicker.showFolderSize': {
    title: 'Show Folder Sizes',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 6,
    tags: ['filePicker', 'folders', 'metadata', 'performance'],
    markdownDescription: 'Calculate and display folder sizes next to folder counts. Turn off on very large storage trees for faster browsing.',
  },
  'workbench.filePicker.showBookmarksBar': {
    title: 'Show Bookmarks Button',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 7,
    tags: ['filePicker', 'bookmarks', 'star'],
    markdownDescription: 'Show the quick-access bookmark star button in the File Picker top toolbar when at least one bookmark exists.',
  },
  'workbench.filePicker.showRecentTab': {
    title: 'Show Recent Tab',
    subCategory: 'File Picker',
    type: 'boolean',
    defaultValue: true,
    order: 8,
    tags: ['filePicker', 'recent'],
    markdownDescription: 'Show the Recent tab next to Storage Locations on the File Picker root page.',
  },
  'workbench.filePicker.unlockSystemRoot': {
    title: 'Unlock System Root Folder',
    subCategory: 'File Picker',
    type: 'string',
    defaultValue: '',
    order: 9,
    tags: ['filePicker', 'system', 'root', 'data', 'developer', 'unlock', 'storage'],
    markdownDescription:
      'This storage option is for developers. To unlock the **MS System (Data)** system root folder in the File Picker, type `monostudio` below. Clear this input to lock it again.',
  },
  
  // --- Explorer ---
    'workbench.explorer.openMode': {
      title: 'Open Items Via',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: 'singleClick',
      enum: ['singleClick', 'doubleClick'],
      enumItemLabels: ['Single Click', 'Double Click'],
      markdownDescription: 'Controls how folders and files are opened in the explorer and file picker lists.'
    },

    'workbench.explorer.dragAndDropWithoutSelection': {
      title: 'Drag & Drop Without Selection',
      subCategory: 'Explorer',
      type: 'image_select_option',
      defaultValue: false,
      tags: ['explorer', 'drag', 'drop', 'move', 'selection'],
      markdownDescription:
        'Allow dragging and dropping files or folders directly in the Explorer without selecting them first. Turned off by default to prevent accidental moves.',
      options: [
        {
          value: false,
          label: 'Require Selection (Default)',
          description: 'Require items to be selected in Selection Mode before drag-moving them.',
        },
        {
          value: true,
          label: 'Direct Drag Always On',
          description: 'Drag any file or folder immediately without entering Selection Mode.',
        },
      ],
    },
    
    'workbench.explorer.showFileIcons': {
      title: 'Show File Icons',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Controls whether file icons are shown in the explorer tree.'
    },
    'workbench.explorer.showFolderIcons': {
      title: 'Show Folder Icons',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Controls whether folder icons are shown in the explorer tree.'
    },
    'workbench.explorer.folderIconSize': {
      title: 'Folder Icon Size (%)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 120,
      minimum: 80,
      maximum: 220,
      tags: ['explorer', 'icon', 'folder', 'size'],
      markdownDescription: 'Controls the scale percentage of folder icons in Explorer and Source Control (default `120`%).'
    },
    'workbench.explorer.fileIconSize': {
      title: 'File Icon Size (%)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 100,
      minimum: 60,
      maximum: 220,
      tags: ['explorer', 'icon', 'file', 'size'],
      markdownDescription: 'Controls the scale percentage of file icons in Explorer and Source Control (default `100`%).'
    },
    'workbench.explorer.fontSize': {
      title: 'Explorer Font Size (px)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 14.3,
      minimum: 10,
      maximum: 24,
      tags: ['explorer', 'font', 'size'],
      markdownDescription: 'Controls the font size (in pixels) of file and folder names in Explorer.'
    },
    'workbench.explorer.rowHeight': {
      title: 'Explorer Row Height (px)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 38,
      minimum: 24,
      maximum: 64,
      tags: ['explorer', 'height', 'row', 'density'],
      markdownDescription: 'Controls the minimum row height (in pixels) for items in Explorer.'
    },
    'workbench.explorer.rowPaddingY': {
      title: 'Explorer Vertical Padding (px)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 8,
      minimum: 2,
      maximum: 20,
      tags: ['explorer', 'padding', 'row', 'spacing'],
      markdownDescription: 'Controls top and bottom padding (in pixels) for Explorer rows and folder headers.'
    },
    'workbench.explorer.indent': {
      title: 'Explorer Child Indent (px)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 22,
      minimum: 8,
      maximum: 48,
      tags: ['explorer', 'indent', 'tree', 'spacing'],
      markdownDescription: 'Controls the horizontal indentation gap (in pixels) per nesting level for children inside expanded folders.'
    },
    'workbench.explorer.openFilesOnFolderChange': {
      title: 'Open Files on Folder Change',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: 'keepAll',
      tags: ['explorer', 'tabs', 'workspace', 'folder'],
      enum: ['keepAll', 'workspaceOnly', 'closeAll'],
      enumItemLabels: [
        'Keep All Open Tabs (Default)',
        'Keep Only Files in New Folder',
        'Close All & Restore Folder Tabs',
      ],
      enumDescriptions: [
        'Keep every currently open tab intact when opening or closing a folder.',
        'Keep tabs that belong to the newly opened folder; prompt before closing any unsaved files outside it.',
        'Close currently open tabs (prompting if any are unsaved) and restore the new folder session.',
      ],
      markdownDescription:
        'Controls what happens to currently open editor tabs when opening a new folder or closing the current workspace folder.',
    },
    'workbench.explorer.preserveOpenFilesOnWorkspaceChange': {
      title: 'Preserve Open Files On Folder Change (Legacy)',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'tabs', 'workspace'],
      markdownDescription:
        'Legacy toggle superseded by `#workbench.explorer.openFilesOnFolderChange#`. Keep enabled to preserve open tabs when switching folders.',
    },
    'workbench.experimental.multiRootWorkspace': {
      title: 'Multiple Workspace Support',
      subCategory: 'Workspace',
      type: 'boolean',
      defaultValue: false,
      experimental: true,
      tags: ['workspace', 'multi-root', 'multiple', 'experimental', 'explorer'],
      markdownDescription:
        'Enable adding multiple root folders to a single workspace (**Experimental**). Disabled by default because opening many folders simultaneously may cause lag.',
    },
    'workbench.workspace.configFolder': {
      title: 'Workspace Configuration Folder',
      subCategory: 'Workspace',
      type: 'string',
      defaultValue: '.mscode',
      tags: ['workspace', 'mscode', 'config', 'settings', 'tasks'],
      markdownDescription:
        'Folder name inside each project root used to store committable workspace rules (`settings.json`, `extensions.json`, `tasks.json`, `launch.json`, and `snippets/`). Created lazily when workspace rules are saved.',
    },
    'workbench.workspace.gitignoreLocal': {
      title: 'Gitignore Local Workspace State',
      subCategory: 'Workspace',
      type: 'boolean',
      defaultValue: true,
      tags: ['workspace', 'mscode', 'git', 'gitignore'],
      markdownDescription:
        'Automatically ensure `.mscode/.local/` is listed in `.gitignore` when workspace config files are written, keeping machine-local state out of version control while allowing team configs to be committed.',
    },
    'workbench.workspace.gitignoreConfigFolder': {
      title: 'Gitignore Entire Config Folder',
      subCategory: 'Workspace',
      type: 'boolean',
      defaultValue: false,
      tags: ['workspace', 'mscode', 'git', 'gitignore'],
      markdownDescription:
        'When enabled, adds the entire `.mscode/` folder to `.gitignore` instead of only `.mscode/.local/`. Leave off to share `settings.json`, `extensions.json`, and `tasks.json` with your team.',
    },
    'workbench.explorer.showLastEdited': {
      title: 'Show Last Edited Time',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'metadata', 'time'],
      markdownDescription: 'Display a compact last-edited timestamp on the right side of files in Explorer.'
    },
    'workbench.explorer.lastEditedFormat': {
      title: 'Last Edited Format',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: 'ago',
      enum: ['ago', 'time'],
      enumItemLabels: ['Relative (e.g. 1h ago, 30s ago)', 'Clock Time (e.g. 13:59, 1:59pm)'],
      tags: ['explorer', 'metadata', 'time'],
      markdownDescription: 'Choose whether Explorer file timestamps display as relative durations (`ago`) or clock time.'
    },
    'workbench.explorer.lastEditedClock': {
      title: 'Last Edited Clock Format',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: '24h',
      enum: ['24h', '12h'],
      enumItemLabels: ['24-hour (13:59)', '12-hour (1:59pm)'],
      tags: ['explorer', 'metadata', 'time'],
      markdownDescription: 'Controls 24-hour vs 12-hour clock formatting when Last Edited Format is set to Clock Time.'
    },
    'workbench.explorer.inputMode': {
      title: 'New File / Folder / Rename Input Style',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: getDefaultExplorerInputMode(),
      enum: ['inline', 'modal'],
      enumItemLabels: ['Inline in Tree', 'Like F2 Rename'],
      enumDescriptions: [
        'Type new file, folder, and rename names directly inside the Explorer file tree.',
        'Open a centered dialog (same style as F2 Rename Active File) for creating and renaming files or folders.',
      ],
      tags: ['explorer', 'input', 'modal', 'inline', 'rename', 'newFile', 'newFolder'],
      markdownDescription: 'Choose whether creating or renaming files/folders in Explorer opens an inline tree input or works like F2 Rename.',
    },
    'workbench.explorer.inputSuggestions.enabled': {
      title: 'Enable File & Folder Name Suggestions',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'suggestions', 'autocomplete', 'rename', 'newFile', 'newFolder'],
      markdownDescription: 'Show lightweight, project-aware file and folder name suggestions (matching existing project names, sibling extensions, and path segments) while typing in Explorer new file, new folder, or rename inputs.',
    },
    'workbench.explorer.inputSuggestions.style': {
      title: 'Explorer Suggestion Display Style',
      subCategory: 'Explorer',
      type: 'select',
      defaultValue: 'both',
      enum: ['both', 'palette', 'ghost'],
      enumItemLabels: ['Both (Ghost Text + Completion Palette)', 'Completion Palette Only', 'Ghost Shadow Text Only'],
      tags: ['explorer', 'suggestions', 'ghost', 'palette', 'autocomplete'],
      markdownDescription: 'Controls whether Explorer name suggestions appear as inline ghost/shadow text, an editor-style completion dropdown palette, or both.',
    },
    'explorer.autoRefresh': {
      title: 'Auto Refresh Explorer',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'refresh', 'sync', 'watch'],
      markdownDescription: 'Automatically detect external file and folder changes in expanded visible Explorer directories without reloading unchanged folders.',
    },
    'explorer.autoRefresh.onFocus': {
      title: 'Auto Refresh on App Focus',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'refresh', 'focus', 'resume'],
      markdownDescription: 'Check expanded Explorer folders when returning to the app or focusing the window.',
    },
    'explorer.autoRefresh.pollSeconds': {
      title: 'Auto Refresh Poll Interval (seconds)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 8,
      minimum: 0,
      maximum: 120,
      tags: ['explorer', 'refresh', 'poll', 'battery'],
      markdownDescription: 'Lightweight background check interval while Explorer is visible and the app is in the foreground. Set to `0` to disable polling.',
    },
    'explorer.autoRefresh.maxVisibleDirs': {
      title: 'Auto Refresh Max Visible Directories',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 40,
      minimum: 5,
      maximum: 200,
      tags: ['explorer', 'refresh', 'performance'],
      markdownDescription: 'Maximum number of expanded visible directories checked per auto-refresh cycle.',
    },
    'explorer.autoRefresh.ignoreDirs': {
      title: 'Auto Refresh Ignore Directories',
      subCategory: 'Explorer',
      type: 'array',
      defaultValue: [
        'node_modules',
        '.git',
        '.next',
        '.nuxt',
        '.cache',
        'dist',
        'build',
        'coverage',
        '.turbo',
        '.vite',
        '__pycache__',
        '.gradle',
        '.idea',
        'out',
      ],
      tags: ['explorer', 'refresh', 'ignore', 'performance'],
      markdownDescription: 'Directory names skipped during automatic refresh and default deep filter indexing.',
    },
    'explorer.showHiddenFiles': {
      title: 'Show Hidden Files & Folders',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'hidden', 'dotfiles', 'files', 'folders'],
      markdownDescription: 'Show or hide dot-prefixed hidden files and folders (such as `.git`, `.env`, `.vscode`) in the Explorer tree.',
    },
    'explorer.copyTree.ignore': {
      title: 'Copy Tree Ignore List',
      subCategory: 'Explorer',
      type: 'array',
      defaultValue: [...DEFAULT_EXPLORER_COPY_TREE_IGNORE],
      tags: ['explorer', 'copy', 'tree', 'ignore', 'exclude', 'glob'],
      markdownDescription: 'File names, folder names, or glob patterns (e.g. `node_modules`, `.git`, `*.log`) ignored when copying a folder tree from Explorer.',
    },
    'explorer.highlightNewItems': {
      title: 'Highlight Newly Detected Items',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'refresh', 'highlight'],
      markdownDescription: 'Briefly highlight items newly detected during an Explorer auto-refresh.',
    },
    'explorer.filter.deepSearch': {
      title: 'Filter Inside Collapsed Folders',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: true,
      tags: ['explorer', 'filter', 'search', 'index'],
      markdownDescription: 'Lazily build a lightweight per-root name index when focusing or typing in the Explorer filter so files inside collapsed folders are found immediately.',
    },
    'explorer.filter.maxIndexedEntries': {
      title: 'Filter Max Indexed Entries',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 50000,
      minimum: 1000,
      maximum: 250000,
      tags: ['explorer', 'filter', 'index', 'performance'],
      markdownDescription: 'Safety cap on the number of entries stored per workspace root in the Explorer deep-filter name index.',
    },
    'explorer.filter.includeIgnored': {
      title: 'Filter Include Ignored Folders by Default',
      subCategory: 'Explorer',
      type: 'boolean',
      defaultValue: false,
      tags: ['explorer', 'filter', 'ignore'],
      markdownDescription: 'Include ignored directories such as `node_modules` and `dist` when building the Explorer deep filter index.',
    },
    'explorer.filter.debounceMs': {
      title: 'Filter Input Debounce (ms)',
      subCategory: 'Explorer',
      type: 'number',
      defaultValue: 120,
      minimum: 0,
      maximum: 500,
      tags: ['explorer', 'filter', 'debounce'],
      markdownDescription: 'Debounce delay applied while typing in the Explorer filter bar.',
    },
    
    // --- Search ---
    'workbench.search.exclude': {
      title: 'Search Exclude',
      type: 'array',
      defaultValue: [
        '**/.git',
        '**/.vscode',
        '**/node_modules',
        '**/build',
        '**/dist',
        '**/.*'
      ],
      markdownDescription: 'Configure glob patterns for excluding files and folders in fulltext searches.'
    },
    
    'workbench.editor.tabGap': {
      title: 'Tab Gap (px)',
      subCategory: 'Tab Management',
      type: 'number',
      defaultValue: 0,
      minimum: 0,
      maximum: 16,
      tags: ['tabs', 'gap', 'spacing', 'layout'],
      markdownDescription: 'Controls the horizontal gap (in pixels) between editor tabs in the top tab bar.'
    },
    'workbench.editor.tabOverviewStyle': {
      title: 'Tab Pull-Down Style',
      subCategory: 'Tab Management',
      type: 'select',
      defaultValue: 'wrap',
      enum: ['wrap', 'rope'],
      enumItemLabels: ['Wrap Grid (Default)', 'Rope Physics Tree'],
      enumDescriptions: [
        'Pulling down on the tab bar opens the wrapped grid of all open tabs.',
        'Pulling down on the tab bar drags tabs out on invisible branching ropes with real-world gravity, momentum, and snap-back retraction.',
      ],
      tags: ['tabs', 'pull', 'overview', 'wrap', 'rope', 'physics'],
      markdownDescription:
        'Choose what happens when you slide the top editor tab bar downward. Defaults to `wrap` (classic wrapped grid). Switch to `rope` for realistic invisible-rope tree physics.',
    },
    'workbench.editor.closeOverviewOnClick': {
      title: 'Close Tab Overview on Click',
      subCategory: 'Tab Management',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Automatically close the tab overview popup when you select a tab.'
    },
    // Reappear Mode (Experimental)
    'workbench.editor.tabPopupReappearMode': {
      title: 'Tab Popup Reappear Mode',
      subCategory: 'Tab Management',
      type: 'boolean',
      defaultValue: false,
      experimental: true,
      markdownDescription: 'If the tab overview is open, opening the virtual keyboard temporarily hides it. Closing the keyboard restores it. If manually closed, it stays closed.'
    },
    // Tab Icon Settings
    'workbench.editor.showTabsIcon': {
      title: 'Show Icons in Tabs',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Shows file icons in the normal horizontal tab bar.'
    },
    'workbench.editor.showTabsIconOnPopup': {
      title: 'Show Icons in Tab Popup',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: true,
      markdownDescription: 'Shows file icons in the open editors popup/overview mode.'
    },

    // --- Editor Groups & Split Layout (VS Code Compatible) ---
    'workbench.editor.showTabs': {
      title: 'Show Editor Tabs',
      subCategory: 'Editor Management',
      type: 'select',
      defaultValue: 'multiple',
      enum: ['multiple', 'single', 'none'],
      enumItemLabels: ['Multiple Tabs (Default)', 'Single Tab', 'None'],
      tags: ['tabs', 'groups', 'split', 'workbench'],
      markdownDescription: 'Controls whether opened editors show as multiple tabs, a single active title, or hidden in split groups.',
    },
    'workbench.editor.enablePreview': {
      title: 'Enable Preview Editors',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: false,
      tags: ['tabs', 'preview', 'editor'],
      markdownDescription: 'Controls whether opened editors can reuse a single preview tab slot (shown in italics) until edited or kept open.',
    },
    'workbench.editor.tabSizing': {
      title: 'Tab Sizing',
      subCategory: 'Editor Management',
      type: 'select',
      defaultValue: 'fit',
      enum: ['fit', 'shrink', 'fixed'],
      enumItemLabels: ['Fit', 'Shrink', 'Fixed'],
      tags: ['tabs', 'sizing', 'layout'],
      markdownDescription: 'Controls the sizing behavior of editor tabs inside editor groups.',
    },
    'workbench.editor.tabHeight': {
      title: 'Tab Height',
      subCategory: 'Editor Management',
      type: 'select',
      defaultValue: 'normal',
      enum: ['normal', 'compact'],
      enumItemLabels: ['Normal', 'Compact'],
      tags: ['tabs', 'height', 'density'],
      markdownDescription: 'Controls the vertical height of split editor group tab strips.',
    },
    'workbench.editor.wrapTabs': {
      title: 'Wrap Tabs',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: false,
      tags: ['tabs', 'wrap', 'multiline'],
      markdownDescription: 'Controls whether editor group tabs wrap onto multiple lines instead of scrolling horizontally.',
    },
    'workbench.editor.highlightModifiedTabs': {
      title: 'Highlight Modified Tabs',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: false,
      tags: ['tabs', 'dirty', 'modified'],
      markdownDescription: 'Displays an accent indicator bar on tabs that contain unsaved modifications.',
    },
    'workbench.editor.openPositioning': {
      title: 'New Tab Open Positioning',
      subCategory: 'Editor Management',
      type: 'select',
      defaultValue: 'right',
      enum: ['left', 'right', 'first', 'last'],
      enumItemLabels: ['Left of Active', 'Right of Active', 'First', 'Last'],
      tags: ['tabs', 'open', 'order'],
      markdownDescription: 'Controls where newly opened editor tabs are inserted inside an editor group.',
    },
    'workbench.editor.openSideBySideDirection': {
      title: 'Open Side by Side Direction',
      subCategory: 'Editor Management',
      type: 'select',
      defaultValue: 'right',
      enum: ['right', 'down'],
      enumItemLabels: ['Right (Columns)', 'Down (Rows)'],
      tags: ['split', 'groups', 'layout'],
      markdownDescription: 'Controls the default direction when splitting an editor side by side.',
    },
    'workbench.editor.revealIfOpen': {
      title: 'Reveal If Already Open',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: false,
      tags: ['tabs', 'groups', 'reveal'],
      markdownDescription: 'When opening a file already open in another editor group, focus that group instead of opening a duplicate view in the active group.',
    },
    'workbench.editor.focusRecentEditorAfterClose': {
      title: 'Focus Most Recently Used Editor After Close',
      subCategory: 'Editor Management',
      type: 'boolean',
      defaultValue: true,
      tags: ['tabs', 'close', 'mru'],
      markdownDescription: 'Focus the most recently used editor in the group after closing the active tab instead of the adjacent tab.',
    },

    // --- Mobile & Tablet Adaptive Split Workbench ---
    'workbench.editor.mobile.maxGroups': {
      title: 'Mobile Max Editor Groups',
      subCategory: 'Editor Management > Mobile',
      type: 'select',
      defaultValue: 'auto',
      enum: ['auto', 1, 2, 3, 4],
      enumItemLabels: ['Auto (By Screen Size)', '1 Group', '2 Groups', '3 Groups', '4 Groups'],
      tags: ['mobile', 'tablet', 'split', 'groups'],
      markdownDescription: 'Controls the maximum number of simultaneous editor groups on touch and mobile layouts (`auto` adapts to Compact / Medium / Expanded size classes).',
    },
    'workbench.editor.mobile.compactSplitMode': {
      title: 'Compact Screen Split Mode',
      subCategory: 'Editor Management > Mobile',
      type: 'select',
      defaultValue: 'stacked',
      enum: ['stacked', 'paged'],
      enumItemLabels: ['Stacked (Top / Bottom)', 'Paged (Group Switcher Bar)'],
      tags: ['mobile', 'compact', 'split', 'layout'],
      markdownDescription: 'Choose how split editor groups are displayed on phone-sized (`compact`) screens: stacked vertically with a splitter or paged full-screen with a group pill switcher.',
    },
    'workbench.editor.mobile.keyboardFocusMode': {
      title: 'Soft Keyboard Focus Mode',
      subCategory: 'Editor Management > Mobile',
      type: 'select',
      defaultValue: 'auto',
      enum: ['auto', 'always', 'off'],
      enumItemLabels: ['Auto (Compact Only)', 'Always Collapse Secondary', 'Off'],
      tags: ['mobile', 'keyboard', 'focus', 'split'],
      markdownDescription: 'When the on-screen keyboard opens during a split view on compact screens, collapse secondary groups into a slim 36dp tappable header strip to maximize typing space.',
    },
    'workbench.editor.mobile.autoAdaptLayout': {
      title: 'Auto-Adapt Split Layout on Resize',
      subCategory: 'Editor Management > Mobile',
      type: 'boolean',
      defaultValue: true,
      tags: ['mobile', 'responsive', 'foldable', 'split'],
      markdownDescription: 'Automatically adapt multi-column splits when resizing or rotating between compact, medium, and expanded widths.',
    },
    'workbench.editor.mobile.allowExtensionLayout': {
      title: 'Allow Extensions to Change Editor Layout',
      subCategory: 'Editor Management > Mobile',
      type: 'boolean',
      defaultValue: true,
      tags: ['extensions', 'layout', 'split'],
      markdownDescription: 'Allows extensions calling `mscode.window.layout.setEditorLayout()` to split or arrange editor groups (still clamped safely to screen size limits).',
    },

    // --- Start Page ---
    'workbench.startPage.floatingIcons': {
      title: 'Floating Gravity Icons',
      subCategory: 'Start Page',
      type: 'boolean',
      defaultValue: false,
      order: 1,
      tags: ['startPage', 'welcome', 'icons', 'floating', 'gravity', 'physics', 'animation'],
      markdownDescription:
        'Show only the bare Start Page shortcut icons floating freely with gentle independent random gravity toward any boundary angle (each icon resets randomly every 15 to 30 seconds). Grab and throw icons with momentum to bounce off the edges; hover or hold to reveal the `(i)` label tooltip. Disabled by default to keep the static layout.',
    },

  }
};