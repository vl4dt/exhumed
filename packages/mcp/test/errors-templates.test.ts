import { BANNED_TERMS } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import {
  ERROR_SUMMARIES,
  containsBannedTermOrPunctuation,
  internalError,
  notARecognizedReportError,
  notFoundError,
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  outputUnwritableError,
  outsideRootError,
  pathFailureError,
  toToolError,
  unreadableError,
} from '../src/errors.js';

// Validates: Requirements 7.4

const EMOJI = /\p{Extended_Pictographic}/u;

function textOf(result: ReturnType<typeof toToolError>): string {
  const block = result.content[0];
  return block !== undefined && block.type === 'text' ? block.text : '';
}

describe('fixed error templates', () => {
  const summaries = Object.entries(ERROR_SUMMARIES);

  it('enumerates the expected templates', () => {
    expect(summaries.length).toBe(9);
    for (const [, text] of summaries) expect(text.length).toBeGreaterThan(0);
  });

  it.each(summaries)('%s contains no banned term', (_name, text) => {
    const lower = text.toLowerCase();
    for (const term of BANNED_TERMS) expect(lower.includes(term.toLowerCase())).toBe(false);
  });

  it.each(summaries)('%s contains no exclamation mark', (_name, text) => {
    expect(text.includes('!')).toBe(false);
  });

  it.each(summaries)('%s contains no emoji', (_name, text) => {
    expect(EMOJI.test(text)).toBe(false);
  });

  it.each(summaries)('%s is accepted by containsBannedTermOrPunctuation', (_name, text) => {
    expect(containsBannedTermOrPunctuation(text)).toBe(false);
  });
});

describe('builder output', () => {
  const suppliedPath = 'data/clients/ledger.dbf';
  const results = [
    outsideRootError(suppliedPath),
    notFoundError(suppliedPath),
    unreadableError(suppliedPath),
    pathFailureError('outside_root', suppliedPath),
    pathFailureError('not_found', suppliedPath),
    pathFailureError('unreadable', suppliedPath),
    outputExistsError(suppliedPath),
    outputDirectoryMissingError('data/clients'),
    outputIsSymlinkError(suppliedPath),
    outputUnwritableError(suppliedPath),
    notARecognizedReportError(),
    internalError(),
  ];

  it('marks every builder result as an error with one text block', () => {
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(result.content[0]?.type).toBe('text');
    }
  });

  it('produces text free of banned terms, exclamation marks and emoji', () => {
    for (const result of results) {
      expect(containsBannedTermOrPunctuation(textOf(result))).toBe(false);
    }
  });
});

describe('containsBannedTermOrPunctuation', () => {
  it('flags every banned term, case-insensitively', () => {
    for (const term of BANNED_TERMS) {
      expect(containsBannedTermOrPunctuation(`x ${term.toUpperCase()} y`)).toBe(true);
    }
  });

  it('flags an exclamation mark', () => {
    expect(containsBannedTermOrPunctuation('Done!')).toBe(true);
  });

  it('flags an emoji', () => {
    expect(containsBannedTermOrPunctuation('Done \u{1F600}')).toBe(true);
  });

  it('accepts plain text', () => {
    expect(containsBannedTermOrPunctuation('The path does not exist.')).toBe(false);
  });
});
