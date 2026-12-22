// src/features/git/core/ops/commitOptions.ts
// Argv-based commit runner supporting signoff, --no-verify, --allow-empty, --verbose,
// --amend, and Co-authored-by trailers.

import { git } from '../exec/gitCommand';

export interface CommitExecutionOptions {
  signoff?: boolean;
  noVerify?: boolean;
  allowEmpty?: boolean;
  verbose?: boolean;
  amend?: boolean;
  coAuthors?: string[];
}

/** Appends normalized `Co-authored-by:` trailers without duplicating existing ones. */
export function appendCoAuthorTrailers(message: string, coAuthors: readonly string[]): string {
  const base = (message || '').replace(/\s+$/, '');
  const valid = coAuthors
    .map((c) => c.trim())
    .filter(Boolean)
    .filter((c) => !base.toLowerCase().includes(`co-authored-by: ${c.toLowerCase()}`));

  if (valid.length === 0) return base;
  const trailerBlock = valid.map((c) => `Co-authored-by: ${c}`).join('\n');
  return base ? `${base}\n\n${trailerBlock}` : trailerBlock;
}

export async function commitWithOptions(
  cwd: string,
  message: string,
  opts: CommitExecutionOptions = {},
): Promise<void> {
  const finalMsg = opts.coAuthors?.length
    ? appendCoAuthorTrailers(message, opts.coAuthors)
    : message;

  const args: (string | false | undefined)[] = [
    'commit',
    Boolean(opts.amend) && '--amend',
    Boolean(opts.signoff) && '--signoff',
    Boolean(opts.noVerify) && '--no-verify',
    Boolean(opts.allowEmpty) && '--allow-empty',
    Boolean(opts.verbose) && '--verbose',
  ];

  if (finalMsg.trim()) {
    args.push('-m', finalMsg);
  } else if (opts.amend) {
    args.push('--no-edit');
  } else if (opts.allowEmpty) {
    args.push('-m', 'chore: empty commit');
  }

  await git(args, { cwd, visible: true });
}
