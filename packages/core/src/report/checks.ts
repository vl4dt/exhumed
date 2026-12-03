// The seven named consistency checks (verification-report R9.2-R9.8, R9.10).
//
// Each check is pure, takes only the data it needs, and returns a CheckResult.
// None throws: a defect inside a check is reported as `failed` with the defect
// text in `detail`. `build.ts` attaches the stable `id` and `description` and
// decides when a check is `not_run` (R9.9); these functions never return it.
//
// Detail text is authored here. It names columns by index, never by name, so no
// file-derived string reaches it unescaped.

import { CODES, isDiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import type { GenericTable } from './generic-table.js';
import type { CheckOutcome } from './types.js';

export interface CheckResult {
  outcome: CheckOutcome;
  detail: string;
}

/** At most this many individual findings are named in a failure detail. */
const MAX_LISTED = 5;

function pass(detail: string): CheckResult {
  return { outcome: 'passed', detail };
}

function fail(detail: string): CheckResult {
  return { outcome: 'failed', detail };
}

function guarded(run: () => CheckResult): CheckResult {
  try {
    return run();
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    return fail(`The check could not be completed because of an internal defect: ${text}`);
  }
}

function show(n: number | null): string {
  return n === null ? 'not available' : String(n);
}

/** Appends "and N more" when findings exceed the listing cap. */
function listFindings(findings: readonly string[]): string {
  const shown = findings.slice(0, MAX_LISTED).join('; ');
  const rest = findings.length - MAX_LISTED;
  return rest > 0 ? `${shown}; and ${rest} more` : shown;
}

// ROWS_RETURNED_EQUALS_COMPUTED (R9.2)
export function checkRowsReturnedEqualsComputed(
  generic: GenericTable,
  returned: number,
): CheckResult {
  return guarded(() => {
    const computed = generic.computedRowCount;
    if (computed === null) {
      return fail(
        `Expected a computed row count to compare with ${returned} returned rows. Found none.`,
      );
    }
    if (returned === computed) {
      return pass(`${returned} rows returned; ${computed} rows computed from the buffer size.`);
    }
    return fail(
      `Expected ${computed} rows returned (computed from buffer size). Found ${returned}.`,
    );
  });
}

// ROWS_DECLARED_EQUALS_COMPUTED (R9.3, R4.6)
export function checkRowsDeclaredEqualsComputed(generic: GenericTable): CheckResult {
  return guarded(() => {
    const { declaredRowCount: declared, computedRowCount: computed } = generic;
    if (declared === null || computed === null) {
      return fail(
        `Expected a declared and a computed row count. Found declared ${show(declared)} and computed ${show(computed)}.`,
      );
    }
    if (declared === computed) {
      return pass(`${declared} rows declared in the header; ${computed} rows computed.`);
    }
    return fail(
      `Expected declared rows to equal computed rows. Found ${declared} declared in the header and ${computed} computed from the buffer size.`,
    );
  });
}

// EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN (R9.4)
//
// The generic table is column-oriented: row i has one value per column exactly
// when every column holds one value for row i. So each column must hold
// `deleted.length` values (one per returned row).
export function checkEveryRowHasOneValuePerColumn(generic: GenericTable): CheckResult {
  return guarded(() => {
    const rowCount = generic.deleted.length;
    const findings: string[] = [];
    generic.columns.forEach((column, index) => {
      if (column.values.length !== rowCount) {
        findings.push(`column ${index} holds ${column.values.length} values for ${rowCount} rows`);
      }
    });
    if (findings.length === 0) {
      return pass(`${rowCount} rows each hold ${generic.columns.length} values, one per column.`);
    }
    return fail(
      `Expected every column to hold ${rowCount} values, one per returned row. Found ${findings.length} column(s) that differ: ${listFindings(findings)}.`,
    );
  });
}

// VALUES_MATCH_NORMALIZED_TYPE (R9.5)
//
// Permitted non-null JavaScript types per normalized type, from the table in
// .kiro/specs/dbf-parser/requirements.md R4:
//   string -> string      number -> number     float -> number
//   boolean -> boolean    date -> string       memo -> string | Uint8Array
//   integer -> number     double -> number     currency -> string
//   datetime -> string
// Access-only (access-parser design.md, open design question 3):
//   decimal -> string     guid -> string
// `unknown` columns are uninterpreted bytes: Uint8Array (verification-report
// design.md, "Checks"). `null` is permitted everywhere and is not checked.
// A normalized type absent from this table has no permitted type, so any
// non-null value in it fails; the failure names the unrecognized type.
const PERMITTED: Readonly<Record<string, readonly string[]>> = {
  string: ['string'],
  number: ['number'],
  float: ['number'],
  boolean: ['boolean'],
  date: ['string'],
  memo: ['string', 'Uint8Array'],
  integer: ['number'],
  double: ['number'],
  currency: ['string'],
  datetime: ['string'],
  decimal: ['string'],
  guid: ['string'],
  unknown: ['Uint8Array'],
};

function jsTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (value instanceof Uint8Array) return 'Uint8Array';
  return typeof value;
}

export function checkValuesMatchNormalizedType(generic: GenericTable): CheckResult {
  return guarded(() => {
    const findings: string[] = [];
    let checked = 0;
    generic.columns.forEach((column, index) => {
      const known = Object.prototype.hasOwnProperty.call(PERMITTED, column.normalizedType);
      const permitted = known ? (PERMITTED[column.normalizedType] ?? []) : [];
      let badCount = 0;
      let firstRow = -1;
      let firstType = '';
      column.values.forEach((value, row) => {
        if (value === null) return;
        checked += 1;
        const found = jsTypeOf(value);
        if (!permitted.includes(found)) {
          if (badCount === 0) {
            firstRow = row;
            firstType = found;
          }
          badCount += 1;
        }
      });
      if (badCount > 0) {
        const expected = known
          ? permitted.join(' or ')
          : 'no type (normalized type not recognized)';
        findings.push(
          `column ${index} (${column.normalizedType}): ${badCount} value(s) not of type ${expected}, first at row ${firstRow + 1} found ${firstType}`,
        );
      }
    });
    if (findings.length === 0) {
      return pass(`${checked} non-null values each have a type permitted for their column.`);
    }
    return fail(
      `Expected every non-null value to have a type permitted for its normalized type. Found ${findings.length} column(s) that differ: ${listFindings(findings)}.`,
    );
  });
}

// DIAGNOSTIC_OFFSETS_WITHIN_BUFFER (R9.6)
//
// A diagnostic's offset must satisfy 0 <= offset <= length of the buffer that
// CODES[code].buffer names (the end of the buffer is allowed: truncation
// diagnostics point there). Behavior where that buffer cannot be determined:
//   - unregistered code: the buffer is unknown, so the offset cannot be
//     verified. The diagnostic is counted as a failure and named in the detail.
//     DIAGNOSTIC_CODES_REGISTERED reports the same diagnostic separately.
//   - code names the memo buffer but no memo input was supplied
//     (`memo: null`): there is no buffer to hold the offset. Counted as a
//     failure.
// A non-integer, negative, or non-finite offset fails for any code.
export function checkDiagnosticOffsetsWithinBuffer(
  diagnostics: readonly Diagnostic[],
  bufferLengths: { dbf: number; memo: number | null },
): CheckResult {
  return guarded(() => {
    const findings: string[] = [];
    diagnostics.forEach((d, index) => {
      const at = `diagnostic ${index + 1} (${isDiagnosticCode(d.code) ? d.code : 'unregistered code'})`;
      if (!isDiagnosticCode(d.code)) {
        findings.push(`${at}: buffer not known, offset ${String(d.offset)} cannot be verified`);
        return;
      }
      const buffer = CODES[d.code].buffer;
      const length = buffer === 'dbf' ? bufferLengths.dbf : bufferLengths.memo;
      if (length === null) {
        findings.push(`${at}: refers to the memo buffer, but no memo input was supplied`);
        return;
      }
      const offset = d.offset;
      if (!Number.isInteger(offset) || offset < 0 || offset > length) {
        findings.push(
          `${at}: offset ${String(offset)} outside 0 to ${length} of the ${buffer} buffer`,
        );
      }
    });
    if (findings.length === 0) {
      return pass(`${diagnostics.length} diagnostic offsets each lie within their buffer.`);
    }
    return fail(
      `Expected every diagnostic offset to be an integer from 0 to the length of its buffer. Found ${findings.length} that are not: ${listFindings(findings)}.`,
    );
  });
}

// DIAGNOSTIC_CODES_REGISTERED (R9.7)
export function checkDiagnosticCodesRegistered(diagnostics: readonly Diagnostic[]): CheckResult {
  return guarded(() => {
    const unregistered: string[] = [];
    for (const d of diagnostics) {
      if (!isDiagnosticCode(d.code) && !unregistered.includes(d.code)) {
        unregistered.push(d.code);
      }
    }
    if (unregistered.length === 0) {
      return pass(`${diagnostics.length} diagnostics each carry a registered code.`);
    }
    return fail(
      `Expected every diagnostic code to be registered. Found ${unregistered.length} code(s) that are not: ${listFindings(unregistered.map((c) => JSON.stringify(c)))}.`,
    );
  });
}

// DELETED_ROWS_RETAINED (R9.8)
export function checkDeletedRowsRetained(rows: {
  deleted: number;
  live: number;
  returned: number;
}): CheckResult {
  return guarded(() => {
    const { deleted, live, returned } = rows;
    const sum = deleted + live;
    if (sum === returned) {
      return pass(
        `${deleted} deleted and ${live} live rows account for ${returned} rows returned.`,
      );
    }
    return fail(
      `Expected deleted rows plus live rows to equal ${returned} rows returned. Found ${deleted} deleted and ${live} live, totalling ${sum}.`,
    );
  });
}
