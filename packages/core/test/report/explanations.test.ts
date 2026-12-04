import { describe, expect, it } from 'vitest';
import { CODES } from '../../src/codes.js';
import {
  EXPLANATIONS,
  UNREGISTERED_EXPLANATION,
  explanationFor,
  type Explanation,
} from '../../src/report/explanations.js';
import { BANNED_TERMS } from '../../src/report/statement.js';

const FIELDS = ['meaning', 'effect', 'action'] as const;

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200d|\ufe0f/u;
const SCREAMING_SNAKE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const CAMEL_CASE = /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g;
/** Product names that look like camelCase but are not source identifiers. */
const PRODUCT_NAMES: ReadonlySet<string> = new Set(['dBase']);
const SOURCE_MARKERS = /`|\b\w+\.(?:ts|js|json)\b|\w+\(\)|::|=>/g;

/** Returns the tone violations in `text`; `code` is the only identifier allowed. */
function toneViolations(text: string, code: string | null): string[] {
  const found: string[] = [];
  const lower = text.toLowerCase();
  for (const term of BANNED_TERMS) {
    if (lower.includes(term)) found.push(`banned term: ${term}`);
  }
  if (text.includes('!')) found.push('exclamation mark');
  if (EMOJI.test(text)) found.push('emoji');
  for (const m of text.match(SCREAMING_SNAKE) ?? []) {
    if (m !== code) found.push(`identifier: ${m}`);
  }
  for (const m of text.match(CAMEL_CASE) ?? []) {
    if (!PRODUCT_NAMES.has(m)) found.push(`identifier: ${m}`);
  }
  for (const m of text.match(SOURCE_MARKERS) ?? []) found.push(`source marker: ${m}`);
  return found;
}

function checkEntry(entry: Explanation, code: string | null): void {
  for (const field of FIELDS) {
    const text = entry[field];
    expect(typeof text).toBe('string');
    expect(text.trim().length, `${code ?? 'UNREGISTERED'}.${field} is empty`).toBeGreaterThan(0);
    expect(toneViolations(text, code), `${code ?? 'UNREGISTERED'}.${field}`).toEqual([]);
  }
}

describe('explanation registry', () => {
  it('has exactly the keys of CODES', () => {
    expect(Object.keys(EXPLANATIONS).sort()).toEqual(Object.keys(CODES).sort());
  });

  it('has non-empty, tone-clean meaning, effect, and action for every code', () => {
    for (const [code, entry] of Object.entries(EXPLANATIONS)) {
      checkEntry(entry, code);
    }
  });

  it('has a non-empty, tone-clean UNREGISTERED_EXPLANATION', () => {
    checkEntry(UNREGISTERED_EXPLANATION, null);
  });

  it('flags violations in the tone scan itself', () => {
    expect(toneViolations('Perfect!', null).length).toBeGreaterThan(1);
    expect(toneViolations('See DBF_OTHER_CODE.', 'DBF_X_Y')).not.toEqual([]);
    expect(toneViolations('Call parseDbf.', null)).not.toEqual([]);
    expect(toneViolations('Done \u{1F47B}', null)).not.toEqual([]);
    expect(toneViolations('The file is shorter than required.', null)).toEqual([]);
  });
});

describe('deleted slot explanations', () => {
  const table = EXPLANATIONS.MDB_DELETED_SLOT_EMPTY;
  const catalog = EXPLANATIONS.MDB_CATALOG_DELETED_SLOT_EMPTY;

  it('registers the catalog code with its own entry', () => {
    expect(CODES.MDB_CATALOG_DELETED_SLOT_EMPTY.severity).toBe('warning');
    expect(catalog).not.toBe(table);
    expect(catalog.meaning).not.toBe(table.meaning);
  });

  it('explains the catalog entry as the internal list of tables, not as a table', () => {
    const text = `${catalog.meaning} ${catalog.effect} ${catalog.action}`.toLowerCase();
    expect(text).toContain('internal list of tables');
    expect(text).not.toContain('per table');
    expect(catalog.action.toLowerCase()).toContain('no action');
  });

  it('explains the table entry as deleted rows of that table', () => {
    expect(table.meaning.toLowerCase()).toContain('this table');
    expect(table.meaning.toLowerCase()).toContain('deleted rows');
    expect(`${table.meaning} ${table.effect} ${table.action}`).not.toContain('internal list');
  });
});

describe('explanationFor', () => {
  it('returns the registered entry for every registered code', () => {
    for (const code of Object.keys(CODES)) {
      expect(explanationFor(code)).toBe(EXPLANATIONS[code as keyof typeof EXPLANATIONS]);
    }
  });

  it.each(['', 'NOT_A_CODE', 'dbf_header_truncated', 'toString', '__proto__', 'constructor'])(
    'returns UNREGISTERED_EXPLANATION for %j',
    (code) => {
      expect(explanationFor(code)).toBe(UNREGISTERED_EXPLANATION);
    },
  );
});
