/**
 * Pure, DOM-free Markdown block & inline parser for `@mono/editor/preview`.
 * Supports GFM tables, task lists, nested lists/blockquotes, Setext headings,
 * GitHub Alerts/Callouts, footnotes, reference links/images, autolinks,
 * fenced code blocks (incl. Mermaid), display (`$$...$$`) & inline (`$...$`) LaTeX math,
 * highlight (`==text==`), superscript (`^sup^`), subscript (`~sub~`), `<kbd>`, `<details>`,
 * safe inline HTML, emoji shortcodes, and URL protocol filtering.
 */

export type CalloutType = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'kbd'; value: string }
  | { type: 'math'; value: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'emphasis'; children: MarkdownInline[] }
  | { type: 'strike'; children: MarkdownInline[] }
  | { type: 'highlight'; children: MarkdownInline[] }
  | { type: 'superscript'; children: MarkdownInline[] }
  | { type: 'subscript'; children: MarkdownInline[] }
  | { type: 'footnoteRef'; id: string }
  | { type: 'linebreak' }
  | { type: 'link'; label: MarkdownInline[]; href: string }
  | { type: 'image'; alt: string; src: string };

export type TableAlign = 'left' | 'center' | 'right' | null;

export interface MarkdownListItem {
  checked?: boolean;
  depth?: number;
  inlines: MarkdownInline[];
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: MarkdownInline[]; startLine?: number; endLine?: number }
  | { type: 'paragraph'; inlines: MarkdownInline[]; startLine?: number; endLine?: number }
  | { type: 'code'; language: string; code: string; startLine?: number; endLine?: number }
  | { type: 'mathBlock'; expression: string; startLine?: number; endLine?: number }
  | { type: 'blockquote'; blocks: MarkdownBlock[]; startLine?: number; endLine?: number }
  | { type: 'callout'; calloutType: CalloutType; blocks: MarkdownBlock[]; startLine?: number; endLine?: number }
  | { type: 'details'; summary: MarkdownInline[]; open?: boolean; blocks: MarkdownBlock[]; startLine?: number; endLine?: number }
  | {
      type: 'list';
      ordered: boolean;
      items: MarkdownListItem[];
      startLine?: number;
      endLine?: number;
    }
  | {
      type: 'table';
      headers: MarkdownInline[][];
      alignments: TableAlign[];
      rows: MarkdownInline[][][];
      startLine?: number;
      endLine?: number;
    }
  | {
      type: 'footnotes';
      items: Array<{ id: string; inlines: MarkdownInline[] }>;
      startLine?: number;
      endLine?: number;
    }
  | { type: 'hr'; startLine?: number; endLine?: number };

export interface MarkdownFeatureScan {
  readonly hasMath: boolean;
  readonly hasMermaid: boolean;
}

export type MarkdownLinkDefMap = ReadonlyMap<string, string>;

const SAFE_URL_PROTOCOLS = /^(https?:|mailto:|#|\/)/i;

const EMOJI_SHORTCODES: Record<string, string> = {
  smile: '😄', grinning: '😀', joy: '😂', wink: '😉', thinking: '🤔',
  rocket: '🚀', fire: '🔥', sparkles: '✨', star: '⭐', heart: '❤️',
  thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', clap: '👏',
  wave: '👋', '100': '💯', tada: '🎉', party: '🥳', eyes: '👀',
  check: '✅', white_check_mark: '✅', heavy_check_mark: '✔️', x: '❌',
  warning: '⚠️', info: 'ℹ️', bulb: '💡', zap: '⚡', bug: '🐛',
  wrench: '🔧', gear: '⚙️', memo: '📝', book: '📖', lock: '🔒',
  key: '🔑', link: '🔗', bell: '🔔', package: '📦', pushpin: '📌',
  pin: '📍', hourglass: '⏳', clock: '🕒', coffee: '☕', art: '🎨',
  shield: '🛡️', construction: '🚧', calendar: '📅', folder: '📁',
  file: '📄', trash: '🗑️', search: '🔍', mag: '🔍',
};

export function sanitizePreviewUrl(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) return null;
  if (SAFE_URL_PROTOCOLS.test(trimmed)) return trimmed;
  // Disallow javascript:, vbscript:, data:text/html, etc.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return null;
  return trimmed;
}

function normalizeRefKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function collectMarkdownDefinitions(markdown: string): {
  linkDefs: Map<string, string>;
} {
  const linkDefs = new Map<string, string>();
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let inFence: { ch: string; len: number } | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (inFence) {
      const closeRe = inFence.ch === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
      const cm = closeRe.exec(trimmed);
      if (cm && cm[1]!.length >= inFence.len) inFence = null;
      continue;
    }
    const openFence = /^(`{3,}|~{3,})/.exec(trimmed);
    if (openFence) {
      inFence = { ch: openFence[1]![0]!, len: openFence[1]!.length };
      continue;
    }
    const def = /^\[([^\]^]+)\]:\s*(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(trimmed);
    if (def) {
      const safe = sanitizePreviewUrl(def[2]!);
      if (safe) linkDefs.set(normalizeRefKey(def[1]!), safe);
    }
  }
  return { linkDefs };
}

/**
 * Fast, code-fence-aware detector used to decide whether `katex` and/or `mermaid`
 * should be dynamically imported via `import()`.
 */
export function scanMarkdownFeatures(markdown: string): MarkdownFeatureScan {
  let hasMath = false;
  let hasMermaid = false;
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let inFence: { ch: string; len: number; isMermaid: boolean } | null = null;
  let inMathBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (inFence) {
      const closeRe = inFence.ch === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
      const m = closeRe.exec(trimmed);
      if (m && m[1]!.length >= inFence.len) {
        inFence = null;
      }
      continue;
    }

    const openFence = /^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)/.exec(trimmed);
    if (openFence) {
      const lang = (openFence[2] || '').toLowerCase();
      const isMermaid = lang === 'mermaid';
      if (isMermaid) hasMermaid = true;
      inFence = { ch: openFence[1]![0]!, len: openFence[1]!.length, isMermaid };
      if (hasMath && hasMermaid) return { hasMath, hasMermaid };
      continue;
    }

    if (inMathBlock) {
      hasMath = true;
      if (trimmed.endsWith('$$')) inMathBlock = false;
      if (hasMath && hasMermaid) return { hasMath, hasMermaid };
      continue;
    }

    if (trimmed.startsWith('$$')) {
      hasMath = true;
      if (trimmed === '$$' || !trimmed.slice(2).includes('$$')) {
        inMathBlock = true;
      }
      if (hasMath && hasMermaid) return { hasMath, hasMermaid };
      continue;
    }

    if (!hasMath && line.includes('$')) {
      const withoutCode = line.replace(/`[^`]*`/g, '');
      if (/(^|[^\\])\$(?!\s)([^\n$`]+?)(?<!\s)\$/.test(withoutCode) || /\$\$[^$]+\$\$/.test(withoutCode)) {
        hasMath = true;
        if (hasMath && hasMermaid) return { hasMath, hasMermaid };
      }
    }
  }

  return { hasMath, hasMermaid };
}

function splitTableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return null;
  const cells = splitTableCells(trimmed);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return aligns;
}

function findMatchingParenEnd(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseMarkdownInlines(text: string, linkDefs?: MarkdownLinkDefMap): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let i = 0;
  const n = text.length;
  let buf = '';

  const flushBuf = () => {
    if (buf) {
      out.push({ type: 'text', value: buf });
      buf = '';
    }
  };

  while (i < n) {
    // Hard line break with backslash + newline or two trailing spaces + newline
    if (text[i] === '\\' && text[i + 1] === '\n') {
      flushBuf();
      out.push({ type: 'linebreak' });
      i += 2;
      continue;
    }
    // Escaped punctuation
    if (text[i] === '\\' && i + 1 < n) {
      buf += text[i + 1]!;
      i += 2;
      continue;
    }

    // Inline code `...` (also multi-backtick ``...``)
    if (text[i] === '`') {
      let tickCount = 1;
      while (i + tickCount < n && text[i + tickCount] === '`') tickCount++;
      const delim = '`'.repeat(tickCount);
      const end = text.indexOf(delim, i + tickCount);
      if (end > i + tickCount) {
        let codeVal = text.slice(i + tickCount, end);
        if (tickCount > 1 && codeVal.startsWith(' ') && codeVal.endsWith(' ') && codeVal.trim().length > 0) {
          codeVal = codeVal.slice(1, -1);
        }
        flushBuf();
        out.push({ type: 'code', value: codeVal });
        i = end + tickCount;
        continue;
      }
    }

    // Inline math $...$ (non-empty, not space-padded)
    if (text[i] === '$' && text[i + 1] !== '$' && text[i + 1] !== ' ') {
      let end = i + 1;
      while (end < n) {
        if (text[end] === '\\' && end + 1 < n) {
          end += 2;
          continue;
        }
        if (text[end] === '$') break;
        end++;
      }
      if (end < n && end > i + 1 && text[end - 1] !== ' ') {
        flushBuf();
        out.push({ type: 'math', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Autolinks <https://...> or <mailto:...> or <user@domain>
    if (text[i] === '<') {
      const autoUrl = /^<(https?:\/\/[^\s>]+)>/i.exec(text.slice(i));
      if (autoUrl) {
        const safe = sanitizePreviewUrl(autoUrl[1]!);
        if (safe) {
          flushBuf();
          out.push({ type: 'link', label: [{ type: 'text', value: autoUrl[1]! }], href: safe });
          i += autoUrl[0].length;
          continue;
        }
      }
      const autoMail = /^<(?:mailto:)?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>/i.exec(text.slice(i));
      if (autoMail) {
        flushBuf();
        out.push({
          type: 'link',
          label: [{ type: 'text', value: autoMail[1]! }],
          href: `mailto:${autoMail[1]!}`,
        });
        i += autoMail[0].length;
        continue;
      }

      // Safe inline HTML tags
      const brTag = /^<br\s*\/?>/i.exec(text.slice(i));
      if (brTag) {
        flushBuf();
        out.push({ type: 'linebreak' });
        i += brTag[0].length;
        continue;
      }

      const htmlPair = /^<(kbd|mark|sup|sub|code|strong|b|em|i|del|s)>([\s\S]*?)<\/\1>/i.exec(text.slice(i));
      if (htmlPair) {
        const tag = htmlPair[1]!.toLowerCase();
        const inner = htmlPair[2]!;
        flushBuf();
        if (tag === 'kbd') {
          out.push({ type: 'kbd', value: inner });
        } else if (tag === 'code') {
          out.push({ type: 'code', value: inner });
        } else if (tag === 'mark') {
          out.push({ type: 'highlight', children: parseMarkdownInlines(inner, linkDefs) });
        } else if (tag === 'sup') {
          out.push({ type: 'superscript', children: parseMarkdownInlines(inner, linkDefs) });
        } else if (tag === 'sub') {
          out.push({ type: 'subscript', children: parseMarkdownInlines(inner, linkDefs) });
        } else if (tag === 'strong' || tag === 'b') {
          out.push({ type: 'strong', children: parseMarkdownInlines(inner, linkDefs) });
        } else if (tag === 'em' || tag === 'i') {
          out.push({ type: 'emphasis', children: parseMarkdownInlines(inner, linkDefs) });
        } else {
          out.push({ type: 'strike', children: parseMarkdownInlines(inner, linkDefs) });
        }
        i += htmlPair[0].length;
        continue;
      }

      const htmlLink = /^<a\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(text.slice(i));
      if (htmlLink) {
        const safe = sanitizePreviewUrl(htmlLink[1]!);
        if (safe) {
          flushBuf();
          out.push({
            type: 'link',
            label: parseMarkdownInlines(htmlLink[2]!, linkDefs),
            href: safe,
          });
          i += htmlLink[0].length;
          continue;
        }
      }

      const htmlImg = /^<img\s+([^>]*?)\s*\/?>/i.exec(text.slice(i));
      if (htmlImg) {
        const attrs = htmlImg[1]!;
        const srcM = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
        const altM = /\balt\s*=\s*["']([^"']*)["']/i.exec(attrs);
        const safe = srcM ? sanitizePreviewUrl(srcM[1]!) : null;
        if (safe) {
          flushBuf();
          out.push({ type: 'image', alt: altM?.[1] ?? '', src: safe });
          i += htmlImg[0].length;
          continue;
        }
      }
    }

    // Bare URL autolink (when preceded by start/whitespace/open-paren)
    if (
      (text.startsWith('https://', i) || text.startsWith('http://', i)) &&
      (i === 0 || /[\s(]/.test(text[i - 1]!))
    ) {
      const m = /^https?:\/\/[^\s<>"')\]]+(?:\([^\s<>]*\))?[^\s<>"'.,;:!?)\]]*/i.exec(text.slice(i));
      if (m) {
        const safe = sanitizePreviewUrl(m[0]);
        if (safe) {
          flushBuf();
          out.push({ type: 'link', label: [{ type: 'text', value: m[0] }], href: safe });
          i += m[0].length;
          continue;
        }
      }
    }

    // Image ![alt](src) or ![alt][ref]
    if (text[i] === '!' && text[i + 1] === '[') {
      const closeB = text.indexOf(']', i + 2);
      if (closeB >= i + 2) {
        if (text[closeB + 1] === '(') {
          const closeP = findMatchingParenEnd(text, closeB + 1);
          if (closeP > closeB + 2) {
            const rawUrlPart = text.slice(closeB + 2, closeP).trim();
            const rawUrl = rawUrlPart.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '');
            const safe = sanitizePreviewUrl(rawUrl);
            if (safe) {
              flushBuf();
              out.push({ type: 'image', alt: text.slice(i + 2, closeB), src: safe });
              i = closeP + 1;
              continue;
            }
          }
        } else if (text[closeB + 1] === '[' && linkDefs) {
          const closeRef = text.indexOf(']', closeB + 2);
          if (closeRef > closeB + 1) {
            const altText = text.slice(i + 2, closeB);
            const refKey = normalizeRefKey(text.slice(closeB + 2, closeRef) || altText);
            const href = linkDefs.get(refKey);
            if (href) {
              flushBuf();
              out.push({ type: 'image', alt: altText, src: href });
              i = closeRef + 1;
              continue;
            }
          }
        }
      }
    }

    // Footnote ref [^id] (but not [^id]: which is definition)
    if (text[i] === '[' && text[i + 1] === '^') {
      const fnM = /^\[\^([a-zA-Z0-9_-]+)\](?!:)/.exec(text.slice(i));
      if (fnM) {
        flushBuf();
        out.push({ type: 'footnoteRef', id: fnM[1]! });
        i += fnM[0].length;
        continue;
      }
    }

    // Link [label](href) or reference link [label][ref] / [label][] / [label]
    if (text[i] === '[') {
      const closeB = text.indexOf(']', i + 1);
      if (closeB > i + 1) {
        if (text[closeB + 1] === '(') {
          const closeP = findMatchingParenEnd(text, closeB + 1);
          if (closeP > closeB + 2) {
            const rawUrlPart = text.slice(closeB + 2, closeP).trim();
            const rawUrl = rawUrlPart.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '');
            const safe = sanitizePreviewUrl(rawUrl);
            if (safe) {
              flushBuf();
              out.push({
                type: 'link',
                label: parseMarkdownInlines(text.slice(i + 1, closeB), linkDefs),
                href: safe,
              });
              i = closeP + 1;
              continue;
            }
          }
        } else if (text[closeB + 1] === '[' && linkDefs) {
          const closeRef = text.indexOf(']', closeB + 2);
          if (closeRef > closeB + 1) {
            const labelRaw = text.slice(i + 1, closeB);
            const refKey = normalizeRefKey(text.slice(closeB + 2, closeRef) || labelRaw);
            const href = linkDefs.get(refKey);
            if (href) {
              flushBuf();
              out.push({
                type: 'link',
                label: parseMarkdownInlines(labelRaw, linkDefs),
                href,
              });
              i = closeRef + 1;
              continue;
            }
          }
        } else if (linkDefs) {
          const labelRaw = text.slice(i + 1, closeB);
          const href = linkDefs.get(normalizeRefKey(labelRaw));
          if (href) {
            flushBuf();
            out.push({
              type: 'link',
              label: parseMarkdownInlines(labelRaw, linkDefs),
              href,
            });
            i = closeB + 1;
            continue;
          }
        }
      }
    }

    // Highlight ==...==
    if (text[i] === '=' && text[i + 1] === '=') {
      const end = text.indexOf('==', i + 2);
      if (end > i + 2 && text[i + 2] !== ' ' && text[end - 1] !== ' ') {
        flushBuf();
        out.push({ type: 'highlight', children: parseMarkdownInlines(text.slice(i + 2, end), linkDefs) });
        i = end + 2;
        continue;
      }
    }

    // Strong **...** or __...__
    if ((text[i] === '*' && text[i + 1] === '*') || (text[i] === '_' && text[i + 1] === '_')) {
      const delim = text.slice(i, i + 2);
      const end = text.indexOf(delim, i + 2);
      if (end > i + 2) {
        flushBuf();
        out.push({ type: 'strong', children: parseMarkdownInlines(text.slice(i + 2, end), linkDefs) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (text[i] === '~' && text[i + 1] === '~') {
      const end = text.indexOf('~~', i + 2);
      if (end > i + 2) {
        flushBuf();
        out.push({ type: 'strike', children: parseMarkdownInlines(text.slice(i + 2, end), linkDefs) });
        i = end + 2;
        continue;
      }
    }

    // Subscript ~...~ (single tilde, no whitespace inside)
    if (text[i] === '~' && text[i + 1] !== '~' && text[i + 1] !== ' ') {
      const end = text.indexOf('~', i + 1);
      if (end > i + 1 && text[end - 1] !== ' ' && !/\s/.test(text.slice(i + 1, end))) {
        flushBuf();
        out.push({ type: 'subscript', children: parseMarkdownInlines(text.slice(i + 1, end), linkDefs) });
        i = end + 1;
        continue;
      }
    }

    // Superscript ^...^ (no whitespace inside)
    if (text[i] === '^' && text[i + 1] !== '^' && text[i + 1] !== ' ') {
      const end = text.indexOf('^', i + 1);
      if (end > i + 1 && text[end - 1] !== ' ' && !/\s/.test(text.slice(i + 1, end))) {
        flushBuf();
        out.push({ type: 'superscript', children: parseMarkdownInlines(text.slice(i + 1, end), linkDefs) });
        i = end + 1;
        continue;
      }
    }

    // Emphasis *...* or _..._
    if ((text[i] === '*' || text[i] === '_') && text[i + 1] !== ' ') {
      const ch = text[i]!;
      const end = text.indexOf(ch, i + 1);
      if (end > i + 1 && text[end - 1] !== ' ') {
        flushBuf();
        out.push({ type: 'emphasis', children: parseMarkdownInlines(text.slice(i + 1, end), linkDefs) });
        i = end + 1;
        continue;
      }
    }

    // Emoji shortcode :name:
    if (text[i] === ':') {
      const em = /^:([a-zA-Z0-9_+-]+):/.exec(text.slice(i));
      if (em) {
        const glyph = EMOJI_SHORTCODES[em[1]!.toLowerCase()];
        if (glyph) {
          flushBuf();
          out.push({ type: 'text', value: glyph });
          i += em[0].length;
          continue;
        }
      }
    }

    buf += text[i]!;
    i++;
  }

  flushBuf();
  return out;
}

const CALLOUT_HEADER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;
const LINK_DEF_RE = /^\[([^\]^]+)\]:\s*(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/;
const FOOTNOTE_DEF_RE = /^\[\^([a-zA-Z0-9_-]+)\]:\s*(.*)$/;

function parseBlocksWithDefs(markdown: string, linkDefs: MarkdownLinkDefMap, collectFootnotes = true): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  const footnotes: Array<{ id: string; inlines: MarkdownInline[]; startLine: number; endLine: number }> = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Reference link definitions `[id]: url` -> omitted from visible block flow
    if (LINK_DEF_RE.test(trimmed)) {
      i++;
      continue;
    }

    // Footnote definition `[^id]: ...`
    if (collectFootnotes) {
      const fnDef = FOOTNOTE_DEF_RE.exec(trimmed);
      if (fnDef) {
        const startLine = i + 1;
        const parts = [fnDef[2]!];
        i++;
        while (i < lines.length && (/^(?: {2,}|\t)/.test(lines[i]!) || lines[i]!.trim() === '')) {
          if (lines[i]!.trim() === '') {
            if (i + 1 < lines.length && /^(?: {2,}|\t)/.test(lines[i + 1]!)) {
              i++;
              continue;
            }
            break;
          }
          parts.push(lines[i]!.trim());
          i++;
        }
        footnotes.push({
          id: fnDef[1]!,
          inlines: parseMarkdownInlines(parts.join(' ').trim(), linkDefs),
          startLine,
          endLine: i,
        });
        continue;
      }
    }

    // Fenced code block ```lang or ~~~lang
    const fenceOpen = /^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)/.exec(trimmed);
    if (fenceOpen) {
      const startLine = i + 1;
      const ch = fenceOpen[1]![0]!;
      const len = fenceOpen[1]!.length;
      const language = (fenceOpen[2] || '').toLowerCase();
      const closeRe = ch === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const cm = closeRe.exec(lines[i]!.trim());
        if (cm && cm[1]!.length >= len) {
          i++;
          break;
        }
        codeLines.push(lines[i]!);
        i++;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n'), startLine, endLine: i });
      continue;
    }

    // Display math block $$...$$
    if (trimmed.startsWith('$$')) {
      const startLine = i + 1;
      const after = trimmed.slice(2);
      const sameLineEnd = after.indexOf('$$');
      if (sameLineEnd >= 0) {
        blocks.push({ type: 'mathBlock', expression: after.slice(0, sameLineEnd).trim(), startLine, endLine: startLine });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      if (after.trim()) mathLines.push(after);
      i++;
      while (i < lines.length) {
        const ml = lines[i]!;
        const idx = ml.indexOf('$$');
        if (idx >= 0) {
          if (ml.slice(0, idx).trim()) mathLines.push(ml.slice(0, idx));
          i++;
          break;
        }
        mathLines.push(ml);
        i++;
      }
      blocks.push({ type: 'mathBlock', expression: mathLines.join('\n').trim(), startLine, endLine: i });
      continue;
    }

    // <details><summary>...</summary>...</details>
    const detailsOpen = /^<details(\s+open)?>\s*$/i.exec(trimmed);
    if (detailsOpen) {
      const startLine = i + 1;
      let summary: MarkdownInline[] = [{ type: 'text', value: 'Details' }];
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length) {
        const curT = lines[i]!.trim();
        if (/^<\/details>\s*$/i.test(curT)) {
          i++;
          break;
        }
        const sumM = /^<summary>([\s\S]*?)<\/summary>$/i.exec(curT);
        if (sumM) {
          summary = parseMarkdownInlines(sumM[1]!.trim(), linkDefs);
          i++;
          continue;
        }
        bodyLines.push(lines[i]!);
        i++;
      }
      blocks.push({
        type: 'details',
        summary,
        open: Boolean(detailsOpen[1]),
        blocks: parseBlocksWithDefs(bodyLines.join('\n'), linkDefs, false),
        startLine,
        endLine: i,
      });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr', startLine: i + 1, endLine: i + 1 });
      i++;
      continue;
    }

    // Heading #..######
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(6, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, inlines: parseMarkdownInlines(heading[2]!.trim(), linkDefs), startLine: i + 1, endLine: i + 1 });
      i++;
      continue;
    }

    // Blockquote & GitHub Alerts/Callouts (`> [!NOTE]` etc.)
    if (trimmed.startsWith('>')) {
      const startLine = i + 1;
      const qLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        qLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i++;
      }
      const firstLine = (qLines[0] ?? '').trim();
      const calloutM = CALLOUT_HEADER_RE.exec(firstLine);
      if (calloutM) {
        const calloutType = calloutM[1]!.toLowerCase() as CalloutType;
        const innerLines = calloutM[2]?.trim() ? [calloutM[2].trim(), ...qLines.slice(1)] : qLines.slice(1);
        blocks.push({
          type: 'callout',
          calloutType,
          blocks: parseBlocksWithDefs(innerLines.join('\n'), linkDefs, false),
          startLine,
          endLine: i,
        });
      } else {
        blocks.push({
          type: 'blockquote',
          blocks: parseBlocksWithDefs(qLines.join('\n'), linkDefs, false),
          startLine,
          endLine: i,
        });
      }
      continue;
    }

    // GFM Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      parseTableSeparator(lines[i + 1]!) !== null
    ) {
      const startLine = i + 1;
      const alignments = parseTableSeparator(lines[i + 1]!)!;
      const headers = splitTableCells(line).map((c) => parseMarkdownInlines(c, linkDefs));
      i += 2;
      const rows: MarkdownInline[][][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        rows.push(splitTableCells(lines[i]!).map((c) => parseMarkdownInlines(c, linkDefs)));
        i++;
      }
      blocks.push({ type: 'table', headers, alignments, rows, startLine, endLine: i });
      continue;
    }

    // Lists (unordered / task / ordered, preserving nesting depth)
    const ulMatch = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const olMatch = /^(\s*)\d+\.\s+(.*)$/.exec(line);
    if (ulMatch || olMatch) {
      const startLine = i + 1;
      const ordered = Boolean(olMatch);
      const baseIndent = (ulMatch?.[1] ?? olMatch?.[1] ?? '').length;
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const curRaw = lines[i]!;
        const mUl = /^(\s*)[-*+]\s+(.*)$/.exec(curRaw);
        const mOl = /^(\s*)\d+\.\s+(.*)$/.exec(curRaw);
        const m = mUl ?? mOl;
        if (!m) break;
        const indentSpaces = m[1]!.replace(/\t/g, '  ').length;
        const depth = Math.max(0, Math.floor((indentSpaces - baseIndent) / 2));
        let body = m[2]!;
        let checked: boolean | undefined;
        if (mUl) {
          const task = /^\[([ xX])\]\s+(.*)$/.exec(body);
          if (task) {
            checked = task[1]!.toLowerCase() === 'x';
            body = task[2]!;
          }
        }
        items.push({ checked, depth, inlines: parseMarkdownInlines(body, linkDefs) });
        i++;
      }
      blocks.push({ type: 'list', ordered, items, startLine, endLine: i });
      continue;
    }

    // Setext heading: single text line followed by === or ---
    if (i + 1 < lines.length && (/^=+\s*$/.test(lines[i + 1]!.trim()) || /^-+\s*$/.test(lines[i + 1]!.trim()))) {
      const nextTrim = lines[i + 1]!.trim();
      const level: 1 | 2 = nextTrim.startsWith('=') ? 1 : 2;
      blocks.push({
        type: 'heading',
        level,
        inlines: parseMarkdownInlines(trimmed, linkDefs),
        startLine: i + 1,
        endLine: i + 2,
      });
      i += 2;
      continue;
    }

    // Paragraph: gather until blank line or block starter
    const startLine = i + 1;
    const pLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      const ct = cur.trim();
      if (
        !ct ||
        /^(`{3,}|~{3,})/.test(ct) ||
        ct.startsWith('$$') ||
        /^#{1,6}\s+/.test(ct) ||
        ct.startsWith('>') ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(ct) ||
        /^[-*+]\s+/.test(ct) ||
        /^\d+\.\s+/.test(ct) ||
        /^<details(\s+open)?>\s*$/i.test(ct) ||
        LINK_DEF_RE.test(ct) ||
        FOOTNOTE_DEF_RE.test(ct)
      ) {
        break;
      }
      if (cur.includes('|') && i + 1 < lines.length && parseTableSeparator(lines[i + 1]!) !== null) {
        break;
      }
      pLines.push(cur);
      i++;
    }
    if (pLines.length > 0) {
      // Preserve explicit trailing double-space or backslash hard breaks inside paragraphs
      const joined = pLines
        .map((pl, idx) => {
          if (idx === pLines.length - 1) return pl.trim();
          if (/  $/.test(pl) || /\\$/.test(pl.trimEnd())) return `${pl.trimEnd().replace(/\\$/, '')}\\\n`;
          return `${pl.trim()} `;
        })
        .join('')
        .trim();
      blocks.push({ type: 'paragraph', inlines: parseMarkdownInlines(joined, linkDefs), startLine, endLine: i });
    } else {
      i++;
    }
  }

  if (footnotes.length > 0) {
    blocks.push({
      type: 'footnotes',
      items: footnotes.map(({ id, inlines }) => ({ id, inlines })),
      startLine: footnotes[0]!.startLine,
      endLine: footnotes[footnotes.length - 1]!.endLine,
    });
  }

  return blocks;
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const { linkDefs } = collectMarkdownDefinitions(markdown);
  return parseBlocksWithDefs(markdown, linkDefs, true);
}

export type LiveMarkdownLineKind =
  | 'empty'
  | 'heading'
  | 'hr'
  | 'blockquote'
  | 'callout-header'
  | 'task'
  | 'ul'
  | 'ol'
  | 'footnote'
  | 'link-def'
  | 'details-open'
  | 'details-summary'
  | 'details-close'
  | 'setext-underline'
  | 'fence-open'
  | 'fence-close'
  | 'code-line'
  | 'paragraph';

export type LiveMarkdownItem =
  | {
      kind: 'line';
      lineNumber: number;
      lineKind: LiveMarkdownLineKind;
      raw: string;
      headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
      quoteDepth?: number;
      calloutType?: CalloutType;
      calloutLabel?: string;
      footnoteId?: string;
      checked?: boolean;
      listIndent?: string;
      listMarker?: string;
      fenceLang?: string;
      inlines: MarkdownInline[];
    }
  | {
      kind: 'block';
      startLine: number;
      endLine: number;
      raw: string;
      block: Extract<MarkdownBlock, { type: 'table' | 'mathBlock' | 'code' }>;
    };

/**
 * Parses Markdown into line-level live items while keeping multi-line rendered structures
 * (`table`, `mathBlock`, and `mermaid` diagrams) as block items with exact source ranges.
 */
export function parseMarkdownLiveLines(markdown: string): LiveMarkdownItem[] {
  const { linkDefs } = collectMarkdownDefinitions(markdown);
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const out: LiveMarkdownItem[] = [];
  let i = 0;
  let inFence: { ch: string; len: number; lang: string } | null = null;
  let activeCalloutType: CalloutType | null = null;

  while (i < lines.length) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    const lineNumber = i + 1;

    if (inFence) {
      activeCalloutType = null;
      const closeRe = inFence.ch === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
      const cm = closeRe.exec(trimmed);
      if (cm && cm[1]!.length >= inFence.len) {
        out.push({
          kind: 'line',
          lineNumber,
          lineKind: 'fence-close',
          raw,
          fenceLang: inFence.lang,
          inlines: [],
        });
        inFence = null;
        i++;
        continue;
      }
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'code-line',
        raw,
        fenceLang: inFence.lang,
        inlines: [],
      });
      i++;
      continue;
    }

    const fenceOpen = /^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)/.exec(trimmed);
    if (fenceOpen) {
      activeCalloutType = null;
      const ch = fenceOpen[1]![0]!;
      const len = fenceOpen[1]!.length;
      const lang = (fenceOpen[2] || '').toLowerCase();
      if (lang === 'mermaid') {
        const closeRe = ch === '`' ? /^(`{3,})\s*$/ : /^(~{3,})\s*$/;
        const codeLines: string[] = [];
        let j = i + 1;
        while (j < lines.length) {
          const cm = closeRe.exec(lines[j]!.trim());
          if (cm && cm[1]!.length >= len) {
            j++;
            break;
          }
          codeLines.push(lines[j]!);
          j++;
        }
        out.push({
          kind: 'block',
          startLine: lineNumber,
          endLine: j,
          raw: lines.slice(i, j).join('\n'),
          block: { type: 'code', language: 'mermaid', code: codeLines.join('\n'), startLine: lineNumber, endLine: j },
        });
        i = j;
        continue;
      }
      inFence = { ch, len, lang };
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'fence-open',
        raw,
        fenceLang: lang,
        inlines: [],
      });
      i++;
      continue;
    }

    if (trimmed.startsWith('$$')) {
      activeCalloutType = null;
      const after = trimmed.slice(2);
      const sameLineEnd = after.indexOf('$$');
      if (sameLineEnd >= 0) {
        out.push({
          kind: 'block',
          startLine: lineNumber,
          endLine: lineNumber,
          raw,
          block: { type: 'mathBlock', expression: after.slice(0, sameLineEnd).trim(), startLine: lineNumber, endLine: lineNumber },
        });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      if (after.trim()) mathLines.push(after);
      let j = i + 1;
      while (j < lines.length) {
        const ml = lines[j]!;
        const idx = ml.indexOf('$$');
        if (idx >= 0) {
          if (ml.slice(0, idx).trim()) mathLines.push(ml.slice(0, idx));
          j++;
          break;
        }
        mathLines.push(ml);
        j++;
      }
      out.push({
        kind: 'block',
        startLine: lineNumber,
        endLine: j,
        raw: lines.slice(i, j).join('\n'),
        block: { type: 'mathBlock', expression: mathLines.join('\n').trim(), startLine: lineNumber, endLine: j },
      });
      i = j;
      continue;
    }

    if (
      raw.includes('|') &&
      i + 1 < lines.length &&
      parseTableSeparator(lines[i + 1]!) !== null
    ) {
      activeCalloutType = null;
      const alignments = parseTableSeparator(lines[i + 1]!)!;
      const headers = splitTableCells(raw).map((c) => parseMarkdownInlines(c, linkDefs));
      let j = i + 2;
      const rows: MarkdownInline[][][] = [];
      while (j < lines.length && lines[j]!.trim() && lines[j]!.includes('|')) {
        rows.push(splitTableCells(lines[j]!).map((c) => parseMarkdownInlines(c, linkDefs)));
        j++;
      }
      out.push({
        kind: 'block',
        startLine: lineNumber,
        endLine: j,
        raw: lines.slice(i, j).join('\n'),
        block: { type: 'table', headers, alignments, rows, startLine: lineNumber, endLine: j },
      });
      i = j;
      continue;
    }

    if (!trimmed) {
      activeCalloutType = null;
      out.push({ kind: 'line', lineNumber, lineKind: 'empty', raw, inlines: [] });
      i++;
      continue;
    }

    // Setext heading underline (when previous item was a paragraph)
    if (
      out.length > 0 &&
      out[out.length - 1]!.kind === 'line' &&
      (out[out.length - 1] as Extract<LiveMarkdownItem, { kind: 'line' }>).lineKind === 'paragraph' &&
      (/^=+\s*$/.test(trimmed) || /^-+\s*$/.test(trimmed))
    ) {
      activeCalloutType = null;
      const prev = out[out.length - 1] as Extract<LiveMarkdownItem, { kind: 'line' }>;
      prev.lineKind = 'heading';
      prev.headingLevel = trimmed.startsWith('=') ? 1 : 2;
      out.push({ kind: 'line', lineNumber, lineKind: 'setext-underline', raw, inlines: [] });
      i++;
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      activeCalloutType = null;
      out.push({ kind: 'line', lineNumber, lineKind: 'hr', raw, inlines: [] });
      i++;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      activeCalloutType = null;
      const level = Math.min(6, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'heading',
        raw,
        headingLevel: level,
        inlines: parseMarkdownInlines(heading[2]!.trim(), linkDefs),
      });
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      let depth = 0;
      let rest = trimmed;
      while (rest.startsWith('>')) {
        depth++;
        rest = rest.slice(1).trimStart();
      }
      if (depth === 1) {
        const cm = CALLOUT_HEADER_RE.exec(rest);
        if (cm) {
          activeCalloutType = cm[1]!.toLowerCase() as CalloutType;
          out.push({
            kind: 'line',
            lineNumber,
            lineKind: 'callout-header',
            raw,
            quoteDepth: depth,
            calloutType: activeCalloutType,
            calloutLabel: cm[1]!.toUpperCase(),
            inlines: cm[2]?.trim() ? parseMarkdownInlines(cm[2].trim(), linkDefs) : [],
          });
          i++;
          continue;
        }
      }
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'blockquote',
        raw,
        quoteDepth: depth,
        calloutType: activeCalloutType ?? undefined,
        inlines: parseMarkdownInlines(rest, linkDefs),
      });
      i++;
      continue;
    }

    activeCalloutType = null;

    if (/^<details(?:\s+open)?\s*>$/i.test(trimmed)) {
      out.push({ kind: 'line', lineNumber, lineKind: 'details-open', raw, inlines: [] });
      i++;
      continue;
    }
    const sumM = /^<summary>([\s\S]*?)<\/summary>$/i.exec(trimmed);
    if (sumM) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'details-summary',
        raw,
        inlines: parseMarkdownInlines(sumM[1]!.trim(), linkDefs),
      });
      i++;
      continue;
    }
    if (/^<\/details>\s*$/i.test(trimmed)) {
      out.push({ kind: 'line', lineNumber, lineKind: 'details-close', raw, inlines: [] });
      i++;
      continue;
    }

    const fnDef = FOOTNOTE_DEF_RE.exec(trimmed);
    if (fnDef) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'footnote',
        raw,
        footnoteId: fnDef[1]!,
        inlines: parseMarkdownInlines(fnDef[2]!, linkDefs),
      });
      i++;
      continue;
    }

    if (LINK_DEF_RE.test(trimmed)) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'link-def',
        raw,
        inlines: [{ type: 'text', value: trimmed }],
      });
      i++;
      continue;
    }

    const task = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(raw);
    if (task) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'task',
        raw,
        listIndent: task[1] || '',
        checked: task[2]!.toLowerCase() === 'x',
        inlines: parseMarkdownInlines(task[3]!, linkDefs),
      });
      i++;
      continue;
    }

    const ul = /^(\s*)([-*+])\s+(.*)$/.exec(raw);
    if (ul) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'ul',
        raw,
        listIndent: ul[1] || '',
        listMarker: ul[2]!,
        inlines: parseMarkdownInlines(ul[3]!, linkDefs),
      });
      i++;
      continue;
    }

    const ol = /^(\s*)(\d+\.)\s+(.*)$/.exec(raw);
    if (ol) {
      out.push({
        kind: 'line',
        lineNumber,
        lineKind: 'ol',
        raw,
        listIndent: ol[1] || '',
        listMarker: ol[2]!,
        inlines: parseMarkdownInlines(ol[3]!, linkDefs),
      });
      i++;
      continue;
    }

    out.push({
      kind: 'line',
      lineNumber,
      lineKind: 'paragraph',
      raw,
      inlines: parseMarkdownInlines(raw, linkDefs),
    });
    i++;
  }

  return out;
}

/**
 * Returns the replacement string (`[ ]` <-> `[x]`) and column range for toggling a Markdown task checkbox on a single line,
 * or `null` if the line is not a task item.
 */
export function getMarkdownTaskToggleEdit(
  lineText: string,
): { startColumn: number; endColumn: number; nextText: string } | null {
  const m = /^(\s*[-*+]\s+\[)([ xX])(\])/.exec(lineText);
  if (!m) return null;
  const bracketCol = m[1]!.length + 1;
  const nextChar = m[2]!.toLowerCase() === 'x' ? ' ' : 'x';
  return {
    startColumn: bracketCol,
    endColumn: bracketCol + 1,
    nextText: nextChar,
  };
}

/**
 * Computes auto-continuation prefix for Enter inside Markdown lists (`- `, `1. `, `- [ ] `, `> `).
 */
export function getMarkdownEnterContinuation(lineText: string): { prefix: string; exitEmptyList: boolean } | null {
  const task = /^(\s*[-*+]\s+)\[[ xX]\]\s+(.*)$/.exec(lineText);
  if (task) {
    return {
      prefix: `${task[1]}[ ] `,
      exitEmptyList: task[2]!.length === 0,
    };
  }
  const ul = /^(\s*[-*+]\s+)(.*)$/.exec(lineText);
  if (ul) {
    return {
      prefix: ul[1]!,
      exitEmptyList: ul[2]!.length === 0,
    };
  }
  const ol = /^(\s*)(\d+)\.\s+(.*)$/.exec(lineText);
  if (ol) {
    return {
      prefix: `${ol[1]}${Number(ol[2]) + 1}. `,
      exitEmptyList: ol[3]!.length === 0,
    };
  }
  const bq = /^(\s*(?:>\s?)+)(.*)$/.exec(lineText);
  if (bq && !CALLOUT_HEADER_RE.test(bq[2]!)) {
    return {
      prefix: bq[1]!.endsWith(' ') ? bq[1]! : `${bq[1]} `,
      exitEmptyList: bq[2]!.trim().length === 0,
    };
  }
  return null;
}
