import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DatabaseHeader } from '../../src/access/header.js';
import { parseDatabaseDefinitionPage } from '../../src/access/header.js';
import { parseTableDefinition } from '../../src/access/tdef.js';
import { makeSource } from '../../src/bytes/source.js';
import type { ParseResult } from '../../src/result.js';
import type { AccessColumnSpec, AccessEngine } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Property 3 (bounds safety) over parseTableDefinition (task 12.3). Valid files come from the
// test-only writer. Hostile files are those files with length, count and offset fields rewritten,
// a valid header over a random body, and arbitrary bytes. Diagnostics are never matched by message.

const RUNS = { numRuns: 150 };

const WRITABLE_ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007', 'ACE_2010', 'ACE_2016'];
const PAGE_SIZE = 4096;
const TABLE_PAGE = 3;
const HEADER_SIZE = 63;
const REAL_INDEX_ENTRY = 12;
const COLUMN_BLOCK = 25;
/** `Column_000` in UCS-2 plus its 2-byte length prefix. */
const NAME_ENTRY = 2 + 20;
const CONTINUATION_PREFIX = 8;

// ---- Checks --------------------------------------------------------------------------------------

function wellFormed(result: ParseResult<unknown>, length: number): void {
  expect(typeof result.ok).toBe('boolean');
  expect(Array.isArray(result.warnings)).toBe(true);
  const all = result.ok ? result.warnings : [result.error, ...result.warnings];
  for (const d of all) {
    expect(typeof d.code).toBe('string');
    expect(d.code.length).toBeGreaterThan(0);
    expect(typeof d.message).toBe('string');
    expect(typeof d.expected).toBe('string');
    expect(typeof d.found).toBe('string');
    expect(Number.isInteger(d.offset)).toBe(true);
    expect(d.offset).toBeGreaterThanOrEqual(0);
    expect(d.offset).toBeLessThanOrEqual(length);
  }
}

/** Runs the parser, checks every Property 3 clause and returns the result. */
function checkParse(
  bytes: Uint8Array,
  header: DatabaseHeader,
  pageNumber: number,
): ParseResult<unknown> {
  const before = bytes.slice();
  const result = parseTableDefinition(makeSource(bytes), header, pageNumber);
  wellFormed(result, bytes.length);
  expect(bytes).toEqual(before);
  if (result.ok) {
    // Output is bounded by the input, not by declared counts.
    const { rawColumns, columnNames } = result.value;
    expect(rawColumns.length).toBeLessThanOrEqual(bytes.length / COLUMN_BLOCK);
    expect(columnNames.length).toBeLessThanOrEqual(rawColumns.length);
    expect(result.warnings.length).toBeLessThanOrEqual(bytes.length + 8);
    expect(result.value.tdef.declaredRowCountOffset).toBeLessThanOrEqual(bytes.length);
  }
  return result;
}

// ---- Valid files and field patches ---------------------------------------------------------------

interface Fixture {
  bytes: Uint8Array;
  header: DatabaseHeader;
  columnCount: number;
  realIndexCount: number;
  /** Page numbers of the TDEF chain, first page first. */
  chain: number[];
}

function columnsOf(count: number): AccessColumnSpec[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `Column_${String(i).padStart(3, '0')}`,
    type: 'LONGINT' as const,
  }));
}

function chainOf(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chain = [TABLE_PAGE];
  for (let n = view.getUint32(TABLE_PAGE * PAGE_SIZE + 4, true); n !== 0;) {
    if (chain.includes(n) || (n + 1) * PAGE_SIZE > bytes.length) break;
    chain.push(n);
    n = view.getUint32(n * PAGE_SIZE + 4, true);
  }
  return chain;
}

interface BuildSpec {
  engine: AccessEngine;
  columnCount: number;
  realIndexCount: number;
  continuationPages: number;
  rowCount: number;
}

function buildFixture(spec: BuildSpec): Fixture {
  const written = writeAccess({
    engine: spec.engine,
    tables: [
      {
        name: 'T',
        columns: columnsOf(spec.columnCount),
        rows: Array.from({ length: spec.rowCount }, (_, i) => ({
          deleted: false,
          cells: columnsOf(spec.columnCount).map(() => ({ kind: 'value' as const, value: i })),
        })),
        realIndexCount: spec.realIndexCount,
        tdefContinuationPages: spec.continuationPages,
      },
    ],
  });
  const parsed = parseDatabaseDefinitionPage(makeSource(written.bytes));
  if (!parsed.ok) return expect.unreachable('writer output has a readable header');
  return {
    bytes: written.bytes,
    header: parsed.value,
    columnCount: spec.columnCount,
    realIndexCount: spec.realIndexCount,
    chain: chainOf(written.bytes),
  };
}

const arbBuildSpec: fc.Arbitrary<BuildSpec> = fc.record({
  engine: fc.constantFrom(...WRITABLE_ENGINES),
  // Up to 200 columns spills the TDEF onto a second page.
  columnCount: fc.oneof(fc.integer({ min: 0, max: 8 }), fc.integer({ min: 120, max: 200 })),
  realIndexCount: fc.integer({ min: 0, max: 6 }),
  continuationPages: fc.integer({ min: 0, max: 2 }),
  rowCount: fc.integer({ min: 0, max: 3 }),
});

/** A value written into a field: small, boundary, or hostile. */
const arbHostile = fc.oneof(
  fc.integer({ min: 0, max: 300 }),
  fc.constantFrom(0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xffff, 0x10000, 0x7fffffff, 0xffffffff),
  fc.integer({ min: 0, max: 0xffffffff }),
);

type FieldKind =
  | { kind: 'header'; at: number; width: 1 | 2 | 4 }
  | { kind: 'column'; at: number; width: 1 | 2; column: number }
  | { kind: 'name'; column: number }
  | { kind: 'nextPage'; page: number }
  | { kind: 'pageType'; page: number };

/** Header fields that the parser reads, as stream offsets (Jet4 and Ace layouts). */
const HEADER_FIELDS: readonly FieldKind[] = [
  { kind: 'header', at: 8, width: 4 }, // tdef_len
  { kind: 'header', at: 16, width: 4 }, // row count
  { kind: 'header', at: 40, width: 1 }, // table type
  { kind: 'header', at: 41, width: 2 }, // max columns
  { kind: 'header', at: 43, width: 2 }, // variable column count
  { kind: 'header', at: 45, width: 2 }, // column count
  { kind: 'header', at: 47, width: 4 }, // logical index count
  { kind: 'header', at: 51, width: 4 }, // real index count
];

/** Column block fields that the parser reads: type, number, var index, flags, offset, length. */
const COLUMN_FIELDS: readonly { at: number; width: 1 | 2 }[] = [
  { at: 0, width: 1 },
  { at: 5, width: 2 },
  { at: 7, width: 2 },
  { at: 15, width: 1 },
  { at: 21, width: 2 },
  { at: 23, width: 2 },
];

interface Patch {
  field: FieldKind;
  value: number;
}

function arbPatch(fixture: Fixture): fc.Arbitrary<Patch> {
  const maxColumn = Math.max(fixture.columnCount, 1) + 2;
  const pages = fixture.chain.length;
  const field = fc.oneof(
    fc.constantFrom(...HEADER_FIELDS),
    fc
      .tuple(fc.constantFrom(...COLUMN_FIELDS), fc.integer({ min: 0, max: maxColumn }))
      .map(([f, column]): FieldKind => ({ kind: 'column', at: f.at, width: f.width, column })),
    fc.integer({ min: 0, max: maxColumn }).map((column): FieldKind => ({ kind: 'name', column })),
    fc.integer({ min: 0, max: pages - 1 }).map((page): FieldKind => ({ kind: 'nextPage', page })),
    fc.integer({ min: 0, max: pages - 1 }).map((page): FieldKind => ({ kind: 'pageType', page })),
  );
  const pageValue = fc.oneof(
    // Cycles and back-pointers into the file, one past the end, and absurd page numbers.
    fc.integer({ min: 0, max: 16 }),
    fc.constantFrom(0xffffffff, 0x7fffffff, 0x80000000, 0x100000),
  );
  return fc.tuple(field, arbHostile, pageValue).map(([f, v, p]) => ({
    field: f,
    value: f.kind === 'nextPage' ? p : v,
  }));
}

function writeLE(bytes: Uint8Array, at: number, width: number, value: number): void {
  if (at < 0 || at + width > bytes.length) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (width === 1) view.setUint8(at, value & 0xff);
  else if (width === 2) view.setUint16(at, value & 0xffff, true);
  else view.setUint32(at, value >>> 0, true);
}

/** Absolute file offset of stream position `pos` in the unmutated chain, or null past it. */
function fileOffsetOf(fixture: Fixture, pos: number): number | null {
  let streamStart = 0;
  for (let i = 0; i < fixture.chain.length; i++) {
    const page = fixture.chain[i] ?? 0;
    const prefix = i === 0 ? 0 : CONTINUATION_PREFIX;
    const size = PAGE_SIZE - prefix;
    if (pos < streamStart + size) return page * PAGE_SIZE + prefix + (pos - streamStart);
    streamStart += size;
  }
  return null;
}

function applyPatch(fixture: Fixture, bytes: Uint8Array, patch: Patch): void {
  const f = patch.field;
  const blocksStart = HEADER_SIZE + fixture.realIndexCount * REAL_INDEX_ENTRY;
  const putStream = (pos: number, width: 1 | 2 | 4): void => {
    const at = fileOffsetOf(fixture, pos);
    if (at !== null) writeLE(bytes, at, width, patch.value);
  };
  switch (f.kind) {
    case 'header':
      putStream(f.at, f.width);
      break;
    case 'column':
      putStream(blocksStart + f.column * COLUMN_BLOCK + f.at, f.width);
      break;
    case 'name':
      putStream(blocksStart + fixture.columnCount * COLUMN_BLOCK + f.column * NAME_ENTRY, 2);
      break;
    case 'nextPage':
      writeLE(bytes, (fixture.chain[f.page] ?? TABLE_PAGE) * PAGE_SIZE + 4, 4, patch.value);
      break;
    case 'pageType':
      writeLE(bytes, (fixture.chain[f.page] ?? TABLE_PAGE) * PAGE_SIZE, 1, patch.value);
      break;
  }
}

interface Hostile {
  fixture: Fixture;
  bytes: Uint8Array;
  cut: number;
}

const arbHostileFile: fc.Arbitrary<Hostile> = arbBuildSpec.map(buildFixture).chain((fixture) =>
  fc
    .tuple(
      fc.array(arbPatch(fixture), { minLength: 1, maxLength: 6 }),
      // 1 keeps the whole file; smaller values cut it, including inside the TDEF pages.
      fc.oneof(fc.constant(1), fc.double({ min: 0, max: 1, noNaN: true })),
    )
    .map(([patches, keep]) => {
      const bytes = fixture.bytes.slice();
      for (const p of patches) applyPatch(fixture, bytes, p);
      return { fixture, bytes, cut: Math.floor(bytes.length * keep) };
    }),
);

// ---- Properties ----------------------------------------------------------------------------------

describe('parseTableDefinition bounds safety', () => {
  // Feature: access-parser, Property 3: Bounds safety
  // **Validates: Requirements 5.2, 6.5, 11.5, 13.4, 13.5, 4.4**
  it('survives hostile counts, offsets, lengths and next_pg pointers in writer files', () => {
    fc.assert(
      fc.property(arbHostileFile, ({ fixture, bytes, cut }) => {
        const damaged = bytes.slice(0, cut);
        checkParse(damaged, fixture.header, TABLE_PAGE);
        // The whole mutated file as well, so cycles and in-file pointers are followed.
        checkParse(bytes, fixture.header, TABLE_PAGE);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 3: Bounds safety
  // **Validates: Requirements 5.2, 6.5, 13.4, 13.5, 4.4**
  it('survives a valid database header over a random TDEF body', () => {
    const arbRandomBody = arbBuildSpec.map(buildFixture).chain((fixture) =>
      fc
        .tuple(
          fc.uint8Array({ minLength: 0, maxLength: PAGE_SIZE * 3 }),
          fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 3, maxLength: 3 }),
          fc.integer({ min: 0, max: 5 }),
        )
        .map(([body, nexts, pageNumber]) => {
          // Keep the page type 0x02 and a chosen next pointer on each page so chains get followed.
          const bytes = new Uint8Array(PAGE_SIZE * 3 + body.length);
          bytes.set(fixture.bytes.subarray(0, PAGE_SIZE * 3));
          bytes.set(body, PAGE_SIZE * 3);
          bytes.set(body.subarray(0, PAGE_SIZE), PAGE_SIZE);
          for (let page = 0; page < bytes.length / PAGE_SIZE; page++) {
            writeLE(bytes, page * PAGE_SIZE, 1, 0x02);
            writeLE(bytes, page * PAGE_SIZE + 4, 4, nexts[page % 3] ?? 0);
          }
          return { fixture, bytes, pageNumber };
        }),
    );
    fc.assert(
      fc.property(arbRandomBody, ({ fixture, bytes, pageNumber }) => {
        checkParse(bytes, fixture.header, pageNumber);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 3: Bounds safety
  // **Validates: Requirements 5.2, 13.4, 13.5, 4.4**
  it('survives arbitrary bytes under any engine, page size and page number', () => {
    const baseHeader = buildFixture({
      engine: 'JET4',
      columnCount: 1,
      realIndexCount: 0,
      continuationPages: 0,
      rowCount: 0,
    }).header;
    const arbHeader = fc.record({
      engine: fc.constantFrom<DatabaseHeader['engine']>(
        'JET3',
        'JET4',
        'ACE_2007',
        'ACE_2010',
        'ACE_2016',
        'ACE_2019',
        'UNKNOWN',
      ),
      pageSize: fc.constantFrom<2048 | 4096>(2048, 4096),
    });
    const arbPage = fc.oneof(
      fc.integer({ min: -2, max: 12 }),
      fc.constantFrom(0xffffffff, 0x7fffffff, 2 ** 40, Number.NaN, 1.5, Number.POSITIVE_INFINITY),
    );
    const arbBytes = fc.oneof(
      fc.uint8Array({ maxLength: 4096 * 3 }),
      // Page type 0x02 at the start of every page, so the parser gets past the first check.
      fc.uint8Array({ minLength: 4096, maxLength: 4096 * 3 }).map((b) => {
        for (let at = 0; at < b.length; at += 2048) b[at] = 0x02;
        return b;
      }),
    );
    fc.assert(
      fc.property(arbBytes, arbHeader, arbPage, (bytes, h, pageNumber) => {
        checkParse(bytes, { ...baseHeader, engine: h.engine, pageSize: h.pageSize }, pageNumber);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 3: Bounds safety
  // **Validates: Requirements 5.2**
  it('terminates on a next_pg chain that points back at an earlier page', () => {
    fc.assert(
      fc.property(
        arbBuildSpec.map(buildFixture),
        fc.integer({ min: 0, max: 8 }),
        (fixture, target) => {
          const bytes = fixture.bytes.slice();
          const last = fixture.chain[fixture.chain.length - 1] ?? TABLE_PAGE;
          writeLE(bytes, last * PAGE_SIZE + 4, 4, target);
          checkParse(bytes, fixture.header, TABLE_PAGE);
        },
      ),
      RUNS,
    );
  });
});
