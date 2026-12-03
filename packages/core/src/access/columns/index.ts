import type { Source } from '../../bytes/source.js';
import { makeSource } from '../../bytes/source.js';
import type { Diagnostic } from '../../result.js';
import type { DatabaseHeader } from '../header.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';
import type { RawColumnHeader } from '../tdef.js';
import type { AccessColumn } from '../types.js';
import { decodeBoolean } from './boolean.js';
import { decodeDatetime } from './datetime.js';
import { decodeGuid } from './guid.js';
import { decodeOleColumn, makeMemoDecoder } from './longvalue.js';
import { numericDecoderFor } from './numeric.js';
import { makeTextDecoder } from './text.js';
import {
  decodeBigBinaryColumn,
  decodeBinaryColumn,
  makeUnsupportedDecoder,
  unsupportedColumnDiagnostic,
} from './unsupported.js';

// The dispatch table of Requirement 7: one column's source type byte to its normalized type and
// its decode function. A plan is built once per column per table. `decode` takes the
// ColumnDecodeInput that decodeRow supplies, so a ColumnPlan satisfies rows.ts's RowColumnPlan.
//
// The column-level diagnostic of an unsupported or unknown type (R7.2, R7.3) is raised here, once,
// at plan time, and returned in `diagnostics`. A column whose values are all null is therefore
// still reported. Nothing here throws.

/** What a plan needs to place its plan-time diagnostic. All fields are optional. */
export interface PlanContext {
  /** The column's name from the TDEF, in TDEF order. Absent when the TDEF was cut before names. */
  readonly name?: string;
  /** The whole input, used only to build diagnostics. Without it offsets clamp to 0. */
  readonly src?: Source;
  /** Absolute offset the plan-time diagnostic reports, such as the column's TDEF block. */
  readonly offset?: number;
}

export interface ColumnPlan {
  readonly raw: RawColumnHeader;
  readonly name: string;
  readonly decode: (input: ColumnDecodeInput) => ColumnDecodeResult;
  readonly normalizedType: AccessColumn['type'];
  /** Declared decimal scale for NUMERIC, else 0. */
  readonly decimals: number;
  /** Declared fixed length in bytes, else 0. */
  readonly length: number;
  /** Plan-time diagnostics: one per unsupported or unknown column, else empty. */
  readonly diagnostics: Diagnostic[];
}

const TYPE_BOOL = 0x01;
const TYPE_DATETIME = 0x08;
const TYPE_BINARY = 0x09;
const TYPE_TEXT = 0x0a;
const TYPE_OLE = 0x0b;
const TYPE_MEMO = 0x0c;
const TYPE_REPID = 0x0f;
const TYPE_NUMERIC = 0x10;
const TYPE_BIGBINARY = 0x11;
const TYPE_COMPLEX = 0x12;

/** Normalized `type` of a source type byte, per the table in Requirement 7. */
function normalizedTypeOf(sourceType: number): AccessColumn['type'] {
  switch (sourceType) {
    case TYPE_BOOL:
      return 'boolean';
    case 0x02:
    case TYPE_COMPLEX:
      return 'number';
    case 0x03:
    case 0x04:
      return 'integer';
    case 0x05:
      return 'currency';
    case 0x06:
      return 'float';
    case 0x07:
      return 'double';
    case TYPE_DATETIME:
      return 'datetime';
    case TYPE_TEXT:
      return 'string';
    case TYPE_MEMO:
      return 'memo';
    case TYPE_REPID:
      return 'guid';
    case TYPE_NUMERIC:
      return 'decimal';
    default:
      // BINARY, OLE, BIGBINARY, BIGINT, EXTDATETIME and every unrecognized byte.
      return 'unknown';
  }
}

function decoderFor(
  raw: RawColumnHeader,
  header: DatabaseHeader,
): (input: ColumnDecodeInput) => ColumnDecodeResult {
  const t = raw.sourceType;
  const numeric = numericDecoderFor(t, raw.scale);
  if (numeric !== null) return numeric;
  switch (t) {
    case TYPE_BOOL:
      return decodeBoolean;
    case TYPE_DATETIME:
      return decodeDatetime;
    case TYPE_BINARY:
      return decodeBinaryColumn;
    case TYPE_TEXT:
      return makeTextDecoder(header);
    case TYPE_OLE:
      return decodeOleColumn;
    case TYPE_MEMO:
      return makeMemoDecoder(header);
    case TYPE_REPID:
      return decodeGuid;
    case TYPE_BIGBINARY:
      return decodeBigBinaryColumn;
    default:
      return makeUnsupportedDecoder(t);
  }
}

/** Source type bytes this parser decodes. Every other byte, COMPLEX included, is raw-valued. */
const DECODED_TYPES: ReadonlySet<number> = new Set([
  0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0f, 0x10, 0x11,
]);

/** True for a source type byte that gets the column-level unsupported or unknown diagnostic. */
function isUnrecognized(sourceType: number): boolean {
  return !DECODED_TYPES.has(sourceType);
}

/**
 * Builds the plan of one column: its normalized type, its decode function, and, for COMPLEX,
 * BIGINT, EXTDATETIME and any unrecognized type byte, the one plan-time diagnostic (R7.2, R7.3).
 * Fixed versus variable storage is not decided here; decodeRow reads it from `raw.flags` (R6.9).
 */
export function planColumn(
  raw: RawColumnHeader,
  header: DatabaseHeader,
  context: PlanContext = {},
): ColumnPlan {
  const name = context.name ?? '';
  const diagnostics: Diagnostic[] = [];
  if (isUnrecognized(raw.sourceType)) {
    diagnostics.push(
      unsupportedColumnDiagnostic(
        context.src ?? makeSource(new Uint8Array(0)),
        raw.sourceType,
        context.offset ?? 0,
        context.name,
      ),
    );
  }
  return {
    raw,
    name,
    decode: decoderFor(raw, header),
    normalizedType: normalizedTypeOf(raw.sourceType),
    decimals: raw.sourceType === TYPE_NUMERIC ? raw.scale : 0,
    length: raw.fixedLength,
    diagnostics,
  };
}
