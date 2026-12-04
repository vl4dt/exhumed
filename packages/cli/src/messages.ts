import { escapeControlAndSurrogates } from '@exhumed/core';
import type { RunOutcome } from './outcome.js';

/**
 * Formats one path for a summary line. An ordinary path is printed verbatim. A path that is
 * empty, starts with a double quote, contains ", ", or holds control characters or lone
 * surrogates is quoted: backslash and double quote are doubled, and control characters and
 * lone surrogates are escaped.
 */
function formatPathToken(path: string): string {
  const escaped = escapeControlAndSurrogates(path);
  const needsQuote = path === '' || path.startsWith('"') || path.includes(', ') || escaped !== path;
  if (!needsQuote) return path;
  // Backslash is doubled before escaping so that a literal `\u{0A}` stays distinguishable
  // from an escaped newline. Escaping adds no double quote, so doubling quotes afterwards is safe.
  const body = escapeControlAndSurrogates(path.replace(/\\/gu, '\\\\')).replace(/"/gu, '""');
  return `"${body}"`;
}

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
  return `${phrase}. Files written: ${written.map(formatPathToken).join(', ')}`;
}

/** Most paths the Access summary line prints; the rest are counted. */
const ACCESS_SUMMARY_PATH_CAP = 10;

/**
 * The Access one-line stdout summary: the outcome, the table count, the file count, then at
 * most ten written paths. Paths past the cap are counted, not printed.
 */
export function formatAccessSummaryLine(
  outcome: RunOutcome,
  tableCount: number,
  writtenPaths: readonly string[],
): string {
  const head = `${OUTCOME_PHRASES[outcome]}. Tables recovered: ${tableCount}. Files written: ${writtenPaths.length}.`;
  if (writtenPaths.length === 0) return head;
  const shown = writtenPaths.slice(0, ACCESS_SUMMARY_PATH_CAP).map(formatPathToken).join(', ');
  const omitted = writtenPaths.length - ACCESS_SUMMARY_PATH_CAP;
  if (omitted <= 0) return `${head} ${shown}`;
  return `${head} ${shown}. ${omitted} further ${omitted === 1 ? 'path' : 'paths'} omitted.`;
}

export const USAGE_TEXT = [
  'Usage: exhumed [options] <file.dbf | file.mdb | file.accdb>',
  '',
  'Recovers a dBase table, or every table of an Access file, to CSV and writes a verification report.',
  'The file type is decided from the file contents, not from the extension.',
  'A memo file (.dbt or .fpt) with the same name in the same directory is used if present.',
  'Memo files do not apply to Access files. Access files are read, never modified.',
  '',
  'Arguments:',
  '  <file>           The dBase or Access file to read. Exactly one is required.',
  '',
  'Options:',
  '  --out-dir <dir>  Write output files to <dir> instead of the input file directory.',
  '                   The directory is created if it does not exist.',
  '  --force          Replace output files that already exist. Without it, if any file of the',
  '                   set already exists, nothing is written.',
  '  --help           Print this message and exit.',
  '  --version        Print the version and exit.',
  '',
  'Output files for a dBase file, named after the input file:',
  '  <name>.csv, <name>.report.json, <name>.report.txt',
  '',
  'Output files for an Access file, named after the input file (<name>) and each table (<slug>):',
  '  <name>.report.json, <name>.report.txt',
  '  <name>.<slug>.csv, <name>.<slug>.report.json, <name>.<slug>.report.txt',
  '  The <name> reports cover the whole file. Their OUTPUT FILES section and the "slug" field',
  '  of each table show which files belong to which table.',
  '  A <slug> is the table name with every character other than letters, digits, hyphen',
  '  and underscore replaced by an underscore, shortened to 100 characters. A name that is',
  '  empty or is a Windows device name (such as CON or LPT1) is changed to remain a valid file',
  '  name. If two slugs are the same when upper and lower case are ignored, the later table',
  '  receives a suffix made from its table number.',
  '  If any file of the set already exists and --force is not given, nothing is written.',
  '  The summary line lists up to 10 written paths and counts the rest.',
  '',
  'Exit codes (for an Access file, the worst result across the file and its tables):',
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
  const safeExpected = stripTerminalPunctuation(escapeControlAndSurrogates(expected));
  const safeFound = stripTerminalPunctuation(escapeControlAndSurrogates(found));
  return `Usage error. Expected: ${safeExpected}. Found: ${safeFound}.\nRun with --help for usage.`;
}

/** Removes trailing whitespace and sentence punctuation so the template adds exactly one period. */
function stripTerminalPunctuation(text: string): string {
  return text.replace(/[\s.!?]+$/u, '');
}
