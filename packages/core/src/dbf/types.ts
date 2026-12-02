// Public shapes of the DBF parser output, as specified in requirements.md "Interface".

export type Family = 'DBASE_III' | 'DBASE_IV' | 'FOXPRO_2' | 'VFP' | 'UNKNOWN';

export type Codepage = 'CP437' | 'CP850' | 'CP1252' | 'CP852' | 'CP866';

export type DbfValue = string | number | boolean | Uint8Array | null;

export interface DbfColumn {
  /** Position in `columns`; hidden columns are not counted. */
  index: number;
  name: string;
  /** Raw descriptor type character. */
  sourceType: string;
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
    | 'unknown';
  length: number;
  decimals: number;
  /** VFP null flag, descriptor byte 18 & 0x02. */
  nullable: boolean;
}

export interface DbfTable {
  version: { byte: number; family: Family };
  header: {
    declared: { recordCount: number; headerLength: number; recordLength: number };
    computed: { recordCount: number; headerLength: number; recordLength: number };
    languageDriver: number;
    codepage: Codepage;
  };
  columns: DbfColumn[];
  rows: { deleted: boolean; values: DbfValue[] }[];
}
