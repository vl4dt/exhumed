import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { parseDescriptors, planColumns, resolveLengths } from '../../src/dbf/descriptors.js';
import { rulesFor, type Family } from '../../src/dbf/header.js';
import { decodeRecord, decodeRecords, type RecordContext } from '../../src/dbf/records.js';
import type { Diagnostic } from '../../src/result.js';

interface DescSpec {
  name: string;
  type: string;
  length: number;
  decimals?: number;
  flags?: number;
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

function descriptor(d: DescSpec): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set(ascii(d.name), 0);
  bytes[11] = d.type.charCodeAt(0);
  bytes[16] = d.length;
  bytes[17] = d.decimals ?? 0;
  bytes[18] = d.flags ?? 0;
  return bytes;
}

/** Header (zeros), descriptors, 0x0D, then the record bytes. Plans come from the real helpers. */
function build(
  family: Family,
  specs: DescSpec[],
  records: number[][],
  recordCountOverride?: number,
): { ctx: RecordContext; bytes: Uint8Array } {
  const head = [new Uint8Array(32), ...specs.map(descriptor), Uint8Array.of(0x0d)];
  const headerLength = head.reduce((n, p) => n + p.length, 0);
  const body = records.flat();
  const bytes = new Uint8Array(headerLength + body.length);
  let pos = 0;
  for (const p of head) {
    bytes.set(p, pos);
    pos += p.length;
  }
  bytes.set(body, headerLength);

  const src = makeSource(bytes);
  const rules = rulesFor(family);
  const parsed = parseDescriptors(src);
  expect(parsed.ok, 'fixture descriptors must parse').toBe(true);
  const block = parsed.ok ? parsed.value : { descriptors: [], terminatorOffset: 0 };
  const resolved = resolveLengths(src, block, 0, rules);
  const layout = planColumns(src, resolved, rules);
  const ctx: RecordContext = {
    src,
    codepage: 'CP437',
    family: rules,
    memo: null,
    memoMissing: new Map(),
    plans: layout.plans,
    nullFlags: layout.nullFlags,
    headerLength,
    recordLength: resolved.computedRecordLength,
    recordCount: recordCountOverride ?? records.length,
  };
  return { ctx, bytes };
}

function codes(diags: Diagnostic[]): string[] {
  return diags.map((d) => d.code);
}

const TEXT_AND_NUMBER: DescSpec[] = [
  { name: 'NAME', type: 'C', length: 5 },
  { name: 'QTY', type: 'N', length: 3 },
];

describe('decodeRecords: deletion flag', () => {
  it('deleted-row-keeps-values (R8.2)', () => {
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, [
      [0x20, ...ascii('LIVE '), ...ascii(' 12')],
      [0x2a, ...ascii('GONE '), ...ascii('  7')],
    ]);
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows).toEqual([
      { deleted: false, values: ['LIVE', 12] },
      { deleted: true, values: ['GONE', 7] },
    ]);
    expect(out).toEqual([]);
  });

  it('deletion-flag-invalid-reports-and-keeps-row (R8.3)', () => {
    for (const flag of [0x00, 0x2b, 0xff]) {
      const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, [
        [0x20, ...ascii('FIRST'), ...ascii('  1')],
        [flag, ...ascii('ODD  '), ...ascii('  2')],
      ]);
      const out: Diagnostic[] = [];
      const rows = decodeRecords(ctx, out);
      expect(rows.length).toBe(2);
      expect(rows[1]).toEqual({ deleted: false, values: ['ODD', 2] });
      expect(codes(out)).toEqual(['DBF_DELETION_FLAG_INVALID']);
      // Absolute offset of the second record, not an offset within it.
      expect(out[0]?.offset).toBe(ctx.headerLength + ctx.recordLength);
    }
  });
});

describe('decodeRecords: _NullFlags', () => {
  const specs: DescSpec[] = [
    { name: 'A', type: 'C', length: 3, flags: 0x02 },
    { name: 'B', type: 'N', length: 3 },
    { name: 'C', type: 'N', length: 3, flags: 0x02 },
    { name: '_NullFlags', type: '0', length: 1, flags: 0x05 },
  ];
  const record = (nullByte: number, a = 'abc', b = '  5', c = '  9'): number[] => [
    0x20,
    ...ascii(a),
    ...ascii(b),
    ...ascii(c),
    nullByte,
  ];

  it('null-bit-order-follows-flagged-columns (R3.9)', () => {
    const { ctx } = build('VFP', specs, [
      record(0b00),
      record(0b01), // bit 0: first flagged column, A
      record(0b10), // bit 1: second flagged column, C (B has no flag and takes no bit)
      record(0b11),
      record(0b100), // bit 2 is not assigned to any column
    ]);
    expect(ctx.plans.map((p) => p.nullBit)).toEqual([0, null, 1]);
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows.map((r) => r.values)).toEqual([
      ['abc', 5, 9],
      [null, 5, 9],
      ['abc', 5, null],
      [null, 5, null],
      ['abc', 5, 9],
    ]);
    expect(out).toEqual([]);
  });

  it('null-flag-bit-skips-field-decoding-and-diagnostics (R3.9)', () => {
    // Field bytes that would raise DBF_NUMERIC_INVALID are never decoded when flagged null.
    const { ctx } = build('VFP', specs, [record(0b10, 'abc', '  5', 'xyz')]);
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows[0]?.values).toEqual(['abc', 5, null]);
    expect(out).toEqual([]);
  });

  it('unflagged-column-is-decoded-even-when-its-bit-position-is-set (R3.9)', () => {
    // B has no 0x02 flag, so bit 1 belongs to C and B stays decoded.
    const { ctx } = build('VFP', specs, [record(0b10, 'abc', '  5', '  9')]);
    const rows = decodeRecords(ctx, []);
    expect(rows[0]?.values[1]).toBe(5);
  });

  it('null-flags-column-is-not-a-value (R3.9)', () => {
    const { ctx } = build('VFP', specs, [record(0)]);
    const rows = decodeRecords(ctx, []);
    expect(rows[0]?.values.length).toBe(3);
    expect(ctx.recordLength).toBe(1 + 3 + 3 + 3 + 1);
  });

  it('null-flags-ignored-outside-vfp', () => {
    const { ctx } = build('DBASE_III', specs, [record(0b11)]);
    expect(ctx.nullFlags).toBeNull();
    const rows = decodeRecords(ctx, []);
    expect(rows[0]?.values.slice(0, 3)).toEqual(['abc', 5, 9]);
  });
});

describe('decodeRecords: rows and truncation', () => {
  it('row-count-equals-computed-count (R8.4)', () => {
    const records = [0, 1, 2, 3].map((n) => [0x20, ...ascii('X    '), ...ascii(`  ${n}`)]);
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, records);
    expect(decodeRecords(ctx, []).length).toBe(4);
  });

  it('zero-records-yield-no-rows', () => {
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, []);
    expect(decodeRecords(ctx, [])).toEqual([]);
  });

  it('blank-numeric-is-null-without-diagnostic-and-zero-is-zero (R5.2)', () => {
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, [
      [0x20, ...ascii('     '), ...ascii('   ')],
      [0x20, ...ascii('     '), ...ascii('  0')],
    ]);
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows.map((r) => r.values)).toEqual([
      ['', null],
      ['', 0],
    ]);
    expect(out).toEqual([]);
  });

  it('invalid-field-diagnostic-offset-is-absolute (R12.2)', () => {
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, [
      [0x20, ...ascii('ABCDE'), ...ascii('1x3')],
    ]);
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows[0]?.values).toEqual(['ABCDE', null]);
    expect(codes(out)).toEqual(['DBF_NUMERIC_INVALID']);
    expect(out[0]?.offset).toBe(ctx.headerLength + 1 + 5);
  });

  it('record-past-end-yields-null-values-and-keeps-the-row (R8.4)', () => {
    // Two records are claimed; the second holds the flag byte and two bytes of NAME only.
    const { ctx, bytes } = build(
      'DBASE_III',
      TEXT_AND_NUMBER,
      [
        [0x20, ...ascii('FIRST'), ...ascii('  1')],
        [0x20, ...ascii('AB')],
      ],
      2,
    );
    const out: Diagnostic[] = [];
    const rows = decodeRecords(ctx, out);
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual({ deleted: false, values: ['FIRST', 1] });
    expect(rows[1]).toEqual({ deleted: false, values: [null, null] });
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED', 'DBF_RECORD_TRUNCATED']);
    for (const d of out) {
      expect(d.offset).toBeGreaterThanOrEqual(0);
      expect(d.offset).toBeLessThanOrEqual(bytes.length);
    }
  });

  it('record-wholly-past-end-reports-flag-and-fields (R8.4)', () => {
    const { ctx } = build('DBASE_III', TEXT_AND_NUMBER, [], 1);
    const out: Diagnostic[] = [];
    const row = decodeRecord(ctx, 0, out);
    expect(row).toEqual({ deleted: false, values: [null, null] });
    expect(codes(out)).toEqual([
      'DBF_RECORD_TRUNCATED',
      'DBF_RECORD_TRUNCATED',
      'DBF_RECORD_TRUNCATED',
    ]);
  });

  it('decoding-does-not-mutate-input (R11.6)', () => {
    const { ctx, bytes } = build('DBASE_III', TEXT_AND_NUMBER, [
      [0x2a, ...ascii('ABCDE'), ...ascii('  1')],
    ]);
    const copy = bytes.slice();
    decodeRecords(ctx, []);
    expect(bytes).toEqual(copy);
  });
});
