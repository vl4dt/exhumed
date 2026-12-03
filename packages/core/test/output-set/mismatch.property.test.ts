// Web-app task 5.3. Written before `buildOutputSet` exists (task 5.5); it fails until then.
//
// The design introduces no diagnostic code for a count mismatch: the failure is the
// `{ ok: false; reason: string }` arm of `OutputSetResult`, so nothing is registered in codes.ts.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildOutputSet, type OutputFile } from '../../src/output-set.js';
import {
  arbAccessCase,
  arbAccessCollisionCase,
  arbAccessEmptyCase,
  arbDamagedAccessCase,
  arbDamagedDbfCase,
  arbDbfCase,
  arbOutputSetCase,
} from './arbitraries.js';
import {
  arbMatchedAccessExhumation,
  arbMismatchedAccessExhumation,
  arbStaleFailedAccessExhumation,
  arbStaleFailedDbfExhumation,
} from './hostile-arbitraries.js';

const RUNS = { numRuns: 100 };
const STEM = 'client';

function kinds(files: readonly OutputFile[]): string[] {
  return files.map((f) => f.kind);
}

function countCsv(files: readonly OutputFile[]): number {
  return files.filter((f) => f.kind === 'CSV').length;
}

describe('buildOutputSet: table/report-count mismatch and failed exhumations', () => {
  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('fails closed, with no files, when the Access table and report counts differ', () => {
    fc.assert(
      fc.property(arbMismatchedAccessExhumation, (exhumation) => {
        expect(exhumation.ok).toBe(true);
        const result = buildOutputSet(STEM, { format: 'ACCESS', exhumation });
        expect(result.ok).toBe(false);
        expect('files' in result).toBe(false);
        if (!result.ok) expect(result.reason.length).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('succeeds with one trio per table when the counts agree', () => {
    fc.assert(
      fc.property(arbMatchedAccessExhumation, (exhumation) => {
        const result = buildOutputSet(STEM, { format: 'ACCESS', exhumation });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const n = exhumation.ok ? exhumation.database.tables.length : 0;
        expect(result.files.length).toBe(2 + 3 * n);
        expect(countCsv(result.files)).toBe(n);
        const csvIndexes = result.files.filter((f) => f.kind === 'CSV').map((f) => f.tableIndex);
        expect(csvIndexes).toEqual(Array.from({ length: n }, (_, i) => i));
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('succeeds for every real exhumation, matching or damaged, dBase or Access', () => {
    fc.assert(
      fc.property(arbOutputSetCase, (c) => {
        const result = buildOutputSet(STEM, c.input);
        expect(result.ok).toBe(true);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('succeeds for real undamaged, colliding-name, and empty Access files', () => {
    fc.assert(
      fc.property(fc.oneof(arbAccessCase, arbAccessCollisionCase, arbAccessEmptyCase), (c) => {
        const result = buildOutputSet(STEM, c.input);
        expect(result.ok).toBe(true);
        if (!result.ok || !c.input.exhumation.ok) return;
        expect(countCsv(result.files)).toBe(c.input.exhumation.database.tables.length);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('emits no CSV for a real ok:false exhumation, only the report pair', () => {
    fc.assert(
      fc.property(fc.oneof(arbDamagedDbfCase, arbDamagedAccessCase), (c) => {
        const result = buildOutputSet(STEM, c.input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        if (c.input.exhumation.ok) return;
        expect(countCsv(result.files)).toBe(0);
        expect(kinds(result.files)).toEqual(['REPORT_JSON', 'REPORT_TEXT']);
        expect(result.files.every((f) => f.tableIndex === null)).toBe(true);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('emits no CSV for an ok:false exhumation that carries stale tables', () => {
    fc.assert(
      fc.property(
        fc.oneof(arbStaleFailedDbfExhumation, arbStaleFailedAccessExhumation),
        (input) => {
          const result = buildOutputSet(STEM, input);
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(countCsv(result.files)).toBe(0);
          expect(kinds(result.files)).toEqual(['REPORT_JSON', 'REPORT_TEXT']);
          expect(result.files.every((f) => f.tableIndex === null)).toBe(true);
        },
      ),
      RUNS,
    );
  });

  // Feature: web-app, Property 5: A table/report-count mismatch fails closed; otherwise buildOutputSet succeeds
  it('writes a CSV for an ok:true dBase exhumation and none for ok:false', () => {
    fc.assert(
      fc.property(arbDbfCase, (c) => {
        const result = buildOutputSet(STEM, c.input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(kinds(result.files)).toEqual(
          c.input.exhumation.ok
            ? ['REPORT_JSON', 'REPORT_TEXT', 'CSV']
            : ['REPORT_JSON', 'REPORT_TEXT'],
        );
      }),
      RUNS,
    );
  });
});
