import { describe, expect, it } from 'vitest';
import type { DatabaseHeader } from '../../src/access/header.js';
import { parseDatabaseDefinitionPage } from '../../src/access/header.js';
import type { TdefParse } from '../../src/access/tdef.js';
import { COLUMN_FLAG_FIXED, parseTableDefinition } from '../../src/access/tdef.js';
import { makeSource } from '../../src/bytes/source.js';
import type { Diagnostic } from '../../src/result.js';
import type { AccessColumnSpec, AccessEngine, AccessRowSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Unit tests for parseTableDefinition (task 12.2, R5.1, R5.2, R5.6). Files come from the test-only
// writer, then are damaged by editing bytes. Diagnostics are asserted by code, never by message.

const PAGE_SIZE = 4096;
/** MSysObjects sits on page 2, the first user table's TDEF on page 3, a second page on page 4. */
const CATALOG_PAGE = 2;
const TABLE_PAGE = 3;
const TABLE_PAGE_OFFSET = TABLE_PAGE * PAGE_SIZE;
const HEADER_SIZE = 63;
const REAL_INDEX_ENTRY = 12;
const COLUMN_BLOCK = 25;
const ROW_COUNT_OFFSET = 16;
const TABLE_TYPE_OFFSET = 40;
const NUM_COLS_OFFSET = 45;
const COLUMN_FLAGS_OFFSET = 15;

const TYPE_LONGINT = 0x04;
const TYPE_TEXT = 0x0a;
const TYPE_NUMERIC = 0x10;

interface Fixture {
  bytes: Uint8Array;
  header: DatabaseHeader;
}

function rows(count: number): AccessRowSpec[] {
  return Array.from({ length: count }, (_, i) => ({
    deleted: false,
    cells: [{ kind: 'value' as const, value: i }],
  }));
}

function build(
  columns: AccessColumnSpec[],
  options: {
    engine?: AccessEngine;
    rowCount?: number;
    realIndexCount?: number;
    tdefContinuationPages?: number;
  } = {},
): Fixture {
  const engine = options.engine ?? 'JET4';
  const written = writeAccess({
    engine,
    tables: [
      {
        name: 'T',
        columns,
        rows: rows(options.rowCount ?? 0),
        ...(options.realIndexCount === undefined ? {} : { realIndexCount: options.realIndexCount }),
        ...(options.tdefContinuationPages === undefined
          ? {}
          : { tdefContinuationPages: options.tdefContinuationPages }),
      },
    ],
  });
  expect(written.problems).toEqual([]);
  return { bytes: written.bytes, header: headerOf(written.bytes) };
}

function headerOf(bytes: Uint8Array): DatabaseHeader {
  const parsed = parseDatabaseDefinitionPage(makeSource(bytes));
  if (!parsed.ok) return expect.unreachable('writer output has a readable header');
  return parsed.value;
}

function parse(fixture: Fixture, bytes: Uint8Array = fixture.bytes, page = TABLE_PAGE) {
  return parseTableDefinition(makeSource(bytes), fixture.header, page);
}

function parsed(result: ReturnType<typeof parseTableDefinition>): {
  value: TdefParse;
  warnings: Diagnostic[];
} {
  if (!result.ok) return expect.unreachable(`expected ok, got ${result.error.code}`);
  return { value: result.value, warnings: result.warnings };
}

function codes(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map((d) => d.code as string);
}

function edit(bytes: Uint8Array, change: (view: DataView, copy: Uint8Array) => void): Uint8Array {
  const copy = bytes.slice();
  change(new DataView(copy.buffer), copy);
  return copy;
}

function longints(count: number, prefix: string): AccessColumnSpec[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `${prefix}${String(i).padStart(3, '0')}`,
    type: 'LONGINT' as const,
  }));
}

// ---- Single page ---------------------------------------------------------------------------------

describe('parseTableDefinition, single page', () => {
  const columns: AccessColumnSpec[] = [
    { name: 'Id', type: 'LONGINT' },
    { name: 'Name', type: 'TEXT', length: 100 },
    { name: 'Amount', type: 'NUMERIC', precision: 12, scale: 3, storage: 'fixed' },
  ];

  it.each<AccessEngine>(['JET4', 'ACE_2007', 'ACE_2010'])(
    'reads the header fields (%s)',
    (engine) => {
      const fixture = build(columns, { engine, rowCount: 5 });
      const { value, warnings } = parsed(parse(fixture));
      expect(warnings).toEqual([]);
      expect(value.tdef.tableType).toBe(0x4e);
      expect(value.tdef.numCols).toBe(3);
      expect(value.tdef.numVarCols).toBe(1);
      expect(value.tdef.declaredRowCount).toBe(5);
      expect(value.tdef.numRealIndexes).toBe(0);
      expect(value.tdef.numLogicalIndexes).toBe(0);
    },
  );

  it('reads column blocks and names in TDEF order', () => {
    const fixture = build(columns, { rowCount: 1 });
    const { value } = parsed(parse(fixture));
    expect(value.columnNames).toEqual(['Id', 'Name', 'Amount']);
    expect(value.rawColumns.map((c) => c.sourceType)).toEqual([
      TYPE_LONGINT,
      TYPE_TEXT,
      TYPE_NUMERIC,
    ]);
    expect(value.rawColumns.map((c) => c.columnNumber)).toEqual([0, 1, 2]);
    expect(value.rawColumns.map((c) => c.flags & COLUMN_FLAG_FIXED)).toEqual([1, 0, 1]);
    expect(value.rawColumns[1]?.variableTableIndex).toBe(0);
    expect(value.rawColumns[1]?.fixedLength).toBe(100);
    expect(value.rawColumns[0]?.fixedLength).toBe(4);
    expect(value.rawColumns[2]?.fixedDataOffset).toBe(4);
    expect(value.rawColumns[2]?.precision).toBe(12);
    expect(value.rawColumns[2]?.scale).toBe(3);
    expect(value.rawColumns[0]?.precision).toBe(0);
  });

  it('reads the system table type of the catalog table', () => {
    const fixture = build(columns);
    const { value, warnings } = parsed(parse(fixture, fixture.bytes, CATALOG_PAGE));
    expect(value.tdef.tableType).toBe(0x53);
    expect(warnings).toEqual([]);
  });
});

// ---- Row count offset ----------------------------------------------------------------------------

describe('declaredRowCountOffset', () => {
  it('points at the row-count field on a single page', () => {
    const fixture = build([{ name: 'Id', type: 'LONGINT' }], { rowCount: 7 });
    const { value } = parsed(parse(fixture));
    expect(value.tdef.declaredRowCountOffset).toBe(TABLE_PAGE_OFFSET + ROW_COUNT_OFFSET);
    const view = new DataView(fixture.bytes.buffer);
    expect(view.getUint32(value.tdef.declaredRowCountOffset, true)).toBe(7);
  });

  it('points at the row-count field when the TDEF spans two pages', () => {
    const fixture = build(longints(150, 'Column_'), { rowCount: 9 });
    const { value } = parsed(parse(fixture));
    expect(value.tdef.declaredRowCountOffset).toBe(TABLE_PAGE_OFFSET + ROW_COUNT_OFFSET);
    const view = new DataView(fixture.bytes.buffer);
    expect(view.getUint32(value.tdef.declaredRowCountOffset, true)).toBe(
      value.tdef.declaredRowCount,
    );
    expect(value.tdef.declaredRowCount).toBe(9);
  });
});

// ---- Two pages -----------------------------------------------------------------------------------

describe('parseTableDefinition, two pages via next_pg', () => {
  const columns = longints(150, 'Column_');
  const namesStart = HEADER_SIZE + COLUMN_BLOCK * columns.length;
  const nameBytes = 2 + 'Column_000'.length * 2;

  it('fills the first page and continues from offset 8 of the second', () => {
    const fixture = build(columns);
    const view = new DataView(fixture.bytes.buffer);
    expect(view.getUint32(TABLE_PAGE_OFFSET + 4, true)).toBe(TABLE_PAGE + 1);
    expect(fixture.bytes[(TABLE_PAGE + 1) * PAGE_SIZE]).toBe(0x02);
    expect(view.getUint32((TABLE_PAGE + 1) * PAGE_SIZE + 4, true)).toBe(0);
    // The last byte of the first page is TDEF content, not padding.
    expect(namesStart + 150 * nameBytes).toBeGreaterThan(PAGE_SIZE);
  });

  it('reads every name exactly, including the ones that straddle the page seam', () => {
    const fixture = build(columns);
    const straddling = columns.filter((_, i) => {
      const start = namesStart + i * nameBytes;
      return start < PAGE_SIZE && start + nameBytes > PAGE_SIZE;
    });
    expect(straddling.length).toBeGreaterThan(0);
    const { value, warnings } = parsed(parse(fixture));
    expect(warnings).toEqual([]);
    expect(value.tdef.numCols).toBe(150);
    expect(value.rawColumns).toHaveLength(150);
    expect(value.columnNames).toEqual(columns.map((c) => c.name));
  });

  it('follows a requested continuation page that holds no content', () => {
    const fixture = build([{ name: 'Id', type: 'LONGINT' }], { tdefContinuationPages: 2 });
    const { value, warnings } = parsed(parse(fixture));
    expect(warnings).toEqual([]);
    expect(value.columnNames).toEqual(['Id']);
  });
});

// ---- Real indexes --------------------------------------------------------------------------------

describe('parseTableDefinition, real index entries', () => {
  const columns: AccessColumnSpec[] = [
    { name: 'Id', type: 'LONGINT' },
    { name: 'Label', type: 'TEXT', length: 50 },
  ];

  it.each([1, 3, 7])('skips %i 12-byte entries before the column blocks', (n) => {
    const fixture = build(columns, { realIndexCount: n, rowCount: 2 });
    const bytes = fixture.bytes;
    // The first real-index entry is not a column block: the writer puts the row count in it.
    expect(new DataView(bytes.buffer).getUint32(TABLE_PAGE_OFFSET + HEADER_SIZE + 4, true)).toBe(2);
    expect(HEADER_SIZE + n * REAL_INDEX_ENTRY).toBeLessThan(PAGE_SIZE);
    const { value, warnings } = parsed(parse(fixture));
    expect(warnings).toEqual([]);
    expect(value.tdef.numRealIndexes).toBe(n);
    expect(value.rawColumns.map((c) => c.sourceType)).toEqual([TYPE_LONGINT, TYPE_TEXT]);
    expect(value.rawColumns.map((c) => c.fixedLength)).toEqual([4, 50]);
    expect(value.columnNames).toEqual(['Id', 'Label']);
  });

  it('skips index entries when the TDEF also spans two pages', () => {
    const many = longints(150, 'Column_');
    const fixture = build(many, { realIndexCount: 4 });
    const { value, warnings } = parsed(parse(fixture));
    expect(warnings).toEqual([]);
    expect(value.columnNames).toEqual(many.map((c) => c.name));
  });
});

// ---- Fixed versus variable -----------------------------------------------------------------------

describe('fixed versus variable storage comes from the flag bit only', () => {
  it('reports a NUMERIC column flagged variable and one flagged fixed', () => {
    const fixture = build([
      { name: 'A', type: 'NUMERIC', precision: 10, scale: 2, storage: 'fixed' },
      { name: 'B', type: 'NUMERIC', precision: 10, scale: 2, storage: 'fixed' },
    ]);
    const bytes = edit(fixture.bytes, (view, copy) => {
      const at = TABLE_PAGE_OFFSET + HEADER_SIZE + COLUMN_FLAGS_OFFSET;
      copy[at] = (copy[at] ?? 0) & ~COLUMN_FLAG_FIXED;
      expect(view.getUint8(at + COLUMN_BLOCK) & COLUMN_FLAG_FIXED).toBe(COLUMN_FLAG_FIXED);
    });
    const { value } = parsed(parse(fixture, bytes));
    expect(value.rawColumns.map((c) => c.sourceType)).toEqual([TYPE_NUMERIC, TYPE_NUMERIC]);
    expect(value.rawColumns.map((c) => c.flags & COLUMN_FLAG_FIXED)).toEqual([0, 1]);
  });

  it('reports a TEXT column flagged fixed', () => {
    const fixture = build([{ name: 'T', type: 'TEXT', length: 20 }]);
    const bytes = edit(fixture.bytes, (_view, copy) => {
      const at = TABLE_PAGE_OFFSET + HEADER_SIZE + COLUMN_FLAGS_OFFSET;
      copy[at] = (copy[at] ?? 0) | COLUMN_FLAG_FIXED;
    });
    const { value } = parsed(parse(fixture, bytes));
    expect((value.rawColumns[0]?.flags ?? 0) & COLUMN_FLAG_FIXED).toBe(COLUMN_FLAG_FIXED);
  });
});

// ---- MDB_TDEF_UNREADABLE -------------------------------------------------------------------------

describe('MDB_TDEF_UNREADABLE', () => {
  const fixture = build([{ name: 'Id', type: 'LONGINT' }]);

  it.each([9999, -1, Number.NaN])('first page %s is outside the file', (page) => {
    const result = parse(fixture, fixture.bytes, page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MDB_TDEF_UNREADABLE');
      expect(result.error.offset).toBeGreaterThanOrEqual(0);
      expect(result.error.offset).toBeLessThanOrEqual(fixture.bytes.length);
    }
  });

  it('first page is not a TDEF page', () => {
    const result = parse(fixture, fixture.bytes, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MDB_TDEF_UNREADABLE');
      expect(result.error.offset).toBe(PAGE_SIZE);
    }
  });

  it('first page is too short to hold the header fields', () => {
    const cut = fixture.bytes.slice(0, TABLE_PAGE_OFFSET + 40);
    const result = parse(fixture, cut);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MDB_TDEF_UNREADABLE');
      expect(result.error.offset).toBe(TABLE_PAGE_OFFSET + 40);
    }
  });
});

// ---- MDB_TDEF_CHAIN_BROKEN -----------------------------------------------------------------------

describe('MDB_TDEF_CHAIN_BROKEN', () => {
  const fixture = build(longints(150, 'Column_'));
  const second = TABLE_PAGE + 1;

  it('a continuation pointer that returns to the first page', () => {
    const bytes = edit(fixture.bytes, (view) =>
      view.setUint32(second * PAGE_SIZE + 4, TABLE_PAGE, true),
    );
    const { value, warnings } = parsed(parse(fixture, bytes));
    expect(codes(warnings)).toContain('MDB_TDEF_CHAIN_BROKEN');
    expect(value.rawColumns).toHaveLength(150);
    const broken = warnings.find((w) => w.code === 'MDB_TDEF_CHAIN_BROKEN');
    expect(broken?.offset).toBe(TABLE_PAGE_OFFSET);
  });

  it('a page that points at itself', () => {
    const bytes = edit(fixture.bytes, (view) =>
      view.setUint32(second * PAGE_SIZE + 4, second, true),
    );
    const { warnings } = parsed(parse(fixture, bytes));
    expect(codes(warnings)).toContain('MDB_TDEF_CHAIN_BROKEN');
  });

  it('a continuation page that is not a TDEF page', () => {
    const bytes = edit(fixture.bytes, (view) => view.setUint32(TABLE_PAGE_OFFSET + 4, 1, true));
    const { value, warnings } = parsed(parse(fixture, bytes));
    const broken = warnings.find((w) => w.code === 'MDB_TDEF_CHAIN_BROKEN');
    expect(broken?.offset).toBe(PAGE_SIZE);
    // Columns still readable from the first page are kept, the names that were cut are reported.
    expect(value.rawColumns).toHaveLength(150);
    expect(codes(warnings)).toContain('MDB_TDEF_TRUNCATED');
  });
});

// ---- MDB_TDEF_TRUNCATED --------------------------------------------------------------------------

describe('MDB_TDEF_TRUNCATED', () => {
  it('a continuation page beyond the end of the file', () => {
    const fixture = build(longints(150, 'Column_'));
    const bytes = edit(fixture.bytes, (view) => view.setUint32(TABLE_PAGE_OFFSET + 4, 99999, true));
    const { value, warnings } = parsed(parse(fixture, bytes));
    const missing = warnings.find((w) => w.code === 'MDB_TDEF_TRUNCATED');
    // The page offset lies past the input, so the diagnostic offset is clamped to the input length.
    expect(missing?.offset).toBe(bytes.length);
    expect(value.rawColumns).toHaveLength(150);
    expect(value.columnNames.length).toBeLessThan(150);
  });

  it('a file cut inside a column block keeps the complete blocks and no names', () => {
    const fixture = build(
      [
        { name: 'A', type: 'LONGINT' },
        { name: 'B', type: 'LONGINT' },
        { name: 'C', type: 'LONGINT' },
      ],
      { rowCount: 1 },
    );
    const cutAt = HEADER_SIZE + 2 * COLUMN_BLOCK + 10;
    const cut = fixture.bytes.slice(0, TABLE_PAGE_OFFSET + cutAt);
    const { value, warnings } = parsed(parse(fixture, cut));
    expect(value.tdef.numCols).toBe(3);
    expect(value.rawColumns).toHaveLength(2);
    expect(value.columnNames).toEqual([]);
    expect(codes(warnings)).toEqual(['MDB_TDEF_TRUNCATED']);
    expect(warnings[0]?.offset).toBe(TABLE_PAGE_OFFSET + HEADER_SIZE + 2 * COLUMN_BLOCK);
  });

  it('a declared column count larger than the bytes of the page', () => {
    const fixture = build([{ name: 'Id', type: 'LONGINT' }]);
    const bytes = edit(fixture.bytes, (view) =>
      view.setUint16(TABLE_PAGE_OFFSET + NUM_COLS_OFFSET, 60000, true),
    );
    const { value, warnings } = parsed(parse(fixture, bytes));
    expect(value.tdef.numCols).toBe(60000);
    expect(value.rawColumns.length).toBeLessThan(60000);
    expect(value.columnNames).toEqual([]);
    expect(codes(warnings)).toEqual(['MDB_TDEF_TRUNCATED']);
  });

  it('a second page cut inside the names keeps the complete names only', () => {
    const columns = longints(150, 'Column_');
    const fixture = build(columns);
    const bodyKept = 50;
    const cut = fixture.bytes.slice(0, (TABLE_PAGE + 1) * PAGE_SIZE + 8 + bodyKept);
    const { value, warnings } = parsed(parse(fixture, cut));
    const namesStart = HEADER_SIZE + COLUMN_BLOCK * 150;
    const nameBytes = 2 + 'Column_000'.length * 2;
    const complete = Math.floor((PAGE_SIZE + bodyKept - namesStart) / nameBytes);
    expect(complete).toBeGreaterThan(0);
    expect(value.columnNames).toEqual(columns.slice(0, complete).map((c) => c.name));
    expect(codes(warnings)).toEqual(['MDB_TDEF_TRUNCATED']);
    expect(warnings[0]?.offset).toBe(
      (TABLE_PAGE + 1) * PAGE_SIZE + 8 + (namesStart + complete * nameBytes - PAGE_SIZE),
    );
  });
});

// ---- MDB_TDEF_TABLE_TYPE_UNKNOWN -----------------------------------------------------------------

describe('MDB_TDEF_TABLE_TYPE_UNKNOWN', () => {
  it('warns with the offset of the type byte and still returns the columns', () => {
    const fixture = build([{ name: 'Id', type: 'LONGINT' }]);
    const bytes = edit(fixture.bytes, (_view, copy) => {
      copy[TABLE_PAGE_OFFSET + TABLE_TYPE_OFFSET] = 0x41;
    });
    const { value, warnings } = parsed(parse(fixture, bytes));
    expect(codes(warnings)).toEqual(['MDB_TDEF_TABLE_TYPE_UNKNOWN']);
    expect(warnings[0]?.offset).toBe(TABLE_PAGE_OFFSET + TABLE_TYPE_OFFSET);
    expect(value.tdef.tableType).toBe(0x41);
    expect(value.columnNames).toEqual(['Id']);
  });
});
