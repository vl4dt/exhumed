import { describe, expect, it } from 'vitest';
import { checkValuesMatchNormalizedType } from '../../src/report/checks.js';
import type { DbfValue } from '../../src/dbf/types.js';
import type { GenericTable } from '../../src/report/generic-table.js';

// Validates: Requirements 17.1
//
// PERMITTED is not exported, so it is exercised through checkValuesMatchNormalizedType.
// The DBF entries below are hard-coded from the table at git commit 4dde053
// (`git show 4dde053:packages/core/src/report/checks.ts`), before `decimal` and `guid` were added.
type JsType = 'string' | 'number' | 'boolean' | 'Uint8Array';

const SAMPLES: Readonly<Record<JsType, DbfValue>> = {
  string: 'text',
  number: 42,
  boolean: true,
  Uint8Array: new Uint8Array([1, 2, 3]),
};
const JS_TYPES = Object.keys(SAMPLES) as JsType[];

const DBF_PERMITTED_AT_4DDE053: Readonly<Record<string, readonly JsType[]>> = {
  string: ['string'],
  number: ['number'],
  float: ['number'],
  boolean: ['boolean'],
  date: ['string'],
  memo: ['string', 'Uint8Array'],
  integer: ['number'],
  double: ['number'],
  currency: ['string'],
  datetime: ['string'],
  unknown: ['Uint8Array'],
};

function tableOf(normalizedType: string, value: DbfValue): GenericTable {
  return {
    columns: [
      {
        name: 'c',
        sourceType: 'X',
        normalizedType,
        length: 1,
        decimals: 0,
        values: [value],
      },
    ],
    deleted: [false],
    declaredRowCount: 1,
    computedRowCount: 1,
    hasDeletionConcept: true,
  };
}

function accepts(normalizedType: string, jsType: JsType): boolean {
  return (
    checkValuesMatchNormalizedType(tableOf(normalizedType, SAMPLES[jsType])).outcome === 'passed'
  );
}

describe('PERMITTED DBF entries are unchanged since 4dde053', () => {
  for (const [normalizedType, permitted] of Object.entries(DBF_PERMITTED_AT_4DDE053)) {
    for (const jsType of JS_TYPES) {
      const expected = permitted.includes(jsType);
      it(`${normalizedType} ${expected ? 'accepts' : 'rejects'} ${jsType}`, () => {
        expect(accepts(normalizedType, jsType)).toBe(expected);
      });
    }
    it(`${normalizedType} accepts null`, () => {
      expect(checkValuesMatchNormalizedType(tableOf(normalizedType, null)).outcome).toBe('passed');
    });
  }

  it('rejects every non-null value for an unrecognized normalized type', () => {
    for (const jsType of JS_TYPES) {
      expect(accepts('not_a_type', jsType)).toBe(false);
      expect(accepts('toString', jsType)).toBe(false);
    }
  });
});

describe('PERMITTED Access-only entries', () => {
  for (const normalizedType of ['decimal', 'guid']) {
    it(`${normalizedType} accepts string`, () => {
      expect(accepts(normalizedType, 'string')).toBe(true);
    });
    it(`${normalizedType} rejects number`, () => {
      expect(accepts(normalizedType, 'number')).toBe(false);
    });
  }
});
