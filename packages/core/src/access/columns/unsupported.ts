import { makeDiag } from '../../bytes/diag.js';
import { readI32LE } from '../../bytes/read.js';
import { makeSource } from '../../bytes/source.js';
import type { DiagnosticCode } from '../../codes.js';
import type { Diagnostic } from '../../result.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// Columns whose value is returned as raw bytes rather than interpreted: BINARY (0x09),
// BIGBINARY (0x11), and the types this parser does not decode: COMPLEX (0x12), BIGINT (0x13),
// EXTDATETIME (0x14), and any unrecognized type byte (R7.2, R7.3, R7.4, R11.7).
//
// OLE (0x0B) is a Long_Value and is resolved by longvalue.ts, not here.
//
// decodeRow calls a decoder only when the column has a value, with `data` already checked against
// the row. Bytes are always copied, never returned as a view of the input. Values are never
// guessed. A column the parser does not decode keeps its raw bytes and loses nothing but meaning.
//
// The loss diagnostics are raised once per column, not once per value (R7.3). decodeRow has no
// per-column hook, so the decoders built by `makeUnsupportedDecoder` carry a flag and attach the
// diagnostic to the first value they decode. A plan is built once per column per parse, so the
// flag lives exactly as long as the column's rows. A column with no non-null value is never
// decoded and so raises nothing here. `unsupportedColumnDiagnostic` builds the same diagnostic
// for a caller that wants to raise it independent of any row. Nothing here throws.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_COLUMN_TYPE_UNSUPPORTED
 *   MDB_COLUMN_TYPE_UNKNOWN
 *   MDB_ROW_BOUNDS_INVALID  (also raised by rows.ts)
 * Registered in codes.ts by task 22.1.
 */
type UnsupportedCode =
  'MDB_COLUMN_TYPE_UNSUPPORTED' | 'MDB_COLUMN_TYPE_UNKNOWN' | 'MDB_ROW_BOUNDS_INVALID';

// Same temporary bridge as numeric.ts and guid.ts. Remove the cast once task 22.1 registers the
// codes above.
function code(c: UnsupportedCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Source type byte of BINARY. */
export const TYPE_BINARY = 0x09;
/** Source type byte of BIGBINARY. */
export const TYPE_BIGBINARY = 0x11;
/** Source type byte of COMPLEX. */
export const TYPE_COMPLEX = 0x12;
/** Source type byte of BIGINT. */
export const TYPE_BIGINT = 0x13;
/** Source type byte of EXTDATETIME. */
export const TYPE_EXTDATETIME = 0x14;

const COMPLEX_ID_SIZE = 4;

const UNSUPPORTED_NAMES: ReadonlyMap<number, string> = new Map([
  [TYPE_COMPLEX, 'COMPLEX'],
  [TYPE_BIGINT, 'BIGINT'],
  [TYPE_EXTDATETIME, 'EXTDATETIME'],
]);

function hexByte(n: number): string {
  return '0x' + (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
}

/**
 * True when the column's data lies inside the page bytes. decodeRow has checked the range against
 * the row; this guards a caller that builds the input some other way.
 */
function dataInPage(input: ColumnDecodeInput): boolean {
  const { data, page } = input;
  return (
    data !== null && data.start >= 0 && data.start <= data.end && data.end <= page.bytes.length
  );
}

function boundsFailure(input: ColumnDecodeInput, expected: string): ColumnDecodeResult {
  const { src, page, data } = input;
  const at = data === null ? 0 : data.start;
  const available = data === null ? 0 : Math.max(0, data.end - data.start);
  return {
    value: null,
    diagnostics: [
      makeDiag(
        src,
        code('MDB_ROW_BOUNDS_INVALID'),
        page.offsetInFile + at,
        expected,
        `${available} bytes in the column, page of ${page.bytes.length} bytes`,
      ),
    ],
  };
}

/** A copy of the column's bytes. Null with a diagnostic when the range is outside the page. */
function copyData(input: ColumnDecodeInput, typeName: string): ColumnDecodeResult {
  if (!dataInPage(input) || input.data === null) {
    return boundsFailure(input, `the bytes of a ${typeName} value inside the page`);
  }
  return { value: input.page.bytes.slice(input.data.start, input.data.end), diagnostics: [] };
}

/**
 * Diagnostic for a column type this parser does not decode: COMPLEX, BIGINT and EXTDATETIME give
 * MDB_COLUMN_TYPE_UNSUPPORTED and name the type; any other byte gives MDB_COLUMN_TYPE_UNKNOWN.
 * `offset` is an absolute offset into the whole input.
 */
export function unsupportedColumnDiagnostic(
  src: ColumnDecodeInput['src'],
  sourceType: number,
  offset: number,
  columnName?: string,
): Diagnostic {
  const name = UNSUPPORTED_NAMES.get(sourceType);
  const where = columnName === undefined ? '' : ` in column "${columnName}"`;
  if (name !== undefined) {
    return makeDiag(
      src,
      code('MDB_COLUMN_TYPE_UNSUPPORTED'),
      offset,
      `a column type this parser decodes${where}`,
      `${name} (source type ${hexByte(sourceType)}), values kept as raw bytes or raw id`,
    );
  }
  return makeDiag(
    src,
    code('MDB_COLUMN_TYPE_UNKNOWN'),
    offset,
    `a known column type${where}`,
    `source type ${hexByte(sourceType)}, values kept as raw bytes`,
  );
}

/** BINARY (0x09): the column's bytes as a copy, no diagnostic (R7, R11.7). */
export function decodeBinaryColumn(input: ColumnDecodeInput): ColumnDecodeResult {
  return copyData(input, 'BINARY');
}

/**
 * BIGBINARY (0x11): the column's declared-length bytes, read from the area its fixed flag selects
 * (decodeRow has already located them), as a copy (R7.4). Never parsed as a Long_Value header. No
 * diagnostic of its own; the report marks the `unknown` type lossy.
 */
export function decodeBigBinaryColumn(input: ColumnDecodeInput): ColumnDecodeResult {
  return copyData(input, 'BIGBINARY');
}

/** The raw value of an unsupported column. COMPLEX is its 4-byte id; the rest are raw bytes. */
function rawValue(input: ColumnDecodeInput, sourceType: number): ColumnDecodeResult {
  if (sourceType !== TYPE_COMPLEX) return copyData(input, 'raw column');
  const { data, page } = input;
  if (!dataInPage(input) || data === null || data.end - data.start < COMPLEX_ID_SIZE) {
    return boundsFailure(input, `${COMPLEX_ID_SIZE} bytes for a COMPLEX id`);
  }
  const id = readI32LE(makeSource(page.bytes), data.start, code('MDB_ROW_BOUNDS_INVALID'));
  if (!id.ok) return boundsFailure(input, `${COMPLEX_ID_SIZE} bytes for a COMPLEX id`);
  return { value: id.value, diagnostics: [] };
}

/**
 * Builds the decoder for COMPLEX (0x12), BIGINT (0x13), EXTDATETIME (0x14), or any byte outside
 * the type table. It returns the raw value (the COMPLEX id as a number, otherwise a copy of the
 * bytes) and attaches the column's loss diagnostic to the first value it decodes, then never
 * again. `columnName` is used in that diagnostic only.
 */
export function makeUnsupportedDecoder(
  sourceType: number,
  columnName?: string,
): (input: ColumnDecodeInput) => ColumnDecodeResult {
  let reported = false;
  return (input) => {
    const result = rawValue(input, sourceType);
    if (reported) return result;
    reported = true;
    const at = input.data === null ? 0 : input.data.start;
    const diagnostic = unsupportedColumnDiagnostic(
      input.src,
      sourceType,
      input.page.offsetInFile + at,
      columnName,
    );
    return { value: result.value, diagnostics: [diagnostic, ...result.diagnostics] };
  };
}
