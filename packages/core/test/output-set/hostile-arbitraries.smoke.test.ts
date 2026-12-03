import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  HUGE_STRING_LIMIT,
  arbFrozenHostileOutputSetInput,
  arbHostileFileName,
  arbHostileName,
  arbHostileOutputSetInput,
  arbMismatchedAccessExhumation,
  arbStaleFailedAccessExhumation,
  arbStaleFailedDbfExhumation,
  arbZeroColumnDbfTable,
} from './hostile-arbitraries.js';

describe('hostile output-set arbitraries', () => {
  it('mismatched Access exhumations differ in table and report counts', () => {
    fc.assert(
      fc.property(arbMismatchedAccessExhumation, (e) => {
        expect(e.ok && e.database.tables.length !== e.tableReports.length).toBe(true);
      }),
      { numRuns: 50 },
    );
  });

  it('failed exhumations carry stale data; zero-column tables have no columns', () => {
    fc.assert(
      fc.property(
        arbStaleFailedDbfExhumation,
        arbStaleFailedAccessExhumation,
        arbZeroColumnDbfTable,
        (d, a, z) => {
          expect(d.exhumation.ok).toBe(false);
          expect(a.exhumation.ok).toBe(false);
          expect('table' in d.exhumation && d.exhumation.table !== null).toBe(true);
          expect('database' in a.exhumation && a.exhumation.database !== null).toBe(true);
          expect(z.columns).toHaveLength(0);
        },
      ),
      { numRuns: 30 },
    );
  });

  it('names stay bounded and file names include odd cases', () => {
    fc.assert(
      fc.property(arbHostileName, arbHostileFileName, (n, f) => {
        expect(n.length).toBeLessThanOrEqual(HUGE_STRING_LIMIT + 64);
        expect(f.length).toBeLessThanOrEqual(HUGE_STRING_LIMIT + 64);
      }),
      { numRuns: 100 },
    );
  });

  it('samples every input shape, frozen inputs reject writes', () => {
    const samples = fc.sample(arbHostileOutputSetInput, { numRuns: 100, seed: 1 });
    expect(new Set(samples.map((s) => s.format))).toEqual(new Set(['DBF', 'ACCESS']));
    const [frozen] = fc.sample(arbFrozenHostileOutputSetInput, { numRuns: 1, seed: 2 });
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(() => {
      Object.assign(frozen as object, { format: 'x' });
    }).toThrow(TypeError);
  });
});
