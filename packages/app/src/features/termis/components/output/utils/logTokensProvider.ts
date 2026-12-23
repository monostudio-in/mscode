// src/features/termis/components/output/utils/logTokensProvider.ts
// Theme-aware line tokenizer for Output panel / Code Runner logs.
// Plain program stdout lines remain intentionally uncolored; only runner/status
// metadata lines ([Running], [Done], [Error], [System], etc.) are syntax-highlighted
// using standard Mono Editor theme token roles.

import {
  languages as monoLanguages,
  type MonoToken,
  type MonoTokenType,
  type MonoTokensProvider,
} from '@monostudio/editor';

let registered = false;

function push(tokens: MonoToken[], startZero: number, endZero: number, type: MonoTokenType): void {
  if (endZero > startZero) {
    tokens.push({ startColumn: startZero + 1, endColumn: endZero + 1, type });
  }
}

/**
 * Tokenize quoted strings, numbers, and `=` signs inside the tail of a runner status line.
 */
function tokenizeStatusTail(line: string, startIndex: number, tokens: MonoToken[], highlightCommand: boolean): void {
  let i = startIndex;
  const len = line.length;

  // Skip leading whitespace
  while (i < len && /\s/.test(line[i]!)) i++;

  // On [Running] lines, highlight the executable command token (e.g., node, python3, gcc)
  if (highlightCommand && i < len) {
    const ch = line[i]!;
    if (ch !== '"' && ch !== "'") {
      let end = i;
      while (end < len && !/\s/.test(line[end]!)) end++;
      push(tokens, i, end, 'function');
      i = end;
    }
  }

  while (i < len) {
    const ch = line[i]!;

    // Quoted strings (e.g. "/storage/emulated/0/Ay/game9/dbg.js")
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let end = i + 1;
      while (end < len) {
        if (line[end] === '\\' && end + 1 < len) {
          end += 2;
          continue;
        }
        if (line[end] === quote) {
          end++;
          break;
        }
        end++;
      }
      push(tokens, i, end, 'string');
      i = end;
      continue;
    }

    // URLs
    if ((ch === 'h' || ch === 'w' || ch === 'f') && /^(?:https?|ws|file):\/\/\S+/.test(line.slice(i))) {
      const m = /^(?:https?|ws|file):\/\/\S+/.exec(line.slice(i))!;
      push(tokens, i, i + m[0].length, 'string');
      i += m[0].length;
      continue;
    }

    // Operators / signs (=, :, ->, !=)
    if (ch === '=' || ch === ':') {
      push(tokens, i, i + 1, 'operator');
      i++;
      continue;
    }

    // Numbers (integers & decimals like 0, 1, 0.848)
    if (/\d/.test(ch)) {
      const prev = i > 0 ? line[i - 1]! : '';
      if (!/[a-zA-Z_]/.test(prev)) {
        let end = i;
        while (end < len && /[\d.]/.test(line[end]!)) end++;
        // Avoid trailing dot if not followed by digit
        if (line[end - 1] === '.') end--;
        const next = end < len ? line[end]! : '';
        if (!/[a-zA-Z_]/.test(next)) {
          push(tokens, i, end, 'number');
          i = end;
          continue;
        }
      }
    }

    // Command flags (e.g. -u, --version)
    if (highlightCommand && ch === '-' && (i === 0 || /\s/.test(line[i - 1]!))) {
      let end = i;
      while (end < len && !/\s/.test(line[end]!)) end++;
      if (end - i > 1) {
        push(tokens, i, end, 'constant');
        i = end;
        continue;
      }
    }

    // Keywords inside [Done] summary
    if (!highlightCommand && /[a-zA-Z]/.test(ch)) {
      let end = i;
      while (end < len && /[a-zA-Z_]/.test(line[end]!)) end++;
      const word = line.slice(i, end);
      if (word === 'code' || word === 'signal') {
        push(tokens, i, end, 'variable');
      } else if (word === 'exited' || word === 'with' || word === 'in' || word === 'seconds' || word === 'second' || word === 'ms') {
        push(tokens, i, end, 'comment');
      }
      i = end;
      continue;
    }

    i++;
  }
}

export function tokenizeOutputLogLine(line: string): MonoToken[] {
  const tokens: MonoToken[] = [];
  if (!line) return tokens;

  const leadingWs = line.length - line.trimStart().length;
  const trimmed = line.slice(leadingWs);

  // [Running] node "/path/to/file.js"
  const runningMatch = /^\[Running\]/.exec(trimmed);
  if (runningMatch) {
    const start = leadingWs;
    const end = start + runningMatch[0].length;
    push(tokens, start, end, 'keyword');
    tokenizeStatusTail(line, end, tokens, true);
    return tokens;
  }

  // [Done] exited with code=0 in 0.848 seconds
  const doneMatch = /^\[Done\]/.exec(trimmed);
  if (doneMatch) {
    const start = leadingWs;
    const end = start + doneMatch[0].length;
    const codeMatch = /\bcode\s*=\s*(-?\d+)/i.exec(trimmed);
    const failed = codeMatch ? Number(codeMatch[1]) !== 0 : false;
    push(tokens, start, end, failed ? 'invalid' : 'type');
    tokenizeStatusTail(line, end, tokens, false);
    return tokens;
  }

  // [Process Killed by User] / [Killed] / [Stopped] / [Cancelled]
  const killedMatch = /^\[(?:Process Killed[^\]]*|Killed|Stopped|Cancelled|Aborted)\]/.exec(trimmed);
  if (killedMatch) {
    const start = leadingWs;
    const end = start + killedMatch[0].length;
    push(tokens, start, end, 'invalid');
    tokenizeStatusTail(line, end, tokens, false);
    return tokens;
  }

  // [Terminal] proot  [PM] apk
  const terminalPmMatch = /^\[Terminal\]/.exec(trimmed);
  if (terminalPmMatch) {
    const start = leadingWs;
    const end = start + terminalPmMatch[0].length;
    push(tokens, start, end, 'keyword');
    const pmIdx = line.indexOf('[PM]', end);
    if (pmIdx > end) {
      tokenizeStatusTail(line.slice(0, pmIdx), end, tokens, false);
      push(tokens, pmIdx, pmIdx + 4, 'type');
      tokenizeStatusTail(line, pmIdx + 4, tokens, false);
    } else {
      tokenizeStatusTail(line, end, tokens, false);
    }
    return tokens;
  }

  // [ERROR] / [ERR] / [FATAL] / [FAIL]
  const errMatch = /^(?:\[\d{2}:\d{2}:\d{2}\]\s*)?\[(?:ERROR|ERR|FAIL|FATAL)\]/i.exec(trimmed);
  if (errMatch) {
    const start = leadingWs;
    const bracketStart = trimmed.indexOf('[', errMatch[0].startsWith('[') && /^\[\d/.test(trimmed) ? 1 : 0);
    if (bracketStart > 0) {
      push(tokens, start, start + trimmed.indexOf(']') + 1, 'comment');
      push(tokens, start + bracketStart, start + errMatch[0].length, 'invalid');
    } else {
      push(tokens, start, start + errMatch[0].length, 'invalid');
    }
    tokenizeStatusTail(line, start + errMatch[0].length, tokens, false);
    return tokens;
  }

  // [WARN] / [WARNING]
  const warnMatch = /^(?:\[\d{2}:\d{2}:\d{2}\]\s*)?\[(?:WARN|WARNING)\]/i.exec(trimmed);
  if (warnMatch) {
    const start = leadingWs;
    const bracketStart = trimmed.indexOf('[', warnMatch[0].startsWith('[') && /^\[\d/.test(trimmed) ? 1 : 0);
    if (bracketStart > 0) {
      push(tokens, start, start + trimmed.indexOf(']') + 1, 'comment');
      push(tokens, start + bracketStart, start + warnMatch[0].length, 'decorator');
    } else {
      push(tokens, start, start + warnMatch[0].length, 'decorator');
    }
    tokenizeStatusTail(line, start + warnMatch[0].length, tokens, false);
    return tokens;
  }

  // [INFO] / [System] / [NOTICE] / [DEBUG] / [TRACE] / [LSP] / [Java] / [Hint]
  const infoMatch = /^(?:\[\d{2}:\d{2}:\d{2}\]\s*)?\[(INFO|System|NOTICE|DEBUG|TRACE|LSP|Java|Hint)\]/i.exec(trimmed);
  if (infoMatch) {
    const start = leadingWs;
    const label = (infoMatch[1] || '').toUpperCase();
    const role: MonoTokenType =
      label === 'DEBUG' || label === 'TRACE' || label === 'HINT' ? 'comment' : 'keyword';
    const bracketStart = trimmed.indexOf('[', infoMatch[0].startsWith('[') && /^\[\d/.test(trimmed) ? 1 : 0);
    if (bracketStart > 0) {
      push(tokens, start, start + trimmed.indexOf(']') + 1, 'comment');
      push(tokens, start + bracketStart, start + infoMatch[0].length, role);
    } else {
      push(tokens, start, start + infoMatch[0].length, role);
    }
    tokenizeStatusTail(line, start + infoMatch[0].length, tokens, false);
    return tokens;
  }

  // ISO timestamped log lines (e.g. [2026-12-18 12:00:00] ...)
  const tsMatch = /^\[?\d{4}-\d{2}-\d{2}[\sT]\d{2}:\d{2}:\d{2}(?:\.\d{3}Z?)?\]?/.exec(trimmed);
  if (tsMatch) {
    push(tokens, leadingWs, leadingWs + tsMatch[0].length, 'comment');
    return tokens;
  }

  // Plain program stdout lines MUST stay uncolored.
  return tokens;
}

export function createOutputLogTokensProvider(): MonoTokensProvider {
  return {
    languageId: 'log',
    getInitialState: () => 0,
    tokenizeLine: (line: string, state: number) => ({
      tokens: tokenizeOutputLogLine(line),
      endState: state,
    }),
  };
}

export function ensureLogLanguageRegistered(): void {
  if (registered) return;
  registered = true;

  if (!monoLanguages.getLanguages().some((l) => l.id === 'log')) {
    monoLanguages.register({ id: 'log' });
  }
  monoLanguages.registerTokensProvider(createOutputLogTokensProvider());
}
