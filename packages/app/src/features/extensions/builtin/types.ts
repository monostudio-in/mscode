// src/features/extensions/builtin/types.ts

export interface BuiltinExtensionContext {
  subscriptions: Array<{ dispose: () => void }>;
  extensionId: string;
  extensionPath: string;
  extension: {
    id: string;
    extensionPath: string;
    isActive: boolean;
    manifestJSON: any;
  };
}

export interface BuiltinExtensionEntry {
  id: string;
  storeDir: string;
  manifest: Record<string, any>;
  iconUrl: string;
  jsonFiles: Record<string, any>;
  textFiles: Record<string, string>;
  activate: (context: BuiltinExtensionContext, api: any) => void | Promise<void>;
  deactivate?: () => void | Promise<void>;
}
