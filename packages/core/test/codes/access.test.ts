import { describe, expect, it } from 'vitest';
import { parseAccess } from '../../src/access-parse.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessRowSpec,
  AccessSpec,
} from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';
import { covers } from './covers.js';

// Access codes (MDB_*): one triggering test per code, through parseAccess on writer-built files
// that are then damaged. MDB_INTERNAL_ERROR is in access-internal-error.test.ts, which needs a
// module mock that would affect every test in this file.

const PAGE = 4096;
/** The writer puts MSysObjects on page 2 and the first user table's definition on page 3. */
const TABLE_PAGE = 3;
const TABLE_AT = TABLE_PAGE * PAGE;
const TABLE_TYPE_OFFSET = 40;
const NUM_COLS_OFFSET = 45;
const JET4_OWNED_MAP_OFFSET = 55;

/** `allowed` lists writer problems the test causes on purpose (an undecodable cell, say). */
function build(spec: AccessSpec, allowed: readonly string[] = []): Uint8Array {
  const written = writeAccess(spec);
  expect(written.problems).toEqual(allowed);
  return written.bytes;
}

function damaged(bytes: Uint8Array, edit: (view: DataView, copy: Uint8Array) => void): Uint8Array {
  const copy = bytes.slice();
  edit(new DataView(copy.buffer, copy.byteOffset, copy.byteLength), copy);
  return copy;
}

const value = (v: string | number | boolean): AccessCellSpec => ({ kind: 'value', value: v });
const raw = (...bytes: number[]): AccessCellSpec => ({
  kind: 'raw',
  bytes: Uint8Array.from(bytes),
});
const row = (...cells: AccessCellSpec[]): AccessRowSpec => ({ deleted: false, cells });

function oneTable(
  columns: AccessColumnSpec[],
  rows: AccessRowSpec[],
  extra: Partial<AccessSpec> = {},
): AccessSpec {
  return { engine: 'JET4', tables: [{ name: 'T', columns, rows }], ...extra };
}

const LONGINT: AccessColumnSpec[] = [{ name: 'id', type: 'LONGINT' }];
const clean = (): Uint8Array => build(oneTable(LONGINT, [row(value(1)), row(value(2))]));

/** Data pages of the first user table, found by page type and owner. */
function dataPages(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pages: number[] = [];
  for (let p = 1; (p + 1) * PAGE <= bytes.length; p++) {
    if (bytes[p * PAGE] === 0x01 && view.getUint32(p * PAGE + 4, true) === TABLE_PAGE) {
      pages.push(p);
    }
  }
  return pages;
}

describe('triggers: Access file header', () => {
  it('MDB_HEADER_TRUNCATED: no bytes', () => {
    covers('MDB_HEADER_TRUNCATED', parseAccess(new Uint8Array(0)));
  });
  it('MDB_ENGINE_UNRECOGNIZED: engine name overwritten', () => {
    const bytes = damaged(clean(), (_v, copy) => copy.fill(0x58, 4, 19));
    covers('MDB_ENGINE_UNRECOGNIZED', parseAccess(bytes));
  });
  it('MDB_VERSION_UNKNOWN: format byte outside the known set', () => {
    const bytes = build(oneTable(LONGINT, [row(value(1))], { formatByte: 0x7f }));
    covers('MDB_VERSION_UNKNOWN', parseAccess(bytes));
  });
  it('MDB_DATABASE_ENCRYPTED: non-zero database key', () => {
    const bytes = build(oneTable(LONGINT, [row(value(1))], { databaseKey: 0x12345678 }));
    covers('MDB_DATABASE_ENCRYPTED', parseAccess(bytes));
  });
});

describe('triggers: Access catalog', () => {
  it('MDB_SYSTEM_CATALOG_UNREADABLE: page 2 zeroed', () => {
    const bytes = damaged(clean(), (_v, copy) => copy.fill(0, 2 * PAGE, 3 * PAGE));
    covers('MDB_SYSTEM_CATALOG_UNREADABLE', parseAccess(bytes));
  });
  it('MDB_CATALOG_TABLES_CONTAINER_MISSING: no Tables container row', () => {
    const bytes = build(oneTable(LONGINT, [row(value(1))], { omitTablesContainer: true }));
    covers('MDB_CATALOG_TABLES_CONTAINER_MISSING', parseAccess(bytes));
  });
  it('MDB_TABLE_HIDDEN: catalog flag 0x08', () => {
    const bytes = build(
      oneTable(LONGINT, [row(value(1))], {
        catalog: [{ tableIndex: 0, name: 'T', type: 1, flags: 0x08 }],
      }),
    );
    covers('MDB_TABLE_HIDDEN', parseAccess(bytes));
  });
  it('MDB_CATALOG_ROW_UNREADABLE: catalog row with a null Type', () => {
    const bytes = build(
      oneTable(LONGINT, [row(value(1))], {
        catalog: [
          { tableIndex: 0, name: 'T', type: 1, flags: 0 },
          { id: 90, name: 'Odd', type: null, flags: 0 },
        ],
      }),
    );
    covers('MDB_CATALOG_ROW_UNREADABLE', parseAccess(bytes));
  });
});

describe('triggers: Access table definition and usage map', () => {
  it('MDB_TDEF_UNREADABLE: first 64 bytes of the definition page zeroed', () => {
    const bytes = damaged(clean(), (_v, copy) => copy.fill(0, TABLE_AT, TABLE_AT + 64));
    covers('MDB_TDEF_UNREADABLE', parseAccess(bytes));
  });
  it('MDB_TDEF_CHAIN_BROKEN: continuation pointer names a page that is not a definition', () => {
    const columns: AccessColumnSpec[] = Array.from({ length: 150 }, (_, i) => ({
      name: `Column_${String(i).padStart(3, '0')}`,
      type: 'LONGINT',
    }));
    const bytes = damaged(build(oneTable(columns, [])), (v) => {
      v.setUint32(TABLE_AT + 4, 1, true);
    });
    covers('MDB_TDEF_CHAIN_BROKEN', parseAccess(bytes));
  });
  it('MDB_TDEF_TRUNCATED: declared column count exceeds the page', () => {
    const bytes = damaged(clean(), (v) => v.setUint16(TABLE_AT + NUM_COLS_OFFSET, 60000, true));
    covers('MDB_TDEF_TRUNCATED', parseAccess(bytes));
  });
  it('MDB_TDEF_TABLE_TYPE_UNKNOWN: table type byte 0x41', () => {
    const bytes = damaged(clean(), (_v, copy) => {
      copy[TABLE_AT + TABLE_TYPE_OFFSET] = 0x41;
    });
    covers('MDB_TDEF_TABLE_TYPE_UNKNOWN', parseAccess(bytes));
  });
  it('MDB_USAGE_MAP_UNREADABLE: owned-pages pointer zeroed', () => {
    const bytes = damaged(clean(), (v) => v.setUint32(TABLE_AT + JET4_OWNED_MAP_OFFSET, 0, true));
    covers('MDB_USAGE_MAP_UNREADABLE', parseAccess(bytes));
  });
  it('MDB_RECORD_COUNT_MISMATCH: declared row count differs from the rows present', () => {
    const bytes = damaged(clean(), (v) => v.setUint32(TABLE_AT + 16, 9, true));
    covers('MDB_RECORD_COUNT_MISMATCH', parseAccess(bytes));
  });
  it('MDB_COLUMN_TYPE_UNSUPPORTED: column type byte 0x13 (BIGINT)', () => {
    const bytes = damaged(clean(), (_v, copy) => {
      copy[TABLE_AT + 63] = 0x13;
    });
    covers('MDB_COLUMN_TYPE_UNSUPPORTED', parseAccess(bytes));
  });
  it('MDB_COLUMN_TYPE_UNKNOWN: column type byte 0x46', () => {
    const bytes = damaged(clean(), (_v, copy) => {
      copy[TABLE_AT + 63] = 0x46;
    });
    covers('MDB_COLUMN_TYPE_UNKNOWN', parseAccess(bytes));
  });
});

describe('triggers: Access rows', () => {
  it('MDB_ROW_BOUNDS_INVALID: row slot offset beyond the end of its page', () => {
    const built = clean();
    const first = dataPages(built)[0] ?? 0;
    const bytes = damaged(built, (v) => v.setUint16(first * PAGE + 14, 0x1fff, true));
    covers('MDB_ROW_BOUNDS_INVALID', parseAccess(bytes));
  });
  it('MDB_OVERFLOW_ROW_UNREADABLE: overflow pointer names a page outside the file', () => {
    const built = build(oneTable(LONGINT, [{ deleted: false, overflow: true, cells: [value(7)] }]));
    const first = dataPages(built)[0] ?? 0;
    const bytes = damaged(built, (v) => {
      const start = v.getUint16(first * PAGE + 14, true) & 0x1fff;
      v.setUint32(first * PAGE + start, 0xffffff00, true);
    });
    covers('MDB_OVERFLOW_ROW_UNREADABLE', parseAccess(bytes));
  });
  it('MDB_DELETED_SLOT_EMPTY: deleted overflow slot with no bytes', () => {
    const bytes = build(
      oneTable(LONGINT, [row(value(1)), { deleted: true, emptyDeletedOverflow: true, cells: [] }]),
    );
    covers('MDB_DELETED_SLOT_EMPTY', parseAccess(bytes));
  });
  it('MDB_CATALOG_DELETED_SLOT_EMPTY: empty deleted slot in the system catalog', () => {
    const bytes = build(oneTable(LONGINT, [row(value(1))], { catalogEmptyDeleted: 1 }));
    covers('MDB_CATALOG_DELETED_SLOT_EMPTY', parseAccess(bytes));
  });
});

describe('triggers: Access values', () => {
  it('MDB_DATETIME_INVALID: DATETIME stored as NaN', () => {
    const nan = raw(0, 0, 0, 0, 0, 0, 0xf8, 0x7f);
    const bytes = build(oneTable([{ name: 'at', type: 'DATETIME' }], [row(nan)]));
    covers('MDB_DATETIME_INVALID', parseAccess(bytes));
  });
  it('MDB_NUMERIC_INVALID: NUMERIC column with a scale above 28', () => {
    const cell = raw(0, ...new Array<number>(16).fill(1));
    const bytes = build(
      oneTable(
        [{ name: 'n', type: 'NUMERIC', scale: 29, precision: 29, storage: 'fixed' }],
        [row(cell)],
      ),
    );
    covers('MDB_NUMERIC_INVALID', parseAccess(bytes));
  });
  it('MDB_LONG_VALUE_TRUNCATED: declared length longer than the stored value', () => {
    const long: AccessCellSpec = {
      kind: 'long',
      value: { form: 'single', bytes: Uint8Array.of(0x41, 0, 0x42, 0), declaredLength: 100 },
    };
    const bytes = build(oneTable([{ name: 'm', type: 'MEMO' }], [row(long)]));
    covers('MDB_LONG_VALUE_TRUNCATED', parseAccess(bytes));
  });
  it('MDB_CODEPAGE_UNSUPPORTED: database codepage 932', () => {
    const bytes = build({ ...oneTable(LONGINT, [row(value(1))]), engine: 'JET3', codepage: 932 }, [
      'Codepage 932 has no writer encoder, text is encoded as CP1252.',
    ]);
    covers('MDB_CODEPAGE_UNSUPPORTED', parseAccess(bytes));
  });
  it('MDB_CODEPAGE_UNMAPPABLE_BYTE: Jet3 text byte 0x81 under codepage 1252', () => {
    const bytes = build({
      ...oneTable([{ name: 't', type: 'TEXT', length: 20 }], [row(raw(0x81))]),
      engine: 'JET3',
    });
    covers('MDB_CODEPAGE_UNMAPPABLE_BYTE', parseAccess(bytes));
  });
  it('MDB_TEXT_UNPAIRED_SURROGATE: Jet4 text holding a lone high surrogate', () => {
    const bytes = build(
      oneTable([{ name: 't', type: 'TEXT', length: 20 }], [row(raw(0x00, 0xd8, 0x41, 0x00))]),
    );
    covers('MDB_TEXT_UNPAIRED_SURROGATE', parseAccess(bytes));
  });
  it('MDB_TEXT_TRAILING_BYTE: Jet4 uncompressed text with an odd byte count', () => {
    const bytes = build(
      oneTable([{ name: 't', type: 'TEXT', length: 20 }], [row(raw(0x41, 0x00, 0x42))]),
    );
    covers('MDB_TEXT_TRAILING_BYTE', parseAccess(bytes));
  });
});
