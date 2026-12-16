/**
 * Optional Rich Markdown Preview package entry (`@mono/editor/preview`).
 *
 * Intentionally separated from `@mono/editor` core so KaTeX and Mermaid are
 * never bundled into the core editor and are dynamically loaded via `import()`
 * only when Markdown content contains math (`$...$`/`$$...$$`) or Mermaid fences.
 */

export { MarkdownPreview, createMarkdownPreview } from './MarkdownPreview';
export type { MarkdownPreviewOptions } from './MarkdownPreview';
export { LiveMarkdownEditor, createLiveMarkdownEditor } from './LiveMarkdownEditor';
export type { LiveMarkdownEditorOptions, LiveMarkdownMode } from './LiveMarkdownEditor';
export {
  parseMarkdownBlocks,
  parseMarkdownInlines,
  parseMarkdownLiveLines,
  collectMarkdownDefinitions,
  getMarkdownTaskToggleEdit,
  getMarkdownEnterContinuation,
  scanMarkdownFeatures,
  sanitizePreviewUrl,
} from './markdownParser';
export type {
  CalloutType,
  LiveMarkdownItem,
  LiveMarkdownLineKind,
  MarkdownBlock,
  MarkdownInline,
  MarkdownLinkDefMap,
  MarkdownListItem,
  MarkdownFeatureScan,
  TableAlign,
} from './markdownParser';
export {
  MERMAID_STRICT_CONFIG,
  loadKatex,
  loadMermaid,
  getPreviewLoaderStats,
  resetPreviewLoaderState,
} from './lazyLoaders';
export type { KatexModule, MermaidModule } from './lazyLoaders';
