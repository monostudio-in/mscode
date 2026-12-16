// src/core/security/commandRiskParser.ts
import {
  getLocalizedCommandDoc,
  type CommandRiskLevel,
  type LocalizedCommandDoc,
} from './commandDocsService';

export interface ParsedCommandSegment {
  raw: string;
  operatorBefore: string;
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
  sensitiveTargets: string[];
  signature: string;
  hasPipeToShell: boolean;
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

const NETWORK_FETCH_COMMANDS = new Set(['curl', 'wget', 'fetch']);
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'ash', 'zsh', 'dash', 'ksh']);

/**
 * Splits a shell command string cleanly on unquoted `&&`, `||`, `;`, `|`, and `\n`.
 */
export function splitShellSegments(
  input: string,
): Array<{ segment: string; operatorBefore: string }> {
  const out: Array<{ segment: string; operatorBefore: string }> = [];
  let cur = '';
  let operatorBefore = '';
  let quote: "'" | '"' | null = null;
  let escaped = false;

  const pushCurrent = (nextOp: string) => {
    const trimmed = cur.trim();
    if (trimmed) {
      out.push({ segment: trimmed, operatorBefore });
    }
    cur = '';
    operatorBefore = nextOp;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (quote === ch) quote = null;
      else if (!quote) quote = ch;
      cur += ch;
      continue;
    }
    if (!quote) {
      const two = input.slice(i, i + 2);
      if (two === '&&' || two === '||') {
        pushCurrent(two);
        i += 1;
        continue;
      }
      if (ch === ';' || ch === '|' || ch === '\n') {
        pushCurrent(ch === '\n' ? ';' : ch);
        continue;
      }
    }
    cur += ch;
  }

  const tail = cur.trim();
  if (tail) {
    out.push({ segment: tail, operatorBefore });
  }

  return out;
}

/**
 * Quote-aware shell tokenizer for a single command segment.
 */
export function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (quote === ch) {
        quote = null;
      } else if (!quote) {
        quote = ch;
      }
      continue;
    }
    if (!quote && /\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) {
    tokens.push(cur);
  }
  return tokens;
}

function stripEnvAndWrappers(tokens: string[]): string[] {
  let idx = 0;
  // Skip leading ENV=val pairs and wrapper commands
  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx++;
      continue;
    }
    if (tok === 'env' || tok === 'command' || tok === 'nohup' || tok === 'time') {
      idx++;
      continue;
    }
    break;
  }
  return tokens.slice(idx);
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

/**
 * Analyzes a shell command string (chained or single) and classifies its risk level
 * (`safe`, `moderate`, or `critical`), extracting base commands, flags, targets, and docs.
 */
export function parseCommandRisk(cmdString: string): ParsedCommandRisk {
  const rawCommand = String(cmdString || '').trim();
  const split = splitShellSegments(rawCommand);

  const segments: ParsedCommandSegment[] = [];
  const dangerTokenSet = new Set<string>();
  const sensitiveTargetSet = new Set<string>();
  let hasPipeToShell = false;

  for (let i = 0; i < split.length; i++) {
    const { segment, operatorBefore } = split[i]!;
    const tokens = stripEnvAndWrappers(tokenizeSegment(segment));
    const baseCommand = normalizeBaseCommand(tokens[0]);
    const rest = tokens.slice(1);

    const flags: string[] = [];
    const targets: string[] = [];
    const sensitiveTargets: string[] = [];
    const reasons: string[] = [];

    for (const tok of rest) {
      if (isFlagToken(tok)) {
        flags.push(tok);
      } else {
        targets.push(tok);
        if (isSensitivePathTarget(tok)) {
          sensitiveTargets.push(tok);
          sensitiveTargetSet.add(tok);
          dangerTokenSet.add(tok);
        }
      }
    }

    // Also inspect all tokens (subcommands like `install`, modes like `777`) for docs
    const doc = getLocalizedCommandDoc(baseCommand, rest);
    let risk: CommandRiskLevel = doc.risk;

    // Context-sensitive overrides
    if (baseCommand === 'set' || baseCommand === 'export' || baseCommand === 'true' || baseCommand === ':') {
      risk = 'safe';
    } else if (baseCommand === '[') {
      risk = 'safe';
    } else if (baseCommand === 'command' || baseCommand === 'which' || baseCommand === 'test') {
      risk = 'safe';
    } else if (baseCommand === 'git') {
      const sub = targets.find((t) => !t.startsWith('/'));
      if (sub && READ_ONLY_GIT_SUBCOMMANDS.has(sub.toLowerCase()) && !flags.includes('--force')) {
        risk = 'safe';
      } else {
        risk = 'moderate';
        if (flags.includes('--force') || flags.includes('-f') || flags.includes('--hard')) {
          risk = 'critical';
          dangerTokenSet.add(baseCommand);
          reasons.push('Force or hard reset can discard local work permanently.');
        }
      }
    } else if (baseCommand === 'rm') {
      const hasRecursiveOrForce = flags.some((f) =>
        /^-[a-zA-Z]*[rRf]/.test(f) || f === '--recursive' || f === '--force',
      );
      if (hasRecursiveOrForce || sensitiveTargets.length > 0) {
        risk = 'critical';
        dangerTokenSet.add('rm');
        flags.filter((f) => /[rRf]/.test(f)).forEach((f) => dangerTokenSet.add(f));
        reasons.push('Permanent recursive or forced deletion.');
      } else {
        risk = 'moderate';
      }
    } else if (baseCommand === 'chmod') {
      if (targets.includes('777') || (flags.includes('-R') && sensitiveTargets.length > 0)) {
        risk = 'critical';
        if (targets.includes('777')) dangerTokenSet.add('777');
        reasons.push('Broad recursive or world-writable permissions.');
      } else {
        risk = 'moderate';
      }
    } else if (baseCommand === 'find') {
      if (flags.includes('-delete') || flags.includes('-exec') || flags.includes('-execdir')) {
        risk = 'critical';
        flags.filter((f) => f === '-delete' || f === '-exec').forEach((f) => dangerTokenSet.add(f));
        reasons.push('Executes commands or deletes matched files.');
      } else {
        risk = 'safe';
      }
    } else if (!doc.isDocumented) {
      // Unknown command defaults to moderate so the user can review / View --help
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
      reasons.push('Downloads and executes remote script in shell.');
    }

    if (risk === 'critical' && baseCommand) {
      dangerTokenSet.add(baseCommand);
    }

    segments.push({
      raw: segment,
      operatorBefore,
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
    .filter((s) => s.risk !== 'safe')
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
    sensitiveTargets: Array.from(sensitiveTargetSet),
    signature: sigParts.join('&&') || primarySegment.baseCommand || rawCommand,
    hasPipeToShell,
  };
}
