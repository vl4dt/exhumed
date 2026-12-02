import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import {
  parseDescriptors,
  planColumns,
  resolveLengths,
  type DescriptorBlock,
} from '../../src/dbf/descriptors.js';
import { rulesFor } from '../../src/dbf/header.js';

interface DescSpec {
  name: string;
  type: string;
  length: number;
  decimals?: number;
  flags?: number;
}

function descriptor(d: DescSpec): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < d.name.length; i++) bytes[i] = d.name.charCodeAt(i);
  bytes[11] = d.type.charCodeAt(0);
  bytes[16] = d.length;
  bytes[17] = d.decimals ?? 0;
  bytes[18] = d.flags ?? 0;
  return bytes;
}

/** 32 header bytes, the descriptors, then an optional 0x0D terminator. */
function file(specs: DescSpec[], terminated = true): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(32), ...specs.map(descriptor)];
  if (terminated) parts.push(Uint8Array.of(0x0d));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function block(bytes: Uint8Array): DescriptorBlock {
  const result = parseDescriptors(makeSource(bytes));
  expect(result.ok, 'fixture must parse').toBe(true);
  return result.ok ? result.value : { descriptors: [], terminatorOffset: 0 };
}

describe('parseDescriptors', () => {
  it('reads name, type, length, decimals and flags up to the terminator (R3.1)', () => {
    const bytes = file([
      { name: 'PRICE', type: 'N', length: 10, decimals: 2, flags: 0x02 },
      { name: 'NOTE', type: 'C', length: 20 },
    ]);
    const result = parseDescriptors(makeSource(bytes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.terminatorOffset).toBe(96);
    expect(result.value.descriptors).toEqual([
      { index: 0, offset: 32, name: 'PRICE', typeChar: 'N', byte16: 10, byte17: 2, flags: 0x02 },
      { index: 1, offset: 64, name: 'NOTE', typeChar: 'C', byte16: 20, byte17: 0, flags: 0 },
    ]);
  });

  it('accepts a terminator directly after the header as zero descriptors', () => {
    const result = parseDescriptors(makeSource(file([])));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.descriptors).toEqual([]);
    expect(result.value.terminatorOffset).toBe(32);
  });

  it('descriptors-unterminated-after-last-descriptor', () => {
    const bytes = file([{ name: 'A', type: 'C', length: 5 }], false);
    const result = parseDescriptors(makeSource(bytes));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    expect(result.error.offset).toBe(64);
  });

  it('descriptors-unterminated-header-only', () => {
    const result = parseDescriptors(makeSource(new Uint8Array(32)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    expect(result.error.offset).toBe(32);
  });

  it('descriptors-incomplete-final-descriptor', () => {
    const full = file([{ name: 'A', type: 'C', length: 5 }], false);
    const bytes = new Uint8Array(full.length + 10);
    bytes.set(full);
    bytes.fill(0x41, full.length);
    const result = parseDescriptors(makeSource(bytes));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    expect(result.error.offset).toBe(64);
  });

  it('property: arbitrary input after a header never throws and keeps offsets in range (R3.2)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (tail) => {
        const bytes = new Uint8Array(32 + tail.length);
        bytes.set(tail, 32);
        const result = parseDescriptors(makeSource(bytes));
        if (result.ok) {
          expect(result.value.terminatorOffset).toBeLessThan(bytes.length);
          expect(bytes[result.value.terminatorOffset]).toBe(0x0d);
        } else {
          expect(result.error.code).toBe('DBF_FIELD_DESCRIPTORS_UNTERMINATED');
          expect(result.error.offset).toBeGreaterThanOrEqual(0);
          expect(result.error.offset).toBeLessThanOrEqual(bytes.length);
        }
      }),
    );
  });
});

describe('resolveLengths', () => {
  const clipper: DescSpec[] = [
    { name: 'ID', type: 'N', length: 5 },
    { name: 'BIG', type: 'C', length: 44, decimals: 1 },
  ];
  const plainLength = 1 + 5 + 44;
  const extendedLength = 1 + 5 + (44 + 256);

  it('clipper-extended-length-chosen-when-record-length-matches-extended', () => {
    const bytes = file(clipper);
    const layout = resolveLengths(
      makeSource(bytes),
      block(bytes),
      extendedLength,
      rulesFor('DBASE_III'),
    );
    expect(layout.columns.map((c) => c.length)).toEqual([5, 300]);
    expect(layout.columns[1]?.decimals).toBe(0);
    expect(layout.computedRecordLength).toBe(extendedLength);
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_LENGTH_EXTENDED']);
    expect(layout.diagnostics[0]?.offset).toBe(64);
  });

  it('clipper-plain-length-kept-when-record-length-matches-plain', () => {
    const bytes = file(clipper);
    const layout = resolveLengths(
      makeSource(bytes),
      block(bytes),
      plainLength,
      rulesFor('DBASE_III'),
    );
    expect(layout.columns.map((c) => c.length)).toEqual([5, 44]);
    expect(layout.columns[1]?.decimals).toBe(1);
    expect(layout.computedRecordLength).toBe(plainLength);
    expect(layout.diagnostics).toEqual([]);
  });

  it('clipper-extended-length-chosen-when-record-length-matches-neither', () => {
    const bytes = file(clipper);
    const layout = resolveLengths(makeSource(bytes), block(bytes), 7, rulesFor('DBASE_III'));
    expect(layout.columns.map((c) => c.length)).toEqual([5, 300]);
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_LENGTH_EXTENDED']);
  });

  it('does not extend when no character field has a non-zero byte 17', () => {
    const bytes = file([
      { name: 'A', type: 'C', length: 10 },
      { name: 'N', type: 'N', length: 8, decimals: 2 },
    ]);
    const layout = resolveLengths(makeSource(bytes), block(bytes), 999, rulesFor('DBASE_III'));
    expect(layout.columns.map((c) => [c.length, c.decimals])).toEqual([
      [10, 0],
      [8, 2],
    ]);
    expect(layout.diagnostics).toEqual([]);
  });

  it('field offsets are a running sum starting at 1, ignoring descriptor bytes 12-15', () => {
    const bytes = file([
      { name: 'A', type: 'C', length: 3 },
      { name: 'B', type: 'C', length: 4 },
      { name: 'C', type: 'L', length: 1 },
    ]);
    bytes.fill(0xee, 32 + 12, 32 + 16);
    bytes.fill(0xee, 64 + 12, 64 + 16);
    const layout = resolveLengths(makeSource(bytes), block(bytes), 9, rulesFor('DBASE_III'));
    expect(layout.columns.map((c) => c.recordOffset)).toEqual([1, 4, 8]);
    expect(layout.computedRecordLength).toBe(9);
  });
});

describe('planColumns', () => {
  function plan(specs: DescSpec[], family: Parameters<typeof rulesFor>[0]) {
    const bytes = file(specs);
    const src = makeSource(bytes);
    const rules = rulesFor(family);
    const resolved = resolveLengths(src, block(bytes), 0, rules);
    return planColumns(src, resolved, rules);
  }

  it('duplicate-name-ascii-case-insensitive-reported-at-later-descriptor', () => {
    const layout = plan(
      [
        { name: 'Name', type: 'C', length: 5 },
        { name: 'OTHER', type: 'C', length: 5 },
        { name: 'NAME', type: 'C', length: 5 },
      ],
      'DBASE_III',
    );
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_NAME_DUPLICATE']);
    expect(layout.diagnostics[0]?.offset).toBe(96);
    expect(layout.columns.map((c) => c.name)).toEqual(['Name', 'OTHER', 'NAME']);
  });

  it('different names are not duplicates', () => {
    const layout = plan(
      [
        { name: 'A', type: 'C', length: 5 },
        { name: 'B', type: 'C', length: 5 },
      ],
      'DBASE_III',
    );
    expect(layout.diagnostics).toEqual([]);
  });

  it('empty-name-reported-and-column-kept', () => {
    const layout = plan([{ name: '', type: 'C', length: 5 }], 'DBASE_III');
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_NAME_EMPTY']);
    expect(layout.columns).toHaveLength(1);
  });

  it('unknown-type-lowercase-c-is-raw', () => {
    const layout = plan([{ name: 'A', type: 'c', length: 5 }], 'DBASE_III');
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_TYPE_UNKNOWN']);
    expect(layout.columns[0]?.type).toBe('unknown');
    expect(layout.plans[0]?.decode).toBe('RAW');
  });

  it('invalid-length-date-field-is-raw', () => {
    const layout = plan([{ name: 'D', type: 'D', length: 6 }], 'DBASE_III');
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_LENGTH_INVALID']);
    expect(layout.columns[0]?.type).toBe('unknown');
    expect(layout.plans[0]?.decode).toBe('RAW');
  });

  it('b-field-is-memo-outside-vfp-and-double-in-vfp', () => {
    const spec: DescSpec[] = [{ name: 'B', type: 'B', length: 8 }];
    expect(plan(spec, 'DBASE_IV').columns[0]?.type).toBe('memo');
    expect(plan(spec, 'VFP').columns[0]?.type).toBe('double');
  });

  it('vfp-nullflags-hidden-but-counted', () => {
    const specs: DescSpec[] = [
      { name: 'A', type: 'C', length: 5, flags: 0x02 },
      { name: 'B', type: 'C', length: 3 },
      { name: 'C', type: 'I', length: 4, flags: 0x02 },
      { name: '_NullFlags', type: '0', length: 1, flags: 0x05 },
    ];
    const bytes = file(specs);
    const src = makeSource(bytes);
    const rules = rulesFor('VFP');
    const resolved = resolveLengths(src, block(bytes), 1 + 5 + 3 + 4 + 1, rules);
    const layout = planColumns(src, resolved, rules);

    expect(resolved.computedRecordLength).toBe(14);
    expect(layout.columns.map((c) => c.name)).toEqual(['A', 'B', 'C']);
    expect(layout.columns.map((c) => c.index)).toEqual([0, 1, 2]);
    expect(layout.columns.map((c) => c.nullable)).toEqual([true, false, true]);
    expect(layout.plans.map((p) => p.nullBit)).toEqual([0, null, 1]);
    expect(layout.nullFlags).toEqual({ recordOffset: 13, length: 1 });
    expect(layout.diagnostics).toEqual([]);
  });

  it('vfp-nullflags-first-keeps-visible-index-contiguous', () => {
    const layout = plan(
      [
        { name: '_NullFlags', type: '0', length: 1, flags: 0x05 },
        { name: 'A', type: 'C', length: 5, flags: 0x02 },
      ],
      'VFP',
    );
    expect(layout.columns.map((c) => c.index)).toEqual([0]);
    expect(layout.plans[0]?.recordOffset).toBe(2);
    expect(layout.plans[0]?.nullBit).toBe(0);
    expect(layout.nullFlags).toEqual({ recordOffset: 1, length: 1 });
  });

  it('nullflags-unreliable-with-q-column-disables-null-bits', () => {
    const layout = plan(
      [
        { name: 'A', type: 'C', length: 5, flags: 0x02 },
        { name: 'Q', type: 'Q', length: 4, flags: 0x02 },
        { name: '_NullFlags', type: '0', length: 1, flags: 0x05 },
      ],
      'VFP',
    );
    const codes = layout.diagnostics.map((d) => d.code);
    expect(codes).toContain('DBF_NULLFLAGS_UNRELIABLE');
    expect(codes).toContain('DBF_FIELD_TYPE_UNKNOWN');
    expect(layout.plans.every((p) => p.nullBit === null)).toBe(true);
    const unreliable = layout.diagnostics.find((d) => d.code === 'DBF_NULLFLAGS_UNRELIABLE');
    expect(unreliable?.offset).toBe(96);
  });

  it('nullflags-name-is-an-ordinary-column-outside-vfp', () => {
    const layout = plan(
      [
        { name: 'A', type: 'C', length: 5, flags: 0x02 },
        { name: '_NullFlags', type: '0', length: 1 },
      ],
      'DBASE_III',
    );
    expect(layout.nullFlags).toBeNull();
    expect(layout.columns.map((c) => c.name)).toEqual(['A', '_NullFlags']);
    expect(layout.plans.every((p) => p.nullBit === null)).toBe(true);
    expect(layout.diagnostics.map((d) => d.code)).toEqual(['DBF_FIELD_TYPE_UNKNOWN']);
  });

  it('nullflags-bit-out-of-range-reported-per-column (R3.12)', () => {
    // Ten nullable columns, one _NullFlags byte: bits 8 and 9 have no storage.
    const specs: DescSpec[] = [
      ...Array.from({ length: 10 }, (_, i) => ({
        name: `L${i}`,
        type: 'L',
        length: 1,
        flags: 0x02,
      })),
      { name: '_NullFlags', type: '0', length: 1, flags: 0x05 },
    ];
    const layout = plan(specs, 'VFP');
    expect(layout.plans.map((p) => p.nullBit)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, null, null]);
    expect(layout.columns.map((c) => c.nullable)).toEqual(new Array<boolean>(10).fill(true));
    const out = layout.diagnostics.filter((d) => d.code === 'DBF_NULLFLAGS_BIT_OUT_OF_RANGE');
    expect(out.map((d) => [d.offset, d.expected, d.found])).toEqual([
      [32 + 8 * 32, '8', '8'],
      [32 + 9 * 32, '8', '9'],
    ]);
    expect(layout.diagnostics.map((d) => d.code)).toEqual([
      'DBF_NULLFLAGS_BIT_OUT_OF_RANGE',
      'DBF_NULLFLAGS_BIT_OUT_OF_RANGE',
    ]);
  });
  it('null flag on a column in a table without _NullFlags yields no null bit', () => {
    const layout = plan([{ name: 'A', type: 'C', length: 5, flags: 0x02 }], 'VFP');
    expect(layout.plans[0]?.nullBit).toBeNull();
  });
});
