import type { IRange } from '../../core/types';

export type { IRange };

export interface TextEdit {
  range: IRange;
  text: string;
}

export interface IMarkdownString {
  value: string;
  isTrusted?: boolean;
}

export interface FormattingOptions {
  tabSize: number;
  insertSpaces: boolean;
  indentSize?: number;
  [key: string]: boolean | number | string | undefined;
}

export interface Location {
  uri?: { toString(): string };
  range: IRange;
}

export interface LocationLink {
  targetUri?: { toString(): string };
  targetRange: IRange;
  targetSelectionRange?: IRange;
  originSelectionRange?: IRange;
}

export interface WorkspaceEditChangeAnnotation {
  label: string;
  needsConfirmation?: boolean;
  description?: string;
}

export interface IWorkspaceTextEdit {
  resource?: { toString(): string };
  versionId?: number | null;
  textEdit: TextEdit & { annotationId?: string };
}

export interface WorkspaceCreateFileOperation {
  kind: 'create';
  uri: { toString(): string } | string;
  options?: { overwrite?: boolean; ignoreIfExists?: boolean };
  annotationId?: string;
}

export interface WorkspaceRenameFileOperation {
  kind: 'rename';
  oldUri: { toString(): string } | string;
  newUri: { toString(): string } | string;
  options?: { overwrite?: boolean; ignoreIfExists?: boolean };
  annotationId?: string;
}

export interface WorkspaceDeleteFileOperation {
  kind: 'delete';
  uri: { toString(): string } | string;
  options?: { recursive?: boolean; ignoreIfNotExists?: boolean };
  annotationId?: string;
}

export type WorkspaceResourceOperation =
  | WorkspaceCreateFileOperation
  | WorkspaceRenameFileOperation
  | WorkspaceDeleteFileOperation;

export interface WorkspaceEdit {
  edits: IWorkspaceTextEdit[];
  resourceOperations?: WorkspaceResourceOperation[];
  changeAnnotations?: Record<string, WorkspaceEditChangeAnnotation>;
}

export interface CodeActionCommand {
  id: string;
  title: string;
  arguments?: unknown[];
}

export interface CancellationToken {
  isCancellationRequested: boolean;
  onCancellationRequested?: (listener: () => void) => { dispose(): void };
}

export type ModelLike = {
  id?: string;
  uri?: { toString(): string };
  uriString?: string;
  getValue(): string;
  getValueInRange?(range: IRange): string;
  getFullModelRange?(): IRange;
  getLineContent(line: number): string;
  getLineCount?(): number;
  getOffsetAt?(line: number, column: number): number;
  getPositionAt?(offset: number): { lineNumber: number; column: number };
  getLanguageId?(): string;
  getVersionId?(): number;
  getWordAtPosition?(position: { lineNumber: number; column: number }): { word: string; startColumn: number; endColumn: number } | null;
  getWordUntilPosition?(position: { lineNumber: number; column: number }): { word: string; startColumn: number; endColumn: number };
};
