// src/core/services/virtualDocumentRegistry.ts
// Central registry for built-in virtual documents (`mscode://internal/...`),
// eliminating scattered hardcoded URI checks across loaders, save services, and editors.

export interface VirtualDocumentChangeListener {
  dispose: () => void;
}

export interface VirtualDocumentProvider {
  uri: string;
  title: string;
  language?: string;
  readOnly?: boolean;
  read: () => string | Promise<string>;
  write?: (text: string) => void | Promise<void>;
  onDidChange?: (callback: (nextText: string) => void) => (() => void) | VirtualDocumentChangeListener;
}

const registry = new Map<string, VirtualDocumentProvider>();
const changeSubscribers = new Map<string, Set<(nextText: string) => void>>();

export function normalizeVirtualUri(uri?: string | null): string {
  if (!uri) return '';
  return uri.trim();
}

export function registerVirtualDocument(
  uri: string,
  provider: Omit<VirtualDocumentProvider, 'uri'>,
): () => void {
  const key = normalizeVirtualUri(uri);
  if (!key) return () => {};
  registry.set(key, { ...provider, uri: key });
  return () => {
    const current = registry.get(key);
    if (current?.title === provider.title) {
      registry.delete(key);
    }
  };
}

export function getVirtualDocument(uri?: string | null): VirtualDocumentProvider | undefined {
  const key = normalizeVirtualUri(uri);
  if (!key) return undefined;
  return registry.get(key);
}

export function isVirtualDocument(uri?: string | null): boolean {
  return Boolean(getVirtualDocument(uri));
}

export function isReadOnlyVirtualDocument(uri?: string | null): boolean {
  const doc = getVirtualDocument(uri);
  return Boolean(doc?.readOnly);
}

export function notifyVirtualDocumentChanged(uri: string, nextText: string): void {
  const key = normalizeVirtualUri(uri);
  const subs = changeSubscribers.get(key);
  if (!subs || subs.size === 0) return;
  for (const cb of Array.from(subs)) {
    try {
      cb(nextText);
    } catch {
      /* ignore subscriber errors */
    }
  }
}

export function subscribeVirtualDocument(
  uri: string,
  callback: (nextText: string) => void,
): () => void {
  const key = normalizeVirtualUri(uri);
  if (!key) return () => {};

  let set = changeSubscribers.get(key);
  if (!set) {
    set = new Set();
    changeSubscribers.set(key, set);
  }
  set.add(callback);

  const doc = getVirtualDocument(key);
  let providerUnsub: (() => void) | VirtualDocumentChangeListener | undefined;
  if (doc?.onDidChange) {
    providerUnsub = doc.onDidChange(callback);
  }

  return () => {
    set?.delete(callback);
    if (set && set.size === 0) {
      changeSubscribers.delete(key);
    }
    if (typeof providerUnsub === 'function') {
      providerUnsub();
    } else if (providerUnsub && typeof providerUnsub.dispose === 'function') {
      providerUnsub.dispose();
    }
  };
}
