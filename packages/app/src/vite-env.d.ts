/// <reference types="vite/client" />

declare module 'virtual:ts-lsp-libs' {
  const libs: Record<string, string>;
  export default libs;
}

declare module 'virtual:optional-builtin-extensions' {
  export interface OptionalTsBuiltinBundle {
    manifest: Record<string, any>;
    settings: Record<string, any>;
    tsSnippets: Record<string, any>;
    jsSnippets: Record<string, any>;
    readme: string;
    changelog: string;
    iconUrl: string;
    TS_JS_LANGS: string[];
    buildServerConfig: () => Record<string, any>;
  }
  export const OPTIONAL_TS_BUILTIN: OptionalTsBuiltinBundle | null;

  export interface OptionalHtmlCssBuiltinBundle {
    manifest: Record<string, any>;
    settings: Record<string, any>;
    htmlSnippets: Record<string, any>;
    cssSnippets: Record<string, any>;
    readme: string;
    changelog: string;
    iconUrl: string;
    WEB_LANGS: string[];
    buildServerConfig: (langOverride?: string) => Record<string, any>;
  }
  export const OPTIONAL_HTML_CSS_BUILTIN: OptionalHtmlCssBuiltinBundle | null;

  export interface OptionalCppBuiltinBundle {
    manifest: Record<string, any>;
    manifestNls: Record<string, any>;
    bundleL10n: Record<string, any>;
    cSnippets: Record<string, any>;
    cppSnippets: Record<string, any>;
    readme: string;
    changelog: string;
    license: string;
    iconUrl: string;
    activate: (context: any, api?: any) => void | Promise<void>;
    deactivate?: () => void | Promise<void>;
  }
  export const OPTIONAL_CPP_BUILTIN: OptionalCppBuiltinBundle | null;
}
