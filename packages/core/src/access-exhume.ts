import type { AccessDatabase } from './access/types.js';
import { parseAccess } from './access-parse.js';
import { sha256Hex } from './hash/sha256.js';
import { accessReportContext, accessTableToGeneric } from './report/access-adapter.js';
import { buildAccessFileReport } from './report/access-file-report.js';
import { buildReportFromGeneric } from './report/build.js';
import type { AccessExhumation, ReportInput } from './report/types.js';
import type { Diagnostic, ParseResult } from './result.js';

/**
 * Parses an Access file, hashes the input, and builds the file-level report plus one report per
 * table. The table data and its reports are never separated: `ok: true` carries the database,
 * the file report, and one report per table in table order; `ok: false` carries
 * `database: null`, an UNREADABLE file report, and no table reports.
 *
 * Access has no memo sidecar, so the file's length and digest are passed as the `dbf*` fields
 * of `ReportInput` for the file report and for every table report.
 *
 * The try/catch is a defect guard. A fault in hashing or in an argument of the wrong type is
 * reported as `MDB_INTERNAL_ERROR` instead of escaping to the caller.
 */
export function exhumeAccess(bytes: Uint8Array): AccessExhumation {
  try {
    const result = parseAccess(bytes);
    const input: ReportInput = {
      dbfByteLength: bytes.length,
      dbfSha256: sha256Hex(bytes),
    };
    const fileReport = buildAccessFileReport(result, input);
    if (!result.ok) {
      return { ok: false, database: null, fileReport, tableReports: [] };
    }
    const database = result.value;
    const tableReports = database.tables.map((table) =>
      buildReportFromGeneric(
        accessTableToGeneric(table),
        input,
        accessReportContext(table, database),
      ),
    );
    return { ok: true, database, fileReport, tableReports };
  } catch (cause) {
    const error: Diagnostic = {
      code: 'MDB_INTERNAL_ERROR',
      message: 'The entry point stopped on an internal defect or an unusable argument.',
      offset: 0,
      expected: 'a Uint8Array holding the Access file',
      found: cause instanceof Error ? cause.name : typeof cause,
    };
    const failed: ParseResult<AccessDatabase> = { ok: false, error, warnings: [] };
    return {
      ok: false,
      database: null,
      fileReport: buildAccessFileReport(failed, { dbfByteLength: 0 }),
      tableReports: [],
    };
  }
}
