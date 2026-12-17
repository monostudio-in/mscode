// src/core/security/commandRiskParser.ts
import {
  getLocalizedCommandDoc,
  type CommandRiskLevel,
  type LocalizedCommandDoc,
} from './commandDocsService';

export interface DangerSpan {
  start: number;
  end: number;
  kind: 'command' | 'flag' | 'target' | 'pipe';
}

export interface ParsedCommandSegment {
  raw: string;
  operatorBefore: string;
  startOffset: number;
  endOffset: number;
  baseCommand: string;
  flags: string[];
  targets: string[];
  sensitiveTargets: string[];
  risk: CommandRiskLevel;
  doc: LocalizedCommandDoc;
  reasons: string[];
}

export interface ParsedCommandRisk {
  rawCommand: string;
  overallRisk: CommandRiskLevel;
  segments: ParsedCommandSegment[];
  primarySegment: ParsedCommandSegment;
  dangerTokens: string[];
  dangerSpans: DangerSpan[];
  sensitiveTargets: string[];
  signature: string;
  hasPipeToShell: boolean;
}

interface PositionedToken {
  value: string;
  rawStart: number;
  rawEnd: number;
}

const RISK_WEIGHT: Record<CommandRiskLevel, number> = {
  safe: 0,
  moderate: 1,
  critical: 2,
};

function maxRisk(a: CommandRiskLevel, b: CommandRiskLevel): CommandRiskLevel {
  return RISK_WEIGHT[a] >= RISK_WEIGHT[b] ? a : b;
}

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'branch',
  'tag',
  'rev-parse',
  'ls-files',
  'remote',
  'describe',
  'config',
  'check-ignore',
]);

const SENSITIVE_PATH_PATTERN =
  /^(\/storage\/|\/sdcard\/|\/sdcard$|\/data\/|\/system\/|\/vendor\/|\/etc\/|\/root\/|\$PREFIX|\$\{PREFIX\}|\/$|~\/|~$|\*|\.\.\/)/i;

// Sensitive targets are only hazardous when passed to filesystem-mutating commands.
const MUTATING_FS_COMMANDS = new Set([
  'rm',
  'rmdir',
  'shred',
  'mv',
  'cp',
  'ln',
  'unlink',
  'chmod',
  'chown',
  'chgrp',
  'dd',
  'mkfs',
  'fdisk',
  'rsync',
  'tar',
  'unzip',
  'truncate',
]);

// Shell flow keywords that wrap a following command (stripped to inspect the real command).
const SHELL_LEADING_KEYWORDS = new Set([
  'if',
  'then',
  'elif',
  'else',
  'do',
  'while',
  'until',
  'exec',
  '!',
  '{',
  '(',
  'time',
  'nohup',
]);

// Pure control-flow terminators or variable-binding headers that execute no external command.
const SHELL_STRUCTURAL_END_KEYWORDS = new Set(['fi', 'done', 'esac', '}', ')', ']]', ';']);

// Built-ins and read-only / benign utilities safe to execute without security prompts.
const SAFE_SHELL_BUILTINS = new Set([
  'set',
  'export',
  'unset',
  'local',
  'readonly',
  'declare',
  'typeset',
  'shift',
  'true',
  'false',
  ':',
  'continue',
  'break',
  'return',
  'exit',
  'cd',
  'pwd',
  'echo',
  'printf',
  'test',
  '[',
  '[[',
  'which',
  'type',
  'sleep',
  'tr',
  'mkdir',
  'dirname',
  'basename',
  'realpath',
  'readlink',
  'uname',
  'id',
  'whoami',
  'date',
  'wc',
  'head',
  'tail',
  'cat',
  'ls',
]);

const NETWORK_FETCH_COMMANDS = new Set(['curl', 'wget', 'fetch']);
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'ash', 'zsh', 'dash', 'ksh']);

/**
 * Splits a shell command string cleanly on unquoted `&&`, `||`, `;`, `|`, and `\n`,
 * preserving exact character offsets in `input`.
 */
export function splitShellSegments(
  input: string,
): Array<{ segment: string; operatorBefore: string; startOffset: number; endOffset: number }> {
  const out: Array<{ segment: string; operatorBefore: string; startOffset: number; endOffset: number }> = [];
  let segStart = 0;
  let operatorBefore = '';
  let quote: "'" | '"' | null = null;
  let escaped = false;

  const pushSlice = (rawEnd: number, nextOp: string, nextStart: number) => {
    let s = segStart;
    let e = rawEnd;
    while (s < e && /\s/.test(input[s]!)) s++;
    while (e > s && /\s/.test(input[e - 1]!)) e--;
    if (e > s) {
      out.push({
        segment: input.slice(s, e),
        operatorBefore,
        startOffset: s,
        endOffset: e,
      });
    }
    segStart = nextStart;
    operatorBefore = nextOp;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (quote === ch) quote = null;
      else if (!quote) quote = ch;
      continue;
    }
    if (!quote) {
      const two = input.slice(i, i + 2);
      if (two === '&&' || two === '||') {
        pushSlice(i, two, i + 2);
        i += 1;
        continue;
      }
      if (ch === ';' || ch === '|' || ch === '\n') {
        pushSlice(i, ch === '\n' ? ';' : ch, i + 1);
        continue;
      }
    }
  }

  pushSlice(input.length, '', input.length);
  return out;
}

/**
 * Quote-aware shell tokenizer preserving exact `[rawStart, rawEnd]` offsets relative to `segment`.
 */
export function tokenizeSegmentWithOffsets(segment: string): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  let cur = '';
  let tokStart = -1;
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (escaped) {
      if (tokStart === -1) tokStart = i - 1;
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      if (tokStart === -1) tokStart = i;
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (tokStart === -1) tokStart = i;
      if (quote === ch) {
        quote = null;
      } else if (!quote) {
        quote = ch;
      }
      continue;
    }
    if (!quote && /\s/.test(ch)) {
      if (tokStart !== -1) {
        tokens.push({ value: cur, rawStart: tokStart, rawEnd: i });
        cur = '';
        tokStart = -1;
      }
      continue;
    }
    if (tokStart === -1) tokStart = i;
    cur += ch;
  }
  if (tokStart !== -1) {
    tokens.push({ value: cur, rawStart: tokStart, rawEnd: segment.length });
  }
  return tokens;
}

/**
 * Quote-aware shell tokenizer for a single command segment.
 */
export function tokenizeSegment(segment: string): string[] {
  return tokenizeSegmentWithOffsets(segment).map((t) => t.value);
}

function isRedirectionToken(tok: string): boolean {
  return /^(?:[0-9]*>>?|[0-9]*<<?|[0-9]*>&[0-9-]*|[0-9]*<>)/.test(tok);
}

function filterRedirections(tokens: PositionedToken[]): PositionedToken[] {
  const out: PositionedToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (/^(?:[0-9]*>>?|[0-9]*<<?)$/.test(tok.value)) {
      // Bare redirection operator like `< "$PID_FILE"` or `> out.txt`: skip operator and target path
      i++;
      continue;
    }
    if (isRedirectionToken(tok.value)) {
      // Inline redirection like `>/dev/null` or `2>&1`
      continue;
    }
    out.push(tok);
  }
  return out;
}

function stripEnvAndWrappers(tokens: PositionedToken[]): {
  tokens: PositionedToken[];
  isStructuralNoOp: boolean;
} {
  let idx = 0;
  // Strip trailing closing braces attached only if standalone
  while (idx < tokens.length) {
    const tok = tokens[idx]!.value;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx++;
      continue;
    }
    if (tok === 'env') {
      idx++;
      continue;
    }
    if (tok === 'command') {
      const next = tokens[idx + 1]?.value;
      // `command -v foo` / `command -V foo` is a read-only PATH lookup builtin — do NOT strip `command`.
      if (next === '-v' || next === '-V' || next === '-p') {
        break;
      }
      idx++;
      continue;
    }
    if (SHELL_LEADING_KEYWORDS.has(tok)) {
      idx++;
      continue;
    }
    break;
  }

  // Strip trailing standalone closing tokens like `}`
  let end = tokens.length;
  while (end > idx && (tokens[end - 1]!.value === '}' || tokens[end - 1]!.value === ')')) {
    end--;
  }

  const sliced = tokens.slice(idx, end);
  if (sliced.length === 0) {
    return { tokens: [], isStructuralNoOp: true };
  }

  const first = sliced[0]!.value.toLowerCase();
  if (
    SHELL_STRUCTURAL_END_KEYWORDS.has(first) ||
    first === 'for' ||
    first === 'select' ||
    first === 'case'
  ) {
    return { tokens: [], isStructuralNoOp: true };
  }

  return { tokens: sliced, isStructuralNoOp: false };
}

function normalizeBaseCommand(rawToken: string | undefined): string {
  if (!rawToken) return '';
  const stripped = rawToken.split('/').pop() || rawToken;
  return stripped.toLowerCase();
}

function isFlagToken(tok: string): boolean {
  return tok.startsWith('-') && tok.length > 1;
}

export function isSensitivePathTarget(tok: string): boolean {
  if (!tok) return false;
  return SENSITIVE_PATH_PATTERN.test(tok);
}

function mergeDangerSpans(spans: DangerSpan[]): DangerSpan[] {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: DangerSpan[] = [];
  for (const span of sorted) {
    if (span.end <= span.start) continue;
    const prev = merged[merged.length - 1];
    if (prev && span.start < prev.end) {
      prev.end = Math.max(prev.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/**
 * Analyzes a shell command string (chained or single) and classifies its risk level
 * (`safe`, `moderate`, or `critical`), extracting base commands, flags, targets,
 * character-accurate danger spans, and built-in documentation.
 */
export function parseCommandRisk(cmdString: string): ParsedCommandRisk {
  const rawCommand = String(cmdString || '').trim();
  const split = splitShellSegments(rawCommand);

  const segments: ParsedCommandSegment[] = [];
  const dangerTokenSet = new Set<string>();
  const dangerSpans: DangerSpan[] = [];
  const sensitiveTargetSet = new Set<string>();
  let hasPipeToShell = false;

  const pushTokenSpan = (
    segStartOffset: number,
    tok: PositionedToken | undefined,
    kind: DangerSpan['kind'],
  ) => {
    if (!tok) return;
    dangerSpans.push({
      start: segStartOffset + tok.rawStart,
      end: segStartOffset + tok.rawEnd,
      kind,
    });
  };

  for (let i = 0; i < split.length; i++) {
    const { segment, operatorBefore, startOffset, endOffset } = split[i]!;
    const rawPositioned = tokenizeSegmentWithOffsets(segment);
    const { tokens: stripped, isStructuralNoOp } = stripEnvAndWrappers(rawPositioned);
    const cleanTokens = filterRedirections(stripped);

    if (isStructuralNoOp || cleanTokens.length === 0) {
      segments.push({
        raw: segment,
        operatorBefore,
        startOffset,
        endOffset,
        baseCommand: '',
        flags: [],
        targets: [],
        sensitiveTargets: [],
        risk: 'safe',
        doc: getLocalizedCommandDoc('', []),
        reasons: [],
      });
      continue;
    }

    const baseTok = cleanTokens[0]!;
    const baseCommand = normalizeBaseCommand(baseTok.value);
    const restPositioned = cleanTokens.slice(1);
    const rest = restPositioned.map((t) => t.value);

    const flags: string[] = [];
    const targets: string[] = [];
    const sensitiveTargets: string[] = [];
    const flagTokens: PositionedToken[] = [];
    const sensitiveTargetTokens: PositionedToken[] = [];
    const reasons: string[] = [];
    const isMutatingFsCmd =
      MUTATING_FS_COMMANDS.has(baseCommand) ||
      (baseCommand === 'sed' && rest.some((r) => r === '-i' || r.startsWith('-i')));

    for (const pt of restPositioned) {
      const tok = pt.value;
      if (isFlagToken(tok)) {
        flags.push(tok);
        flagTokens.push(pt);
      } else {
        targets.push(tok);
        if (isMutatingFsCmd && isSensitivePathTarget(tok)) {
          sensitiveTargets.push(tok);
          sensitiveTargetTokens.push(pt);
          sensitiveTargetSet.add(tok);
          dangerTokenSet.add(tok);
        }
      }
    }

    const doc = getLocalizedCommandDoc(baseCommand, rest);
    let risk: CommandRiskLevel = doc.risk;

    // Safe shell builtins, control flow checks, and read-only lookups
    if (SAFE_SHELL_BUILTINS.has(baseCommand)) {
      risk = 'safe';
    } else if (baseCommand === 'command') {
      risk = flags.includes('-v') || flags.includes('-V') || flags.includes('-p') ? 'safe' : 'moderate';
    } else if (baseCommand === 'git') {
      const sub = targets.find((t) => !t.startsWith('/'));
      if (sub && READ_ONLY_GIT_SUBCOMMANDS.has(sub.toLowerCase()) && !flags.includes('--force')) {
        risk = 'safe';
      } else {
        risk = 'moderate';
        const forceFlags = flagTokens.filter(
          (f) => f.value === '--force' || f.value === '-f' || f.value === '--hard',
        );
        if (forceFlags.length > 0) {
          risk = 'critical';
          dangerTokenSet.add(baseCommand);
          pushTokenSpan(startOffset, baseTok, 'command');
          forceFlags.forEach((f) => {
            dangerTokenSet.add(f.value);
            pushTokenSpan(startOffset, f, 'flag');
          });
          reasons.push('Force or hard reset can discard local work permanently.');
        }
      }
    } else if (baseCommand === 'rm') {
      const dangerousRmFlags = flagTokens.filter(
        (f) => /^-[a-zA-Z]*[rRf]/.test(f.value) || f.value === '--recursive' || f.value === '--force',
      );
      if (dangerousRmFlags.length > 0 || sensitiveTargets.length > 0) {
        risk = 'critical';
        dangerTokenSet.add('rm');
        pushTokenSpan(startOffset, baseTok, 'command');
        dangerousRmFlags.forEach((f) => {
          dangerTokenSet.add(f.value);
          pushTokenSpan(startOffset, f, 'flag');
        });
        sensitiveTargetTokens.forEach((t) => pushTokenSpan(startOffset, t, 'target'));
        reasons.push('Permanent recursive or forced deletion.');
      } else {
        risk = 'moderate';
      }
    } else if (baseCommand === 'chmod') {
      const tok777 = restPositioned.find((t) => t.value === '777');
      if (tok777 || (flags.includes('-R') && sensitiveTargets.length > 0)) {
        risk = 'critical';
        pushTokenSpan(startOffset, baseTok, 'command');
        if (tok777) {
          dangerTokenSet.add('777');
          pushTokenSpan(startOffset, tok777, 'flag');
        }
        sensitiveTargetTokens.forEach((t) => pushTokenSpan(startOffset, t, 'target'));
        reasons.push('Broad recursive or world-writable permissions.');
      } else {
        risk = 'moderate';
      }
    } else if (baseCommand === 'find') {
      const dangerFindFlags = flagTokens.filter(
        (f) => f.value === '-delete' || f.value === '-exec' || f.value === '-execdir',
      );
      if (dangerFindFlags.length > 0) {
        risk = 'critical';
        pushTokenSpan(startOffset, baseTok, 'command');
        dangerFindFlags.forEach((f) => {
          dangerTokenSet.add(f.value);
          pushTokenSpan(startOffset, f, 'flag');
        });
        reasons.push('Executes commands or deletes matched files.');
      } else {
        risk = 'safe';
      }
    } else if (!doc.isDocumented) {
      risk = 'moderate';
    }

    // Special Pipe Rule: `curl ... | sh` or `wget ... | bash` -> critical
    if (operatorBefore === '|' && SHELL_INTERPRETERS.has(baseCommand)) {
      const prev = segments[segments.length - 1];
      if (prev && NETWORK_FETCH_COMMANDS.has(prev.baseCommand)) {
        hasPipeToShell = true;
        prev.risk = 'critical';
        risk = 'critical';
        dangerTokenSet.add(prev.raw);
        dangerTokenSet.add(segment);
        dangerSpans.push({ start: prev.startOffset, end: prev.endOffset, kind: 'pipe' });
        dangerSpans.push({ start: startOffset, end: endOffset, kind: 'pipe' });
        reasons.push('Pipes downloaded remote content directly into a shell.');
      }
    }

    // Inline network fetch inside sh -c / eval
    if (
      (SHELL_INTERPRETERS.has(baseCommand) || baseCommand === 'eval') &&
      /(curl|wget)\b.*\|\s*(sh|bash|ash|zsh)/i.test(segment)
    ) {
      hasPipeToShell = true;
      risk = 'critical';
      dangerTokenSet.add(segment);
      dangerSpans.push({ start: startOffset, end: endOffset, kind: 'pipe' });
      reasons.push('Downloads and executes remote script in shell.');
    }

    if (risk === 'critical' && baseCommand) {
      dangerTokenSet.add(baseCommand);
      pushTokenSpan(startOffset, baseTok, 'command');
      sensitiveTargetTokens.forEach((t) => pushTokenSpan(startOffset, t, 'target'));
    }

    segments.push({
      raw: segment,
      operatorBefore,
      startOffset,
      endOffset,
      baseCommand,
      flags,
      targets,
      sensitiveTargets,
      risk,
      doc,
      reasons,
    });
  }

  let overallRisk: CommandRiskLevel = 'safe';
  let primarySegment: ParsedCommandSegment =
    segments[0] ?? {
      raw: rawCommand,
      operatorBefore: '',
      startOffset: 0,
      endOffset: rawCommand.length,
      baseCommand: '',
      flags: [],
      targets: [],
      sensitiveTargets: [],
      risk: 'safe',
      doc: getLocalizedCommandDoc('', []),
      reasons: [],
    };

  for (const seg of segments) {
    overallRisk = maxRisk(overallRisk, seg.risk);
    if (RISK_WEIGHT[seg.risk] > RISK_WEIGHT[primarySegment.risk]) {
      primarySegment = seg;
    }
  }

  // Session cache key groups same normalized base commands + core subcommand
  const sigParts = segments
    .filter((s) => s.risk !== 'safe' && s.baseCommand)
    .map((s) => {
      const sub = s.targets.find((t) => !t.startsWith('/') && !t.includes('=') && t.length < 24) || '';
      return `${s.baseCommand}${sub ? `:${sub}` : ''}`;
    });

  return {
    rawCommand,
    overallRisk,
    segments,
    primarySegment,
    dangerTokens: Array.from(dangerTokenSet),
    dangerSpans: mergeDangerSpans(dangerSpans),
    sensitiveTargets: Array.from(sensitiveTargetSet),
    signature: sigParts.join('&&') || primarySegment.baseCommand || rawCommand,
    hasPipeToShell,
  };
}
