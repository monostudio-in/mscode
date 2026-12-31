// src/core/services/lsp/LspProtocol.ts

import * as monaco from '@/core/mono';
import type { LspState } from './types';
import { sendRequest, sendNotify } from './LspTransport';
import { fromLspUri, getDocUri, isNonLspModel } from './utils/uriHelpers';
import {
  useProblemsStore,
  normalizeDiagnosticPath,
  isVirtualInMemoryPath,
  type DiagnosticRelatedInfo,
} from '@/features/termis/components/problems/store/problemsStore';
import { SEMANTIC_LEGEND } from './providers/semanticTokens';
import { isMissingMsCodeApiDiagnostic } from '@/features/editor/hooks/tsWorkspaceTypes';

// ─── LSP CAPABILITIES DEFINITIONS ────────────────────────────────────────────
// Declaring client-supported features up front allows clean expansion patterns 
// when adding structural options like formatting, declarations, or code actions.

const CLIENT_CAPABILITIES = {
  offsetEncoding: ['utf-16', 'utf-8'],
  general: {
    positionEncodings: ['utf-16', 'utf-8'],
  },
  textDocument: {
    synchronization: {
      dynamicRegistration: true,
      willSave: false,
      didSave: true,
      willSaveWaitUntil: false,
    },
    completion: {
      dynamicRegistration: true,
      completionItem: {
        snippetSupport: true,
        commitCharactersSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
      },
    },
    hover: {
      dynamicRegistration: true,
      contentFormat: ['markdown', 'plaintext'],
    },
    signatureHelp: {
      dynamicRegistration: true,
      signatureInformation: {
        documentationFormat: ['markdown', 'plaintext'],
        parameterInformation: { labelOffsetSupport: true },
      },
    },
    definition: {
      dynamicRegistration: true,
      linkSupport: true,
    },
    typeDefinition: {
      dynamicRegistration: true,
      linkSupport: true,
    },
    implementation: {
      dynamicRegistration: true,
      linkSupport: true,
    },
    rename: {
      dynamicRegistration: true,
      prepareSupport: true,
    },
    formatting: {
      dynamicRegistration: true,
    },
    rangeFormatting: {
      dynamicRegistration: true,
    },
    onTypeFormatting: {
      dynamicRegistration: true,
    },
    references: {
      dynamicRegistration: true,
    },
    documentHighlight: {
      dynamicRegistration: true,
    },
    documentSymbol: {
      dynamicRegistration: true,
      hierarchicalDocumentSymbolSupport: true,
    },
    codeAction: {
      dynamicRegistration: true,
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: [
            'quickfix',
            'refactor',
            'refactor.extract',
            'refactor.inline',
            'refactor.rewrite',
            'source',
            'source.organizeImports',
            'source.fixAll',
          ],
        },
      },
      disabledSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ['edit', 'command', 'disabled', 'data'] },
    },
    codeLens: {
      dynamicRegistration: true,
    },
    documentLink: {
      dynamicRegistration: true,
    },
    foldingRange: {
      dynamicRegistration: true,
      rangeLimit: 5000,
      lineFoldingOnly: false,
    },
    selectionRange: {
      dynamicRegistration: true,
    },
    colorProvider: {
      dynamicRegistration: true,
    },
    publishDiagnostics: { relatedInformation: true, tagSupport: { valueSet: [1, 2] } },
    semanticTokens: {
      dynamicRegistration: true,
      requests: { full: true, range: true },
      tokenTypes: SEMANTIC_LEGEND.tokenTypes,
      tokenModifiers: SEMANTIC_LEGEND.tokenModifiers,
      formats: ['relative'],
      multilineTokenSupport: true,
      overlappingTokenSupport: false,
    },
    inlayHint: {
      dynamicRegistration: true,
      resolveSupport: { properties: ['tooltip', 'textEdits'] },
    },
  },
  workspace: {
    applyEdit: true,
    workspaceEdit: {
      documentChanges: true,
      resourceOperations: ['create', 'rename', 'delete'],
      failureHandling: 'textOnlyTransactional',
    },
    didChangeConfiguration: { dynamicRegistration: true },
    didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: true },
    workspaceFolders: true,
    codeLens: { refreshSupport: true },
    inlayHint: { refreshSupport: true },
    semanticTokens: { refreshSupport: true },
    diagnostics: { refreshSupport: true },
  },
};

// ─── WORKSPACE PROFILE HELPERS ────────────────────────────────────────────────
/**
 * Extracts a legible visual tag label out of deep system absolute file paths.
 */
export function getWorkspaceName(rootUri: string): string {
  const parts = decodeURI(rootUri).replace('file://', '').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? 'workspace';
}

// ─── HANDSHAKE SUBSYSTEM INITIATION ───────────────────────────────────────────
/**
 * Orchestrates the two-way initialize/initialized handshake lifecycle with the language server.
 */
export async function initializeLsp(state: LspState): Promise<void> {
  // Merge host defaults with extension-provided options (e.g. tsserver.path)
  const initializationOptions: Record<string, unknown> = {
    ...(state.languageId === 'rust' ? {} : { clangdFileStatus: true }),
    ...(state.initializationOptions ?? {}),
  };

  console.log(
    '[LSP] initialize → rootUri=',
    state.rootUri,
    ' mode=',
    state.mode,
    ' initOptKeys=',
    Object.keys(initializationOptions),
  );

  try {
    const result = await sendRequest(state, 'initialize', {
      processId: null,
      rootUri: state.rootUri,
      capabilities: CLIENT_CAPABILITIES,
      initializationOptions,
      workspaceFolders: [{ uri: state.rootUri, name: getWorkspaceName(state.rootUri) }],
    });

    sendNotify(state, 'initialized', {});
    state.initialized = true;
    const caps = (result as any)?.capabilities ?? {};
    state.serverCapabilities = caps;
    const prefs = (initializationOptions as any)?.preferences;
    console.log(
      '[LSP] Handshake OK. Server caps:',
      Object.keys(caps).join(', ') || '(none)',
    );

    // Push settings so TLS / worker / HTML+CSS LS applies prefs immediately
    const cfgObj = (state.configuration || {}) as Record<string, any>;
    const hasWebCfg = Boolean(
      cfgObj.css || cfgObj.scss || cfgObj.less || cfgObj.html ||
      (initializationOptions as any)?.css || (initializationOptions as any)?.html,
    );

    if (prefs && typeof prefs === 'object') {
      try {
        sendNotify(state, 'workspace/didChangeConfiguration', {
          settings: {
            typescript: {
              preferences: prefs,
              format: (initializationOptions as any)?.formatOptions,
              inlayHints: {
                parameterNames: {
                  enabled: prefs.includeInlayParameterNameHints ?? 'all',
                },
                parameterTypes: {
                  enabled: !!prefs.includeInlayFunctionParameterTypeHints,
                },
                variableTypes: {
                  enabled: !!prefs.includeInlayVariableTypeHints,
                },
                propertyDeclarationTypes: {
                  enabled: !!prefs.includeInlayPropertyDeclarationTypeHints,
                },
                functionLikeReturnTypes: {
                  enabled: !!prefs.includeInlayFunctionLikeReturnTypeHints,
                },
                enumMemberValues: {
                  enabled: !!prefs.includeInlayEnumMemberValueHints,
                },
              },
            },
            javascript: {
              preferences: prefs,
              format: (initializationOptions as any)?.formatOptions,
              inlayHints: {
                parameterNames: {
                  enabled: prefs.includeInlayParameterNameHints ?? 'all',
                },
                parameterTypes: {
                  enabled: !!prefs.includeInlayFunctionParameterTypeHints,
                },
                variableTypes: {
                  enabled: !!prefs.includeInlayVariableTypeHints,
                },
              },
            },
          },
        });
      } catch (e) {
        console.warn('[LSP] didChangeConfiguration failed:', e);
      }
    } else if (hasWebCfg) {
      try {
        sendNotify(state, 'workspace/didChangeConfiguration', {
          settings: {
            ...cfgObj,
            ...(initializationOptions as Record<string, any>),
          },
        });
      } catch (e) {
        console.warn('[LSP] web didChangeConfiguration failed:', e);
      }
    } else if (cfgObj.intelephense || (initializationOptions as any)?.stubs || (initializationOptions as any)?.environment) {
      try {
        const intelSettings =
          (cfgObj.intelephense as Record<string, any>) ||
          (initializationOptions as Record<string, any>);
        sendNotify(state, 'workspace/didChangeConfiguration', {
          settings: {
            intelephense: intelSettings,
          },
        });
      } catch (e) {
        console.warn('[LSP] intelephense didChangeConfiguration failed:', e);
      }
    } else if (state.languageId === 'rust') {
      // rust-analyzer already receives its config via initialize.initializationOptions
      // and immediately pulls workspace/configuration; sending an extra didChangeConfiguration
      // right after initialized aborts and restarts its initial workspace load.
    } else if (Object.keys(cfgObj).length > 0 || Object.keys(initializationOptions).length > 1) {
      try {
        sendNotify(state, 'workspace/didChangeConfiguration', {
          settings: {
            ...cfgObj,
            ...(initializationOptions as Record<string, any>),
          },
        });
      } catch (e) {
        console.warn('[LSP] didChangeConfiguration failed:', e);
      }
    }
  } catch (e: any) {
    const msg =
      e?.message ||
      e?.lspError?.message ||
      (typeof e === 'object' ? JSON.stringify(e) : String(e));
    console.error('[LSP] initialize FAILED:', msg);
    throw e instanceof Error ? e : new Error(msg);
  }
}

// ─── DIAGNOSTICS & TELEMETRY HANDLERS ─────────────────────────────────────────
/** Decode path for loose comparison (ignore encoding + /sdcard vs storage). */
function uriPathKey(uri: string): string {
  if (!uri) return '';
  let p = uri.replace(/^file:\/\//i, '');
  try {
    p = decodeURIComponent(p);
  } catch { /* keep */ }
  p = p.replace(/^\/storage\/emulated\/0/i, '/sdcard');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p.toLowerCase();
}

export function resolveLspDiagnosticOwner(languageId: string): string {
  const lang = (languageId || '').toLowerCase();
  if (
    lang === 'typescript' ||
    lang === 'typescriptreact' ||
    lang === 'javascript' ||
    lang === 'javascriptreact'
  ) {
    return 'lsp:ts';
  }
  if (lang === 'html' || lang === 'css' || lang === 'scss' || lang === 'less') {
    return 'lsp:web';
  }
  return lang ? `lsp:${lang}` : 'lsp';
}

export function clearLspDiagnosticMarkers(languageId?: string): void {
  const problemsStore = useProblemsStore.getState();
  if (languageId) {
    problemsStore.clearOwnerMarkers(resolveLspDiagnosticOwner(languageId));
  } else {
    for (const owner of ['lsp:ts', 'lsp:web', 'lsp']) {
      problemsStore.clearOwnerMarkers(owner);
    }
    const existing = problemsStore.markers;
    const owners = new Set<string>();
    for (const m of existing) {
      if (m.owner && m.owner.startsWith('lsp:')) owners.add(m.owner);
    }
    for (const owner of owners) {
      problemsStore.clearOwnerMarkers(owner);
    }
  }
  for (const model of monaco.editor.getModels()) {
    try {
      monaco.editor.setModelMarkers(model, 'lsp', []);
    } catch { /* ignore */ }
  }
  for (const ed of monaco.editor.getEditors()) {
    try {
      if (typeof (ed as any).setModelMarkers === 'function') {
        (ed as any).setModelMarkers('lsp', []);
      }
    } catch { /* ignore */ }
  }
}

export function handlePublishDiagnostics(
  state: LspState,
  params: any,
  enabled = true,
): void {
  if (!enabled) return;
  const lspUri = (params?.uri as string) || '';
  if (!lspUri || isVirtualInMemoryPath(lspUri)) return;

  const localUri = fromLspUri(lspUri);
  const fsPath = normalizeDiagnosticPath(localUri);
  if (!fsPath || isVirtualInMemoryPath(fsPath)) return;

  const diagKey = uriPathKey(lspUri);
  const localKey = uriPathKey(localUri);
  const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
  const ownerKey = resolveLspDiagnosticOwner(state.languageId);

  const resourceUri =
    fsPath.startsWith('untitled:') || fsPath.startsWith('mscode:')
      ? monaco.Uri.parse(fsPath)
      : monaco.Uri.file(fsPath);

  const markers: monaco.editor.IMarkerData[] = diags.map((d: any) => {
    const startLine = Math.max(1, (d.range?.start?.line ?? 0) + 1);
    const startCol = Math.max(1, (d.range?.start?.character ?? 0) + 1);
    const endLine = Math.max(startLine, (d.range?.end?.line ?? d.range?.start?.line ?? 0) + 1);
    const endCol = Math.max(1, (d.range?.end?.character ?? d.range?.start?.character ?? 0) + 1);

    let relatedInformation: DiagnosticRelatedInfo[] | undefined;
    if (Array.isArray(d.relatedInformation) && d.relatedInformation.length > 0) {
      const parsed: DiagnosticRelatedInfo[] = [];
      for (const rel of d.relatedInformation) {
        const relUri = rel?.location?.uri;
        const relMsg = rel?.message;
        if (!relUri || !relMsg) continue;
        const relPath = normalizeDiagnosticPath(fromLspUri(String(relUri)));
        if (!relPath || isVirtualInMemoryPath(relPath)) continue;
        const relRange = rel.location?.range;
        parsed.push({
          filePath: relPath,
          startLineNumber: Math.max(1, (relRange?.start?.line ?? 0) + 1),
          startColumn: Math.max(1, (relRange?.start?.character ?? 0) + 1),
          endLineNumber: Math.max(1, (relRange?.end?.line ?? relRange?.start?.line ?? 0) + 1),
          endColumn: Math.max(1, (relRange?.end?.character ?? relRange?.start?.character ?? 0) + 1),
          message: String(relMsg),
        });
      }
      if (parsed.length > 0) relatedInformation = parsed;
    }

    return {
      severity: diagSeverity(d.severity),
      startLineNumber: startLine,
      startColumn: startCol,
      endLineNumber: endLine,
      endColumn: endCol,
      message: String(d.message ?? ''),
      source: d.source ?? state.languageId,
      rawLspDiagnostic: d,
      ...(d.code !== undefined && d.code !== null
        ? { code: typeof d.code === 'object' ? String(d.code.value ?? '') : String(d.code) }
        : {}),
      ...(Array.isArray(d.tags) ? { tags: d.tags } : {}),
      ...(relatedInformation ? { relatedInformation } : {}),
    };
  });

  // 1. Always persist workspace-wide diagnostics in Problems store (works for ALL open & background files)
  const storeMarkers: monaco.editor.IMarker[] = markers.map((m) => ({
    ...m,
    owner: ownerKey,
    resource: resourceUri,
  }));
  useProblemsStore.getState().setFileMarkers(ownerKey, fsPath, storeMarkers);

  // 2. Apply squiggles/markers to any currently mounted matching editor or standalone model
  const matchesModel = (m: any): boolean => {
    if (!m || isNonLspModel(m)) return false;
    const docUri = getDocUri(m, state);
    const mUri = m.uri?.toString?.() ?? '';
    if (docUri === lspUri || (mUri && (mUri === localUri || mUri === lspUri))) return true;
    const mk = uriPathKey(docUri);
    const mu = uriPathKey(mUri);
    return Boolean(diagKey && (mk === diagKey || (mu && (mu === diagKey || mu === localKey))));
  };

  const matchedModels = new Set<any>();
  for (const m of monaco.editor.getModels()) {
    if (matchesModel(m)) matchedModels.add(m);
  }

  const matchedEditors: any[] = [];
  for (const ed of monaco.editor.getEditors()) {
    const m = ed?.getModel?.();
    if (m && matchesModel(m)) {
      matchedModels.add(m);
      matchedEditors.push(ed);
    }
  }

  for (const model of matchedModels) {
    try {
      monaco.editor.setModelMarkers(model, 'lsp', markers);
    } catch { /* ignore */ }
  }
  for (const ed of matchedEditors) {
    try {
      if (typeof ed.setModelMarkers === 'function') {
        ed.setModelMarkers('lsp', markers);
      }
    } catch { /* ignore */ }
  }

  const missingMsCodeDiag =
    state.mode === 'terminal' && ownerKey === 'lsp:ts'
      ? diags.find((d: any) => isMissingMsCodeApiDiagnostic(d))
      : undefined;
  if (missingMsCodeDiag && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent('ms-lsp-missing-mscode-api', {
          detail: {
            uri: localUri,
            lspUri,
            languageId: state.languageId,
            code: missingMsCodeDiag.code,
            message: missingMsCodeDiag.message,
            source: missingMsCodeDiag.source,
          },
        }),
      );
    } catch { /* ignore */ }
  }
}

/**
 * Maps raw language server issue integers straight into functional Monaco severity definitions.
 */
function diagSeverity(s?: number): monaco.MarkerSeverity {
  if (s === 1) return monaco.MarkerSeverity.Error;
  if (s === 2) return monaco.MarkerSeverity.Warning;
  if (s === 3) return monaco.MarkerSeverity.Info;
  return monaco.MarkerSeverity.Hint;
}
