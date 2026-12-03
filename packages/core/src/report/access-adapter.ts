import type { AccessDatabase, AccessTable } from '../access/types.js';
import type { DbfValue } from '../dbf/types.js';
import type { GenericReportContext } from './build.js';
import type { GenericColumn, GenericTable } from './generic-table.js';
import type { ReportSourceCodepage, ReportSourceVersion } from './types.js';

/**
 * The only Access-specific step in the table report path, parallel to `dbfTableToGeneric`.
 * Transposes row-major Access rows into per-column value lists and copies the deletion flags
 * and counts. Overflow-page targets are already excluded by `parseAccess`. Does not mutate its
 * input; every array returned is freshly allocated.
 *
 * `sourceType` is the raw column type byte as two uppercase hexadecimal digits (for example
 * `0A`), the same convention as `ReportSourceVersion.byte`. The byte is what the file contains;
 * a type name would be an interpretation, and bytes outside the type table (R7.2) have none.
 */
export function accessTableToGeneric(table: AccessTable): GenericTable {
  const columns: GenericColumn[] = table.columns.map((column, j) => {
    const values: DbfValue[] = [];
    for (const row of table.rows) {
      // A row shorter than the column list yields null rather than undefined,
      // so every column holds exactly one value per returned row.
      values.push(row.values[j] ?? null);
    }
    return {
      name: column.name,
      sourceType: hex2(column.sourceType),
      normalizedType: column.type,
      length: column.length,
      decimals: column.decimals,
      values,
    };
  });

  return {
    columns,
    deleted: table.rows.map((row) => row.deleted),
    declaredRowCount: table.header.declared.recordCount,
    computedRowCount: table.header.computed.recordCount,
    hasDeletionConcept: true,
  };
}

/**
 * Source context for `buildReportFromGeneric`.
 *
 * Version: `byte` is the format byte, `family` is the engine name, and `note` concerns the engine
 * only (null unless the format byte was not recognized).
 *
 * Codepage: `languageDriverByte` is null, because Access has no language driver byte. Jet3 gives
 * selection ACCESS_HEADER, with the name of the codepage actually used; an unsupported header
 * number falls back to CP1252 and the note names the number (see MDB_CODEPAGE_UNSUPPORTED).
 * Jet4/ACE gives selection ACCESS_UCS2 and the name 'UCS-2'.
 *
 * Diagnostics: the table's own diagnostics, in order. `recordOf` is omitted, so every entry has
 * a null record: a diagnostic carries a byte offset only, and no row number can be derived from
 * it without guessing.
 */
export function accessReportContext(
  table: AccessTable,
  database: Pick<AccessDatabase, 'version' | 'encoding'>,
): GenericReportContext {
  const version: ReportSourceVersion = {
    byte: hex2(database.version.formatByte),
    family: database.version.engine,
    note: versionNote(database),
  };
  return {
    source: { format: 'ACCESS', version, codepage: codepageFor(database) },
    diagnostics: table.diagnostics,
  };
}

function versionNote(database: Pick<AccessDatabase, 'version' | 'encoding'>): string | null {
  return database.version.engine === 'UNKNOWN'
    ? 'The format byte was not recognized. The database engine could not be determined.'
    : null;
}

function codepageFor(database: Pick<AccessDatabase, 'encoding'>): ReportSourceCodepage {
  const { codepage, textEncoding } = database.encoding;
  if (textEncoding === 'UCS2') {
    return {
      name: 'UCS-2',
      languageDriverByte: null,
      selection: 'ACCESS_UCS2',
      note:
        'Text is stored as UCS-2 (two bytes per character), with an optional compressed form. ' +
        'No code page applies to this file.',
    };
  }
  let note: string | null = null;
  if (codepage === null) {
    note = `The file header does not state a code page. ${textEncoding} was assumed.`;
  } else if (textEncoding === 'CP1252' && codepage !== 1252) {
    note =
      `The code page number ${String(codepage)} in the file header is not supported. ` +
      'CP1252 was assumed.';
  }
  return { name: textEncoding, languageDriverByte: null, selection: 'ACCESS_HEADER', note };
}

function hex2(byte: number): string {
  const digits = '0123456789ABCDEF';
  const b = byte & 0xff;
  return (digits[b >> 4] ?? '0') + (digits[b & 0x0f] ?? '0');
}
