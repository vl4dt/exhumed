import type { RunOutcome } from './outcome.js';

/** The one-line stdout summary: the outcome, then every path written. */
const OUTCOME_PHRASES: Readonly<Record<RunOutcome, string>> = {
  RECOVERED_CLEAN: 'recovered, no warnings',
  RECOVERED_WITH_WARNINGS: 'recovered, with warnings; see the report',
  UNREADABLE: 'unreadable; no table was produced',
  USAGE_ERROR: 'usage error; nothing was written',
};

export function formatSummaryLine(outcome: RunOutcome, written: readonly string[]): string {
  const phrase = OUTCOME_PHRASES[outcome];
  if (written.length === 0) return `${phrase}. Files written: none.`;
  return `${phrase}. Files written: ${written.join(', ')}`;
}

export const USAGE_TEXT = [
  'Usage: exhumed [options] <file.dbf>',
  '',
  'Recovers a dBase table to CSV and writes a verification report.',
  'A memo file (.dbt or .fpt) with the same name in the same directory is used if present.',
  '',
  'Arguments:',
  '  <file.dbf>       The table file to read. Exactly one is required.',
  '',
  'Options:',
  '  --out-dir <dir>  Write output files to <dir> instead of the input file directory.',
  '                   The directory is created if it does not exist.',
  '  --force          Replace output files that already exist.',
  '  --help           Print this message and exit.',
  '  --version        Print the version and exit.',
  '',
  'Output files, named after the input file:',
  '  <name>.csv, <name>.report.json, <name>.report.txt',
  '',
  'Exit codes:',
  '  0   recovered, no warnings',
  '  1   recovered, with warnings listed in the report',
  '  2   unreadable; no table was produced',
  '  64  usage error',
].join('\n');

/**
 * The `--version` output. The caller (bin.ts) reads the version from package.json at run time
 * and passes it in, so this module has no JSON import.
 */
export function versionText(version: string): string {
  return version;
}

/**
 * Template for usage-error messages: what was expected, what was found.
 * No stack trace is ever included.
 */
export function formatUsageError(expected: string, found: string): string {
  return `Usage error. Expected: ${stripTerminalPunctuation(expected)}. Found: ${stripTerminalPunctuation(found)}.\nRun with --help for usage.`;
}

/** Removes trailing whitespace and sentence punctuation so the template adds exactly one period. */
function stripTerminalPunctuation(text: string): string {
  return text.replace(/[\s.!?]+$/u, '');
}
