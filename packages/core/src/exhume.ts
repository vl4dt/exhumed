import type { Diagnostic, ParseResult } from './result.js';
import type { DbfTable } from './dbf/types.js';
import { parseDbf } from './dbf-parse.js';
import { sha256Hex } from './hash/sha256.js';
import { buildReport } from './report/build.js';
import type { Exhumation, ReportInput } from './report/types.js';

/**
 * Parses a .dbf file, hashes the inputs, and builds the verification report in one call.
 * The table and the report are never separated: `ok: true` carries both, `ok: false`
 * carries `table: null` and a report with outcome UNREADABLE.
 *
 * The try/catch is a defect guard. A fault in hashing or in an argument of the wrong type is
 * reported as `DBF_INTERNAL_ERROR` instead of escaping to the caller.
 */
export function exhumeDbf(bytes: Uint8Array, memo?: Uint8Array): Exhumation {
  try {
    const result = parseDbf(bytes, memo);
    const input: ReportInput = {
      dbfByteLength: bytes.length,
      dbfSha256: sha256Hex(bytes),
    };
    if (memo !== undefined) {
      input.memoByteLength = memo.length;
      input.memoSha256 = sha256Hex(memo);
    }
    const report = buildReport(result, input);
    if (result.ok) {
      return { ok: true, table: result.value, report };
    }
    return { ok: false, table: null, report };
  } catch (cause) {
    const error: Diagnostic = {
      code: 'DBF_INTERNAL_ERROR',
      message: 'The entry point stopped on an internal defect or an unusable argument.',
      offset: 0,
      expected: 'a Uint8Array for the table file and an optional Uint8Array for the memo file',
      found: cause instanceof Error ? cause.name : typeof cause,
    };
    const failed: ParseResult<DbfTable> = { ok: false, error, warnings: [] };
    return { ok: false, table: null, report: buildReport(failed, { dbfByteLength: 0 }) };
  }
}
