// Smoke test for the table list generators (web-app, task 32.1).
// Validates: Requirements 12.1, 12.2, 12.5, 12.6
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbTableListCase, realTableListCases, type TableListCase } from './arbitraries.js';

function expectConsistent(c: TableListCase): void {
  expect(c.naming.length).toBe(c.tables.length);
  const seen = new Set<string>();
  c.naming.forEach((entry, i) => {
    expect(entry.index).toBe(i);
    expect(c.tables[i]?.index).toBe(i);
    expect(entry.name).toBe(c.tables[i]?.name);
    expect(entry.slug).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const folded = entry.slug.toLowerCase();
    expect(seen.has(folded)).toBe(false);
    seen.add(folded);
  });
}

describe('table-list arbitraries', () => {
  it('keeps tables and naming aligned with slugs unique case-insensitively', () => {
    let sawEmpty = false;
    let sawSuffixed = false;
    fc.assert(
      fc.property(arbTableListCase, (c) => {
        expectConsistent(c);
        if (c.tables.length === 0) sawEmpty = true;
        if (c.naming.some((e) => /-\d+/.test(e.slug))) sawSuffixed = true;
      }),
      { numRuns: 200 },
    );
    expect(sawEmpty).toBe(true);
    expect(sawSuffixed).toBe(true);
  });

  it('exports real cases from core exhumeAccess', () => {
    const cases = Object.values(realTableListCases);
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) expectConsistent(c);
    expect(cases.some((c) => c.tables.length > 0)).toBe(true);
  });
});
