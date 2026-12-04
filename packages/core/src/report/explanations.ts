// Explanation registry: one plain-language entry per registered diagnostic code.
// Typed as Record<DiagnosticCode, Explanation>, so a key added to CODES without an
// entry here fails to compile (R11.2). Wording is part of the report contract (R11.9).

import { isDiagnosticCode, type DiagnosticCode } from '../codes.js';

export interface Explanation {
  /** What was found in the file. */
  readonly meaning: string;
  /** What the output contains as a result. */
  readonly effect: string;
  /** What the reader can do next. */
  readonly action: string;
}

export const EXPLANATIONS: Readonly<Record<DiagnosticCode, Explanation>> = {
  DBF_VERSION_UNKNOWN: {
    meaning:
      'The first byte of the file does not match any known dBase, FoxPro, or Clipper version.',
    effect:
      'The table was read using the oldest dBase layout. Values are kept with this warning and may be misread if the file uses a different layout.',
    action:
      'Confirm that the file was written by dBase, FoxPro, or Clipper. Compare the recovered values with a printout or another copy of the data.',
  },
  DBF_HEADER_TRUNCATED: {
    meaning: 'The file is shorter than the 32 bytes that every table file starts with.',
    effect: 'The table was not produced. No rows or columns are available.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  DBF_FIELD_DESCRIPTORS_UNTERMINATED: {
    meaning:
      'The list of column definitions ends before the end-of-list marker. The file stops inside the column definitions.',
    effect: 'The table was not produced. No rows or columns are available.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  DBF_FIELD_LENGTH_EXTENDED: {
    meaning:
      'A text column uses a two-byte length, as written by Clipper. The file is consistent with that reading.',
    effect:
      'The column was read with its extended length and its values are kept with this warning.',
    action:
      'Check a few values in the named column against another source. No other action is needed if they match.',
  },
  DBF_FIELD_NAME_DUPLICATE: {
    meaning: 'Two columns have the same name when upper-case and lower-case letters are ignored.',
    effect:
      'Both columns are kept in their original order. Values are kept with this warning and the names remain identical.',
    action:
      'Rename one of the columns in the destination system, and confirm which column holds which data.',
  },
  DBF_FIELD_NAME_EMPTY: {
    meaning: 'A column has no name.',
    effect: 'The column is kept with an empty name. Values are kept with this warning.',
    action:
      'Assign a name to the column in the destination system. Use its position to identify it.',
  },
  DBF_FIELD_LENGTH_INVALID: {
    meaning:
      'A column has a length that its type does not allow, such as a date column that is not 8 bytes wide, or a length of zero.',
    effect:
      'The column type is set to unknown. Its values are returned as raw bytes and are not converted to text, numbers, or dates.',
    action:
      'Inspect the raw bytes of the column. If the column matters, compare it with the original application or another copy of the file.',
  },
  DBF_FIELD_TYPE_UNKNOWN: {
    meaning: 'A column has a type letter that this tool does not read.',
    effect:
      'The column type is set to unknown. Its values are returned as raw bytes and are not converted to text, numbers, or dates.',
    action:
      'Inspect the raw bytes of the column. If the column matters, compare it with the original application or another copy of the file.',
  },
  DBF_NULLFLAGS_UNRELIABLE: {
    meaning:
      'The table has a Visual FoxPro list of empty-value markers and also has column types whose layout is not documented for use with that list.',
    effect:
      'The markers were not applied. Values that Visual FoxPro would have marked as empty are kept as they were stored, with this warning.',
    action:
      'Check columns that are expected to contain empty values against the original application or another copy of the file.',
  },
  DBF_NULLFLAGS_BIT_OUT_OF_RANGE: {
    meaning:
      'A column is marked as able to hold empty values, but the list of empty-value markers has no position for it.',
    effect:
      'The column was read without an empty-value marker. Its values are kept with this warning and may differ from what the original application showed as empty.',
    action:
      'Check the named column for blank entries against the original application or another copy of the file.',
  },
  DBF_NO_FIELDS: {
    meaning: 'The table defines no columns.',
    effect: 'The table was produced with zero columns. Each row contains only its deletion flag.',
    action:
      'Confirm that the file was meant to be empty. Obtain another copy if columns are expected.',
  },
  DBF_DATETIME_INVALID: {
    meaning:
      'A date-and-time value holds a day or time of day outside the supported range, which runs from year 1 to year 9999.',
    effect: 'The value was set to empty. The original bytes are not kept in the table.',
    action:
      'Look up the affected record in the original application or another copy of the file and enter the value by hand if it is needed.',
  },
  DBF_DOUBLE_NONFINITE: {
    meaning: 'A floating-point number holds a value that is not a number, or is infinite.',
    effect: 'The value was set to empty. The original bytes are not kept in the table.',
    action:
      'Look up the affected record in the original application or another copy of the file and enter the value by hand if it is needed.',
  },
  DBF_NUMERIC_INVALID: {
    meaning:
      'A number was stored as text that is not a valid number, such as a lone sign, a lone decimal point, or a row of asterisks that marks overflow.',
    effect: 'The value was set to empty. The stored text is quoted in the diagnostic.',
    action:
      'Use the quoted text to look up the affected record in the original application or another copy of the file, and enter the value by hand if it is needed.',
  },
  DBF_NUMERIC_PRECISION_LOSS: {
    meaning:
      'A number has more than 15 significant digits, which is more than the output number format can hold exactly.',
    effect:
      'The value was returned with this warning. Digits beyond the 15th may have changed. The stored text is quoted in the diagnostic.',
    action:
      'Compare the quoted text with the converted value. If every digit matters, take the value from the quoted text.',
  },
  DBF_DATE_INVALID: {
    meaning:
      'A date was stored as text that is not a valid calendar date, such as a month 13, a day 00, or a mixture of spaces and zeros.',
    effect:
      'The value was set to empty. No substitute date was written. The stored text is quoted in the diagnostic.',
    action:
      'Use the quoted text to look up the affected record in the original application or another copy of the file, and enter the date by hand if it is needed.',
  },
  DBF_LOGICAL_INVALID: {
    meaning:
      'A yes-or-no value holds a character other than the ones dBase uses for yes, no, or unknown.',
    effect: 'The value was set to empty. The original byte is not kept in the table.',
    action:
      'Look up the affected record in the original application or another copy of the file and enter the value by hand if it is needed.',
  },
  DBF_RECORD_COUNT_MISMATCH: {
    meaning:
      'The record count written in the file header differs from the count that the file size supports.',
    effect:
      'The count supported by the file size was used. Rows are returned for every complete record present. The header count is shown in the diagnostic.',
    action:
      'If the header count is the expected one, the file is incomplete. Obtain a complete copy and run the conversion again.',
  },
  DBF_HEADER_LENGTH_MISMATCH: {
    meaning:
      'The header length written in the file differs from the header length measured from the column definitions.',
    effect:
      'The measured length was used. Rows are read from the measured position and are kept with this warning.',
    action:
      'Check the first and last rows against another source. If they differ, obtain another copy of the file.',
  },
  DBF_RECORD_LENGTH_MISMATCH: {
    meaning:
      'The record length written in the file differs from the record length calculated from the column definitions.',
    effect:
      'The calculated length was used. Rows are read at that length and are kept with this warning.',
    action:
      'Check the first and last rows against another source. If they differ, obtain another copy of the file.',
  },
  DBF_HEADER_TRUNCATED_BODY: {
    meaning: 'The file ends before the end of the header, so no record data is present.',
    effect: 'The table was produced with its columns and zero rows.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  DBF_TRAILING_BYTES: {
    meaning:
      'The file contains extra bytes after the last record and after the end-of-file marker.',
    effect: 'The extra bytes were ignored. All rows are returned and are kept with this warning.',
    action:
      'No action is needed if the extra bytes are known to be padding. Otherwise inspect the end of the file for appended data.',
  },
  DBF_RECORD_TRUNCATED: {
    meaning:
      'The file ends in the middle of a record. The last record is shorter than the record length requires.',
    effect: 'The partial record was not returned. All complete rows before it are returned.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender if the last record is needed.',
  },
  DBF_EOF_MARKER_MISSING: {
    meaning:
      'The file ends right after the last record. The end-of-file marker that normally follows the last record is absent.',
    effect:
      'All complete records were returned and are kept with this warning. The file may have been cut short after its last record.',
    action:
      'Compare the row count with another source, such as a printout or an earlier copy. If the counts differ, obtain a complete copy of the file and run the conversion again.',
  },
  DBF_DELETION_FLAG_INVALID: {
    meaning:
      'The first byte of a record is neither the marker for a kept record nor the marker for a deleted record.',
    effect:
      'The row is returned and is treated as not deleted. Its values are kept with this warning.',
    action:
      'Check the affected record against the original application or another copy of the file to see whether it was deleted.',
  },
  DBF_LANGUAGE_DRIVER_ABSENT: {
    meaning: 'The file does not state which character set its text uses.',
    effect:
      'Text was read as Western European Windows text. Text values are kept with this warning and may show wrong letters if another character set was used.',
    action:
      'Check accented and non-English letters in the output. If they are wrong, find out which character set the original application used.',
  },
  DBF_LANGUAGE_DRIVER_UNSUPPORTED: {
    meaning:
      'The file states a character set that this tool does not support. The stored value is quoted in the diagnostic.',
    effect:
      'Text was read as Western European Windows text. Text values are kept with this warning and may show wrong letters.',
    action:
      'Check accented and non-English letters in the output. If they are wrong, obtain a copy of the data in a supported character set.',
  },
  DBF_CODEPAGE_UNMAPPABLE_BYTE: {
    meaning:
      'A text value contains a byte that has no character in the character set used for the table.',
    effect:
      'The byte was replaced with the Unicode replacement character. The rest of the value is kept with this warning. The diagnostic is raised once per value.',
    action:
      'Look up the affected record in the original application or another copy of the file and retype the text if it is needed.',
  },
  MEMO_CODEPAGE_UNMAPPABLE_BYTE: {
    meaning:
      'A memo text contains a byte that has no character in the character set used for the table.',
    effect:
      'The byte was replaced with the Unicode replacement character. The rest of the memo is kept with this warning. The diagnostic is raised once per memo.',
    action:
      'Look up the affected record in the original application or another copy of the file and retype the text if it is needed.',
  },
  MEMO_FILE_MISSING: {
    meaning:
      'The table has a memo column, but no memo file was supplied with it. Memo files end in .dbt or .fpt.',
    effect: 'Every value in the memo column was set to empty. All other columns are unaffected.',
    action:
      'Locate the memo file that has the same name as the table file and run the conversion again with both files.',
  },
  MEMO_FILE_UNUSED: {
    meaning: 'A memo file was supplied, but the table has no memo column.',
    effect: 'The memo file was ignored. The table is unaffected.',
    action:
      'Confirm that the memo file belongs to this table. If it belongs to another table, run that conversion separately.',
  },
  MEMO_POINTER_INVALID: {
    meaning:
      'A memo column holds a block number that is not a whole number. The position in the table file is given in the diagnostic.',
    effect: 'The memo value was set to empty. Other values in the row are unaffected.',
    action:
      'Look up the affected record in the original application or another copy of the file and retype the memo text if it is needed.',
  },
  MEMO_HEADER_TRUNCATED: {
    meaning: 'The memo file is too short to contain its own header.',
    effect: 'Every value in the memo column was set to empty. All other columns are unaffected.',
    action:
      'Obtain a complete copy of the memo file from the original disk, backup, or sender and run the conversion again.',
  },
  MEMO_TERMINATOR_MISSING: {
    meaning: 'A memo text in an older memo file has no end marker before the memo file ends.',
    effect:
      'The memo text was read to the end of the memo file and is kept with this warning. It may include unrelated trailing data.',
    action:
      'Read the affected memo text and remove any trailing material that does not belong to it. Obtain a complete copy of the memo file if the text is cut short.',
  },
  MEMO_LENGTH_INVALID: {
    meaning: 'A memo block states a length that is too small to be valid.',
    effect: 'The memo value was set to empty. Other values in the row are unaffected.',
    action:
      'Look up the affected record in the original application or another copy of the memo file and retype the memo text if it is needed.',
  },
  MEMO_BLOCK_SIZE_INVALID: {
    meaning: 'The memo file states a block size of zero, so block positions cannot be calculated.',
    effect: 'Every value in the memo column was set to empty. All other columns are unaffected.',
    action:
      'Obtain another copy of the memo file from the original disk, backup, or sender and run the conversion again.',
  },
  MEMO_BLOCK_NOT_TEXT: {
    meaning:
      'A memo block is marked as holding something other than text, such as a picture or other binary data.',
    effect:
      'The block contents were returned as raw bytes and are kept with this warning. They were not converted to text.',
    action: 'Open the raw bytes with the application that created them. Do not treat them as text.',
  },
  MEMO_POINTER_OUT_OF_RANGE: {
    meaning: 'A memo column points to a position at or beyond the end of the memo file.',
    effect: 'The memo value was set to empty. No partial data was returned.',
    action:
      'Confirm that the memo file belongs to this table and is complete. Obtain a complete copy if it is not.',
  },
  MEMO_BLOCK_TRUNCATED: {
    meaning: 'A memo block states a length that extends beyond the end of the memo file.',
    effect: 'The memo value was set to empty. No partial data was returned.',
    action:
      'Obtain a complete copy of the memo file from the original disk, backup, or sender and run the conversion again.',
  },
  DBF_INTERNAL_ERROR: {
    meaning: 'The tool stopped because of a fault in the tool itself while reading the table file.',
    effect: 'The table was not produced. No rows or columns are available.',
    action:
      'Run the conversion again. If the same result occurs, report the fault and the file type to the supplier of this tool. Do not send the file unless the owner of the data agrees.',
  },
  MDB_HEADER_TRUNCATED: {
    meaning: 'The file is shorter than the 21 bytes that every Access database file starts with.',
    effect: 'No tables were produced. No rows or columns are available.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  MDB_ENGINE_UNRECOGNIZED: {
    meaning:
      'The engine name at the start of the file is neither of the two names used by Access database files.',
    effect: 'No tables were produced. The file was not read further.',
    action:
      'Confirm that the file is an Access .mdb or .accdb database. If it is, obtain another copy, because the start of this one is damaged.',
  },
  MDB_VERSION_UNKNOWN: {
    meaning:
      'The version byte in the file header does not match any Access version known to this tool.',
    effect:
      'The file was read using the layout of the engine named in its header. Values are kept with this warning and may be misread if that layout does not apply.',
    action:
      'Open the original file in Access, if available, and compare row counts and a few values with the recovered table.',
  },
  MDB_DATABASE_ENCRYPTED: {
    meaning: 'The file is encrypted, or carries an encryption descriptor.',
    effect: 'No tables were produced. The file was not decrypted, and no data was read from it.',
    action:
      'Open the file in Access with its password and save an unencrypted copy, then run the conversion on that copy.',
  },
  MDB_SYSTEM_CATALOG_UNREADABLE: {
    meaning:
      'The internal list of tables, which Access stores on the second page of the file, cannot be read.',
    effect: 'No tables were produced. Without the list, the tables in the file cannot be located.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender. Use the repair function in Access on the original file if it is available.',
  },
  MDB_USAGE_MAP_UNREADABLE: {
    meaning:
      'The record of which pages belong to a table cannot be read, or is inconsistent with the file.',
    effect:
      'The pages of the file were scanned instead to find the rows of the table. Rows are kept with this warning, and rows that lie outside the scan may be missing.',
    action:
      'Compare the row count in the report with the count shown in Access or in the source system.',
  },
  MDB_CATALOG_TABLES_CONTAINER_MISSING: {
    meaning: 'The internal list of tables has no entry that groups the user tables.',
    effect:
      'Tables were identified without that grouping. Objects that are not user tables may have been included.',
    action:
      'Review the list of tables in the report and discard any that are not part of the original data.',
  },
  MDB_TABLE_HIDDEN: {
    meaning: 'The table was marked hidden in Access.',
    effect: 'The table is included in the output with its rows. It was not omitted.',
    action: 'Confirm with the owner of the data whether the hidden table is wanted.',
  },
  MDB_CATALOG_ROW_UNREADABLE: {
    meaning:
      'An entry in the internal list of tables is damaged, or one of its values is not a number.',
    effect:
      'A damaged entry was left out of the list of tables. A non-numeric value was read as zero when the entry was classified. A table may be missing or misclassified.',
    action:
      'Compare the list of tables in the report with the tables shown in Access. Obtain another copy of the file if a table is missing.',
  },
  MDB_TDEF_UNREADABLE: {
    meaning: 'The definition of a table, which lists its columns, cannot be read.',
    effect:
      'The table is listed with no columns and no rows. The other tables in the file were not affected.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  MDB_TDEF_CHAIN_BROKEN: {
    meaning:
      'The definition of a table continues on another page, and that page is not a table definition page.',
    effect:
      'Only the part of the definition before the break was used. Columns after the break may be missing.',
    action:
      'Compare the columns in the report with the columns in the original database. Obtain another copy of the file if columns are missing.',
  },
  MDB_TDEF_TRUNCATED: {
    meaning:
      'The definition of a table ends before all of its declared columns, or their names, are present.',
    effect:
      'Only the columns that are complete were produced. The table has no rows, because rows cannot be matched to an incomplete column list.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  MDB_RECORD_COUNT_MISMATCH: {
    meaning:
      'The row count stored in the table definition differs from the number of rows found in the file.',
    effect:
      'The rows found in the file were returned. The stored count was not used. Rows are kept with this warning.',
    action:
      'Compare the row count in the report with the count shown in Access. A difference may mean that rows are missing from the file.',
  },
  MDB_TDEF_TABLE_TYPE_UNKNOWN: {
    meaning:
      'The table type byte is neither the value for a user table nor the value for a system table.',
    effect:
      'The table definition was read as it stands. Columns and rows are kept with this warning.',
    action:
      'Confirm with the owner of the data that this table is wanted, and compare a few values with the original.',
  },
  MDB_ROW_BOUNDS_INVALID: {
    meaning:
      'A row, or an entry in a page that locates rows, points outside the page that holds it.',
    effect:
      'The affected row or value was set to empty, or the row was left out. Other rows on the page were read.',
    action:
      'Compare the row count in the report with the count shown in Access. Obtain another copy of the file if rows are missing.',
  },
  MDB_OVERFLOW_ROW_UNREADABLE: {
    meaning:
      'A row is stored across two pages, and the stored location of the second part cannot be read.',
    effect: 'The row was left out of the output.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  MDB_DELETED_SLOT_EMPTY: {
    meaning:
      'This table holds one or more deleted rows whose contents were overwritten, so no data remains for them.',
    effect:
      'These deleted rows were not returned, because they have no data. One warning is listed in the report of each table that has such rows.',
    action: 'No action is needed unless the deleted rows were expected to hold data.',
  },
  MDB_CATALOG_DELETED_SLOT_EMPTY: {
    meaning:
      "The file's internal list of tables holds one or more deleted entries whose contents were overwritten, so no data remains for them.",
    effect:
      'No table data is affected and nothing was left out of the output. This warning belongs to the file and is not listed in any table report.',
    action: 'No action is needed.',
  },
  MDB_COLUMN_TYPE_UNKNOWN: {
    meaning: 'A column has a type code that this tool does not recognize.',
    effect:
      'The column is listed with an unknown type. Its values are returned as the bytes stored in the file, and are not converted.',
    action:
      'Check the column in Access to find its type. Convert the stored bytes by hand if the values are needed.',
  },
  MDB_COLUMN_TYPE_UNSUPPORTED: {
    meaning: 'A column has a type that this tool does not convert.',
    effect:
      'The column is listed with an unknown type. Its values are returned as the bytes stored in the file, and are not converted.',
    action:
      'Export the column from Access by another route if the values are needed in a converted form.',
  },
  MDB_DATETIME_INVALID: {
    meaning: 'A date and time value is not a valid calendar date and time.',
    effect: 'The value was set to empty. The stored bytes are quoted in the diagnostic.',
    action:
      'Compare the affected values with the original source and enter them by hand if needed.',
  },
  MDB_CODEPAGE_UNSUPPORTED: {
    meaning:
      'The file names a text codepage that this tool does not support. The tool supports codepages 437, 850, 852, 866, and 1252.',
    effect:
      'Text was decoded as codepage 1252. Characters outside the range shared with that codepage may be wrong.',
    action:
      'Check text values that contain accented or non-English characters against the original source.',
  },
  MDB_CODEPAGE_UNMAPPABLE_BYTE: {
    meaning: 'A text value holds a byte that the file codepage does not define.',
    effect:
      'The byte was replaced with the Unicode replacement character. One warning is raised per value.',
    action:
      'Check the affected values against the original source. Confirm that the file codepage is the one used when the data was entered.',
  },
  MDB_TEXT_UNPAIRED_SURROGATE: {
    meaning: 'A text value holds half of a character pair that cannot be read on its own.',
    effect:
      'The half pair was replaced with the Unicode replacement character. One warning is raised per value.',
    action:
      'Check the affected values against the original source and enter them by hand if needed.',
  },
  MDB_TEXT_TRAILING_BYTE: {
    meaning:
      'A text value has an odd number of bytes where each character needs two. One byte is left over at the end.',
    effect:
      'The leftover byte was replaced with the Unicode replacement character. The characters before it were read.',
    action: 'Check the end of the affected values against the original source.',
  },
  MDB_NUMERIC_INVALID: {
    meaning:
      'A decimal number has a scale or a number of digits outside the range this tool reads.',
    effect: 'The value was set to empty. The stored bytes are quoted in the diagnostic.',
    action:
      'Compare the affected values with the original source and enter them by hand if needed.',
  },
  MDB_LONG_VALUE_TRUNCATED: {
    meaning:
      'A long text or binary value is shorter than its stored length, because part of it is missing from the file.',
    effect:
      'Only the bytes that were present were returned. The value is shorter than the original.',
    action:
      'Obtain a complete copy of the file from the original disk, backup, or sender and run the conversion again.',
  },
  MDB_TABLE_INTERNAL_ERROR: {
    meaning: 'One table could not be read because of an unexpected condition in the tool.',
    effect:
      'That table has no rows in the output. The other tables in the file are not affected and were read normally.',
    action:
      'Run the conversion again. If the same table fails again, report the fault and the file type to the supplier of this tool, and obtain that table from another source. Do not send the file unless the owner of the data agrees.',
  },
  MDB_INTERNAL_ERROR: {
    meaning: 'The tool stopped because of a fault in the tool itself while reading the database.',
    effect: 'No tables were produced from this file.',
    action:
      'Run the conversion again. If the same result occurs, report the fault and the file type to the supplier of this tool. Do not send the file unless the owner of the data agrees.',
  },
};

/** Fixed explanation for a code that is not registered (R11.7). */
export const UNREGISTERED_EXPLANATION: Explanation = {
  meaning: 'The code was not recognized by this version of the tool.',
  effect:
    'The code is treated as an error. The effect on the output is not known to this version of the tool.',
  action:
    'Check whether a newer version of the tool is available. Review the quoted message in the diagnostic and treat the output with caution until then.',
};

/** Explanation for `code`, or UNREGISTERED_EXPLANATION when the code is not registered. */
export function explanationFor(code: string): Explanation {
  return isDiagnosticCode(code) ? EXPLANATIONS[code] : UNREGISTERED_EXPLANATION;
}
