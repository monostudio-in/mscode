// src/core/extensionAPI/registry/uriHandlerRegistry.ts
// Generic URI handler registry & deep-link parser for external and built-in extensions.
// Routes `mscode://auth/ext/<extensionId>/...` and `mscode://ext/<extensionId>/...`
// with cold-start queueing and duplicate delivery deduplication.

export interface ExtensionUri {
  scheme: string;
  authority: string;
  path: string;
  query: string;
  fragment: string;
  raw: string;
}

export interface UriHandler {
  handleUri: (uri: ExtensionUri) => void | Promise<void>;
}

export interface ParsedExtensionDeepLink {
  extensionId: string;
  uri: ExtensionUri;
}

const PENDING_TTL_MS = 10 * 60 * 1000;
const MAX_RECENT_URLS = 100;

export function parseExtensionDeepLink(rawUrl: string): ParsedExtensionDeepLink | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'mscode') return null;

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);

  let extensionId = '';
  let subSegments: string[] = [];

  // Format 1 (preferred with existing AndroidManifest host="auth"): mscode://auth/ext/<extId>/...
  if (host === 'auth' && segments[0] === 'ext' && segments.length >= 2) {
    extensionId = decodeURIComponent(segments[1]!);
    subSegments = segments.slice(2);
  }
  // Format 2 (future direct host): mscode://ext/<extId>/...
  else if (host === 'ext' && segments.length >= 1) {
    extensionId = decodeURIComponent(segments[0]!);
    subSegments = segments.slice(1);
  } else {
    return null;
  }

  if (!extensionId || !/^[a-zA-Z0-9._-]+$/.test(extensionId)) {
    return null;
  }

  const uri: ExtensionUri = {
    scheme,
    authority: extensionId,
    path: `/${subSegments.join('/')}`,
    query: parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search,
    fragment: parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash,
    raw: rawUrl,
  };

  return { extensionId, uri };
}

interface PendingEntry {
  uri: ExtensionUri;
  ts: number;
}

const handlers = new Map<string, Set<UriHandler>>();
const pendingByExt = new Map<string, PendingEntry[]>();
const recentUrls = new Set<string>();
const browserFinishedListeners = new Set<() => void>();

function markSeen(rawUrl: string): boolean {
  if (recentUrls.has(rawUrl)) return false;
  recentUrls.add(rawUrl);
  if (recentUrls.size > MAX_RECENT_URLS) {
    const oldest = recentUrls.values().next().value;
    if (oldest) recentUrls.delete(oldest);
  }
  return true;
}

function flushPending(extId: string): void {
  const extHandlers = handlers.get(extId);
  if (!extHandlers || extHandlers.size === 0) return;
  const entries = pendingByExt.get(extId);
  if (!entries || entries.length === 0) return;

  pendingByExt.delete(extId);
  const now = Date.now();
  for (const entry of entries) {
    if (now - entry.ts > PENDING_TTL_MS) continue;
    for (const h of extHandlers) {
      try {
        void Promise.resolve(h.handleUri(entry.uri)).catch((err) => {
          console.error(`[UriHandler] Handler error for ${extId}:`, err);
        });
      } catch (err) {
        console.error(`[UriHandler] Sync handler error for ${extId}:`, err);
      }
    }
  }
}

export const uriHandlerRegistry = {
  register(extId: string, handler: UriHandler): { dispose: () => void } {
    if (!handlers.has(extId)) handlers.set(extId, new Set());
    const set = handlers.get(extId)!;
    set.add(handler);
    // Deliver any cold-start URIs queued before the extension activated
    flushPending(extId);
    return {
      dispose: () => {
        const cur = handlers.get(extId);
        if (!cur) return;
        cur.delete(handler);
        if (cur.size === 0) handlers.delete(extId);
      },
    };
  },

  dispatch(
    rawUrl: string,
    wakeUp?: (activationEvent: string) => Promise<void> | void,
  ): { handled: boolean; extensionId?: string; duplicate?: boolean; queued?: boolean } {
    const parsed = parseExtensionDeepLink(rawUrl);
    if (!parsed) return { handled: false };

    if (!markSeen(rawUrl)) {
      return { handled: true, extensionId: parsed.extensionId, duplicate: true };
    }

    const { extensionId, uri } = parsed;
    const extHandlers = handlers.get(extensionId);
    if (extHandlers && extHandlers.size > 0) {
      for (const h of extHandlers) {
        try {
          void Promise.resolve(h.handleUri(uri)).catch((err) => {
            console.error(`[UriHandler] Handler error for ${extensionId}:`, err);
          });
        } catch (err) {
          console.error(`[UriHandler] Sync handler error for ${extensionId}:`, err);
        }
      }
      return { handled: true, extensionId, queued: false };
    }

    const list = pendingByExt.get(extensionId) ?? [];
    list.push({ uri, ts: Date.now() });
    pendingByExt.set(extensionId, list.slice(-10));

    if (wakeUp) {
      void Promise.resolve(wakeUp(`onUri:${extensionId}`)).catch(() => {});
      void Promise.resolve(wakeUp('onUri')).catch(() => {});
    }

    return { handled: true, extensionId, queued: true };
  },

  onBrowserFinished(listener: () => void): { dispose: () => void } {
    browserFinishedListeners.add(listener);
    return {
      dispose: () => {
        browserFinishedListeners.delete(listener);
      },
    };
  },

  emitBrowserFinished(): void {
    browserFinishedListeners.forEach((cb) => {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    });
  },

  _resetForTests(): void {
    handlers.clear();
    pendingByExt.clear();
    recentUrls.clear();
    browserFinishedListeners.clear();
  },
};
