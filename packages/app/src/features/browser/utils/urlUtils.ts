// src/features/browser/utils/urlUtils.ts

export interface UrlNormalizeConfig {
  searchEngine?: string;
  customSearchUrl?: string;
  defaultProtocol?: string;
  localhostAsHttp?: boolean;
  allowedSchemes?: string[];
}

const SEARCH_TEMPLATES: Record<string, string> = {
  google: 'https://www.google.com/search?q={q}',
  duckduckgo: 'https://duckduckgo.com/?q={q}',
  bing: 'https://www.bing.com/search?q={q}',
  brave: 'https://search.brave.com/search?q={q}',
};

export const INTERNAL_BROWSER_PAGES = new Set([
  'mono://newtab',
  'mono://history',
  'mono://bookmarks',
  'mono://error',
  'about:blank',
]);

export function isInternalBrowserUrl(url: string): boolean {
  const clean = (url || '').trim().toLowerCase();
  return (
    clean.startsWith('mono://') ||
    clean === 'about:blank' ||
    clean === ''
  );
}

export function isLocalHostOrIp(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '0.0.0.0' || lower === '[::1]') {
    return true;
  }
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (lower.endsWith('.local') || lower.endsWith('.localhost')) return true;
  return false;
}

export function isLocalOrigin(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('mono://') || url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('file://')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return isLocalHostOrIp(parsed.hostname);
  } catch {
    return false;
  }
}

export function getOriginSafe(url: string): string | null {
  if (!url) return null;
  if (url.startsWith('mono://')) return 'mono://internal';
  try {
    const parsed = new URL(url);
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function getServerRootUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}/`;
    }
    return null;
  } catch {
    return null;
  }
}

export function getDisplayHost(url: string): string {
  if (!url || url === 'mono://newtab') return 'New Tab';
  if (url === 'mono://history') return 'History';
  if (url === 'mono://bookmarks') return 'Bookmarks';
  if (url.startsWith('mono://error')) return 'Error';
  if (url === 'about:blank') return 'Blank';
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}

export function buildSearchUrl(query: string, cfg?: UrlNormalizeConfig): string {
  const engine = cfg?.searchEngine || 'google';
  let template = SEARCH_TEMPLATES[engine] || SEARCH_TEMPLATES.google;
  if (engine === 'custom' && cfg?.customSearchUrl && cfg.customSearchUrl.includes('{q}')) {
    template = cfg.customSearchUrl;
  }
  return template.replace('{q}', encodeURIComponent(query));
}

/**
 * Smart address bar normalizer:
 * - Recognizes internal `mono://` and `about:blank` URLs
 * - Auto-prefixes `http://` for localhost, IPs, or explicit `:port` when `localhostAsHttp !== false`
 * - Prefixes `defaultProtocol` (`https://` default) for domain-like hostnames
 * - Falls back to search engine query for plain words / sentences
 */
export function normalizeBrowserInput(rawInput: string, cfg?: UrlNormalizeConfig): string {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return 'mono://newtab';

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('mono://') || lower === 'about:blank') {
    return trimmed;
  }

  // Already has an explicit scheme (http:, https:, file:, data:, blob:, etc.)
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    // Distinguish `localhost:3000` or `127.0.0.1:8080` from URL schemes!
    const rest = schemeMatch[2] || '';
    if (scheme === 'localhost' && /^\d+(\/.*)?$/.test(rest)) {
      const proto = cfg?.localhostAsHttp === false ? 'https' : 'http';
      return `${proto}://${trimmed}`;
    }
    if (['http', 'https', 'file', 'blob', 'data', 'view-source'].includes(scheme)) {
      return trimmed;
    }
    // Check host:port like `myhost:5173`
    if (/^\d+(\/.*)?$/.test(rest) && !trimmed.includes(' ')) {
      const proto = cfg?.localhostAsHttp === false ? (cfg?.defaultProtocol || 'https') : 'http';
      return `${proto}://${trimmed}`;
    }
    const allowed = cfg?.allowedSchemes ?? ['http', 'https', 'file', 'mono', 'about', 'data', 'blob'];
    if (allowed.includes(scheme)) {
      return trimmed;
    }
  }

  // Contains spaces -> definitely a search query
  if (/\s/.test(trimmed)) {
    return buildSearchUrl(trimmed, cfg);
  }

  // Check IPv4 or localhost (with optional port/path)
  const hostCandidate = trimmed.split('/')[0].split('?')[0].split('#')[0];
  const hostOnly = hostCandidate.replace(/:\d+$/, '');
  const hasPort = /:\d+$/.test(hostCandidate);

  if (isLocalHostOrIp(hostOnly) || hasPort) {
    const useHttp = cfg?.localhostAsHttp !== false && (isLocalHostOrIp(hostOnly) || hasPort);
    const proto = useHttp ? 'http' : (cfg?.defaultProtocol === 'http' ? 'http' : 'https');
    return `${proto}://${trimmed}`;
  }

  // Domain-like pattern (e.g. example.com, docs.php.net/manual)
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#].*)?$/.test(trimmed)) {
    const proto = cfg?.defaultProtocol === 'http' ? 'http' : 'https';
    return `${proto}://${trimmed}`;
  }

  // Otherwise treat as search query
  return buildSearchUrl(trimmed, cfg);
}

export function getSecurityBadgeState(url: string): 'internal' | 'local' | 'secure' | 'insecure' {
  if (!url || isInternalBrowserUrl(url)) return 'internal';
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('file://')) return 'local';
  try {
    const parsed = new URL(url);
    if (isLocalHostOrIp(parsed.hostname)) return 'local';
    if (parsed.protocol === 'https:') return 'secure';
    return 'insecure';
  } catch {
    return 'insecure';
  }
}

export function matchesHtmlPreviewExtension(filePath: string, configuredExts?: string[]): boolean {
  if (!filePath) return false;
  const clean = filePath.split('?')[0].split('#')[0].toLowerCase();
  const list = Array.isArray(configuredExts) && configuredExts.length > 0
    ? configuredExts
    : ['.html', '.htm', '.xhtml', '.svg'];
  return list.some((ext) => {
    const normalized = String(ext || '').trim().toLowerCase().replace(/\?$/, '');
    if (!normalized) return false;
    const withDot = normalized.startsWith('.') ? normalized : `.${normalized}`;
    return clean.endsWith(withDot);
  });
}
