// Public shapes of the Access parser output, as specified in the access-parser requirements.md
// "Interface" section.
import type { Codepage } from '../dbf/codepage/decode.js';
import type { DbfValue } from '../dbf/types.js';
import type { Diagnostic } from '../result.js';

export type AccessEngine =
  'JET3' | 'JET4' | 'ACE_2007' | 'ACE_2010' | 'ACE_2016' | 'ACE_2019' | 'UNKNOWN';

/** Exactly the union DBF already defines (R14.2). */
export type AccessValue = DbfValue;

export interface SkippedObject {
  name: string;
  type: 'QUERY' | 'LINKED_TABLE' | 'LINKED_ODBC_TABLE' | 'SYSTEM_TABLE' | 'OTHER';
}

export interface AccessColumn {
  index: number;
  name: string;
  /** Raw column type byte. */
  sourceType: number;
  type:
    | 'string'
    | 'number'
    | 'float'
    | 'boolean'
    | 'date'
    | 'datetime'
    | 'memo'
    | 'integer'
    | 'double'
    | 'currency'
    | 'decimal'
    | 'guid'
    | 'binary'
    | 'unknown';
  length: number;
  decimals: number;
  /**
   * Access columns are nullable unless marked required. The TDEF column flags byte has no
   * required bit (Jackcess ColumnImpl: 0x01 fixed length, 0x02 updatable, 0x04 auto number,
   * 0x10 hidden, 0x20 security identifier, 0x40 auto-number GUID, 0x80 hyperlink). "Required"
   * lives in the column property map (LongValue data), which this parser does not read. The
   * parser therefore reports `true` for every column, meaning "not known to be required".
   */
  nullable: boolean;
}

export interface AccessTable {
  name: string;
  tableDefPage: number;
  columns: AccessColumn[];
  rows: { deleted: boolean; values: AccessValue[] }[];
  header: {
    declared: { recordCount: number };
    computed: { recordCount: number };
  };
  /** Diagnostics attributable to this table (design.md, open design question 1, option a). */
  diagnostics: Diagnostic[];
}

export interface AccessDatabase {
  version: { formatByte: number; subVersionByte: number; engine: AccessEngine };
  pageSize: 2048 | 4096;
  encoding: { codepage: number | null; textEncoding: Codepage | 'UCS2' };
  encrypted: boolean;
  tables: AccessTable[];
  skippedObjects: SkippedObject[];
}
