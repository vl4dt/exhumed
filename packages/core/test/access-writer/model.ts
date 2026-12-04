// Test-only Access writer: model types (design.md "Test-only Access writer").
//
// Parallel to `test/writer/model.ts` for DBF. Types and pure lookup helpers only. Nothing here
// imports from `src/`, so the writer stays independent of the parser it checks. The writer is
// not exported from the package and is excluded from the `files` list.
//
// One writer, parameterized by `engine` (R18.1), not one writer per engine. The assembly lives in
// `writer.ts` (task 4.2) and the Long_Value forms in `longvalue.ts` (task 4.3). Both consume the
// types below.

/** Engine the writer lays out. Mirrors the parser's `version.engine` values except `UNKNOWN`. */
export type AccessEngine = 'JET3' | 'JET4' | 'ACE_2007' | 'ACE_2010' | 'ACE_2016' | 'ACE_2019';

export const ACCESS_ENGINES: readonly AccessEngine[] = [
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
  'ACE_2016',
  'ACE_2019',
];

/** Page 0 offset 0x14: `0x00` Jet3, `0x01` Jet4, `0x02` 2007, `0x03` 2010, `0x05` 2016, `0x06` 2019. */
export function engineFormatByte(engine: AccessEngine): number {
  switch (engine) {
    case 'JET3':
      return 0x00;
    case 'JET4':
      return 0x01;
    case 'ACE_2007':
      return 0x02;
    case 'ACE_2010':
      return 0x03;
    case 'ACE_2016':
      return 0x05;
    case 'ACE_2019':
      return 0x06;
  }
}

/** Page 0 offset 0x04 engine name. Jet3 and Jet4 share `Standard Jet DB`. Ace uses `Standard ACE DB`. */
export function engineName(engine: AccessEngine): 'Standard Jet DB' | 'Standard ACE DB' {
  return engine === 'JET3' || engine === 'JET4' ? 'Standard Jet DB' : 'Standard ACE DB';
}

export function isJet3(engine: AccessEngine): boolean {
  return engine === 'JET3';
}

/** 2048 bytes for Jet3, 4096 for every other engine (R1.4). */
export function enginePageSize(engine: AccessEngine): 2048 | 4096 {
  return engine === 'JET3' ? 2048 : 4096;
}

// ---- Columns ---------------------------------------------------------------------------------

/** Column types the writer can produce. Names follow the requirements.md R7 table. */
export type AccessColumnType =
  | 'BOOL'
  | 'BYTE'
  | 'INT'
  | 'LONGINT'
  | 'MONEY'
  | 'FLOAT'
  | 'DOUBLE'
  | 'DATETIME'
  | 'BINARY'
  | 'TEXT'
  | 'OLE'
  | 'MEMO'
  | 'REPID'
  | 'NUMERIC'
  | 'BIGBINARY';

/** Source type byte for each column type (R7.1). */
export const COLUMN_TYPE_BYTE: Readonly<Record<AccessColumnType, number>> = {
  BOOL: 0x01,
  BYTE: 0x02,
  INT: 0x03,
  LONGINT: 0x04,
  MONEY: 0x05,
  FLOAT: 0x06,
  DOUBLE: 0x07,
  DATETIME: 0x08,
  BINARY: 0x09,
  TEXT: 0x0a,
  OLE: 0x0b,
  MEMO: 0x0c,
  REPID: 0x0f,
  NUMERIC: 0x10,
  BIGBINARY: 0x11,
};

export interface AccessColumnSpec {
  /** Written as a codepage string for Jet3 and as UCS-2 for Jet4 and Ace. */
  name: string;
  type: AccessColumnType;
  /**
   * Stored width in bytes for fixed columns (BINARY and TEXT: the declared maximum). Ignored for
   * types with a fixed width and for MEMO and OLE, which the writer sets to 0. BIGBINARY: the
   * stored width when `storage` is `fixed`.
   */
  length?: number;
  /** NUMERIC only. Declared decimal scale, 0 to 28. */
  scale?: number;
  /** NUMERIC only. Declared precision. */
  precision?: number;
  /**
   * Fixed-area or variable-area storage, written as column flag bit 0x01. Read for NUMERIC
   * (default `variable`, the Jackcess default) and BIGBINARY (default `variable`; `fixed` stores
   * exactly `length` bytes, default 8). Every other type has one storage and ignores it.
   */
  storage?: 'fixed' | 'variable';
  /** Jet4 and Ace only. Writes the compressed-text marker `0xFF 0xFE` form for this column. */
  compressedText?: boolean;
}

// ---- Long_Value ------------------------------------------------------------------------------

/** The three Long_Value forms (R11.2 inline, R11.3 single Lval_Page row, R11.4 chained). */
export type LongValueForm = 'inline' | 'single' | 'chained';

export interface LongValueSpec {
  form: LongValueForm;
  /** Value content, already encoded in the column's storage form. */
  bytes: Uint8Array;
  /**
   * Chained form only. Content bytes per Lval_Page row, in order. The last entry may be smaller.
   * Each row also carries a 4-byte next pointer. Defaults to a single chunk.
   */
  chunkSizes?: number[];
  /** Overrides the declared length written in the 12-byte header (low 30 bits). Body unchanged. */
  declaredLength?: number;
}

// ---- Rows ------------------------------------------------------------------------------------

/**
 * Plain values the writer encodes by column type. BOOL takes a boolean, the integer and float
 * types a number, MONEY and NUMERIC a decimal string, DATETIME a number of days since
 * 1899-12-30, REPID a braced uppercase GUID string, TEXT a string, BINARY a `Uint8Array`.
 */
export type AccessCellValue = string | number | boolean | Uint8Array;

export type AccessCellSpec =
  /** Sets the Null_Mask bit and writes no Row bytes. BOOL false is `{ kind: 'value', value: false }`. */
  | { kind: 'null' }
  | { kind: 'value'; value: AccessCellValue }
  /** MEMO and OLE content (BIGBINARY is plain bytes). Always a 12-byte Long_Value header in the row. */
  | { kind: 'long'; value: LongValueSpec }
  /** Exact stored bytes for the column, written as given. For hostile or undecodable content. */
  | { kind: 'raw'; bytes: Uint8Array };

export type OverflowPlacement = 'unowned' | 'owned-deleted';

export interface AccessRowSpec {
  /** Sets the 0x8000 deleted flag on the row's slot. */
  deleted: boolean;
  /**
   * Stores the row on a separate overflow Data_Page and puts a pointer in the original slot, with
   * the 0x4000 flag. Combined with `deleted` it exercises R6.8.
   */
  overflow?: boolean;
  /**
   * Where the overflow target sits. `unowned` (default): a page with TDEF pointer 0 that the
   * owned-pages map does not list. `owned-deleted`: a page the table owns (TDEF pointer set, in
   * the owned-pages map), the target slot flagged `0x8000`, the Jackcess layout. Both placements
   * flag the target slot deleted. Ignored unless `overflow` is set.
   */
  overflowPlacement?: OverflowPlacement;
  /**
   * Writes a deleted slot with the overflow flag and a zero-length body, as Jackcess files hold
   * (R6.13). `deleted`, `overflow`, and `cells` are ignored. Off unless set.
   */
  emptyDeletedOverflow?: boolean;
  /** One entry per `AccessTableSpec.columns` entry. A missing entry is treated as null. */
  cells: AccessCellSpec[];
  /**
   * Overrides the column count written at the start of the row. Lets a test write a row from
   * before a column was added (R6.4). The body is not changed.
   */
  declaredColumnCount?: number;
}

// ---- Tables and catalog ----------------------------------------------------------------------

export interface AccessTableSpec {
  name: string;
  columns: AccessColumnSpec[];
  rows: AccessRowSpec[];
  /** Number of Data_Pages the rows are spread over. Defaults to as few as fit. */
  dataPageCount?: number;
  /** Extra TDEF continuation pages to chain, for R5.2 tests. Defaults to 0. */
  tdefContinuationPages?: number;
  /** Real indexes to declare: 12-byte entries before the column blocks (Jackcess Jet4 sizes). */
  realIndexCount?: number;
}

/**
 * One MSysObjects row (R4.2). `Id` is the TDEF page number for a table. A row that names a table
 * by `tableIndex` gets its `Id` from the writer. Extra rows (queries, linked tables, system
 * tables) give `id` directly.
 */
export interface CatalogRowSpec {
  /** Index into `AccessSpec.tables`. When set, the writer fills `id` with that table's TDEF page. */
  tableIndex?: number;
  /** Used when `tableIndex` is not set. */
  id?: number;
  name: string;
  /** 1 table, 4 linked ODBC table, 5 query, 6 linked table, anything else unrecognized. `null` writes a null cell. */
  type: number | null;
  /** Bitmask. 0x80000000 and 0x00000002 mark system objects, 0x08 hidden. `null` writes a null cell. */
  flags: number | null;
  /**
   * ParentId. Defaults to the "Tables" container's Id for Type 1 rows when the container row is
   * written, and to 0 otherwise. `null` writes a null cell.
   */
  parentId?: number | null;
}

/** Id the writer gives the "Tables" container row. Distinct from every TDEF page number. */
export const TABLES_CONTAINER_ID = 0x00010000;
/** ParentId of the top-level container rows (Jackcess `DB_PARENT_ID`). */
export const CONTAINER_PARENT_ID = 0x0f000000;

export interface AccessSpec {
  engine: AccessEngine;
  /** Overrides the format byte at 0x14. Defaults from `engineFormatByte(engine)`. */
  formatByte?: number;
  /** Page 0 offset 0x15. Defaults to 0. */
  subVersionByte?: number;
  /** Masked-region database key (uint32). 0 means unencrypted. Defaults to 0. */
  databaseKey?: number;
  /** Masked-region code page (uint16). Defaults to 1252. */
  codepage?: number;
  /**
   * Ace only. Office-encryption descriptor length written unmasked at 0x299. Non-zero marks the
   * file encrypted. Filler bytes follow it. Defaults to 0.
   */
  officeEncryptionDescriptorLength?: number;
  tables: AccessTableSpec[];
  /**
   * Rows for MSysObjects beyond the defaults. When omitted, the writer lists each table as
   * `{ tableIndex: i, name, type: 1, flags: 0 }`. When given, it replaces that list entirely.
   */
  catalog?: CatalogRowSpec[];
  /**
   * Leaves out the "Tables" container row (Type 3, ParentId 0x0F000000, Id `TABLES_CONTAINER_ID`)
   * that the writer otherwise puts first in MSysObjects. Defaults to false. Without the row,
   * default ParentIds are 0.
   */
  omitTablesContainer?: boolean;
  /**
   * Number of empty deleted slots (`emptyDeletedOverflow`, R6.13) appended to MSysObjects after
   * its catalog rows. They carry the deleted and overflow flags and a zero-length body, as
   * Jackcess files hold. Defaults to 0.
   */
  catalogEmptyDeleted?: number;
}

export interface AccessWriteResult {
  bytes: Uint8Array;
  /** Reasons the spec could not be written faithfully. Empty for a clean write. */
  problems: string[];
}
