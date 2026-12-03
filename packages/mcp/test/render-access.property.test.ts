import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  exhumeAccess,
  exhumeDbf,
  renderAccessFileReportText,
  renderReportText,
} from '@exhumed/core';
import type { AccessFileReport, Report } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { RenderInputSchema } from '../src/schemas.js';
import { handleRender } from '../src/tools/render.js';
import { arbAccessFileReport, arbCliWrittenAccessFileReport } from './access-arbitraries.js';
import { arbDbfFixture } from './dbf-fixtures.js';

// Feature: access-surfaces, Property 20: render_report renders an AccessFileReport
// identically to the direct renderAccessFileReportText call
// **Validates: Requirements 9.1**

const samplesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'samples',
  'access',
);

async function renderViaTool(input: unknown): Promise<string> {
  const parsed = RenderInputSchema.safeParse({ report: input });
  expect(parsed.success).toBe(true);
  if (!parsed.success) return '';
  const result = await handleRender(parsed.data);
  expect(result.isError).not.toBe(true);
  expect(result.content).toHaveLength(1);
  const first = result.content[0];
  expect(first?.type).toBe('text');
  return first !== undefined && first.type === 'text' ? first.text : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Removes the CLI-added tables[i].slug, leaving the core AccessFileReport shape. */
function stripSlugs(written: unknown): AccessFileReport {
  if (!isRecord(written) || !Array.isArray(written['tables'])) {
    throw new Error('Generated CLI-written report has no tables array.');
  }
  const tables: unknown[] = written['tables'].map((entry: unknown) => {
    if (!isRecord(entry)) throw new Error('Generated table entry is not an object.');
    const { slug: _slug, ...rest } = entry;
    return rest;
  });
  // The generator builds a core AccessFileReport and only adds slug to each table.
  return { ...written, tables } as unknown as AccessFileReport;
}

describe('Property 20: render_report renders an AccessFileReport identically to the direct call', () => {
  it('equals renderAccessFileReportText for any AccessFileReport', async () => {
    await fc.assert(
      fc.asyncProperty(arbAccessFileReport, async (report) => {
        expect(await renderViaTool(report)).toBe(renderAccessFileReportText(report));
      }),
    );
  });

  it('equals renderAccessFileReportText of the slug-free report for a CLI-written report', async () => {
    await fc.assert(
      fc.asyncProperty(arbCliWrittenAccessFileReport, async (written) => {
        const expected = renderAccessFileReportText(stripSlugs(written));
        expect(await renderViaTool(written)).toBe(expected);
      }),
    );
  });

  it('equals renderAccessFileReportText for a real file report from samples/access', async () => {
    const bytes = new Uint8Array(readFileSync(join(samplesDir, 'jackcess', 'testV2007.accdb')));
    const { fileReport } = exhumeAccess(bytes);
    expect(await renderViaTool(fileReport)).toBe(renderAccessFileReportText(fileReport));
  });

  it('still equals renderReportText for DBF reports', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, async (fx) => {
        const report: Report = exhumeDbf(fx.dbf, fx.memo).report;
        expect(await renderViaTool(report)).toBe(renderReportText(report));
      }),
      { numRuns: 100 },
    );
  });
});
