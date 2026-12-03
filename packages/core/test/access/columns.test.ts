import { describe, expect, it } from 'vitest';
import { planColumn } from '../../src/access/columns/index.js';
import type { PlanContext } from '../../src/access/columns/index.js';
import type { DatabaseHeader } from '../../src/access/header.js';
import { pageAt } from '../../src/access/page.js';
import type { ColumnDecodeInput } from '../../src/access/rows.js';
import type { RawColumnHeader } from '../../src/access/tdef.js';
import type { AccessColumn } from '../../src/access/types.js';
import { makeSource } from '../../src/bytes/source.js';

// Requirement 7 type table, one column per source type byte (R7.1 to R7.4). For each byte: the
// normalized type, the declared decimals, the plan-time diagnostic (R7.2, R7.3: exactly one for
// COMPLEX, BIGINT, EXTDATETIME and any byte outside the table, none otherwise), and the value one
// hand-built ColumnDecodeInput decodes to. The inputs are built by hand, not by a writer.

const PAGE_SIZE = 2048;
const PAGE_NUMBER = 1;
const DATA_START = 10;
/** Absolute offset handed to planColumn as the plan-time diagnostic's offset. */
const PLAN_OFFSET = 3000;

const HEADER: DatabaseHeader = {
  engine: 'JET4',
  formatByte: 0x01,
  subVersionByte: 0,
  pageSize: PAGE_SIZE,
  databaseKey: 0,
  codepage: 1252,
  officeEncryptionDescriptorLength: null,
};

function rawColumn(sourceType: number, extra: Partial<RawColumnHeader> = {}): RawColumnHeader {
  return {
    sourceType,
    columnNumber: 0,
    flags: 0x01,
    variableTableIndex: 0,
    fixedDataOffset: 0,
    fixedLength: 0,
    extFlags: 0,
    scale: 0,
    precision: 0,
    complexId: null,
    ...extra,
  };
}

function buildFile(data: readonly number[]): Uint8Array {
  const file = new Uint8Array(PAGE_SIZE * 2);
  file.set(data, PAGE_SIZE * PAGE_NUMBER + DATA_START);
  return file;
}

function inputFor(data: readonly number[] | null, maskBit = true): ColumnDecodeInput {
  const src = makeSource(buildFile(data ?? []));
  const page = pageAt(src, PAGE_SIZE, PAGE_NUMBER);
  if (page === null) {
    return expect.fail('the test page must exist');
  }
  return {
    src,
    page,
    header: { engine: 'JET4', pageSize: PAGE_SIZE },
    row: { start: 0, end: page.bytes.length },
    data: data === null ? null : { start: DATA_START, end: DATA_START + data.length },
    inRow: true,
    maskBit,
  };
}

function bytes(...values: number[]): number[] {
  return values;
}

/** The 12-byte in-row Long_Value header of the inline form (tag 0x80), then the value bytes. */
function inlineLongValue(payload: readonly number[]): number[] {
  const first = (0x80000000 | payload.length) >>> 0;
  const head = [first & 0xff, (first >>> 8) & 0xff, (first >>> 16) & 0xff, first >>> 24];
  return [...head, 0, 0, 0, 0, 0, 0, 0, 0, ...payload];
}

interface TypeCase {
  readonly byte: number;
  readonly name: string;
  readonly normalizedType: AccessColumn['type'];
  readonly raw?: Partial<RawColumnHeader>;
  readonly decimals: number;
  /** Code of the one plan-time diagnostic, or null for none. */
  readonly planCode: string | null;
  /** Bytes of the column's data, or null for BOOL, which has none (R8.1). */
  readonly data: readonly number[] | null;
  readonly value: unknown;
}

const bin3 = bytes(0x01, 0x02, 0x03);
const raw8 = bytes(1, 2, 3, 4, 5, 6, 7, 8);
const raw42 = Array.from({ length: 42 }, (_, i) => i + 1);

const CASES: readonly TypeCase[] = [
  {
    byte: 0x01,
    name: 'BOOL',
    normalizedType: 'boolean',
    decimals: 0,
    planCode: null,
    data: null,
    value: true,
  },
  {
    byte: 0x02,
    name: 'BYTE',
    normalizedType: 'number',
    decimals: 0,
    planCode: null,
    data: bytes(0xff),
    value: 255,
  },
  {
    byte: 0x03,
    name: 'INT',
    normalizedType: 'integer',
    decimals: 0,
    planCode: null,
    data: bytes(0xfe, 0xff),
    value: -2,
  },
  {
    byte: 0x04,
    name: 'LONGINT',
    normalizedType: 'integer',
    decimals: 0,
    planCode: null,
    data: bytes(0xfe, 0xff, 0xff, 0xff),
    value: -2,
  },
  {
    byte: 0x05,
    name: 'MONEY',
    normalizedType: 'currency',
    decimals: 0,
    planCode: null,
    data: bytes(0x39, 0x30, 0, 0, 0, 0, 0, 0),
    value: '1.2345',
  },
  {
    byte: 0x06,
    name: 'FLOAT',
    normalizedType: 'float',
    decimals: 0,
    planCode: null,
    data: bytes(0x00, 0x00, 0xc0, 0x3f),
    value: 1.5,
  },
  {
    byte: 0x07,
    name: 'DOUBLE',
    normalizedType: 'double',
    decimals: 0,
    planCode: null,
    data: bytes(0, 0, 0, 0, 0, 0, 0xf8, 0x3f),
    value: 1.5,
  },
  {
    byte: 0x08,
    name: 'DATETIME',
    normalizedType: 'datetime',
    decimals: 0,
    planCode: null,
    data: bytes(0, 0, 0, 0, 0, 0, 0x00, 0x40),
    value: '1900-01-01T00:00:00.000',
  },
  {
    byte: 0x09,
    name: 'BINARY',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: null,
    data: bin3,
    value: new Uint8Array(bin3),
  },
  {
    byte: 0x0a,
    name: 'TEXT',
    normalizedType: 'string',
    decimals: 0,
    planCode: null,
    data: bytes(0x48, 0x00, 0x69, 0x00),
    value: 'Hi',
  },
  {
    byte: 0x0b,
    name: 'OLE',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: null,
    data: inlineLongValue(bin3),
    value: new Uint8Array(bin3),
  },
  {
    byte: 0x0c,
    name: 'MEMO',
    normalizedType: 'memo',
    decimals: 0,
    planCode: null,
    data: inlineLongValue([0x48, 0x00, 0x69, 0x00]),
    value: 'Hi',
  },
  {
    byte: 0x0f,
    name: 'REPID',
    normalizedType: 'guid',
    decimals: 0,
    planCode: null,
    data: Array.from({ length: 16 }, (_, i) => i + 1),
    value: '{04030201-0605-0807-090A-0B0C0D0E0F10}',
  },
  {
    byte: 0x10,
    name: 'NUMERIC',
    normalizedType: 'decimal',
    raw: { scale: 2, precision: 10 },
    decimals: 2,
    planCode: null,
    // Sign 0x00, then four u32 LE groups, most significant first: magnitude 12345.
    data: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x39, 0x30, 0, 0],
    value: '123.45',
  },
  // R7.4: BIGBINARY is raw bytes of the declared length, not a Long_Value; its first bytes are
  // deliberately a valid Long_Value header that must not be interpreted as one.
  {
    byte: 0x11,
    name: 'BIGBINARY',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: null,
    data: inlineLongValue([9, 9]),
    value: new Uint8Array(inlineLongValue([9, 9])),
  },
  {
    byte: 0x12,
    name: 'COMPLEX',
    normalizedType: 'number',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNSUPPORTED',
    data: bytes(7, 0, 0, 0),
    value: 7,
  },
  {
    byte: 0x13,
    name: 'BIGINT',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNSUPPORTED',
    data: raw8,
    value: new Uint8Array(raw8),
  },
  {
    byte: 0x14,
    name: 'EXTDATETIME',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNSUPPORTED',
    data: raw42,
    value: new Uint8Array(raw42),
  },
  // R7.2: 0x0D, 0x0E and any byte outside the table. 0x46 and 0x47 are the bytes in
  // samples/access/jackcess/unsupportedFieldsTestV2007.accdb.
  {
    byte: 0x0d,
    name: 'unlisted 0x0D',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNKNOWN',
    data: bin3,
    value: new Uint8Array(bin3),
  },
  {
    byte: 0x0e,
    name: 'unlisted 0x0E',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNKNOWN',
    data: bin3,
    value: new Uint8Array(bin3),
  },
  {
    byte: 0x46,
    name: 'unknown 0x46',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNKNOWN',
    data: bin3,
    value: new Uint8Array(bin3),
  },
  {
    byte: 0x47,
    name: 'unknown 0x47',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNKNOWN',
    data: bin3,
    value: new Uint8Array(bin3),
  },
  {
    byte: 0xff,
    name: 'unknown 0xFF',
    normalizedType: 'unknown',
    decimals: 0,
    planCode: 'MDB_COLUMN_TYPE_UNKNOWN',
    data: bin3,
    value: new Uint8Array(bin3),
  },
];

describe('Requirement 7 type table', () => {
  it.each(
    CASES.map(
      (c) => [`0x${c.byte.toString(16).toUpperCase().padStart(2, '0')} ${c.name}`, c] as const,
    ),
  )('%s: normalized type, plan-time diagnostic and one decoded value', (_label, c) => {
    const input = inputFor(c.data);
    const context: PlanContext = { name: 'col', src: input.src, offset: PLAN_OFFSET };
    const plan = planColumn(rawColumn(c.byte, c.raw), HEADER, context);

    expect(plan.raw.sourceType).toBe(c.byte);
    expect(plan.normalizedType).toBe(c.normalizedType);
    expect(plan.decimals).toBe(c.decimals);

    expect(plan.diagnostics.map((d) => d.code as string)).toEqual(
      c.planCode === null ? [] : [c.planCode],
    );
    const diag = plan.diagnostics[0];
    if (diag !== undefined) {
      expect(diag.offset).toBe(PLAN_OFFSET);
      if (c.planCode === 'MDB_COLUMN_TYPE_UNSUPPORTED') {
        // R7.3: the Access type is named in the diagnostic.
        expect(diag.found).toContain(c.name);
      }
    }

    const decoded = plan.decode(input);
    expect(decoded.value).toEqual(c.value);
    expect(decoded.diagnostics).toEqual([]);
  });

  it('BOOL reads its value from the Null_Mask bit and is false when the bit is clear (R8.1)', () => {
    const plan = planColumn(rawColumn(0x01), HEADER);
    expect(plan.decode(inputFor(null, false)).value).toBe(false);
  });

  it('gives one plan-time diagnostic per column, with no offset context it reports offset 0', () => {
    const plan = planColumn(rawColumn(0x13), HEADER);
    expect(plan.diagnostics).toHaveLength(1);
    expect(plan.diagnostics[0]?.offset).toBe(0);
  });

  it('reports decimals only for NUMERIC, whatever scale another type declares', () => {
    expect(planColumn(rawColumn(0x05, { scale: 3 }), HEADER).decimals).toBe(0);
    expect(planColumn(rawColumn(0x10, { scale: 3 }), HEADER).decimals).toBe(3);
  });
});
