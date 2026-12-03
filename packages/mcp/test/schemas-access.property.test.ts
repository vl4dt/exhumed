import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { Report } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  AccessFileReportSchema,
  ExhumeAccessInputSchema,
  ExhumeAccessOutputSchema,
  RenderInputSchema,
} from '../src/schemas.js';
import {
  arbAccessFileReport,
  arbCliWrittenAccessFileReport,
  arbExhumeAccessOutput,
  arbTableSelector,
} from './access-arbitraries.js';
import { arbDbfFixture } from './dbf-fixtures.js';

// Feature: access-surfaces, Property 19: The Access zod schemas accept every validly shaped value
// **Validates: Requirements 8.1, 8.3**
// Pending implementation in tasks 13.2-13.4: the Access schemas are not exported yet.

describe('Property 19: The Access zod schemas accept every validly shaped value', () => {
  it('AccessFileReportSchema parses every generated AccessFileReport to an equal value', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const parsed = AccessFileReportSchema.safeParse(report);
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(parsed.data).toEqual(report);
      }),
    );
  });

  it('AccessFileReportSchema accepts the report of an unreadable (zero-table) file', () => {
    const result = exhumeAccess(new Uint8Array(0));
    expect(result.fileReport.outcome).toBe('UNREADABLE');
    expect(result.fileReport.tables).toHaveLength(0);
    const parsed = AccessFileReportSchema.safeParse(result.fileReport);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual(result.fileReport);
  });

  it('ExhumeAccessOutputSchema parses every generated ExhumeAccessOutput', () => {
    fc.assert(
      fc.property(arbExhumeAccessOutput, (output) => {
        const parsed = ExhumeAccessOutputSchema.safeParse(output);
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(parsed.data).toEqual(output);
      }),
    );
  });

  it('RenderInputSchema accepts { report } for a DBF Report', () => {
    fc.assert(
      fc.property(arbDbfFixture, (fx) => {
        const report = exhumeDbf(fx.dbf, fx.memo).report;
        expect(RenderInputSchema.safeParse({ report }).success).toBe(true);
      }),
    );
  });

  it('RenderInputSchema accepts a per-table Report with an Access source and no language driver byte', () => {
    fc.assert(
      fc.property(
        arbDbfFixture,
        fc.constantFrom<'ACCESS_HEADER' | 'ACCESS_UCS2'>('ACCESS_HEADER', 'ACCESS_UCS2'),
        (fx, selection) => {
          const base = exhumeDbf(fx.dbf, fx.memo).report;
          const report: Report = {
            ...base,
            source: {
              ...base.source,
              format: 'ACCESS',
              codepage: {
                name: selection === 'ACCESS_UCS2' ? 'UCS-2' : 'cp1252',
                languageDriverByte: null,
                selection,
                note: null,
              },
            },
          };
          expect(RenderInputSchema.safeParse({ report }).success).toBe(true);
        },
      ),
    );
  });

  it('RenderInputSchema accepts { report } for an AccessFileReport', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(true);
      }),
    );
  });

  it('RenderInputSchema accepts the CLI-written file report with tables[i].slug', () => {
    fc.assert(
      fc.property(arbCliWrittenAccessFileReport, (report) => {
        expect(RenderInputSchema.safeParse({ report }).success).toBe(true);
      }),
    );
  });

  it('ExhumeAccessInputSchema accepts a string or non-negative integer table selector', () => {
    fc.assert(
      fc.property(arbTableSelector, (table) => {
        expect(ExhumeAccessInputSchema.safeParse({ path: 'a.accdb', table }).success).toBe(true);
      }),
    );
  });
});

describe('ExhumeAccessInputSchema rejects invalid table selectors', () => {
  it('rejects negative integers and non-integer numbers', () => {
    const arbBad = fc.oneof(
      fc.integer({ min: -1000, max: -1 }),
      fc
        .double({ min: 0, max: 1000, noNaN: true, noDefaultInfinity: true })
        .filter((n) => !Number.isInteger(n)),
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5),
    );
    fc.assert(
      fc.property(arbBad, (table) => {
        expect(ExhumeAccessInputSchema.safeParse({ path: 'a.accdb', table }).success).toBe(false);
      }),
    );
  });
});
