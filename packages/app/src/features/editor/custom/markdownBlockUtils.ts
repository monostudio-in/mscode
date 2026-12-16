// src/features/editor/custom/markdownBlockUtils.ts

export type MarkdownLineKind =
  | 'empty'
  | 'heading'
  | 'blockquote'
  | 'ul'
  | 'ol'
  | 'task'
  | 'hr'
  | 'fence-open'
  | 'fence-close'
  | 'code-line'
  | 'table'
  | 'paragraph';

export interface ParsedMarkdownLine {
  lineNumber: number; // 1-based
  raw: string;
  kind: MarkdownLineKind;
  headingLevel?: number;
  headingText?: string;
  blockquoteText?: string;
  listIndent?: string;
  listMarker?: string;
  listText?: string;
  checked?: boolean;
  fenceLang?: string;
}

export interface InlineMarkdownToken {
  type: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'link';
  text: string;
  url?: string;
}

/**
 * Computes structured line metadata across a Markdown document, tracking code-fence boundaries.
 */
export function parseMarkdownLines(content: string): ParsedMarkdownLine[] {
  const rawLines = content.split(/\r?\n/);
  const result: ParsedMarkdownLine[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLang = '';

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i] ?? '';
    const lineNumber = i + 1;

    const fenceMatch = raw.match(/^\s*(```+|~~~+)(.*)$/);
    if (!inFence && fenceMatch) {
      inFence = true;
      fenceChar = fenceMatch[1]![0]!;
      fenceLang = (fenceMatch[2] || '').trim();
      result.push({
        lineNumber,
        raw,
        kind: 'fence-open',
        fenceLang,
      });
      continue;
    }

    if (inFence) {
      if (fenceMatch && fenceMatch[1]![0] === fenceChar && (fenceMatch[2] || '').trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLang = '';
        result.push({
          lineNumber,
          raw,
          kind: 'fence-close',
        });
      } else {
        result.push({
          lineNumber,
          raw,
          kind: 'code-line',
          fenceLang,
        });
      }
      continue;
    }

    if (!raw.trim()) {
      result.push({ lineNumber, raw, kind: 'empty' });
      continue;
    }

    if (/^\s*(?:[-*_])(?:\s*[-*_]){2,}\s*$/.test(raw)) {
      result.push({ lineNumber, raw, kind: 'hr' });
      continue;
    }

    const headingMatch = raw.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      result.push({
        lineNumber,
        raw,
        kind: 'heading',
        headingLevel: headingMatch[1]!.length,
        headingText: headingMatch[2] || '',
      });
      continue;
    }

    const taskMatch = raw.match(/^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/);
    if (taskMatch) {
      result.push({
        lineNumber,
        raw,
        kind: 'task',
        listIndent: taskMatch[1] || '',
        checked: taskMatch[2]!.toLowerCase() === 'x',
        listText: taskMatch[3] || '',
      });
      continue;
    }

    const ulMatch = raw.match(/^(\s*)([-*+])\s+(.*)$/);
    if (ulMatch) {
      result.push({
        lineNumber,
        raw,
        kind: 'ul',
        listIndent: ulMatch[1] || '',
        listMarker: ulMatch[2] || '-',
        listText: ulMatch[3] || '',
      });
      continue;
    }

    const olMatch = raw.match(/^(\s*)(\d+[.)])\s+(.*)$/);
    if (olMatch) {
      result.push({
        lineNumber,
        raw,
        kind: 'ol',
        listIndent: olMatch[1] || '',
        listMarker: olMatch[2] || '1.',
        listText: olMatch[3] || '',
      });
      continue;
    }

    const quoteMatch = raw.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      result.push({
        lineNumber,
        raw,
        kind: 'blockquote',
        blockquoteText: quoteMatch[1] || '',
      });
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(raw)) {
      result.push({ lineNumber, raw, kind: 'table' });
      continue;
    }

    result.push({ lineNumber, raw, kind: 'paragraph' });
  }

  return result;
}

/**
 * Tokenizes inline markdown spans (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `[label](url)`).
 */
export function tokenizeInlineMarkdown(text: string): InlineMarkdownToken[] {
  if (!text) return [];
  const tokens: InlineMarkdownToken[] = [];
  const pattern =
    /(`[^`]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|_([^_\n]+)_)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    const full = match[0]!;
    if (full.startsWith('`')) {
      tokens.push({ type: 'code', text: full.slice(1, -1) });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      tokens.push({ type: 'link', text: match[2], url: match[3] });
    } else if (match[4] !== undefined || match[5] !== undefined) {
      tokens.push({ type: 'bold', text: (match[4] ?? match[5])! });
    } else if (match[6] !== undefined) {
      tokens.push({ type: 'strike', text: match[6] });
    } else if (match[7] !== undefined || match[8] !== undefined) {
      tokens.push({ type: 'italic', text: (match[7] ?? match[8])! });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Toggles a Markdown checkbox `- [ ]` / `- [x]` on a specific 1-based line.
 */
export function toggleMarkdownCheckboxLine(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return content;
  const line = lines[idx]!;
  const updated = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_m, p1, box, p3) => {
    return `${p1}${box.toLowerCase() === 'x' ? ' ' : 'x'}${p3}`;
  });
  if (updated === line) return content;
  lines[idx] = updated;
  return lines.join('\n');
}

/**
 * Computes list continuation prefix when pressing Enter inside a Markdown list line.
 */
export function getNextMarkdownLinePrefix(currentLine: string): string {
  const taskMatch = currentLine.match(/^(\s*[-*+]\s+\[)[ xX](\]\s+)(.*)$/);
  if (taskMatch) {
    return `${taskMatch[1]} ${taskMatch[2]}`;
  }
  const ulMatch = currentLine.match(/^(\s*[-*+]\s+)(.*)$/);
  if (ulMatch) {
    return ulMatch[1]!;
  }
  const olMatch = currentLine.match(/^(\s*)(\d+)([.)]\s+)(.*)$/);
  if (olMatch) {
    const nextNum = Number(olMatch[2]) + 1;
    return `${olMatch[1]}${nextNum}${olMatch[3]}`;
  }
  const quoteMatch = currentLine.match(/^(\s*>\s?)(.*)$/);
  if (quoteMatch) {
    return quoteMatch[1]!;
  }
  return '';
}
