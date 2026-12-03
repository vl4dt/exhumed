import { describe, expect, it } from 'vitest';
import type { DbfValue } from '@exhumed/core';
import { PREVIEW_LIMIT, sliceTablePreview } from '../../src/model/table-preview.js';

function makeTable(count: number) {
  return {
    columns: [{ name: 'A' }, { name: 'B' }],
    rows: Array.from({ length: count }, (_, i) => ({
      deleted: i % 2 === 1,
      values: [i, `r${i}`] as DbfValue[],
    })),
  };
}

describe('sliceTablePreview', () => {
  it('limit is 50', () => {
    expect(PREVIEW_LIMIT).toBe(50);
  });

  it.each([
    [0, 0, false],
    [49, 49, false],
    [50, 50, false],
    [51, 50, true],
  ])('%i rows gives %i preview rows, truncated %s', (count, shown, truncated) => {
    const table = makeTable(count);
    const preview = sliceTablePreview(table, 3);
    expect(preview.rows).toEqual(table.rows.slice(0, shown));
    expect(preview.totalRowCount).toBe(count);
    expect(preview.truncated).toBe(truncated);
    expect(preview.tableIndex).toBe(3);
    expect(preview.columns).toEqual([{ name: 'A' }, { name: 'B' }]);
  });

  it('accepts a zero-column table and a null table index', () => {
    const preview = sliceTablePreview({ columns: [], rows: [] }, null);
    expect(preview).toEqual({
      tableIndex: null,
      columns: [],
      rows: [],
      totalRowCount: 0,
      truncated: false,
    });
  });

  it('keeps null, 0, -0, empty string and bytes distinct and unchanged', () => {
    const bytes = Uint8Array.from([0, 255, 7]);
    const values: DbfValue[] = [null, 0, -0, '', false, bytes];
    const preview = sliceTablePreview(
      { columns: values.map((_, i) => ({ name: `C${i}` })), rows: [{ deleted: true, values }] },
      null,
    );
    const row = preview.rows[0];
    expect(row?.deleted).toBe(true);
    expect(row?.values[0]).toBeNull();
    expect(Object.is(row?.values[1], 0)).toBe(true);
    expect(Object.is(row?.values[2], -0)).toBe(true);
    expect(row?.values[3]).toBe('');
    expect(row?.values[4]).toBe(false);
    expect(row?.values[5]).toEqual(bytes);
  });

  it('does not mutate the table', () => {
    const table = makeTable(60);
    const before = structuredClone(table);
    sliceTablePreview(table, null);
    expect(table).toEqual(before);
  });
});
