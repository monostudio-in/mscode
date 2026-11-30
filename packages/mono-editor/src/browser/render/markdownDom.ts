import { languages as tokenLanguages } from '../../common/languages/tokenization/TokensProvider';
import { DEFAULT_TOKEN_COLORS, type MonoTokenTheme } from '../../common/languages/tokenization/tokenTypes';
import { monoThemeService } from '../../platform/theme/ThemeService';
import type { ResolvedWidgetTheme } from '../../platform/theme/widgetTheme';

const SAFE_URL_RE = /^https?:\/\//i;

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  cc: 'cpp',
  c: 'cpp',
  htm: 'html',
};

/**
 * Safely renders syntax-highlighted code lines into `target` using Mono's active
 * tokenizer and theme colors (zero `innerHTML`).
 */
export function renderHighlightedCodeToDom(
  target: HTMLElement,
  codeText: string,
  languageHint?: string,
  fallbackForeground?: string,
  tokenColorsOverride?: MonoTokenTheme,
): void {
  const normLang = languageHint ? (LANG_ALIASES[languageHint.toLowerCase()] ?? languageHint.toLowerCase()) : '';
  const provider = normLang ? tokenLanguages.getTokensProvider(normLang) : undefined;
  let tokenColors: Record<string, string | undefined> = { ...DEFAULT_TOKEN_COLORS };
  try {
    tokenColors = { ...tokenColors, ...(monoThemeService.resolve().tokenColors ?? {}) };
  } catch {
    /* fallback to default token colors */
  }
  if (tokenColorsOverride) {
    tokenColors = { ...tokenColors, ...tokenColorsOverride };
  }

  const lines = codeText.replace(/\r\n/g, '\n').split('\n');
  let state = provider?.getInitialState();

  lines.forEach((line, lineIdx) => {
    if (lineIdx > 0) target.appendChild(document.createTextNode('\n'));
    if (!provider || !line.length) {
      if (line.length) target.appendChild(document.createTextNode(line));
      return;
    }
    const res = provider.tokenizeLine(line, state);
    state = res.endState;
    if (!res.tokens.length) {
      target.appendChild(document.createTextNode(line));
      return;
    }
    let col = 1;
    for (const tok of res.tokens) {
      if (tok.startColumn > col) {
        target.appendChild(document.createTextNode(line.slice(col - 1, tok.startColumn - 1)));
      }
      const slice = line.slice(tok.startColumn - 1, tok.endColumn - 1);
      if (slice) {
        const span = document.createElement('span');
        span.textContent = slice;
        const color = tokenColors[tok.type];
        if (color) span.style.color = color;
        else if (fallbackForeground) span.style.color = fallbackForeground;
        target.appendChild(span);
      }
      col = Math.max(col, tok.endColumn);
    }
    if (col <= line.length) {
      target.appendChild(document.createTextNode(line.slice(col - 1)));
    }
  });
}

const SAFE_IMAGE_RE = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$)/i;

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntity(name: string): string | undefined {
  if (name[0] === '#') {
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return undefined;
    try { return String.fromCodePoint(code); } catch { return undefined; }
  }
  return NAMED_ENTITIES[name];
}

/** Backslash escapes (`\.`, `\-`, `\[`) and HTML entities (`&lt;`) → plain characters. */
function unescapeInline(text: string): string {
  return text
    .replace(/\\([\\`*_{}\[\]()#+\-.!<>|~"'&:;,=@$%^?/])/g, '$1')
    .replace(/&(#\d+|#x[0-9a-fA-F]+|lt|gt|amp|quot|apos|nbsp);/g, (m, n: string) => decodeEntity(n) ?? m);
}

// One pass over the line. Groups: 1 escape · 2 image alt · 3 image src · 4 code · 5 **bold** · 6 __bold__
// · 7 *em* · 8 _em_ · 9 link label · 10 link href · 11 entity
const INLINE_RE =
  /\\([\\`*_{}\[\]()#+\-.!<>|~"'&:;,=@$%^?/])|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_\n]+)_|\[([^\]]+)\]\(([^)]+)\)|&(#\d+|#x[0-9a-fA-F]+|lt|gt|amp|quot|apos|nbsp);/g;

function appendInlineMarkdown(
  parent: HTMLElement,
  text: string,
  theme: ResolvedWidgetTheme,
  codeFontFamily: string,
  flatCode = false,
): void {
  const tokenRe = new RegExp(INLINE_RE.source, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const isWord = (ch: string | undefined) => !!ch && /\w/.test(ch);

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    lastIndex = match.index + match[0].length;

    if (match[1] !== undefined) {
      parent.appendChild(document.createTextNode(match[1]));
    } else if (match[3] !== undefined) {
      const alt = unescapeInline(match[2] ?? '');
      const src = match[3].trim();
      if (SAFE_IMAGE_RE.test(src)) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = alt;
        img.draggable = false;
        Object.assign(img.style, {
          display: 'inline-block',
          verticalAlign: 'middle',
          maxWidth: '100%',
          maxHeight: '240px',
          margin: '0 2px',
        });
        parent.appendChild(img);
      } else if (alt) {
        parent.appendChild(document.createTextNode(alt));
      }
    } else if (match[4] !== undefined) {
      const code = document.createElement('code');
      code.textContent = match[4];
      Object.assign(code.style, {
        display: 'inline',
        fontFamily: codeFontFamily,
        fontSize: '0.94em',
        lineHeight: 'inherit',
        padding: flatCode ? '0' : '1px 4px',
        borderRadius: flatCode ? '0' : '3px',
        border: 'none',
        background: flatCode ? 'transparent' : theme.codeBackground,
        color: theme.foreground,
        whiteSpace: 'pre-wrap',
        wordBreak: 'normal',
        overflowWrap: 'break-word',
      });
      parent.appendChild(code);
    } else if (match[5] !== undefined || match[6] !== undefined) {
      const strong = document.createElement('strong');
      strong.textContent = unescapeInline((match[5] ?? match[6])!);
      strong.style.fontWeight = '600';
      parent.appendChild(strong);
    } else if (match[7] !== undefined || match[8] !== undefined) {
      // `snake_case_word` must stay literal: underscore emphasis needs non-word characters around it.
      if (match[8] !== undefined && (isWord(text[match.index - 1]) || isWord(text[lastIndex]))) {
        parent.appendChild(document.createTextNode(match[0]));
      } else {
        const em = document.createElement('em');
        em.textContent = unescapeInline((match[7] ?? match[8])!);
        em.style.fontStyle = 'italic';
        parent.appendChild(em);
      }
    } else if (match[9] !== undefined && match[10] !== undefined) {
      const label = unescapeInline(match[9]);
      const href = match[10].trim();
      if (SAFE_URL_RE.test(href)) {
        const a = document.createElement('a');
        a.textContent = label;
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        Object.assign(a.style, {
          color: theme.isDark ? '#3794ff' : '#006ab1',
          textDecoration: 'underline',
          cursor: 'pointer',
          pointerEvents: 'auto',
        });
        a.addEventListener('pointerdown', (e) => e.stopPropagation());
        a.addEventListener('click', (e) => e.stopPropagation());
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(label));
      }
    } else if (match[11] !== undefined) {
      parent.appendChild(document.createTextNode(decodeEntity(match[11]) ?? match[0]));
    }
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

export interface MarkdownRenderOptions {
  /**
   * When true, render fenced code blocks seamlessly without outer box background/border/padding
   * (matches VS Code's `.monaco-hover .hover-row` signature header look).
   */
  flatCodeBlocks?: boolean;
  /** Optional monospace font family matching the active editor fontFamily. */
  codeFontFamily?: string;
}

const DEFAULT_CODE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

/**
 * Safely renders Markdown into DOM elements (zero `innerHTML` usage).
 * Supports syntax-highlighted fenced code blocks, headings, bullet lists, dividers,
 * inline code, bold/italic emphasis, and validated http(s) links.
 */
export function renderMarkdownToDom(
  container: HTMLElement,
  markdown: string,
  theme: ResolvedWidgetTheme,
  defaultCodeLang?: string,
  options?: MarkdownRenderOptions,
): void {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const flatCode = Boolean(options?.flatCodeBlocks);
  const codeFontFamily = options?.codeFontFamily || DEFAULT_CODE_FONT;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // Fenced code block ```lang ... ```
    const trimmedFence = line.trimStart();
    if (trimmedFence.startsWith('```')) {
      const langHint = trimmedFence.slice(3).trim().split(/\s+/)[0] || defaultCodeLang;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith('```')) {
        codeLines.push(lines[i]!);
        i++;
      }
      i++; // consume closing fence
      const pre = document.createElement('pre');
      Object.assign(
        pre.style,
        flatCode
          ? {
              margin: '0',
              padding: '0',
              background: 'transparent',
              border: 'none',
              borderRadius: '0',
              overflowX: 'auto',
              fontFamily: codeFontFamily,
              fontSize: '0.94em',
              lineHeight: '1.45',
              color: theme.foreground,
              whiteSpace: 'pre-wrap',
              wordBreak: 'normal',
              overflowWrap: 'break-word',
            }
          : {
              margin: '4px 0',
              padding: '5px 8px',
              borderRadius: '3px',
              background: theme.codeBackground,
              border: `1px solid ${theme.border}`,
              overflowX: 'auto',
              fontFamily: codeFontFamily,
              fontSize: '0.92em',
              lineHeight: '1.45',
              color: theme.foreground,
              whiteSpace: 'pre-wrap',
              wordBreak: 'normal',
              overflowWrap: 'break-word',
            },
      );
      const code = document.createElement('code');
      Object.assign(code.style, {
        display: 'inline',
        margin: '0',
        padding: '0',
        background: 'transparent',
        border: 'none',
        borderRadius: '0',
        fontFamily: 'inherit',
        fontSize: 'inherit',
        lineHeight: 'inherit',
        color: 'inherit',
        whiteSpace: 'pre-wrap',
        wordBreak: 'normal',
        overflowWrap: 'break-word',
      });
      renderHighlightedCodeToDom(code, codeLines.join('\n'), langHint, theme.foreground);
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      const hr = document.createElement('hr');
      Object.assign(hr.style, {
        border: 'none',
        borderTop: `1px solid ${theme.border}`,
        margin: '6px 0',
      });
      container.appendChild(hr);
      i++;
      continue;
    }

    // Heading (#, ##, ###)
    const heading = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (heading) {
      const level = heading[1]!.length;
      const h = document.createElement('div');
      Object.assign(h.style, {
        fontWeight: '600',
        fontSize: level === 1 ? '1.12em' : level === 2 ? '1.04em' : '0.96em',
        margin: '4px 0 2px',
        color: theme.foreground,
      });
      appendInlineMarkdown(h, heading[2]!, theme, codeFontFamily, flatCode);
      container.appendChild(h);
      i++;
      continue;
    }

    // Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement('ul');
      Object.assign(ul.style, {
        margin: '3px 0',
        paddingLeft: '16px',
      });
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const li = document.createElement('li');
        li.style.margin = '2px 0';
        appendInlineMarkdown(li, lines[i]!.replace(/^\s*[-*]\s+/, ''), theme, codeFontFamily, flatCode);
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.trimStart().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]!.trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]!) &&
      !/^\s*([-*_])\1\1+\s*$/.test(lines[i]!)
    ) {
      paraLines.push(lines[i]!);
      i++;
    }
    const p = document.createElement('div');
    Object.assign(p.style, {
      margin: '3px 0',
      lineHeight: '1.45',
      wordBreak: 'normal',
      overflowWrap: 'break-word',
    });
    appendInlineMarkdown(p, paraLines.join(' '), theme, codeFontFamily, flatCode);
    container.appendChild(p);
  }
}
