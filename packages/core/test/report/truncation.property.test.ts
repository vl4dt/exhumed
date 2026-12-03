import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { exhumeDbf } from '../../src/exhume.js';
import { columnChecksum } from '../../src/report/checksum.js';
import type { DbfValue } from '../../src/dbf/types.js';
import type { Exhumation } from '../../src/report/types.js';
import { arbValidFile } from '../arbitraries.js';

// Feature: verification-report, Property 16: Truncation safety at the report layer
// Validates: Requirements 16.2

const RUNS = { numRuns: 200 };

/** A valid file together with a cut point in [0, length]. Shrinks toward a short, uncut file. */
const arbCutFile = arbValidFile.chain((file) =>
  fc.nat({ max: file.dbf.length }).map((cut) => ({ file, cut })),
);

function tryExhume(bytes: Uint8Array, memo: Uint8Array | undefined): Exhumation | undefined {
  let result: Exhumation | undefined;
  expect(() => {
    result = exhumeDbf(bytes, memo);
  }).not.toThrow();
  return result;
}

describe('Property 16: Truncation safety at the report layer', () => {
  it('a cut file yields a consistent report whose rows and columns match the full parse', () => {
    fc.assert(
      fc.property(arbCutFile, ({ file, cut }) => {
        const full = tryExhume(file.dbf, file.memo);
        const original = file.dbf.slice();
        const cutBytes = file.dbf.slice(0, cut);
        const part = tryExhume(cutBytes, file.memo);
        expect(full).toBeDefined();
        expect(part).toBeDefined();
        if (full === undefined || part === undefined) return;

        // The input bytes are not mutated by the full run.
        expect(file.dbf).toEqual(original);

        // A Report is always present and its outcome agrees with `ok`.
        const report = part.report;
        expect(report.schemaVersion).toBe(1);
        expect(report.outcome).toBe(part.ok ? 'RECOVERED' : 'UNREADABLE');
        expect(report.source.inputs.dbf.byteLength).toBe(cut);
        expect(report.checks.some((c) => c.id === 'REPORT_CONSTRUCTION')).toBe(false);

        // Any cut that removes trailing bytes is reported through at least one diagnostic.
        // Removing only the trailing EOF marker is reported by DBF_EOF_MARKER_MISSING.
        if (cut < file.dbf.length) {
          expect(report.diagnostics.length).toBeGreaterThan(0);
        }
        if (!part.ok) {
          expect(report.diagnostics.length).toBeGreaterThan(0);
          expect(part.table).toBeNull();
          expect(report.rows.returned).toBe(0);
        }

        // Every offset that points into the table file lies within the bytes supplied.
        for (const entry of report.diagnostics) {
          if (entry.buffer === 'dbf') {
            expect(entry.offset).toBeGreaterThanOrEqual(0);
            expect(entry.offset).toBeLessThanOrEqual(cut);
          } else if (entry.buffer === 'memo') {
            expect(entry.offset).toBeGreaterThanOrEqual(0);
            expect(entry.offset).toBeLessThanOrEqual(file.memo?.length ?? 0);
          }
        }

        if (!part.ok || !full.ok) return;

        // Prefix property: each returned row equals the matching row of the full parse.
        const returned = part.table.rows.length;
        expect(report.rows.returned).toBe(returned);
        expect(returned).toBeLessThanOrEqual(full.report.rows.returned);
        expect(part.table.rows).toEqual(full.table.rows.slice(0, returned));

        // Column identity is unchanged, and each checksum equals the oracle over the full
        // parse's first `returned` values.
        const shared = Math.min(report.columns.length, full.report.columns.length);
        for (let j = 0; j < shared; j += 1) {
          const cutColumn = report.columns[j];
          const fullColumn = full.report.columns[j];
          if (cutColumn === undefined || fullColumn === undefined) continue;
          expect(cutColumn.name).toBe(fullColumn.name);
          expect(cutColumn.sourceType).toBe(fullColumn.sourceType);
          expect(cutColumn.normalizedType).toBe(fullColumn.normalizedType);
          expect(cutColumn.length).toBe(fullColumn.length);
          expect(cutColumn.decimals).toBe(fullColumn.decimals);

          const prefixValues: DbfValue[] = full.table.rows
            .slice(0, returned)
            .map((row) => row.values[j] ?? null);
          expect(cutColumn.checksum.value).toBe(
            columnChecksum(cutColumn.normalizedType, prefixValues),
          );
        }
      }),
      RUNS,
    );
  });

  it('a cut inside the header or descriptor block is reported and never throws', () => {
    fc.assert(
      fc.property(
        arbValidFile.chain((file) => {
          const headerLength = file.dbf.length > 0 ? Math.min(file.dbf.length, 33) : 0;
          return fc.nat({ max: Math.max(0, headerLength - 1) }).map((cut) => ({ file, cut }));
        }),
        ({ file, cut }) => {
          const part = tryExhume(file.dbf.slice(0, cut), file.memo);
          expect(part).toBeDefined();
          expect(part?.report.diagnostics.length).toBeGreaterThan(0);
        },
      ),
      RUNS,
    );
  });
});
