import { makeDiag } from '../bytes/diag.js';
import { readU32LE } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import { makeSource } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic, ParseResult } from '../result.js';
import type { ColumnPlan } from './columns/index.js';
import { planColumn } from './columns/index.js';
import type { DatabaseHeader } from './header.js';
import { pageAt } from './page.js';
import type { DeclaredRowCount } from './rows.js';
import { decodeTable } from './rows.js';
import { parseTableDefinition, tdefLayoutFor } from './tdef.js';
import type { SkippedObject } from './types.js';
import { iterateTablePages } from './usagemap.js';

// System catalog (R4): MSysObjects, whose table definition is always on page 2 (R4.1), and the
// classification of its rows into user tables and skipped objects (R4.3, R4.5).
//
// Type and Flags semantics, restated from Jackcess DatabaseImpl (reference only):
//   Type 1 table, 4 linked ODBC table, 5 query, 6 linked table, 8 relationship, 3 container.
//   Flags 0x80000000 (SYSTEM_OBJECT_FLAG) and 0x02 (ALT_SYSTEM_OBJECT_FLAG) mark a system object.
//   Flags 0x08 (HIDDEN_OBJECT_FLAG) marks a hidden object.
// Jackcess lists a table only when its ParentId equals the id of the catalog row named "Tables"
// whose ParentId is 0x0F000000, and treats an object as a system table by Flags alone, never by
// a name prefix. This module does the same, so `USysRibbons` is a user table when its flags say so.
//
// Nothing here throws.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_SYSTEM_CATALOG_UNREADABLE
 *   MDB_CATALOG_ROW_UNREADABLE
 *   MDB_CATALOG_TABLES_CONTAINER_MISSING
 *   MDB_TABLE_HIDDEN
 * Registered in codes.ts by task 22.1.
 */
type CatalogCode =
  | 'MDB_SYSTEM_CATALOG_UNREADABLE'
  | 'MDB_CATALOG_ROW_UNREADABLE'
  | 'MDB_CATALOG_TABLES_CONTAINER_MISSING'
  | 'MDB_TABLE_HIDDEN';

// Same temporary bridge as header.ts. Remove the cast once task 22.1 registers the codes above.
function code(c: CatalogCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Fixed page number of the MSysObjects table definition (R4.1). */
export const SYSTEM_CATALOG_PAGE = 2;

/** Jackcess `SYSTEM_OBJECT_FLAG`. */
export const SYSTEM_OBJECT_FLAG = 0x80000000;
/** Jackcess `ALT_SYSTEM_OBJECT_FLAG`. */
export const ALT_SYSTEM_OBJECT_FLAG = 0x02;
/** Jackcess `HIDDEN_OBJECT_FLAG`. */
export const HIDDEN_OBJECT_FLAG = 0x08;

const TYPE_TABLE = 1;
const TYPE_LINKED_ODBC_TABLE = 4;
const TYPE_QUERY = 5;
const TYPE_LINKED_TABLE = 6;

/** Jackcess `DB_PARENT_ID`: the ParentId of the top-level containers such as "Tables". */
const DB_PARENT_ID = 0x0f000000;
const TABLES_CONTAINER_NAME = 'tables';

export interface CatalogEntry {
  /** MSysObjects.Id: a table's TDEF page number. */
  id: number;
  name: string;
  /** MSysObjects.Type. */
  type: number;
  /** MSysObjects.Flags, as the signed 32-bit value stored. */
  flags: number;
  /** MSysObjects.ParentId. */
  parentId: number;
  /**
   * False for an object whose ParentId is not the "Tables" container's id. True otherwise, and
   * true for every entry when the file has no "Tables" container row (a warning says so).
   */
  inTablesContainer: boolean;
}

export type Classification =
  | {
      kind: 'table';
      /** True when the hidden flag 0x08 is set. The table is still recovered. */ hidden: boolean;
    }
  | { kind: 'skip'; type: SkippedObject['type'] };

/**
 * Classifies one catalog entry (R4.3). A Type 1 entry in the Tables container with neither system
 * flag set is a table, hidden or not (only 0x80000000 and 0x02 mark system objects, as in
 * Jackcess). A Type 1 entry with a system flag is `SYSTEM_TABLE`. A Type 1 entry outside the
 * Tables container is `OTHER`. Types 4, 5 and 6 map to their own kinds and every other Type is
 * `OTHER`.
 */
export function classify(entry: CatalogEntry): Classification {
  switch (entry.type) {
    case TYPE_TABLE: {
      if ((entry.flags & (SYSTEM_OBJECT_FLAG | ALT_SYSTEM_OBJECT_FLAG)) !== 0) {
        return { kind: 'skip', type: 'SYSTEM_TABLE' };
      }
      return entry.inTablesContainer
        ? { kind: 'table', hidden: (entry.flags & HIDDEN_OBJECT_FLAG) !== 0 }
        : { kind: 'skip', type: 'OTHER' };
    }
    case TYPE_LINKED_ODBC_TABLE:
      return { kind: 'skip', type: 'LINKED_ODBC_TABLE' };
    case TYPE_QUERY:
      return { kind: 'skip', type: 'QUERY' };
    case TYPE_LINKED_TABLE:
      return { kind: 'skip', type: 'LINKED_TABLE' };
    default:
      return { kind: 'skip', type: 'OTHER' };
  }
}

/**
 * The table-level warning for a hidden table (`classify` returned `hidden: true`). The catalog row
 * has no recorded file location, so the offset is the start of the catalog table-definition page.
 * The table's name is not in the diagnostic; the caller attaches it to that table.
 */
export function hiddenTableDiagnostic(src: Source, header: DatabaseHeader): Diagnostic {
  return makeDiag(
    src,
    code('MDB_TABLE_HIDDEN'),
    SYSTEM_CATALOG_PAGE * header.pageSize,
    'a visible table',
    'hidden flag 0x08 set',
  );
}

/** The catalog columns read, by lower-cased name. */
const WANTED = ['id', 'parentid', 'name', 'type', 'flags'] as const;

function unreadable(
  src: Source,
  header: DatabaseHeader,
  found: string,
  warnings: Diagnostic[],
): ParseResult<CatalogEntry[]> {
  return {
    ok: false,
    error: makeDiag(
      src,
      code('MDB_SYSTEM_CATALOG_UNREADABLE'),
      SYSTEM_CATALOG_PAGE * header.pageSize,
      'a readable table-definition page',
      found,
    ),
    warnings,
  };
}

/**
 * Reads MSysObjects from page 2 and returns one entry per live row, in row order (R4.1, R4.2).
 * Deleted rows are dropped: they name objects that no longer exist. A row whose Id, Name or Type
 * cannot be read is left out with `MDB_CATALOG_ROW_UNREADABLE`.
 *
 * Returns `ok: false` with `MDB_SYSTEM_CATALOG_UNREADABLE` at page 2's offset when the table
 * definition cannot be read or lacks one of the Id, ParentId, Name, Type or Flags columns (R4.6).
 */
export function readSystemCatalog(
  src: Source,
  header: DatabaseHeader,
): ParseResult<CatalogEntry[]> {
  const warnings: Diagnostic[] = [];
  try {
    const tdef = parseTableDefinition(src, header, SYSTEM_CATALOG_PAGE);
    if (!tdef.ok) {
      return unreadable(src, header, `${tdef.error.code}: ${tdef.error.found}`, tdef.warnings);
    }
    warnings.push(...tdef.warnings);
    const { rawColumns, columnNames } = tdef.value;

    // Plan only the wanted columns. Position in `plans` is the position in each decoded row.
    const plans: ColumnPlan[] = [];
    const slotOf = new Map<string, number>();
    rawColumns.forEach((raw, i) => {
      const name = columnNames[i];
      if (name === undefined) return;
      const key = name.toLowerCase();
      if (!(WANTED as readonly string[]).includes(key) || slotOf.has(key)) return;
      slotOf.set(key, plans.length);
      plans.push(
        planColumn(raw, header, { name, src, offset: SYSTEM_CATALOG_PAGE * header.pageSize }),
      );
    });
    const missing = WANTED.filter((w) => !slotOf.has(w));
    if (missing.length > 0) {
      return unreadable(
        src,
        header,
        `no column named ${missing.join(', ')} (${rawColumns.length} columns, ${columnNames.length} names)`,
        warnings,
      );
    }
    for (const plan of plans) warnings.push(...plan.diagnostics);

    const rows = decodeCatalogRows(src, header, plans, tdef.value.tdef.declaredRowCount, warnings);
    const slot = (key: (typeof WANTED)[number]): number => slotOf.get(key) ?? 0;
    const entries: Omit<CatalogEntry, 'inTablesContainer'>[] = [];
    for (const row of rows) {
      if (row.deleted) continue;
      const id = row.values[slot('id')];
      const parentId = row.values[slot('parentid')];
      const name = row.values[slot('name')];
      const type = row.values[slot('type')];
      const flags = row.values[slot('flags')];
      if (typeof id !== 'number' || typeof name !== 'string' || typeof type !== 'number') {
        warnings.push(
          makeDiag(
            src,
            code('MDB_CATALOG_ROW_UNREADABLE'),
            SYSTEM_CATALOG_PAGE * header.pageSize,
            'a catalog row with a numeric Id and Type and a text Name',
            `Id ${describe(id)}, Name ${describe(name)}, Type ${describe(type)}; the row was not listed`,
          ),
        );
        continue;
      }
      if (typeof flags !== 'number') {
        warnings.push(
          makeDiag(
            src,
            code('MDB_CATALOG_ROW_UNREADABLE'),
            SYSTEM_CATALOG_PAGE * header.pageSize,
            'a numeric Flags',
            `${describe(flags)} for ${JSON.stringify(name)}; treated as 0`,
          ),
        );
      }
      if (typeof parentId !== 'number') {
        warnings.push(
          makeDiag(
            src,
            code('MDB_CATALOG_ROW_UNREADABLE'),
            SYSTEM_CATALOG_PAGE * header.pageSize,
            'a numeric ParentId',
            `${describe(parentId)} for ${JSON.stringify(name)}; treated as 0`,
          ),
        );
      }
      entries.push({
        id,
        name,
        type,
        flags: typeof flags === 'number' ? flags : 0,
        parentId: typeof parentId === 'number' ? parentId : 0,
      });
    }

    const container = findTablesContainer(entries);
    if (container === null) {
      warnings.push(
        makeDiag(
          src,
          code('MDB_CATALOG_TABLES_CONTAINER_MISSING'),
          SYSTEM_CATALOG_PAGE * header.pageSize,
          'a catalog row named "Tables" that is the parent of the table rows',
          `no such row among ${entries.length} catalog rows; every Type 1 row was considered`,
        ),
      );
    }
    const value: CatalogEntry[] = entries.map((e) => ({
      ...e,
      inTablesContainer: container === null || e.parentId === container,
    }));
    return { ok: true, value, warnings };
  } catch {
    return unreadable(src, header, 'an internal error while reading the catalog', warnings);
  }
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  return typeof v === 'string' ? JSON.stringify(v) : String(v);
}

/** The Id of the "Tables" container: the row named "Tables" under 0x0F000000, else any such name. */
export function findTablesContainer(
  entries: readonly Omit<CatalogEntry, 'inTablesContainer'>[],
): number | null {
  const named = entries.filter((e) => e.name.toLowerCase() === TABLES_CONTAINER_NAME);
  const top = named.find((e) => e.parentId === DB_PARENT_ID);
  const chosen = top ?? named[0];
  return chosen === undefined ? null : chosen.id;
}

/**
 * Finds MSysObjects' Data_Pages through its owned-pages usage map (pointer at the TDEF offset
 * that follows the real-index count, 55 for Jet4) and decodes the planned columns.
 */
function decodeCatalogRows(
  src: Source,
  header: DatabaseHeader,
  plans: readonly ColumnPlan[],
  declared: number,
  warnings: Diagnostic[],
) {
  const first = pageAt(src, header.pageSize, SYSTEM_CATALOG_PAGE);
  let pointerValue = 0;
  let pointerOffset = SYSTEM_CATALOG_PAGE * header.pageSize;
  if (first !== null) {
    const at = tdefLayoutFor(header.engine).numRealIndexes + 4;
    const read = readU32LE(makeSource(first.bytes), at, code('MDB_SYSTEM_CATALOG_UNREADABLE'));
    if (read.ok) pointerValue = read.value;
    pointerOffset = first.offsetInFile + at;
  }
  const pages = iterateTablePages(src, header, SYSTEM_CATALOG_PAGE, {
    rowNumber: pointerValue & 0xff,
    pageNumber: pointerValue >>> 8,
  });
  warnings.push(...pages.diagnostics);
  const declaredCount: DeclaredRowCount = { value: declared, offset: pointerOffset };
  void declaredCount;
  const decoded = decodeTable(src, header, pages.pageNumbers, plans);
  warnings.push(...decoded.diagnostics);
  return decoded.rows;
}
