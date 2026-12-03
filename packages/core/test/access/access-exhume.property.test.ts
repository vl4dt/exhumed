import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exhumeAccess } from '../../src/access-exhume.js';
import { parseAccess } from '../../src/access-parse.js';
import type { DbfValue } from '../../src/dbf/types.js';
import { accessReportContext, accessTableToGeneric } from '../../src/report/access-adapter.js';
import { buildReportFromGeneric } from '../../src/report/build.js';
import { columnChecksum, deletionFlagsChecksum } from '../../src/report/checksum.js';
import type { Report } from '../../src/report/types.js';
import { sha256Hex } from '../../src/hash/sha256.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessEngine,
  AccessRowSpec,
  AccessSpec,
  AccessTableSpec,
  OverflowPlacement,
} from '../access-writer/model.js';
import { ACCESS_ENGINES, COLUMN_TYPE_BYTE } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Property 7: multi-table report parity, on exhumeAccess. Inputs: writer-built multi-table files
// on every engine (Jet3 included), the same files cut or given hostile field writes, a valid
// first page followed by random bytes, and arbitrary bytes.

const RUNS = { numRuns: 100 };

// ---- Generators -----------------------------------------------------------------------------------

type Kind = 'BOOL' | 'LONGINT' | 'TEXT' | 'BINARY';

interface Pair {
  cell: AccessCellSpec;
  expected: DbfValue;
}

const NULL_PAIR: Pair = { cell: { kind: 'null' }, expected: null };

function orNull(pair: fc.Arbitrary<Pair>): fc.Arbitrary<Pair> {
  return fc.oneof({ weight: 1, arbitrary: fc.constant(NULL_PAIR) }, { weight: 4, arbitrary: pair });
}

function plain(value: string | number | boolean | Uint8Array): Pair {
  return { cell: { kind: 'value', value }, expected: value };
}

const arbAscii: fc.Arbitrary<string> = fc
  .array(
    fc.integer({ min: 0x20, max: 0x7e }).map((n) => String.fromCharCode(n)),
    { maxLength: 30 },
  )
  .map((parts) => parts.join(''));

/** 0 and the empty string, empty bytes and false appear often, beside null. */
function arbPair(kind: Kind): fc.Arbitrary<Pair> {
  switch (kind) {
    case 'BOOL':
      // BOOL lives in the null mask, so the writer cannot write it as null.
      return fc.boolean().map(plain);
    case 'LONGINT':
      return orNull(
        fc
          .oneof(fc.integer({ min: -2, max: 2 }), fc.integer({ min: -0x80000000, max: 0x7fffffff }))
          .map(plain),
      );
    case 'TEXT':
      return orNull(fc.oneof(fc.constant(''), arbAscii).map(plain));
    case 'BINARY':
      return orNull(fc.uint8Array({ maxLength: 40 }).map((b) => plain(b)));
  }
}

function columnSpec(kind: Kind, name: string): AccessColumnSpec {
  return kind === 'BINARY' ? { name, type: kind, length: 255 } : { name, type: kind };
}

interface Draw {
  deleted: boolean;
  overflow: boolean;
  placement: OverflowPlacement;
  pairs: Pair[];
}

interface GeneratedTable {
  spec: AccessTableSpec;
  /** Expected value per column, per written row, from the writer's spec. */
  expected: DbfValue[][];
}

const arbTable: fc.Arbitrary<GeneratedTable> = fc
  .array(fc.constantFrom<Kind>('BOOL', 'LONGINT', 'TEXT', 'BINARY'), {
    minLength: 0,
    maxLength: 5,
  })
  .chain((kinds) => {
    const columns: AccessColumnSpec[] = [
      { name: 'Id', type: 'LONGINT' },
      ...kinds.map((k, i) => columnSpec(k, `c${i}`)),
    ];
    const arbRow: fc.Arbitrary<Draw> = fc.record({
      deleted: fc.boolean(),
      overflow: fc.boolean(),
      placement: fc.constantFrom<OverflowPlacement>('unowned', 'owned-deleted'),
      pairs: fc.tuple(...kinds.map(arbPair)),
    });
    return fc
      .record({
        draws: fc.array(arbRow, { maxLength: 12 }),
        dataPageCount: fc.integer({ min: 0, max: 3 }),
      })
      .map(({ draws, dataPageCount }): GeneratedTable => {
        const rows: AccessRowSpec[] = draws.map((d, i) => ({
          deleted: d.deleted,
          overflow: d.overflow,
          overflowPlacement: d.placement,
          cells: [{ kind: 'value', value: i }, ...d.pairs.map((p) => p.cell)],
        }));
        const expected = draws.map((d, i): DbfValue[] => [i, ...d.pairs.map((p) => p.expected)]);
        return { spec: { name: 'T', columns, rows, dataPageCount }, expected };
      });
  });

interface Generated {
  spec: AccessSpec;
  expected: DbfValue[][][];
}

const arbGenerated: fc.Arbitrary<Generated> = fc
  .record({
    engine: fc.constantFrom<AccessEngine>(...ACCESS_ENGINES),
    tables: fc.array(arbTable, { minLength: 1, maxLength: 4 }),
  })
  .map(({ engine, tables }): Generated => ({
    spec: {
      engine,
      tables: tables.map((t, i): AccessTableSpec => ({ ...t.spec, name: `T${i}` })),
    },
    expected: tables.map((t) => t.expected),
  }));

function written(spec: AccessSpec): Uint8Array {
  const out = writeAccess(spec);
  expect(out.problems).toEqual([]);
  return out.bytes;
}

type Mutation =
  | { kind: 'byte'; at: number; value: number }
  | { kind: 'u32'; at: number; value: number }
  | { kind: 'u16'; at: number; value: number };

const arbMutation: fc.Arbitrary<Mutation> = fc.record({
  kind: fc.constantFrom<'byte' | 'u16' | 'u32'>('byte', 'u16', 'u32'),
  at: fc.oneof(
    fc.integer({ min: 0, max: 0x7fffffff }),
    fc
      .tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 0x1ff }))
      .map(([page, inner]) => page * 2048 + inner),
  ),
  value: fc.oneof(
    fc.constantFrom(0, 1, 0xff, 0xffff, 0x7fffffff, 0xffffffff),
    fc.integer({ min: 0, max: 0xffffffff }),
  ),
});

function mutate(bytes: Uint8Array, mutations: Mutation[]): Uint8Array {
  const out = bytes.slice();
  if (out.length === 0) return out;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (const m of mutations) {
    const at = m.at % out.length;
    if (m.kind === 'byte') out[at] = m.value & 0xff;
    else if (m.kind === 'u16' && at + 2 <= out.length) view.setUint16(at, m.value & 0xffff, true);
    else if (m.kind === 'u32' && at + 4 <= out.length) view.setUint32(at, m.value >>> 0, true);
  }
  return out;
}

const arbValid: fc.Arbitrary<Uint8Array> = arbGenerated.map((g) => written(g.spec));

const arbTruncated: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbValid, fc.double({ min: 0, max: 1, noNaN: true }))
  .map(([bytes, f]) => bytes.slice(0, Math.floor(f * bytes.length)));

const arbHostile: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbValid, fc.array(arbMutation, { minLength: 1, maxLength: 8 }))
  .map(([bytes, ms]) => mutate(bytes, ms));

const arbHostileCut: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    arbValid,
    fc.array(arbMutation, { minLength: 1, maxLength: 4 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
  )
  .map(([bytes, ms, f]) => {
    const m = mutate(bytes, ms);
    return m.slice(0, Math.floor(f * m.length));
  });

/** A valid first page followed by random bytes. */
const arbValidHeaderRandomBody: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbGenerated, fc.uint8Array({ maxLength: 20_000 }))
  .map(([g, body]) => {
    const head = written(g.spec).slice(0, g.spec.engine === 'JET3' ? 2048 : 4096);
    const out = new Uint8Array(head.length + body.length);
    out.set(head, 0);
    out.set(body, head.length);
    return out;
  });

const arbRandom: fc.Arbitrary<Uint8Array> = fc.uint8Array({ maxLength: 3000 });

// ---- Checks ---------------------------------------------------------------------------------------

/** Parity against reports built independently from the same parse, and the accounting rules. */
function checkParity(bytes: Uint8Array): void {
  const copy = bytes.slice();
  const out = exhumeAccess(bytes);
  expect(bytes).toEqual(copy);

  const parsed = parseAccess(bytes);
  expect(out.ok).toBe(parsed.ok);
  const input = { dbfByteLength: bytes.length, dbfSha256: sha256Hex(bytes) };
  expect(out.fileReport.source.input).toEqual({
    byteLength: bytes.length,
    sha256: input.dbfSha256,
  });

  if (!out.ok || !parsed.ok) {
    // Failure: no database, no table reports, an UNREADABLE file report.
    expect(out.ok).toBe(false);
    expect(out.database).toBeNull();
    expect(out.tableReports).toEqual([]);
    expect(out.fileReport.outcome).toBe('UNREADABLE');
    expect(out.fileReport.tables).toEqual([]);
    if (!parsed.ok) {
      // The error and every warning are file-level.
      expect(out.fileReport.diagnostics.length).toBe(1 + parsed.warnings.length);
      expect(out.fileReport.diagnostics[0]?.code).toBe(parsed.error.code);
    }
  } else {
    const { database } = out;
    expect(database).toEqual(parsed.value);
    expect(out.fileReport.outcome).toBe('RECOVERED');

    // One report per table, in table order, never a table without one.
    expect(out.tableReports.length).toBe(database.tables.length);
    expect(out.fileReport.tables.map((t) => t.name)).toEqual(database.tables.map((t) => t.name));
    database.tables.forEach((table, i) => {
      const expected = buildReportFromGeneric(
        accessTableToGeneric(table),
        input,
        accessReportContext(table, database),
      );
      expect(out.tableReports[i]).toEqual(expected);
      expect(JSON.stringify(out.tableReports[i])).toBe(JSON.stringify(expected));
      expect(out.tableReports[i]?.rows.returned).toBe(table.rows.length);
      expect(out.tableReports[i]?.source.format).toBe('ACCESS');
      expect(out.fileReport.tables[i]).toEqual({
        index: i,
        name: table.name,
        tableDefPage: table.tableDefPage,
        rowCount: table.rows.length,
        diagnosticCount: table.diagnostics.length,
      });
    });

    // File report lists only file-level diagnostics; together with the per-table diagnostics it
    // accounts for every diagnostic of the parse.
    const tableTotal = out.tableReports.reduce((n, r) => n + r.diagnostics.length, 0);
    expect(out.fileReport.diagnostics.length + tableTotal).toBe(parsed.warnings.length);
    const fileSummary = out.fileReport.summary;
    expect(fileSummary.errorCount + fileSummary.warningCount).toBe(
      out.fileReport.diagnostics.length,
    );
    expect(fileSummary.tableCount).toBe(database.tables.length);
    expect(fileSummary.skippedObjectCount).toBe(database.skippedObjects.length);
  }

  // Same bytes twice, and the same content in a separate buffer, give equal output, stable as JSON.
  const again = exhumeAccess(bytes);
  expect(again).toEqual(out);
  expect(JSON.stringify(again.fileReport)).toBe(JSON.stringify(out.fileReport));
  expect(JSON.stringify(again.tableReports)).toBe(JSON.stringify(out.tableReports));
  expect(exhumeAccess(copy)).toEqual(out);
  expect(bytes).toEqual(copy);
}

function column(report: Report, j: number): Report['columns'][number] {
  const col = report.columns[j];
  return col ?? expect.unreachable('report has the written column');
}

/** Per-table figures against values derived from the writer's spec, not from the parse. */
function checkAgainstSpec({ spec, expected }: Generated): void {
  const bytes = written(spec);
  const out = exhumeAccess(bytes);
  if (!out.ok) return expect.unreachable('writer output is readable');

  expect(out.database.tables.map((t) => t.name)).toEqual(spec.tables.map((t) => t.name));
  expect(out.tableReports.length).toBe(spec.tables.length);
  expect(out.fileReport.tables.map((t) => t.name)).toEqual(spec.tables.map((t) => t.name));
  expect(out.fileReport.tables.map((t) => t.rowCount)).toEqual(
    spec.tables.map((t) => t.rows.length),
  );

  spec.tables.forEach((table, i) => {
    const report = out.tableReports[i] ?? expect.unreachable('one report per table');
    const rows = expected[i] ?? [];
    const flags = table.rows.map((r) => r.deleted);
    const deleted = flags.filter((f) => f).length;

    // Overflow targets are not rows: the count is the written rows, deleted rows included.
    expect(report.outcome).toBe('RECOVERED');
    expect(report.rows.returned).toBe(table.rows.length);
    expect(report.rows.deleted).toBe(deleted);
    expect(report.rows.live).toBe(table.rows.length - deleted);
    expect(report.rows.deletionFlagsChecksum).toBe(deletionFlagsChecksum(flags));
    expect(report.diagnostics).toEqual([]);
    expect(report.columns.length).toBe(table.columns.length);

    table.columns.forEach((spec, j) => {
      const col = column(report, j);
      const values = rows.map((r) => r[j] ?? null);
      const nulls = values.filter((v) => v === null).length;
      const empties = values.filter(
        (v) => v === '' || (v instanceof Uint8Array && v.length === 0),
      ).length;
      expect(col.name).toBe(spec.name);
      expect(col.sourceType).toBe(
        COLUMN_TYPE_BYTE[spec.type].toString(16).toUpperCase().padStart(2, '0'),
      );
      expect(col.valueCount).toBe(table.rows.length);
      // Null, empty and zero are three different things.
      expect(col.nullCount).toBe(nulls);
      expect(col.emptyCount).toBe(empties);
      expect(col.presentCount).toBe(table.rows.length - nulls);
      expect(col.checksum.value).toBe(columnChecksum(col.normalizedType, values));
    });
  });
}

// ---- Properties -----------------------------------------------------------------------------------

describe('exhumeAccess: Property 7', () => {
  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('gives one report per table, in order, with counts and checksums from the writer spec', () => {
    const engines = new Set<AccessEngine>();
    let tables = 0;
    let deletedRows = 0;
    let overflowRows = 0;
    fc.assert(
      fc.property(arbGenerated, (generated) => {
        engines.add(generated.spec.engine);
        for (const t of generated.spec.tables) {
          tables += 1;
          for (const r of t.rows) {
            if (r.deleted) deletedRows += 1;
            if (r.overflow === true) overflowRows += 1;
          }
        }
        checkAgainstSpec(generated);
        checkParity(written(generated.spec));
      }),
      RUNS,
    );
    expect([...engines].sort()).toEqual([...ACCESS_ENGINES].sort());
    expect(tables).toBeGreaterThan(RUNS.numRuns);
    expect(deletedRows).toBeGreaterThan(0);
    expect(overflowRows).toBeGreaterThan(0);
  });

  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('holds for a valid file cut at any point', () => {
    fc.assert(fc.property(arbTruncated, checkParity), RUNS);
  });

  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('holds for a valid file with hostile length, count and offset writes', () => {
    fc.assert(fc.property(arbHostile, checkParity), RUNS);
  });

  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('holds for hostile writes followed by a cut', () => {
    fc.assert(fc.property(arbHostileCut, checkParity), RUNS);
  });

  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('holds for a valid first page followed by random bytes', () => {
    fc.assert(fc.property(arbValidHeaderRandomBody, checkParity), RUNS);
  });

  // Feature: access-parser, Property 7: Multi-table report parity
  // **Validates: Requirements 16.5, 16.1, 16.4**
  it('holds for arbitrary bytes, which carry no table reports on failure', () => {
    fc.assert(fc.property(arbRandom, checkParity), RUNS);
  });
});
