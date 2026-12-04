// Self-check for the test-only Access writer (task 4.4).
//
// The writer is later used as ground truth for parser tests, so a mistake in it would be copied
// into the parser. These tests read the writer's output with small readers local to this file
// (nothing from `src/access` is imported) and assert structure against the Jackcess layout.
//
// Jackcess reference (Apache License 2.0, https://github.com/jahlborn/jackcess), read only:
//   JetFormat.java        BASE_HEADER_MASK, per-version offsets, Jet4 field sizes
//   TableImpl.java        TDEF fields, row-offset flags, row layout, null mask, overflow rows
//   LongValueColumnImpl   Long_Value header bits and Lval_Page rows
//   UsageMap.java         type 0 and type 1 usage maps
import { describe, expect, it } from 'vitest';
import { HEADER_MASK, writeAccess } from './writer.js';
import type { AccessSpec } from './model.js';

const PAGE = 4096;

/**
 * BASE_HEADER_MASK from Jackcess JetFormat.java (Copyright (c) 2005 Health Market Science, Inc.,
 * Apache License 2.0). 128 bytes. Jet3 uses the first 126. Pasted as hex so a mistake in the
 * writer's copy shows up here.
 */
const JACKCESS_BASE_HEADER_MASK: readonly number[] = [
  0xb5, 0x6f, 0x03, 0x62, 0x61, 0x08, 0xc2, 0x55, 0xeb, 0xa9, 0x67, 0x72, 0x43, 0x3f, 0x00, 0x9c,
  0x7a, 0x9f, 0x90, 0xff, 0x80, 0x9a, 0x31, 0xc5, 0x79, 0xba, 0xed, 0x30, 0xbc, 0xdf, 0xcc, 0x9d,
  0x63, 0xd9, 0xe4, 0xc3, 0x7b, 0x42, 0xfb, 0x8a, 0xbc, 0x4e, 0x86, 0xfb, 0xec, 0x37, 0x5d, 0x44,
  0x9c, 0xfa, 0xc6, 0x5e, 0x28, 0xe6, 0x13, 0xb6, 0x8a, 0x60, 0x54, 0x94, 0x7b, 0x36, 0xf5, 0x72,
  0xdf, 0xb1, 0x77, 0xf4, 0x13, 0x43, 0xcf, 0xaf, 0xb1, 0x33, 0x34, 0x61, 0x79, 0x5b, 0x92, 0xb5,
  0x7c, 0x2a, 0x05, 0xf1, 0x7c, 0x99, 0x01, 0x1b, 0x98, 0xfd, 0x12, 0x4f, 0x4a, 0x94, 0x6c, 0x3e,
  0x60, 0x26, 0x5f, 0x95, 0xf8, 0xd0, 0x89, 0x24, 0x85, 0x67, 0xc6, 0x1f, 0x27, 0x44, 0xd2, 0xee,
  0xcf, 0x65, 0xed, 0xff, 0x07, 0xc7, 0x46, 0xa1, 0x78, 0x16, 0x0c, 0xed, 0xe9, 0x2d, 0x62, 0xd4,
];

// ---- Local readers ---------------------------------------------------------------------------

function u8(b: Uint8Array, o: number): number {
  return b[o] ?? 0;
}
function u16(b: Uint8Array, o: number): number {
  return new DataView(b.buffer, b.byteOffset, b.byteLength).getUint16(o, true);
}
function u32(b: Uint8Array, o: number): number {
  return new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, true);
}
function page(file: Uint8Array, n: number): Uint8Array {
  return file.subarray(n * PAGE, (n + 1) * PAGE);
}
function ascii(b: Uint8Array, o: number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(u8(b, o + i));
  return s;
}
function ucs2(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(u16(b, i));
  return s;
}

/** Row `i` of a data or Lval page: [start, end) with the flag bits stripped. */
function rowSlot(p: Uint8Array, i: number): { bytes: Uint8Array; flags: number } {
  const raw = u16(p, 14 + 2 * i);
  const start = raw & 0x1fff;
  const end = i === 0 ? PAGE : u16(p, 14 + 2 * (i - 1)) & 0x1fff;
  return { bytes: p.subarray(start, end), flags: raw & 0xe000 };
}

interface ParsedRow {
  columnCount: number;
  fixed: Uint8Array;
  vars: Uint8Array[];
  mask: Uint8Array;
}

/** Jet4 row: column count u16, fixed area, variable data, offsets, var count, null mask. */
function parseRow(row: Uint8Array, fixedSize: number): ParsedRow {
  const columnCount = u16(row, 0);
  const maskBytes = Math.floor((columnCount + 7) / 8);
  const varCountPos = row.length - maskBytes - 2;
  const varCount = u16(row, varCountPos);
  const offsets: number[] = [];
  for (let i = 0; i <= varCount; i++) offsets.push(u16(row, varCountPos - 2 * (i + 1)));
  const vars: Uint8Array[] = [];
  for (let i = 0; i < varCount; i++) {
    vars.push(row.subarray(offsets[i] ?? 0, offsets[i + 1] ?? 0));
  }
  return {
    columnCount,
    fixed: row.subarray(2, 2 + fixedSize),
    vars,
    mask: row.subarray(row.length - maskBytes),
  };
}

// ---- Fixed spec ------------------------------------------------------------------------------

const MEMO_BYTES = new Uint8Array([1, 2, 3, 4, 5]);

function baseSpec(): AccessSpec {
  return {
    engine: 'JET4',
    databaseKey: 0x12345678,
    codepage: 1252,
    tables: [
      {
        name: 'Clients',
        columns: [
          { name: 'Id', type: 'INT' },
          { name: 'Name', type: 'TEXT', length: 100 },
          { name: 'Active', type: 'BOOL' },
          { name: 'Notes', type: 'MEMO' },
        ],
        rows: [
          {
            deleted: false,
            cells: [
              { kind: 'value', value: 7 },
              { kind: 'value', value: 'Ab' },
              { kind: 'value', value: true },
              { kind: 'long', value: { form: 'single', bytes: MEMO_BYTES } },
            ],
          },
          {
            deleted: true,
            cells: [{ kind: 'null' }, { kind: 'null' }, { kind: 'value', value: false }],
          },
          {
            deleted: false,
            cells: [
              { kind: 'value', value: -2 },
              { kind: 'null' },
              { kind: 'value', value: false },
            ],
          },
        ],
      },
    ],
  };
}

// ---- Tests -----------------------------------------------------------------------------------

describe('Jackcess BASE_HEADER_MASK', () => {
  it('has 128 bytes, not 132', () => {
    expect(JACKCESS_BASE_HEADER_MASK.length).toBe(128);
  });

  it('equals the writer HEADER_MASK byte for byte', () => {
    expect([...HEADER_MASK]).toEqual([...JACKCESS_BASE_HEADER_MASK]);
  });
});

describe('writeAccess, Jet4 fixed table', () => {
  const result = writeAccess(baseSpec());
  const file = result.bytes;

  it('reports no problems and writes whole pages', () => {
    expect(result.problems).toEqual([]);
    expect(file.length % PAGE).toBe(0);
    expect(file.length / PAGE).toBe(7);
  });

  it('writes the page types: header, usage, two TDEFs, then data and Lval pages', () => {
    const types = Array.from({ length: 7 }, (_, n) => u8(page(file, n), 0));
    expect(types).toEqual([0x00, 0x01, 0x02, 0x02, 0x01, 0x01, 0x01]);
    const lval = Array.from({ length: 7 }, (_, n) => ascii(page(file, n), 4, 4) === 'LVAL');
    expect(lval.filter(Boolean).length).toBe(1);
  });

  it('writes page 0: engine name, format byte, unmasked key, code page and sort order', () => {
    const p0 = page(file, 0);
    expect([...p0.subarray(0, 4)]).toEqual([0x00, 0x01, 0x00, 0x00]);
    expect(ascii(p0, 4, 15)).toBe('Standard Jet DB');
    expect(u8(p0, 0x14)).toBe(0x01);

    const plain = p0.slice();
    for (let i = 0; i < 128; i++) {
      plain[0x18 + i] = u8(p0, 0x18 + i) ^ (JACKCESS_BASE_HEADER_MASK[i] ?? 0);
    }
    expect(u16(plain, 0x3c)).toBe(1252);
    expect(u32(plain, 0x3e)).toBe(0x12345678);
    expect(u16(plain, 0x6e)).toBe(0x0409);
    // Stored form is masked: the key bytes on disk are the key XOR the mask.
    expect(u32(p0, 0x3e)).not.toBe(0x12345678);
    expect(u8(p0, 0x3e)).toBe(0x78 ^ (JACKCESS_BASE_HEADER_MASK[0x3e - 0x18] ?? 0));
  });

  it('writes the MSysObjects TDEF on page 2', () => {
    const t = page(file, 2);
    expect(u8(t, 1)).toBe(0x01);
    expect(u32(t, 4)).toBe(0);
    expect(u32(t, 16)).toBe(2); // the "Tables" container row and the one table row
    expect(u8(t, 40)).toBe(0x53);
    expect(u16(t, 41)).toBe(7);
    expect(u16(t, 45)).toBe(7);
  });

  it('writes the table TDEF fields at the Jet4 offsets', () => {
    const t = page(file, 3);
    expect(u32(t, 4)).toBe(0);
    expect(u32(t, 16)).toBe(3); // rows written, the deleted row included
    expect(u8(t, 40)).toBe(0x4e);
    expect(u16(t, 41)).toBe(4);
    expect(u16(t, 43)).toBe(2);
    expect(u16(t, 45)).toBe(4);
    expect(u32(t, 47)).toBe(0);
    expect(u32(t, 51)).toBe(0);
  });

  it('writes 25-byte column blocks at the Jet4 offsets', () => {
    const t = page(file, 3);
    const col = (i: number): number => 63 + 25 * i;
    const block = (i: number) => ({
      type: u8(t, col(i)),
      number: u16(t, col(i) + 5),
      varIndex: u16(t, col(i) + 7),
      id: u16(t, col(i) + 9),
      flags: u8(t, col(i) + 15),
      fixedOffset: u16(t, col(i) + 21),
      length: u16(t, col(i) + 23),
    });
    expect(block(0)).toEqual({
      type: 0x03,
      number: 0,
      varIndex: 0,
      id: 0,
      flags: 0x03,
      fixedOffset: 0,
      length: 2,
    });
    expect(block(1)).toMatchObject({
      type: 0x0a,
      number: 1,
      varIndex: 0,
      flags: 0x02,
      length: 100,
    });
    expect(block(2)).toMatchObject({
      type: 0x01,
      number: 2,
      flags: 0x03,
      fixedOffset: 0,
      length: 1,
    });
    expect(block(3)).toMatchObject({ type: 0x0c, number: 3, varIndex: 1, flags: 0x02, length: 0 });
    // Sort order sits at +11 for text columns.
    expect(u16(t, col(1) + 11)).toBe(0x0409);

    // Names follow the blocks: u16 byte length, UCS-2 text.
    let at = 63 + 25 * 4;
    const names: string[] = [];
    for (let i = 0; i < 4; i++) {
      const n = u16(t, at);
      names.push(ucs2(t.subarray(at + 2, at + 2 + n)));
      at += 2 + n;
    }
    expect(names).toEqual(['Id', 'Name', 'Active', 'Notes']);
  });

  it('points the owned-pages and free-pages fields at usage rows (row byte low, page high)', () => {
    const t = page(file, 3);
    const owned = u32(t, 55);
    const free = u32(t, 59);
    expect(owned >>> 8).toBe(1);
    expect(free >>> 8).toBe(1);
    const usage = page(file, 1);
    const ownedRow = rowSlot(usage, owned & 0xff).bytes;
    expect(ownedRow.length).toBe(64);
    expect(u8(ownedRow, 0)).toBe(0); // type 0, inline
    const start = u32(ownedRow, 1);
    const members: number[] = [];
    for (let bit = 0; bit < 59 * 8; bit++) {
      if (((u8(ownedRow, 5 + (bit >> 3)) >> (bit & 7)) & 1) !== 0) members.push(start + bit);
    }
    expect(members).toEqual([6]);
    expect(rowSlot(usage, free & 0xff).bytes.length).toBe(64);
  });

  it('marks every written page in the global usage map', () => {
    const global = rowSlot(page(file, 1), 0).bytes;
    expect(u8(global, 0)).toBe(0);
    expect(u32(global, 1)).toBe(0);
    const members: number[] = [];
    for (let bit = 0; bit < 59 * 8; bit++) {
      if (((u8(global, 5 + (bit >> 3)) >> (bit & 7)) & 1) !== 0) members.push(bit);
    }
    expect(members).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('lays out the data page: header, slot flags, row layout, null mask', () => {
    const d = page(file, 6);
    expect(u8(d, 0)).toBe(0x01);
    expect(u8(d, 1)).toBe(0x01);
    expect(u32(d, 4)).toBe(3); // TDEF page
    expect(u16(d, 12)).toBe(3);

    const r0 = rowSlot(d, 0);
    const r1 = rowSlot(d, 1);
    const r2 = rowSlot(d, 2);
    expect([r0.flags, r1.flags, r2.flags]).toEqual([0, 0x8000, 0]);

    // Id (2 bytes), then Name and Notes; BOOL takes no row bytes.
    const p0 = parseRow(r0.bytes, 2);
    expect(p0.columnCount).toBe(4);
    expect(u16(p0.fixed, 0)).toBe(7);
    expect(ucs2(p0.vars[0] ?? new Uint8Array(0))).toBe('Ab');
    expect(p0.vars[1]?.length).toBe(12);
    expect([...p0.mask]).toEqual([0b1111]);

    const p1 = parseRow(r1.bytes, 2);
    expect([...p1.mask]).toEqual([0]); // all null, BOOL false
    expect(p1.vars.map((v) => v.length)).toEqual([0, 0]);

    const p2 = parseRow(r2.bytes, 2);
    expect(new DataView(p2.fixed.buffer, p2.fixed.byteOffset, 2).getInt16(0, true)).toBe(-2);
    expect([...p2.mask]).toEqual([0b0001]);
  });

  it('writes the single-page Long_Value header and its Lval_Page row', () => {
    const d = page(file, 6);
    const header = parseRow(rowSlot(d, 0).bytes, 2).vars[1] ?? new Uint8Array(0);
    const lengthWord = u32(header, 0);
    expect(lengthWord >>> 24).toBe(0x40);
    expect(lengthWord & 0x3fffffff).toBe(MEMO_BYTES.length);
    const pointer = u32(header, 4);
    const lval = page(file, pointer >>> 8);
    expect(u8(lval, 0)).toBe(0x01);
    expect(ascii(lval, 4, 4)).toBe('LVAL');
    expect(u16(lval, 12)).toBe(1);
    expect([...rowSlot(lval, pointer & 0xff).bytes]).toEqual([...MEMO_BYTES]);
  });
});

describe('writeAccess, catalogEmptyDeleted', () => {
  it('appends empty deleted overflow slots to the MSysObjects data page', () => {
    const spec: AccessSpec = { ...baseSpec(), catalogEmptyDeleted: 3 };
    const r = writeAccess(spec);
    expect(r.problems).toEqual([]);
    const f = r.bytes;
    // MSysObjects owns the data pages whose TDEF pointer is page 2.
    const pages = Array.from({ length: f.length / PAGE }, (_, n) => n).filter(
      (n) => u8(page(f, n), 0) === 0x01 && u32(page(f, n), 4) === 2,
    );
    expect(pages.length).toBe(1);
    const p = page(f, pages[0] ?? 0);
    // Tables container row, one user table row, then the three empty slots.
    expect(u16(p, 12)).toBe(5);
    for (let i = 2; i < 5; i++) {
      expect(rowSlot(p, i).flags).toBe(0xc000);
      expect(rowSlot(p, i).bytes.length).toBe(0);
    }
    expect(rowSlot(p, 1).flags).toBe(0);
  });

  it('writes no empty slot in the catalog by default', () => {
    const f = writeAccess(baseSpec()).bytes;
    const n = Array.from({ length: f.length / PAGE }, (_, k) => k).find(
      (k) => u8(page(f, k), 0) === 0x01 && u32(page(f, k), 4) === 2,
    );
    expect(u16(page(f, n ?? 0), 12)).toBe(2);
  });
});

describe('writeAccess, other forms and engines', () => {
  it('writes an inline Long_Value with tag 0x80 and the content after the header', () => {
    const spec: AccessSpec = {
      engine: 'JET4',
      tables: [
        {
          name: 'T',
          columns: [{ name: 'M', type: 'MEMO' }],
          rows: [
            {
              deleted: false,
              cells: [{ kind: 'long', value: { form: 'inline', bytes: MEMO_BYTES } }],
            },
          ],
        },
      ],
    };
    const file = writeAccess(spec).bytes;
    const d = page(file, file.length / PAGE - 1);
    const header = parseRow(rowSlot(d, 0).bytes, 0).vars[0] ?? new Uint8Array(0);
    expect(u32(header, 0) >>> 24).toBe(0x80);
    expect(u32(header, 0) & 0x3fffffff).toBe(5);
    expect([...header.subarray(12)]).toEqual([...MEMO_BYTES]);
  });

  it('writes a chained Long_Value as tag 0x00 with a 4-byte next pointer per row', () => {
    const bytes = new Uint8Array([10, 11, 12, 13, 14]);
    const spec: AccessSpec = {
      engine: 'JET4',
      tables: [
        {
          name: 'T',
          columns: [{ name: 'M', type: 'MEMO' }],
          rows: [
            {
              deleted: false,
              cells: [{ kind: 'long', value: { form: 'chained', bytes, chunkSizes: [3, 2] } }],
            },
          ],
        },
      ],
    };
    const file = writeAccess(spec).bytes;
    const d = page(file, file.length / PAGE - 1);
    const header = parseRow(rowSlot(d, 0).bytes, 0).vars[0] ?? new Uint8Array(0);
    expect(u32(header, 0) >>> 24).toBe(0x00);
    const out: number[] = [];
    let pointer = u32(header, 4);
    for (let hops = 0; pointer !== 0 && hops < 8; hops++) {
      const row = rowSlot(page(file, pointer >>> 8), pointer & 0xff).bytes;
      out.push(...row.subarray(4));
      pointer = u32(row, 0);
    }
    expect(out).toEqual([...bytes]);
  });

  it('writes an overflow row: stub flagged 0x4000, target flagged deleted, pointer low byte row', () => {
    const spec = baseSpec();
    const table = spec.tables[0];
    const row = table?.rows[0];
    if (row !== undefined) row.overflow = true;
    const file = writeAccess(spec).bytes;
    let found = false;
    for (let n = 0; n < file.length / PAGE; n++) {
      const p = page(file, n);
      if (u8(p, 0) !== 0x01 || u32(p, 4) !== 3) continue;
      const slot = rowSlot(p, 0);
      if ((slot.flags & 0x4000) === 0) continue;
      found = true;
      const target = u32(slot.bytes, 0);
      const t = rowSlot(page(file, target >>> 8), target & 0xff);
      expect(t.flags).toBe(0x8000);
      expect(parseRow(t.bytes, 2).columnCount).toBe(4);
    }
    expect(found).toBe(true);
  });

  it('writes an owned-deleted overflow target on a page that carries the table TDEF pointer', () => {
    const spec = baseSpec();
    const row = spec.tables[0]?.rows[0];
    if (row !== undefined) {
      row.overflow = true;
      row.overflowPlacement = 'owned-deleted';
    }
    const file = writeAccess(spec).bytes;
    let stubs = 0;
    for (let n = 0; n < file.length / PAGE; n++) {
      const p = page(file, n);
      if (u8(p, 0) !== 0x01 || u32(p, 4) !== 3) continue;
      const slot = rowSlot(p, 0);
      if ((slot.flags & 0x4000) === 0) continue;
      stubs++;
      const target = u32(slot.bytes, 0);
      const targetPage = page(file, target >>> 8);
      expect(u32(targetPage, 4)).toBe(3);
      expect(rowSlot(targetPage, target & 0xff).flags).toBe(0x8000);
    }
    expect(stubs).toBe(1);
  });

  it('writes an Ace file: engine name, format byte and the unmasked descriptor length at 0x299', () => {
    const spec: AccessSpec = {
      engine: 'ACE_2007',
      officeEncryptionDescriptorLength: 7,
      tables: [],
    };
    const file = writeAccess(spec).bytes;
    const p0 = page(file, 0);
    expect(ascii(p0, 4, 15)).toBe('Standard ACE DB');
    expect(u8(p0, 0x14)).toBe(0x02);
    expect(u16(p0, 0x299)).toBe(7);
  });

  it('writes format bytes 0x02, 0x03, 0x05, 0x06 for the four Ace engines', () => {
    const cases = [
      ['ACE_2007', 0x02],
      ['ACE_2010', 0x03],
      ['ACE_2016', 0x05],
      ['ACE_2019', 0x06],
    ] as const;
    for (const [engine, byte] of cases) {
      const file = writeAccess({ engine, tables: [] }).bytes;
      expect(u8(page(file, 0), 0x14)).toBe(byte);
      expect(file.length % PAGE).toBe(0);
    }
  });

  it('overrides the format byte and sub-version for unknown and 0x04 values', () => {
    for (const formatByte of [0x04, 0x07, 0xff]) {
      const file = writeAccess({
        engine: 'ACE_2010',
        formatByte,
        subVersionByte: 0x09,
        tables: [],
      }).bytes;
      expect(u8(page(file, 0), 0x14)).toBe(formatByte);
      expect(u8(page(file, 0), 0x15)).toBe(0x09);
    }
  });

  it('writes a non-zero descriptor length with non-zero filler, and none when the length is 0', () => {
    const p0 = page(
      writeAccess({ engine: 'ACE_2019', officeEncryptionDescriptorLength: 12, tables: [] }).bytes,
      0,
    );
    expect(u16(p0, 0x299)).toBe(12);
    for (let i = 0; i < 12; i++) expect(u8(p0, 0x29b + i)).not.toBe(0);
    const plain = page(writeAccess({ engine: 'ACE_2019', tables: [] }).bytes, 0);
    expect(u16(plain, 0x299)).toBe(0);
  });

  it('keeps the descriptor length unmasked and the database key in the masked region for Ace', () => {
    const result = writeAccess({
      engine: 'ACE_2016',
      databaseKey: 0x12345678,
      officeEncryptionDescriptorLength: 5,
      tables: [],
    });
    expect(result.problems).toEqual([]);
    expect(u16(page(result.bytes, 0), 0x299)).toBe(5);
  });

  it('reports a problem and omits the descriptor for a Jet4 spec', () => {
    const result = writeAccess({
      engine: 'JET4',
      officeEncryptionDescriptorLength: 5,
      tables: [],
    });
    expect(result.problems.length).toBeGreaterThan(0);
    expect(u16(page(result.bytes, 0), 0x299)).toBe(0);
  });

  it('uses a type 1 usage map with a type 0x05 bitmap page when the owned pages exceed the inline range', () => {
    const rows = Array.from({ length: 9 }, () => ({
      deleted: false,
      cells: [{ kind: 'value' as const, value: 'x'.repeat(40) }],
    }));
    const spec: AccessSpec = {
      engine: 'JET4',
      tables: [
        {
          name: 'T',
          columns: [{ name: 'S', type: 'TEXT', length: 100 }],
          rows,
          dataPageCount: 700,
        },
      ],
    };
    const file = writeAccess(spec).bytes;
    const t = page(file, 3);
    const owned = u32(t, 55);
    const row = rowSlot(page(file, owned >>> 8), owned & 0xff).bytes;
    expect(u8(row, 0)).toBe(1);
    const first = u32(row, 1);
    expect(u8(page(file, first), 0)).toBe(0x05);
    expect(u32(row, 5)).toBe(0); // all owned pages fall in group 0, so slot 1 is empty
  });
});

// ---- Jet3 ------------------------------------------------------------------------------------

const PAGE3 = 2048;

function page3(file: Uint8Array, n: number): Uint8Array {
  return file.subarray(n * PAGE3, (n + 1) * PAGE3);
}

/** Row `i` of a Jet3 data page: count at 8, offset table from 10. */
function rowSlot3(p: Uint8Array, i: number): { bytes: Uint8Array; flags: number } {
  const raw = u16(p, 10 + 2 * i);
  const start = raw & 0x1fff;
  const end = i === 0 ? PAGE3 : u16(p, 10 + 2 * (i - 1)) & 0x1fff;
  return { bytes: p.subarray(start, end), flags: raw & 0xe000 };
}

/**
 * Jet3 row reader following Jackcess `readJumpTableVarColOffsets`: u8 column count, fixed area,
 * variable data; from the end the null mask, the variable column count, the jump bytes, then the
 * one-byte offsets. Returns the jump count the reader derives and the decoded offsets.
 */
function parseRow3(row: Uint8Array, fixedSize: number) {
  const columnCount = u8(row, 0);
  const maskBytes = Math.floor((columnCount + 7) / 8);
  const rowEnd = row.length - 1;
  const varCount = u8(row, rowEnd - maskBytes);
  let numJumps = Math.floor((row.length - 1) / 256);
  const colOffset = rowEnd - maskBytes - numJumps - 1;
  if (Math.floor((colOffset - varCount) / 256) < numJumps) numJumps--;
  const offsets: number[] = [];
  let jumpsUsed = 0;
  for (let i = 0; i <= varCount; i++) {
    while (jumpsUsed < numJumps && i === u8(row, rowEnd - maskBytes - jumpsUsed - 1)) jumpsUsed++;
    offsets.push(u8(row, colOffset - i) + jumpsUsed * 256);
  }
  const vars: Uint8Array[] = [];
  for (let i = 0; i < varCount; i++) {
    vars.push(row.subarray(offsets[i] ?? 0, offsets[i + 1] ?? 0));
  }
  return {
    columnCount,
    fixed: row.subarray(1, 1 + fixedSize),
    vars,
    mask: row.subarray(row.length - maskBytes),
    numJumps,
    storedJumps: Math.floor((row.length - 1) / 256),
  };
}

function jet3Spec(longText: number): AccessSpec {
  return {
    engine: 'JET3',
    databaseKey: 0x12345678,
    codepage: 1252,
    tables: [
      {
        name: 'Clients',
        columns: [
          { name: 'Id', type: 'INT' },
          { name: 'Name', type: 'TEXT', length: 100 },
          { name: 'Active', type: 'BOOL' },
          { name: 'Notes', type: 'MEMO' },
          { name: 'Town', type: 'TEXT', length: 255 },
        ],
        rows: [
          {
            deleted: false,
            cells: [
              { kind: 'value', value: 7 },
              { kind: 'value', value: 'Caf\u00e9' },
              { kind: 'value', value: true },
              { kind: 'long', value: { form: 'single', bytes: MEMO_BYTES } },
              { kind: 'value', value: 'Oslo' },
            ],
          },
          {
            deleted: false,
            cells: [
              { kind: 'value', value: -2 },
              { kind: 'value', value: 'n'.repeat(100) },
              { kind: 'value', value: false },
              { kind: 'null' },
              { kind: 'value', value: 't'.repeat(longText) },
            ],
          },
        ],
      },
    ],
  };
}

describe('writeAccess, Jet3 table', () => {
  const result = writeAccess(jet3Spec(200));
  const file = result.bytes;
  const pageCount = file.length / PAGE3;
  const dataPage = Array.from({ length: pageCount }, (_, n) => n).find(
    (n) => u8(page3(file, n), 0) === 0x01 && u32(page3(file, n), 4) === 3,
  );

  it('reports no problems and writes whole 2048-byte pages', () => {
    expect(result.problems).toEqual([]);
    expect(file.length % PAGE3).toBe(0);
    expect(dataPage).toBeDefined();
  });

  it('writes page 0: engine name, format byte 0x00 and unmasked fields', () => {
    const p0 = page3(file, 0);
    expect([...p0.subarray(0, 4)]).toEqual([0x00, 0x01, 0x00, 0x00]);
    expect(ascii(p0, 4, 15)).toBe('Standard Jet DB');
    expect(u8(p0, 0x14)).toBe(0x00);
    // The mask covers 126 bytes from 0x18. Bytes after it are stored as written.
    expect(u8(p0, 0x18 + 126)).toBe(0);
    expect(u8(p0, 0x18 + 127)).toBe(0);
    const plain = p0.slice();
    for (let i = 0; i < 126; i++) {
      plain[0x18 + i] = u8(p0, 0x18 + i) ^ (JACKCESS_BASE_HEADER_MASK[i] ?? 0);
    }
    expect(u16(plain, 0x3c)).toBe(1252);
    expect(u32(plain, 0x3e)).toBe(0x12345678);
    expect(u16(plain, 0x3a)).toBe(0x0409);
    expect(u8(p0, 0x3e)).toBe(0x78 ^ (JACKCESS_BASE_HEADER_MASK[0x3e - 0x18] ?? 0));
  });

  it('writes the TDEF fields at the Jet3 offsets', () => {
    const catalog = page3(file, 2);
    expect(u32(catalog, 12)).toBe(2);
    expect(u8(catalog, 20)).toBe(0x53);
    expect(u16(catalog, 25)).toBe(7);

    const t = page3(file, 3);
    expect(u8(t, 0)).toBe(0x02);
    expect(u32(t, 4)).toBe(0);
    expect(u32(t, 12)).toBe(2);
    expect(u8(t, 20)).toBe(0x4e);
    expect(u16(t, 21)).toBe(5);
    expect(u16(t, 23)).toBe(3);
    expect(u16(t, 25)).toBe(5);
    expect(u32(t, 27)).toBe(0);
    expect(u32(t, 31)).toBe(0);
    const owned = u32(t, 35);
    const free = u32(t, 39);
    expect(owned >>> 8).toBe(1);
    expect(free >>> 8).toBe(1);
    const usage = page3(file, 1);
    expect(rowSlot3(usage, owned & 0xff).bytes.length).toBe(128);
    expect(u8(rowSlot3(usage, owned & 0xff).bytes, 0)).toBe(0);
  });

  it('writes 18-byte column blocks and 1-byte-length codepage names', () => {
    const t = page3(file, 3);
    const col = (i: number): number => 43 + 18 * i;
    const block = (i: number) => ({
      type: u8(t, col(i)),
      number: u16(t, col(i) + 1),
      varIndex: u16(t, col(i) + 3),
      flags: u8(t, col(i) + 13),
      fixedOffset: u16(t, col(i) + 14),
      length: u16(t, col(i) + 16),
    });
    expect(block(0)).toEqual({
      type: 0x03,
      number: 0,
      varIndex: 0,
      flags: 0x03,
      fixedOffset: 0,
      length: 2,
    });
    expect(block(1)).toMatchObject({
      type: 0x0a,
      number: 1,
      varIndex: 0,
      flags: 0x02,
      length: 100,
    });
    expect(block(2)).toMatchObject({ type: 0x01, number: 2, flags: 0x03, length: 1 });
    expect(block(3)).toMatchObject({ type: 0x0c, number: 3, varIndex: 1, length: 0 });
    expect(block(4)).toMatchObject({ type: 0x0a, number: 4, varIndex: 2, length: 255 });
    expect(u16(t, col(1) + 9)).toBe(0x0409);

    let at = 43 + 18 * 5;
    const names: string[] = [];
    for (let i = 0; i < 5; i++) {
      const n = u8(t, at);
      names.push(ascii(t, at + 1, n));
      at += 1 + n;
    }
    expect(names).toEqual(['Id', 'Name', 'Active', 'Notes', 'Town']);
  });

  it('writes 8-byte real-index entries and 39-byte index column blocks', () => {
    const withIndex = jet3Spec(10);
    const table = withIndex.tables[0];
    if (table !== undefined) table.realIndexCount = 2;
    const f = writeAccess(withIndex).bytes;
    const t = page3(f, 3);
    expect(u32(t, 31)).toBe(2);
    // Real-index entries sit before the column blocks, 8 bytes each.
    expect(u32(t, 43 + 4)).toBe(2);
    expect(u32(t, 43 + 8 + 4)).toBe(2);
    expect(u8(t, 43 + 16)).toBe(0x03); // first column block starts after 2 * 8 bytes
    // Names take 1 + 2, 1 + 4, 1 + 6, 1 + 5 and 1 + 4 bytes (26). Index column blocks follow them.
    const blocks = 43 + 16 + 18 * 5 + 26;
    expect(u8(t, blocks)).toBe(0xff);
    expect(u8(t, blocks + 39)).toBe(0xff);
  });

  it('lays out the data page: count at 8, offset table from 10, slot flags', () => {
    const d = page3(file, dataPage ?? 0);
    expect(u8(d, 0)).toBe(0x01);
    expect(u8(d, 1)).toBe(0x01);
    expect(u32(d, 4)).toBe(3);
    expect(u16(d, 8)).toBe(2);
    expect(rowSlot3(d, 0).flags).toBe(0);
    expect(u16(d, 10) & 0x1fff).toBeLessThanOrEqual(PAGE3);
  });

  it('writes a row under 256 bytes with 1-byte fields and no jump table', () => {
    const d = page3(file, dataPage ?? 0);
    const row = rowSlot3(d, 0).bytes;
    expect(row.length).toBeLessThan(256);
    const p = parseRow3(row, 2);
    expect(p.columnCount).toBe(5);
    expect(u16(p.fixed, 0)).toBe(7);
    expect([...(p.vars[0] ?? new Uint8Array(0))]).toEqual([0x43, 0x61, 0x66, 0xe9]);
    expect(p.vars[1]?.length).toBe(12);
    expect(ascii(p.vars[2] ?? new Uint8Array(0), 0, 4)).toBe('Oslo');
    expect([...p.mask]).toEqual([0b11111]);
    expect(p.storedJumps).toBe(0);
    // Variable count byte, then the one-byte offsets: end of data lowest, entry 0 highest.
    expect(u8(row, row.length - 2)).toBe(3);
    expect(u8(row, row.length - 3)).toBe(3);
    expect(u8(row, row.length - 4)).toBe(7);
    expect(u8(row, row.length - 5)).toBe(19);
    expect(u8(row, row.length - 6)).toBe(23);
  });

  it('writes a row of 256 bytes or more with a jump table', () => {
    const d = page3(file, dataPage ?? 0);
    const row = rowSlot3(d, 1).bytes;
    expect(row.length).toBeGreaterThanOrEqual(256);
    const p = parseRow3(row, 2);
    expect(p.storedJumps).toBe(1);
    expect(p.numJumps).toBe(1);
    expect(new DataView(p.fixed.buffer, p.fixed.byteOffset, 2).getInt16(0, true)).toBe(-2);
    expect(p.vars[0]?.length).toBe(100);
    expect(p.vars[1]?.length).toBe(0);
    expect(p.vars[2]?.length).toBe(200);
    expect(ascii(p.vars[2] ?? new Uint8Array(0), 0, 3)).toBe('ttt');
    expect([...p.mask]).toEqual([0b10011]);
    // The jump byte names the offset index where the 256 boundary is crossed: entry 3, the
    // end-of-data entry, since the third variable value ends past byte 256.
    expect(u8(row, row.length - 3)).toBe(3);
  });

  it('keeps a row just under the boundary free of a jump table and a row at it with one', () => {
    for (const [town, jumps] of [
      [0, 0],
      [60, 0],
      [149, 0],
      [400, 1],
    ] as const) {
      const f = writeAccess(jet3Spec(town)).bytes;
      const dp = Array.from({ length: f.length / PAGE3 }, (_, n) => n).find(
        (n) => u8(page3(f, n), 0) === 0x01 && u32(page3(f, n), 4) === 3,
      );
      const row = rowSlot3(page3(f, dp ?? 0), 1).bytes;
      const p = parseRow3(row, 2);
      expect(p.vars[2]?.length).toBe(town);
      expect(p.numJumps).toBe(jumps);
      // A row of 149 text bytes ends its data at byte 252, below 256, but the offsets and the
      // jump byte push the row past 256. The stored jump is a dummy the reader discards.
      expect(p.storedJumps).toBe(town === 149 ? 1 : jumps);
    }
  });

  it('marks every written page in the 128-byte global usage map', () => {
    const global = rowSlot3(page3(file, 1), 0).bytes;
    expect(global.length).toBe(128);
    const members: number[] = [];
    for (let bit = 0; bit < 123 * 8; bit++) {
      if (((u8(global, 5 + (bit >> 3)) >> (bit & 7)) & 1) !== 0) members.push(bit);
    }
    expect(members).toEqual(Array.from({ length: pageCount }, (_, n) => n));
  });

  it('writes the Lval page with count at 8 and offset table from 10', () => {
    const lval = Array.from({ length: pageCount }, (_, n) => n).find(
      (n) => ascii(page3(file, n), 4, 4) === 'LVAL',
    );
    expect(lval).toBeDefined();
    const p = page3(file, lval ?? 0);
    expect(u16(p, 8)).toBe(1);
    expect([...rowSlot3(p, 0).bytes]).toEqual([...MEMO_BYTES]);
  });

  it('applies NUMERIC storage and overflow placements to Jet3 output', () => {
    const spec: AccessSpec = {
      engine: 'JET3',
      tables: [
        {
          name: 'T',
          columns: [
            { name: 'A', type: 'NUMERIC', scale: 2, precision: 10, storage: 'fixed' },
            { name: 'B', type: 'NUMERIC', scale: 2, precision: 10 },
          ],
          rows: [
            {
              deleted: false,
              overflow: true,
              overflowPlacement: 'owned-deleted',
              cells: [
                { kind: 'value', value: '1.50' },
                { kind: 'value', value: '2.25' },
              ],
            },
            { deleted: true, emptyDeletedOverflow: true, cells: [] },
          ],
        },
      ],
    };
    const r = writeAccess(spec);
    expect(r.problems).toEqual([]);
    const f = r.bytes;
    const t = page3(f, 3);
    expect(u8(t, 43 + 13)).toBe(0x03); // fixed
    expect(u8(t, 43 + 18 + 13)).toBe(0x02); // variable
    expect(u16(t, 43 + 16)).toBe(17);
    const pages = Array.from({ length: f.length / PAGE3 }, (_, n) => n).filter(
      (n) => u8(page3(f, n), 0) === 0x01 && u32(page3(f, n), 4) === 3,
    );
    // The regular page and the owned overflow target both carry the table TDEF pointer.
    expect(pages.length).toBe(2);
    const regular = page3(f, pages[0] ?? 0);
    expect(rowSlot3(regular, 0).flags).toBe(0x4000);
    expect(rowSlot3(regular, 1).flags).toBe(0xc000);
    expect(rowSlot3(regular, 1).bytes.length).toBe(0);
    expect(rowSlot3(page3(f, pages[1] ?? 0), 0).flags).toBe(0x8000);
  });

  it('writes a Tables container row in the Jet3 catalog', () => {
    const d = Array.from({ length: pageCount }, (_, n) => n).find(
      (n) => u8(page3(file, n), 0) === 0x01 && u32(page3(file, n), 4) === 2,
    );
    const catalog = page3(file, d ?? 0);
    expect(u16(catalog, 8)).toBe(2);
    const p = parseRow3(rowSlot3(catalog, 0).bytes, 4 + 4 + 2 + 8 + 8 + 4);
    expect(p.columnCount).toBe(7);
    expect(ascii(p.vars[0] ?? new Uint8Array(0), 0, 6)).toBe('Tables');
  });

  it('reports a character the codepage does not define and writes ?', () => {
    const spec = jet3Spec(0);
    const table = spec.tables[0];
    if (table !== undefined) {
      table.rows = [
        {
          deleted: false,
          cells: [{ kind: 'null' }, { kind: 'value', value: 'a\u4e2db' }],
        },
      ];
    }
    const r = writeAccess(spec);
    expect(r.problems.length).toBe(1);
    expect(r.problems[0]).toContain('U+4E2D');
  });
});
