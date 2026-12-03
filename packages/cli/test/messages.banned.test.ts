import { BANNED_TERMS } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import { USAGE_TEXT, formatSummaryLine, formatUsageError, versionText } from '../src/messages.js';
import type { RunOutcome } from '../src/outcome.js';

// Validates: Requirements 5.6
const OUTCOMES: readonly RunOutcome[] = [
  'RECOVERED_CLEAN',
  'RECOVERED_WITH_WARNINGS',
  'UNREADABLE',
  'USAGE_ERROR',
];

const EMOJI =
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}\u200D\uFE0F\u20E3]/u;

const SAMPLE_PATHS: readonly (readonly string[])[] = [
  [],
  ['/tmp/a.csv'],
  ['/tmp/a.csv', '/tmp/a.report.json', '/tmp/a.report.txt'],
];

// Every fixed string or template output authored in messages.ts. Templates are rendered with
// neutral placeholder arguments so only the authored text is scanned.
const AUTHORED: readonly (readonly [string, string])[] = [
  ['USAGE_TEXT', USAGE_TEXT],
  ['versionText', versionText('1.2.3')],
  ['formatUsageError', formatUsageError('one input file', 'none')],
  ...OUTCOMES.flatMap((outcome) =>
    SAMPLE_PATHS.map(
      (paths) =>
        [
          `formatSummaryLine(${outcome}, ${paths.length} paths)`,
          formatSummaryLine(outcome, paths),
        ] as const,
    ),
  ),
];

describe('messages.ts authored text', () => {
  it('collects a non-empty set of strings', () => {
    expect(AUTHORED.length).toBe(3 + OUTCOMES.length * SAMPLE_PATHS.length);
    for (const [, text] of AUTHORED) expect(text.length).toBeGreaterThan(0);
  });

  it.each(AUTHORED)('%s contains no banned term', (_name, text) => {
    const lower = text.toLowerCase();
    const hits = BANNED_TERMS.filter((term) => lower.includes(term.toLowerCase()));
    expect(hits).toEqual([]);
  });

  it.each(AUTHORED)('%s contains no exclamation mark', (_name, text) => {
    expect(text.includes('!')).toBe(false);
  });

  it.each(AUTHORED)('%s contains no emoji', (_name, text) => {
    expect(EMOJI.test(text)).toBe(false);
  });
});
