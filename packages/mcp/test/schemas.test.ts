import { exhumeDbf, renderReportText } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import {
  ExhumeInputSchema,
  ExhumeOutputSchema,
  RenderInputSchema,
  ReportSchema,
  TablePreviewSchema,
} from '../src/schemas.js';

// Validates: Requirements 2.1, 5.1

/** One character column NAME(5), one live record "ALPHA", EOF marker. */
function tinyDbf(): Uint8Array {
  const headerLength = 32 + 32 + 1;
  const recordLength = 1 + 5;
  const bytes = new Uint8Array(headerLength + recordLength + 1);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x03;
  bytes[1] = 24;
  bytes[2] = 1;
  bytes[3] = 1;
  view.setUint32(4, 1, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  bytes[29] = 0x03;
  const name = 'NAME';
  for (let i = 0; i < name.length; i++) bytes[32 + i] = name.charCodeAt(i);
  bytes[32 + 11] = 'C'.charCodeAt(0);
  bytes[32 + 16] = 5;
  bytes[32 + 32] = 0x0d;
  bytes[headerLength] = 0x20;
  const value = 'ALPHA';
  for (let i = 0; i < value.length; i++) bytes[headerLength + 1 + i] = value.charCodeAt(i);
  bytes[headerLength + recordLength] = 0x1a;
  return bytes;
}

const recovered = exhumeDbf(tinyDbf());
const unreadable = exhumeDbf(new Uint8Array(0));

describe('fixtures', () => {
  it('builds one recovered and one unreadable exhumation', () => {
    expect(recovered.ok).toBe(true);
    expect(recovered.report.outcome).toBe('RECOVERED');
    expect(unreadable.ok).toBe(false);
    expect(unreadable.report.outcome).toBe('UNREADABLE');
  });
});

describe('ExhumeInputSchema', () => {
  it('accepts dbfPath alone', () => {
    expect(ExhumeInputSchema.safeParse({ dbfPath: 'a.dbf' }).success).toBe(true);
  });

  it('rejects a missing dbfPath', () => {
    expect(ExhumeInputSchema.safeParse({}).success).toBe(false);
  });
});

describe('ReportSchema', () => {
  it('accepts the report of a recovered file', () => {
    expect(ReportSchema.safeParse(recovered.report).success).toBe(true);
  });

  it('accepts the report of an unreadable file', () => {
    expect(ReportSchema.safeParse(unreadable.report).success).toBe(true);
  });

  it('rejects a report with a missing field', () => {
    const { rows: _rows, ...incomplete } = recovered.report;
    expect(ReportSchema.safeParse(incomplete).success).toBe(false);
  });
});

describe('RenderInputSchema', () => {
  it('accepts a minimal valid report from a recovered file', () => {
    const parsed = RenderInputSchema.safeParse({ report: recovered.report });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.report.schemaVersion === 1) {
      expect(renderReportText(parsed.data.report)).toBe(renderReportText(recovered.report));
    }
  });

  it('accepts a report from an unreadable file', () => {
    expect(RenderInputSchema.safeParse({ report: unreadable.report }).success).toBe(true);
  });

  it('rejects input without a report', () => {
    expect(RenderInputSchema.safeParse({}).success).toBe(false);
  });
});

describe('ExhumeOutputSchema', () => {
  it('accepts an unreadable outcome with no preview or file', () => {
    const output = {
      outcome: 'unreadable',
      report: unreadable.report,
      notes: [],
      preview: null,
      writtenFile: null,
    };
    expect(ExhumeOutputSchema.safeParse(output).success).toBe(true);
  });

  it('accepts a recovered outcome with a preview', () => {
    const preview = {
      columns: [{ index: 0, name: 'NAME', type: 'character' }],
      rows: [[{ kind: 'string', value: 'ALPHA' }]],
      totalRows: 1,
      includedRows: 1,
      rowsOmitted: false,
    };
    expect(TablePreviewSchema.safeParse(preview).success).toBe(true);
    const output = {
      outcome: 'recovered_clean',
      report: recovered.report,
      notes: [],
      preview,
      writtenFile: null,
    };
    expect(ExhumeOutputSchema.safeParse(output).success).toBe(true);
  });

  it('rejects an unknown outcome', () => {
    const output = {
      outcome: 'fine',
      report: recovered.report,
      notes: [],
      preview: null,
      writtenFile: null,
    };
    expect(ExhumeOutputSchema.safeParse(output).success).toBe(false);
  });
});
