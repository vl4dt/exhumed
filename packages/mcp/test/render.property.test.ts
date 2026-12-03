import { exhumeDbf, renderReportText } from '@exhumed/core';
import type { Report } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { RenderInputSchema } from '../src/schemas.js';
import { handleRender } from '../src/tools/render.js';
import { arbDbfFixture, damage } from './dbf-fixtures.js';

// Feature: mcp, Property 12: render_report is an exact pass-through of renderReportText
// **Validates: Requirements 5.1, 5.2**

async function renderViaTool(report: Report): Promise<string> {
  const parsed = RenderInputSchema.safeParse({ report });
  expect(parsed.success).toBe(true);
  if (!parsed.success) return '';
  const result = await handleRender(parsed.data);
  expect(result.isError).not.toBe(true);
  expect(result.content).toHaveLength(1);
  const first = result.content[0];
  expect(first?.type).toBe('text');
  return first !== undefined && first.type === 'text' ? first.text : '';
}

describe('Property 12: render_report is an exact pass-through of renderReportText', () => {
  it('equals renderReportText for reports of valid tables', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, async (fx) => {
        const report = exhumeDbf(fx.dbf, fx.memo).report;
        expect(await renderViaTool(report)).toBe(renderReportText(report));
      }),
    );
  });

  it('equals renderReportText for reports of truncated files', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.nat(), async (fx, n) => {
        const cut = damage(fx.dbf, n % (fx.dbf.length + 1));
        const report = exhumeDbf(cut, fx.memo).report;
        expect(await renderViaTool(report)).toBe(renderReportText(report));
      }),
    );
  });

  it('equals renderReportText for reports of arbitrary bytes, including unreadable input', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), async (bytes) => {
        const report = exhumeDbf(bytes, undefined).report;
        expect(await renderViaTool(report)).toBe(renderReportText(report));
      }),
    );
  });

  it('equals renderReportText for a valid header followed by a random body', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.uint8Array({ maxLength: 200 }), async (fx, body) => {
        const headerLength = Math.min(fx.dbf.length, 32);
        const bytes = new Uint8Array(headerLength + body.length);
        bytes.set(fx.dbf.subarray(0, headerLength), 0);
        bytes.set(body, headerLength);
        const report = exhumeDbf(bytes, fx.memo).report;
        expect(await renderViaTool(report)).toBe(renderReportText(report));
      }),
    );
  });
});
