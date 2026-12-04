// Diagnostic code registry. Codes are public API: never rename or reuse one.
// `severity` 'error' means the code is returned only with `ok: false`.
// `buffer` names the buffer that `Diagnostic.offset` refers to (R10.14, R10.15).

export type Severity = 'error' | 'warning';
export type DiagnosticBuffer = 'dbf' | 'memo';

export interface CodeInfo {
  readonly severity: Severity;
  readonly buffer: DiagnosticBuffer;
  readonly requirement: string;
}

export const CODES = {
  DBF_VERSION_UNKNOWN: { severity: 'warning', buffer: 'dbf', requirement: 'R1.5' },
  DBF_HEADER_TRUNCATED: { severity: 'error', buffer: 'dbf', requirement: 'R2.1' },
  DBF_FIELD_DESCRIPTORS_UNTERMINATED: { severity: 'error', buffer: 'dbf', requirement: 'R3.2' },
  DBF_FIELD_LENGTH_EXTENDED: { severity: 'warning', buffer: 'dbf', requirement: 'R3.4' },
  DBF_FIELD_NAME_DUPLICATE: { severity: 'warning', buffer: 'dbf', requirement: 'R3.6' },
  DBF_FIELD_NAME_EMPTY: { severity: 'warning', buffer: 'dbf', requirement: 'R3.6' },
  DBF_FIELD_LENGTH_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R3.7' },
  DBF_FIELD_TYPE_UNKNOWN: { severity: 'warning', buffer: 'dbf', requirement: 'R3.8' },
  DBF_NULLFLAGS_UNRELIABLE: { severity: 'warning', buffer: 'dbf', requirement: 'R3.10' },
  DBF_NULLFLAGS_BIT_OUT_OF_RANGE: { severity: 'warning', buffer: 'dbf', requirement: 'R3.12' },
  DBF_NO_FIELDS: { severity: 'warning', buffer: 'dbf', requirement: 'R3.11' },
  DBF_DATETIME_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R4.4' },
  DBF_DOUBLE_NONFINITE: { severity: 'warning', buffer: 'dbf', requirement: 'R4.6' },
  DBF_NUMERIC_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R5.4' },
  DBF_NUMERIC_PRECISION_LOSS: { severity: 'warning', buffer: 'dbf', requirement: 'R5.5' },
  DBF_DATE_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R5.8' },
  DBF_LOGICAL_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R5.9' },
  DBF_RECORD_COUNT_MISMATCH: { severity: 'warning', buffer: 'dbf', requirement: 'R6.4' },
  DBF_HEADER_LENGTH_MISMATCH: { severity: 'warning', buffer: 'dbf', requirement: 'R6.4' },
  DBF_RECORD_LENGTH_MISMATCH: { severity: 'warning', buffer: 'dbf', requirement: 'R6.4' },
  DBF_HEADER_TRUNCATED_BODY: { severity: 'warning', buffer: 'dbf', requirement: 'R6.7' },
  DBF_TRAILING_BYTES: { severity: 'warning', buffer: 'dbf', requirement: 'R6.8' },
  DBF_RECORD_TRUNCATED: { severity: 'warning', buffer: 'dbf', requirement: 'R6.8' },
  DBF_EOF_MARKER_MISSING: { severity: 'warning', buffer: 'dbf', requirement: 'R6.8' },
  DBF_DELETION_FLAG_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R8.3' },
  DBF_LANGUAGE_DRIVER_ABSENT: { severity: 'warning', buffer: 'dbf', requirement: 'R9.2' },
  DBF_LANGUAGE_DRIVER_UNSUPPORTED: { severity: 'warning', buffer: 'dbf', requirement: 'R9.3' },
  DBF_CODEPAGE_UNMAPPABLE_BYTE: { severity: 'warning', buffer: 'dbf', requirement: 'R9.4' },
  MEMO_CODEPAGE_UNMAPPABLE_BYTE: { severity: 'warning', buffer: 'memo', requirement: 'R10.15' },
  MEMO_FILE_MISSING: { severity: 'warning', buffer: 'dbf', requirement: 'R10.1' },
  MEMO_FILE_UNUSED: { severity: 'warning', buffer: 'memo', requirement: 'R10.2' },
  // R10.14: the pointer lives in the DBF, so the offset refers to the DBF.
  MEMO_POINTER_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R10.5' },
  MEMO_HEADER_TRUNCATED: { severity: 'warning', buffer: 'memo', requirement: 'R10.6' },
  MEMO_TERMINATOR_MISSING: { severity: 'warning', buffer: 'memo', requirement: 'R10.7' },
  MEMO_LENGTH_INVALID: { severity: 'warning', buffer: 'memo', requirement: 'R10.8' },
  MEMO_BLOCK_SIZE_INVALID: { severity: 'warning', buffer: 'memo', requirement: 'R10.10' },
  MEMO_BLOCK_NOT_TEXT: { severity: 'warning', buffer: 'memo', requirement: 'R10.11' },
  MEMO_POINTER_OUT_OF_RANGE: { severity: 'warning', buffer: 'memo', requirement: 'R10.13' },
  MEMO_BLOCK_TRUNCATED: { severity: 'warning', buffer: 'memo', requirement: 'R10.13' },
  DBF_INTERNAL_ERROR: { severity: 'error', buffer: 'dbf', requirement: 'R11.10' },
  // Access codes. The input is one buffer, so every offset refers to it and the 'dbf' tag is reused.
  MDB_HEADER_TRUNCATED: { severity: 'error', buffer: 'dbf', requirement: 'R1.1' },
  MDB_ENGINE_UNRECOGNIZED: { severity: 'error', buffer: 'dbf', requirement: 'R1.2' },
  MDB_VERSION_UNKNOWN: { severity: 'warning', buffer: 'dbf', requirement: 'R1.3' },
  MDB_DATABASE_ENCRYPTED: { severity: 'error', buffer: 'dbf', requirement: 'R3.1' },
  MDB_SYSTEM_CATALOG_UNREADABLE: { severity: 'error', buffer: 'dbf', requirement: 'R4.6' },
  MDB_USAGE_MAP_UNREADABLE: { severity: 'warning', buffer: 'dbf', requirement: 'R4.4' },
  MDB_CATALOG_TABLES_CONTAINER_MISSING: { severity: 'warning', buffer: 'dbf', requirement: 'R4.8' },
  MDB_TABLE_HIDDEN: { severity: 'warning', buffer: 'dbf', requirement: 'R4.9' },
  MDB_CATALOG_ROW_UNREADABLE: { severity: 'warning', buffer: 'dbf', requirement: 'R4.10' },
  MDB_TDEF_UNREADABLE: { severity: 'warning', buffer: 'dbf', requirement: 'R5.1' },
  MDB_TDEF_CHAIN_BROKEN: { severity: 'warning', buffer: 'dbf', requirement: 'R5.2' },
  MDB_TDEF_TRUNCATED: { severity: 'warning', buffer: 'dbf', requirement: 'R5.6' },
  MDB_RECORD_COUNT_MISMATCH: { severity: 'warning', buffer: 'dbf', requirement: 'R5.7' },
  MDB_TDEF_TABLE_TYPE_UNKNOWN: { severity: 'warning', buffer: 'dbf', requirement: 'R5.8' },
  MDB_ROW_BOUNDS_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R6.5' },
  MDB_OVERFLOW_ROW_UNREADABLE: { severity: 'warning', buffer: 'dbf', requirement: 'R6.7' },
  // Empty deleted slots in a user table (reported in that table's diagnostics).
  MDB_DELETED_SLOT_EMPTY: { severity: 'warning', buffer: 'dbf', requirement: 'R6.13' },
  // Empty deleted slots in the system catalog MSysObjects (reported at file level).
  MDB_CATALOG_DELETED_SLOT_EMPTY: { severity: 'warning', buffer: 'dbf', requirement: 'R4.12' },
  MDB_COLUMN_TYPE_UNKNOWN: { severity: 'warning', buffer: 'dbf', requirement: 'R7.2' },
  MDB_COLUMN_TYPE_UNSUPPORTED: { severity: 'warning', buffer: 'dbf', requirement: 'R7.3' },
  MDB_DATETIME_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R9.3' },
  MDB_CODEPAGE_UNSUPPORTED: { severity: 'warning', buffer: 'dbf', requirement: 'R10.1' },
  MDB_CODEPAGE_UNMAPPABLE_BYTE: { severity: 'warning', buffer: 'dbf', requirement: 'R10.4' },
  MDB_TEXT_UNPAIRED_SURROGATE: { severity: 'warning', buffer: 'dbf', requirement: 'R10.5' },
  MDB_TEXT_TRAILING_BYTE: { severity: 'warning', buffer: 'dbf', requirement: 'R10.6' },
  MDB_LONG_VALUE_TRUNCATED: { severity: 'warning', buffer: 'dbf', requirement: 'R11.5' },
  MDB_NUMERIC_INVALID: { severity: 'warning', buffer: 'dbf', requirement: 'R12.3' },
  MDB_TABLE_INTERNAL_ERROR: { severity: 'warning', buffer: 'dbf', requirement: 'R4.5' },
  MDB_INTERNAL_ERROR: { severity: 'error', buffer: 'dbf', requirement: 'R13.8' },
} as const satisfies Readonly<Record<string, CodeInfo>>;

export type DiagnosticCode = keyof typeof CODES;

export function isDiagnosticCode(code: string): code is DiagnosticCode {
  return Object.prototype.hasOwnProperty.call(CODES, code);
}

/** Severity of a registered code. An unregistered code is reported as an error. */
export function severityOf(code: string): Severity {
  return isDiagnosticCode(code) ? CODES[code].severity : 'error';
}
