// packages/app/src/features/templates/types.ts
// Data models for Starter Templates, Labs, and Setup Engine (persisted state machine).

export type TemplateCategoryId =
  | 'all'
  | 'web'
  | 'scripting'
  | 'programming'
  | 'mobile'
  | 'database'
  | 'tools';

export type TemplateRuntime = 'alpine' | 'native';

export type ProjectSourceMode = 'bundled' | 'vite';

export type TemplateLocalizedText = string | Record<string, string>;

export interface TemplateExtensionRef {
  publisher?: string;
  id: string;
  name?: string;
  detail?: string;
}

export interface TemplateViteConfig {
  supported: boolean;
  template: string;
  variants?: string[];
}

export interface TemplateEstimate {
  sizeMB: number;
  minutes: number;
  needsNetwork: boolean;
}

export interface TemplatePostConfig {
  packages?: {
    cmd: string;
    requires?: string[];
  };
  run?: {
    kind: 'liveserver' | 'command' | 'devserver';
    value: string;
  };
}

export interface TemplateBundledFile {
  path: string;
  content: string;
}

export interface TemplateFilesConfig {
  source: 'bundled' | 'zip';
  path?: string;
  urls?: string[];
  sha256?: string;
  sizeBytes?: number;
  bundledFiles?: TemplateBundledFile[];
}

export interface TemplateBackgroundConfig {
  type?: 'color' | 'gradient' | 'image';
  color?: string;
  colors?: [string, string] | string[];
  angle?: number;
  image?: string;
  size?: string;
  position?: string;
  overlay?: string;
}

export interface TemplateThumbnailConfig {
  urls?: string[];
  width?: number;
  height?: number;
  gradient?: [string, string];
  background?: string | TemplateBackgroundConfig;
  glyph?: string;
  accent?: string;
}

export type TemplateKind = 'project' | 'blank' | 'terminal-scaffold';

export interface TemplateChoiceOption {
  value: string;
  label: TemplateLocalizedText;
  description?: TemplateLocalizedText;
  fileExt?: string;
  scaffoldCommand?: string;
  extensions?: TemplateExtensionRef[];
}

export interface TemplateChoiceGroup {
  id: string;
  title: TemplateLocalizedText;
  description?: TemplateLocalizedText;
  defaultValue?: string;
  display?: 'radio' | 'select';
  options: TemplateChoiceOption[];
}

export interface TemplateBlankExtensionOption {
  ext: string;
  label: string;
  sampleFile?: string;
  recommendedExtensions?: TemplateExtensionRef[];
}

export interface TemplateDefinition {
  id: string;
  kind?: TemplateKind;
  category: Exclude<TemplateCategoryId, 'all'>;
  order: number;
  title: TemplateLocalizedText;
  description?: TemplateLocalizedText;
  tags: string[];
  thumbnail?: string | TemplateThumbnailConfig;
  runtimes: {
    recommended: TemplateRuntime;
    supported: TemplateRuntime[];
    disabled?: TemplateRuntime[];
  };
  runtimePackages?: {
    alpine?: string[];
    native?: string[];
  };
  extensions: TemplateExtensionRef[];
  files: TemplateFilesConfig;
  vite?: TemplateViteConfig;
  choices?: TemplateChoiceGroup[];
  blankExtensions?: TemplateBlankExtensionOption[];
  defaultBlankExtension?: string;
  scaffoldCommand?: string;
  mainFile: string;
  namePrefix: string;
  post?: TemplatePostConfig;
  estimate: TemplateEstimate;
  isBundled?: boolean;
}

export interface TemplateCatalogPayload {
  version: string;
  templates: TemplateDefinition[];
}

/** Future Labs schema (GET /labs?cursor=) — UI is placeholder in P0. */
export interface LabTemplateItem {
  id: string;
  title: TemplateLocalizedText;
  author: string;
  views: number;
  thumbnail?: string;
  source: {
    type: 'remote-zip';
    url: string;
    sha256?: string;
  };
  description?: TemplateLocalizedText;
}

export type SetupStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface SetupStepState {
  status: SetupStepStatus;
  error?: string;
  retries: number;
}

export interface ExtensionInstallTaskState {
  ref: TemplateExtensionRef;
  resolvedId: string;
  status: SetupStepStatus;
  progress: number;
  retries: number;
  error?: string;
}

export interface TemplateSetupRun {
  id: string;
  templateId: string;
  templateTitle: string;
  projectName: string;
  projectPath: string;
  runtime: TemplateRuntime;
  sourceMode: ProjectSourceMode;
  viteVariant?: string;
  selectedChoices?: Record<string, string>;
  blankExtension?: string;
  openFolderAfterCreate: boolean;
  isAutoFlow: boolean;
  startedAt: number;
  stage: 'idle' | 'stageA' | 'stageB' | 'done' | 'failed' | 'cancelled';
  steps: {
    terminal: SetupStepState;
    mkdir: SetupStepState;
    scaffold: SetupStepState;
    trust: SetupStepState;
    open: SetupStepState;
    extensions: SetupStepState;
    packages: SetupStepState;
  };
  extensionTasks: ExtensionInstallTaskState[];
  logs: string[];
  error?: string;
}

export interface CreateTemplateOptions {
  template: TemplateDefinition;
  projectName: string;
  customFolderPath: string | null;
  msProjectsRoot: string;
  runtime: TemplateRuntime;
  sourceMode: ProjectSourceMode;
  viteVariant?: string;
  selectedChoices?: Record<string, string>;
  blankExtension?: string;
  selectedExtensionIds: string[];
  openFolderAfterCreate: boolean;
  isAutoFlow: boolean;
  onLog?: (line: string) => void;
  onRunUpdate?: (run: TemplateSetupRun) => void;
  signal?: AbortSignal;
}

export interface PreferenceScreenItem {
  key: string;
  label: string;
}

export const PREFERENCE_KEYS: readonly string[] = [
  'workbench.colorTheme',
  'workbench.theme',
  'termis.defaultLocation',
  'termis.minimizeMode',
  'workbench.topBar.position',
  'editor.wordWrap',
  'files.autoSave',
  'editor.cursorSmoothCaretAnimation',
  'workbench.activityBar.yAxisPosition',
];
