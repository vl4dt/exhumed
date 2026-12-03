import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { slugifyTableNames } from '../../src/report/table-naming.js';
import {
  arbAccessCase,
  arbAccessCollisionCase,
  arbAccessEmptyCase,
  arbDamagedAccessCase,
  arbDamagedDbfCase,
  arbDbfCase,
  arbDbfCaseWithMemo,
  arbOutputSetCase,
  arbReadableDbfCase,
  type OutputSetCase,
} from './arbitraries.js';

const N = 100;

function timed<T>(label: string, arb: fc.Arbitrary<T>): T[] {
  const start = Date.now();
  const samples = fc.sample(arb, N);
  console.log(`output-set arbitraries: ${label}: ${Date.now() - start} ms per ${N} samples`);
  return samples;
}

function expectWellFormed(c: OutputSetCase): void {
  expect(c.fileName.length).toBeGreaterThan(0);
  expect(c.bytes).toBeInstanceOf(Uint8Array);
  expect(typeof c.input.exhumation.ok).toBe('boolean');
  if (c.input.format === 'DBF') {
    const e = c.input.exhumation;
    expect(e.report).toBeDefined();
    expect(e.ok ? e.table !== null : e.table === null).toBe(true);
  } else {
    const e = c.input.exhumation;
    expect(e.fileReport).toBeDefined();
    expect(e.ok ? e.database !== null : e.database === null).toBe(true);
    if (e.ok) expect(e.database.tables.length).toBe(e.tableReports.length);
    else expect(e.tableReports).toEqual([]);
  }
}

describe('output-set arbitraries', () => {
  it('arbDbfCase and arbDamagedDbfCase yield well-formed dBase cases', () => {
    for (const c of [...timed('dbf', arbDbfCase), ...timed('dbf damaged', arbDamagedDbfCase)]) {
      expect(c.input.format).toBe('DBF');
      expectWellFormed(c);
    }
  });

  it('arbDbfCase leaves some files undamaged and readable', () => {
    const samples = timed('dbf readable', arbReadableDbfCase);
    for (const c of samples) {
      expect(c.input.exhumation.ok).toBe(true);
      expect(c.damage).toEqual([]);
    }
  });

  it('arbDbfCaseWithMemo carries the memo sidecar it passed to exhumeDbf', () => {
    for (const c of timed('dbf memo', arbDbfCaseWithMemo)) {
      expect(c.memoBytes).toBeInstanceOf(Uint8Array);
      expect(c.input.exhumation.report.source.inputs.memo).not.toBeNull();
    }
  });

  it('arbDamagedDbfCase raises warnings for at least some samples', () => {
    const samples = timed('dbf warnings', arbDamagedDbfCase);
    const withDiagnostics = samples.filter((c) => c.input.exhumation.report.diagnostics.length > 0);
    expect(withDiagnostics.length).toBeGreaterThan(0);
  });

  it('arbAccessCase yields readable files with at least one table', () => {
    for (const c of timed('access', arbAccessCase)) {
      expect(c.input.format).toBe('ACCESS');
      expectWellFormed(c);
      const e = c.input.exhumation;
      expect(e.ok).toBe(true);
      if (!e.ok) continue;
      expect(e.database.tables.length).toBeGreaterThanOrEqual(1);
      expect(e.database.tables.length).toBe(c.tableNames.length);
    }
  });

  it('arbAccessCollisionCase has table names that slug alike, ignoring case', () => {
    for (const c of timed('access collision', arbAccessCollisionCase)) {
      expectWellFormed(c);
      expect(c.input.exhumation.ok).toBe(true);
      expect(c.tableNames.length).toBeGreaterThanOrEqual(2);
      expect(new Set(c.tableNames).size).toBe(c.tableNames.length);
      // Without the collision rule, two bare slugs would be equal ignoring case.
      const bare = c.tableNames.map((n) => n.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase());
      expect(new Set(bare).size).toBeLessThan(bare.length);
      const slugs = slugifyTableNames(c.tableNames).map((s) => s.slug.toLowerCase());
      expect(new Set(slugs).size).toBe(slugs.length);
    }
  });

  it('arbAccessEmptyCase has no tables', () => {
    for (const c of timed('access empty', arbAccessEmptyCase)) {
      expectWellFormed(c);
      const e = c.input.exhumation;
      expect(e.ok).toBe(true);
      if (e.ok) expect(e.database.tables).toEqual([]);
    }
  });

  it('arbDamagedAccessCase yields well-formed values, readable or not', () => {
    const samples = timed('access damaged', arbDamagedAccessCase);
    for (const c of samples) expectWellFormed(c);
    expect(samples.some((c) => c.damage.length > 0)).toBe(true);
  });

  it('arbOutputSetCase mixes both formats', () => {
    const samples = timed('mixed', arbOutputSetCase);
    for (const c of samples) expectWellFormed(c);
    expect(new Set(samples.map((c) => c.input.format))).toEqual(new Set(['DBF', 'ACCESS']));
  });
});
