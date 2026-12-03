// Property 10: Clipper length selection (design.md P10, requirements R3.4, R3.5).
//
// For any table with `C` fields carrying a non-zero decimals byte, and a declared record length
// equal to the plain candidate, equal to the extended candidate, or equal to neither: the
// selected widths and the presence of DBF_FIELD_LENGTH_EXTENDED follow R3.4, and `decimals` is
// 0 for extended fields.
//
// The expectation is derived from the descriptor bytes the writer was asked to produce, not from
// parser output.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { ColumnSpec, TableSpec } from '../writer/model.js';
import { writeDbf } from '../writer/model.js';

type Mode = 'plain' | 'extended' | 'neither';

const DESCRIPTOR_START = 32;
const DESCRIPTOR_SIZE = 32;

/** Descriptor bytes 16 and 17 as the writer emits them for a Clipper-extended table. */
function bytesOf(c: ColumnSpec): { b16: number; b17: number } {
  if (c.type === 'C' && c.length > 255) return { b16: c.length & 0xff, b17: c.length >> 8 };
  return { b16: c.length, b17: c.decimals };
}

const arbName = (i: number): string => `F${i}`;

/** `C` of 1-255 bytes, with junk decimals or none. */
const arbShortC: fc.Arbitrary<Omit<ColumnSpec, 'name'>> = fc.record({
  type: fc.constant('C' as const),
  length: fc.integer({ min: 1, max: 255 }),
  decimals: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 255 })),
  nullable: fc.constant(false),
});

/** `C` of 256-2000 bytes: written through byte 17. */
const arbLongC: fc.Arbitrary<Omit<ColumnSpec, 'name'>> = fc.record({
  type: fc.constant('C' as const),
  length: fc.integer({ min: 256, max: 2000 }),
  decimals: fc.constant(0),
  nullable: fc.constant(false),
});

const arbOther: fc.Arbitrary<Omit<ColumnSpec, 'name'>> = fc.oneof(
  fc
    .integer({ min: 1, max: 20 })
    .chain((length) =>
      fc
        .integer({ min: 0, max: Math.min(length - 1, 8) })
        .map((decimals) => ({ type: 'N' as const, length, decimals, nullable: false })),
    ),
  fc.constant({ type: 'L' as const, length: 1, decimals: 0, nullable: false }),
  fc.constant({ type: 'D' as const, length: 8, decimals: 0, nullable: false }),
);

const arbColumns: fc.Arbitrary<ColumnSpec[]> = fc
  .array(fc.oneof(arbShortC, arbLongC, arbOther), { minLength: 1, maxLength: 8 })
  .map((cols) => cols.map((c, i) => ({ ...c, name: arbName(i) })));

interface Case {
  spec: TableSpec;
  mode: Mode;
  plain: number;
  extended: number;
}

function arbCase(requireCandidate: boolean): fc.Arbitrary<Case> {
  return (
    fc
      .record({
        columns: arbColumns,
        family: fc.constantFrom('DBASE_III' as const, 'DBASE_IV' as const, 'FOXPRO_2' as const),
        mode: fc.constantFrom<Mode>('plain', 'extended', 'neither'),
        other: fc.integer({ min: 0, max: 0xffff }),
        eofMarker: fc.boolean(),
      })
      .filter(
        (r) =>
          !requireCandidate ||
          r.columns.some((c) => {
            const { b17 } = bytesOf(c);
            return c.type === 'C' && b17 !== 0;
          }),
      )
      .map((r) => {
        let plain = 1;
        let extended = 1;
        for (const c of r.columns) {
          const { b16, b17 } = bytesOf(c);
          plain += b16;
          extended += b16 + (c.type === 'C' ? 256 * b17 : 0);
        }
        let declared: number;
        if (r.mode === 'plain') declared = plain;
        else if (r.mode === 'extended') declared = extended;
        else
          declared = r.other === plain || r.other === extended ? (extended + 1) & 0xffff : r.other;
        if (r.mode === 'neither' && (declared === plain || declared === extended))
          declared = 0xffff;
        const spec: TableSpec = {
          family: r.family,
          languageDriver: 0x01,
          columns: r.columns,
          rows: [],
          eofMarker: r.eofMarker,
          vfpBacklink: false,
          clipperExtended: true,
          header: { declaredRecordLength: declared },
        };
        return { spec, mode: r.mode, plain, extended };
      })
      // The declared record length is a 16-bit header field, so a larger extended sum cannot be written.
      .filter((c) => c.extended <= 0xffff)
  );
}

function check(c: Case): void {
  const written = writeDbf(c.spec);
  expect(written.problems).toEqual([]);
  const result = parseDbf(written.dbf);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const declared = c.spec.header.declaredRecordLength;
  expect(declared).toBeDefined();
  if (declared === undefined) return;

  const candidates = c.spec.columns
    .map((col, i) => ({ col, i, ...bytesOf(col) }))
    .filter((x) => x.col.type === 'C' && x.b17 !== 0);
  const usePlain = candidates.length === 0 || (declared === c.plain && declared !== c.extended);

  // Mode labels agree with the declared value the generator produced.
  if (c.mode === 'plain') expect(declared).toBe(c.plain);
  if (c.mode === 'extended') expect(declared).toBe(c.extended);
  if (c.mode === 'neither') {
    expect(declared).not.toBe(c.plain);
    expect(declared).not.toBe(c.extended);
  }

  const extendedDiags = result.warnings.filter((w) => w.code === 'DBF_FIELD_LENGTH_EXTENDED');
  if (usePlain) {
    expect(extendedDiags).toEqual([]);
  } else {
    expect(extendedDiags.map((d) => d.offset)).toEqual(
      candidates.map((x) => DESCRIPTOR_START + DESCRIPTOR_SIZE * x.i),
    );
  }

  expect(result.value.columns).toHaveLength(c.spec.columns.length);
  let offset = 1;
  c.spec.columns.forEach((col, i) => {
    const { b16, b17 } = bytesOf(col);
    const isCandidate = col.type === 'C' && b17 !== 0;
    const parsed = result.value.columns[i];
    expect(parsed).toBeDefined();
    if (parsed === undefined) return;
    if (isCandidate && !usePlain) {
      expect(parsed.length).toBe(b16 + 256 * b17);
      expect(parsed.decimals).toBe(0);
    } else {
      expect(parsed.length).toBe(b16);
      expect(parsed.decimals).toBe(b17);
    }
    offset += parsed.length;
  });
  // R3.4: widths are chosen here; the record stride is the computed sum of those widths.
  expect(result.value.header.computed.recordLength).toBe(offset);
  expect(result.value.header.declared.recordLength).toBe(declared);
}

describe('P10 Clipper length selection', () => {
  it('follows R3.4 for tables with a non-zero decimals byte on a C field', () => {
    fc.assert(
      fc.property(arbCase(true), (c) => check(c)),
      { numRuns: 500 },
    );
  });

  it('follows R3.4 for any table, including ones with no such field', () => {
    fc.assert(
      fc.property(arbCase(false), (c) => check(c)),
      { numRuns: 300 },
    );
  });

  it('exercises each declared-length mode with and without extension', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(arbCase(true), (c) => {
        const declared = c.spec.header.declaredRecordLength;
        const usePlain = declared === c.plain && declared !== c.extended;
        seen.add(`${c.mode}:${usePlain ? 'plain' : 'extended'}`);
      }),
      { numRuns: 300 },
    );
    expect([...seen].sort()).toEqual(['extended:extended', 'neither:extended', 'plain:plain']);
  });

  // Example tests: known quirks only.
  it('clipper-c-field-over-255: a 300-byte C field is read through byte 17', () => {
    const spec: TableSpec = {
      family: 'DBASE_III',
      languageDriver: 0x01,
      columns: [{ name: 'NOTE', type: 'C', length: 300, decimals: 0, nullable: false }],
      rows: [],
      eofMarker: true,
      vfpBacklink: false,
      clipperExtended: true,
      header: {},
    };
    const result = parseDbf(writeDbf(spec).dbf);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.columns[0]?.length).toBe(300);
    expect(result.value.columns[0]?.decimals).toBe(0);
    expect(result.warnings.map((w) => w.code)).toContain('DBF_FIELD_LENGTH_EXTENDED');
  });

  it('junk-decimals-on-c-field: declared length equal to plain keeps byte 16 and the decimals byte', () => {
    const spec: TableSpec = {
      family: 'DBASE_III',
      languageDriver: 0x01,
      columns: [{ name: 'NAME', type: 'C', length: 10, decimals: 2, nullable: false }],
      rows: [],
      eofMarker: true,
      vfpBacklink: false,
      clipperExtended: false,
      header: {},
    };
    const result = parseDbf(writeDbf(spec).dbf);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.columns[0]?.length).toBe(10);
    expect(result.value.columns[0]?.decimals).toBe(2);
    expect(result.warnings.map((w) => w.code)).not.toContain('DBF_FIELD_LENGTH_EXTENDED');
  });
});
