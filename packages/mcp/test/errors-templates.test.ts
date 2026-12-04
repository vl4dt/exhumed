import { BANNED_TERMS } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import {
  ERROR_SUMMARIES,
  containsBannedTermOrPunctuation,
  internalError,
  notAnAccessFileError,
  notARecognizedReportError,
  notFoundError,
  tableNotFoundError,
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  outputUnwritableError,
  outsideRootError,
  pathFailureError,
  responseTooLargeError,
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
    expect(summaries.length).toBe(12);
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
    tableNotFoundError('Invoices'),
    tableNotFoundError(7),
    notAnAccessFileError(suppliedPath),
    responseTooLargeError(suppliedPath),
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

// Validates: Requirements 10.1, 10.2
describe('Access error templates', () => {
  it('keeps the two Access summaries in ERROR_SUMMARIES', () => {
    expect(Object.keys(ERROR_SUMMARIES)).toEqual(
      expect.arrayContaining(['tableNotFound', 'notAnAccessFile']),
    );
  });

  it.each([
    ['tableNotFound', ERROR_SUMMARIES.tableNotFound],
    ['notAnAccessFile', ERROR_SUMMARIES.notAnAccessFile],
  ])('summary %s is non-empty and passes the banned-term check', (_name, text) => {
    expect(text.length).toBeGreaterThan(0);
    expect(containsBannedTermOrPunctuation(text)).toBe(false);
  });

  const selectors: [string, string | number][] = [
    ['string name', 'Invoices'],
    ['index zero', 0],
    ['large index', 4294967295],
    ['spaces and unicode', 'Kunden \u00dcbersicht \u65e5\u672c\u8a9e'],
  ];

  it.each(selectors)(
    'tableNotFoundError (%s) is the summary plus the labelled value',
    (_n, sel) => {
      const text = textOf(tableNotFoundError(sel));
      expect(text).toBe(`${ERROR_SUMMARIES.tableNotFound} Table: ${String(sel)}`);
      expect(containsBannedTermOrPunctuation(text)).toBe(false);
    },
  );

  const paths: [string, string][] = [
    ['plain', 'data/clients/ledger.mdb'],
    ['spaces and unicode', 'data/Kunden \u00dcbersicht/Buch \u65e5\u672c.accdb'],
  ];

  it.each(paths)('notAnAccessFileError (%s) is the summary plus the labelled path', (_n, path) => {
    const text = textOf(notAnAccessFileError(path));
    expect(text).toBe(`${ERROR_SUMMARIES.notAnAccessFile} Path: ${path}`);
    expect(containsBannedTermOrPunctuation(text)).toBe(false);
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
