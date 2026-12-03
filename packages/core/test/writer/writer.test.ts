// Writer self-check (task 13.5).
//
// Fixture format: core tests may not import node:* or read files, so the committed byte fixtures
// are lowercase hex strings in `fixtures/<name>.hex.json` ({ "dbf": "...", "memo": "..." }; an
// empty "memo" means the table has no sidecar). They were generated once from the writer
// output and reviewed by hand against the format (header, descriptors, _NullFlags, memo block
// header). A change to writer output fails these tests and must be a deliberate fixture edit.

import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import ledgerHex from './fixtures/ledger.hex.json';
import notesHex from './fixtures/notes.hex.json';
import stockHex from './fixtures/stock.hex.json';
import { encodeCell } from './cells.js';
import { writeDbf, type CellContext, type TableSpec } from './model.js';
import { tables } from './specs.js';

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const fixtures: ReadonlyArray<{
  name: string;
  spec: TableSpec;
  hex: { dbf: string; memo: string };
}> = [
  { name: 'ledger', spec: tables.ledger, hex: ledgerHex },
  { name: 'notes', spec: tables.notes, hex: notesHex },
  { name: 'stock', spec: tables.stock, hex: stockHex },
];

function expectedValues(spec: TableSpec): { deleted: boolean; values: unknown[] }[] {
  return spec.rows.map((row) => ({
    deleted: row.deleted,
    values: spec.columns.map((_, c) => {
      const cell = row.cells[c];
      if (cell === undefined || cell.kind !== 'value') return null;
      return cell.value;
    }),
  }));
}

describe.each(fixtures)('writer self-check: $name', ({ spec, hex }) => {
  it('writes without problems', () => {
    expect(writeDbf(spec).problems).toEqual([]);
  });

  it('output equals the committed byte fixture', () => {
    const written = writeDbf(spec);
    expect(written.dbf).toEqual(fromHex(hex.dbf));
    if (hex.memo === '') expect(written.memo).toBeUndefined();
    else expect(written.memo).toEqual(fromHex(hex.memo));
  });

  it('parseDbf of the writer output yields the table back, with no warnings', () => {
    const written = writeDbf(spec);
    const result = parseDbf(written.dbf, written.memo);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(
      result.value.columns.map((c) => ({
        name: c.name,
        sourceType: c.sourceType,
        length: c.length,
      })),
    ).toEqual(spec.columns.map((c) => ({ name: c.name, sourceType: c.type, length: c.length })));
    expect(result.value.rows).toEqual(expectedValues(spec));
  });
});

describe('writer: float64 negative zero', () => {
  it('writes -0 in O and VFP B as the all-zero +0 pattern (R4.7)', () => {
    const ctx: CellContext = {
      family: 'VFP',
      row: 0,
      col: 0,
      encodeText: () => ({ ok: false, problem: 'unused' }),
      memoPointer: undefined,
      memoPointerEncoding: 'ascii',
    };
    for (const type of ['O', 'B'] as const) {
      const column = { name: 'X', type, length: 8, decimals: 0, nullable: false };
      const out = encodeCell(column, { kind: 'value', value: -0 }, ctx);
      expect(out).toEqual({ ok: true, bytes: new Uint8Array(8) });
    }
  });
});
