// Smoke test for the RowPreview generators (web-app, task 30.1).
// Validates: Requirements 11.2, 11.3, 11.4, 11.5
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CELL_DISPLAY_LIMIT,
  PREVIEW_LIMIT,
  arbTablePreview,
  arbTruncatedPreview,
  arbValue,
} from './arbitraries.js';

const codePoints = (s: string): number => Array.from(s).length;

describe('row-preview arbitraries', () => {
  it('reaches the distinguished value kinds', () => {
    const seen = {
      null: false,
      zero: false,
      negZero: false,
      empty: false,
      bytes: false,
      bool: false,
      nan: false,
      long: false,
    };
    for (const v of fc.sample(arbValue, 2000)) {
      if (v === null) seen.null = true;
      else if (typeof v === 'number') {
        if (Object.is(v, -0)) seen.negZero = true;
        else if (v === 0) seen.zero = true;
        else if (Number.isNaN(v)) seen.nan = true;
      } else if (v === '') seen.empty = true;
      else if (v instanceof Uint8Array) seen.bytes = true;
      else if (typeof v === 'boolean') seen.bool = true;
      else if (typeof v === 'string' && codePoints(v) > CELL_DISPLAY_LIMIT) seen.long = true;
    }
    expect(Object.values(seen).every(Boolean)).toBe(true);
  });

  it('builds long strings from surrogate pairs', () => {
    const long = fc
      .sample(arbValue, 2000)
      .filter((v): v is string => typeof v === 'string' && codePoints(v) > CELL_DISPLAY_LIMIT);
    expect(long.length).toBeGreaterThan(0);
    for (const s of long) expect(s.length).toBeGreaterThan(codePoints(s));
  });

  it('produces previews that agree with sliceTablePreview invariants', () => {
    const shapes = { zeroColumns: false, zeroRows: false, truncated: false, deleted: false };
    fc.assert(
      fc.property(arbTablePreview, (p) => {
        expect(p.rows.length).toBeLessThanOrEqual(PREVIEW_LIMIT);
        expect(p.truncated).toBe(p.totalRowCount > p.rows.length);
        for (const row of p.rows) expect(row.values.length).toBe(p.columns.length);
        if (p.columns.length === 0) shapes.zeroColumns = true;
        if (p.totalRowCount === 0) shapes.zeroRows = true;
        if (p.truncated) shapes.truncated = true;
        if (p.rows.some((r) => r.deleted)) shapes.deleted = true;
      }),
      { numRuns: 300 },
    );
    expect(shapes).toEqual({ zeroColumns: true, zeroRows: true, truncated: true, deleted: true });
  });

  it('always truncates the large previews', () => {
    fc.assert(
      fc.property(arbTruncatedPreview, (p) => {
        expect(p.truncated).toBe(true);
        expect(p.rows.length).toBe(PREVIEW_LIMIT);
        expect(p.totalRowCount).toBeGreaterThan(PREVIEW_LIMIT);
      }),
      { numRuns: 100 },
    );
  });
});
