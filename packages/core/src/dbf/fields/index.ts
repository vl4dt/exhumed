import { makeDiag } from '../../bytes/diag.js';
import type { Source } from '../../bytes/source.js';
import { resolveMemoValue, type MemoContext } from '../../memo/resolve.js';
import type { Diagnostic } from '../../result.js';
import type { Codepage } from '../codepage/decode.js';
import type { ColumnPlan } from '../descriptors.js';
import type { FamilyRules } from '../header.js';
import type { DbfValue } from '../types.js';
import { decodeCurrency, decodeDouble, decodeInteger } from './binary.js';
import { decodeCharacter } from './character.js';
import { decodeDate } from './date.js';
import { decodeDatetime } from './datetime.js';
import type { Decoded } from './decoded.js';
import { decodeLogical } from './logical.js';
import { decodeNumeric } from './numeric.js';
import { decodeRaw } from './raw.js';

/** What `decodeField` needs from the record context. `RecordContext` extends this. */
export interface FieldContext {
  src: Source;
  codepage: Codepage;
  family: FamilyRules;
  /** The validated memo sidecar, or null when none was provided (R10.1). */
  memo: MemoContext | null;
  /**
   * One `MEMO_FILE_MISSING` diagnostic per memo column, keyed by plan. Used only when `memo`
   * is null. The same object is returned for every row, so the record loop emits it once.
   */
  memoMissing: ReadonlyMap<ColumnPlan, Diagnostic>;
}

/** Maps an `empty` or `invalid` result unchanged and a `value` result through `f`. */
function mapValue<T>(d: Decoded<T>, f: (v: T) => DbfValue): Decoded<DbfValue> {
  if (d.kind !== 'value') return d;
  return { kind: 'value', value: f(d.value), diagnostics: d.diagnostics };
}

/**
 * Resolves a memo pointer (R10). With no memo buffer the value is `invalid` carrying the
 * column's shared `MEMO_FILE_MISSING` diagnostic (R10.1), so the caller can emit it once.
 */
function decodeMemo(
  ctx: FieldContext,
  plan: ColumnPlan,
  fieldBytes: Uint8Array,
  fieldOffset: number,
): Decoded<DbfValue> {
  if (ctx.memo === null) {
    const shared =
      ctx.memoMissing.get(plan) ??
      makeDiag(
        ctx.src,
        'MEMO_FILE_MISSING',
        0,
        'a memo file for the memo column',
        'no memo file was provided',
      );
    return { kind: 'invalid', diagnostics: [shared] };
  }
  return resolveMemoValue(ctx.memo, fieldBytes, fieldOffset, ctx.src, ctx.codepage, ctx.family);
}

/**
 * Decodes one field. `fieldBytes` is exactly `plan.length` bytes and `fieldOffset` is the
 * absolute offset of `fieldBytes[0]` in `ctx.src`. Null flags (R3.9) are applied by the
 * caller before this function.
 */
export function decodeField(
  ctx: FieldContext,
  plan: ColumnPlan,
  fieldBytes: Uint8Array,
  fieldOffset: number,
): Decoded<DbfValue> {
  switch (plan.decode) {
    case 'C':
      return decodeCharacter(ctx.src, fieldBytes, fieldOffset, ctx.codepage);
    case 'N':
    case 'F':
      return mapValue(
        decodeNumeric(fieldBytes, fieldOffset, ctx.src, plan.decode),
        (v) => v.number,
      );
    case 'L':
      return decodeLogical(fieldBytes, fieldOffset, ctx.src);
    case 'D':
      return decodeDate(fieldBytes, fieldOffset, ctx.src);
    case 'T':
      return decodeDatetime(fieldBytes, fieldOffset, ctx.src);
    case 'I':
      return decodeInteger(fieldBytes, fieldOffset, ctx.src);
    case 'O':
      return decodeDouble(fieldBytes, fieldOffset, ctx.src);
    case 'Y':
      return decodeCurrency(fieldBytes, fieldOffset, ctx.src);
    case 'B':
      return ctx.family.bFieldIsDouble
        ? decodeDouble(fieldBytes, fieldOffset, ctx.src)
        : decodeMemo(ctx, plan, fieldBytes, fieldOffset);
    case 'M':
      return decodeMemo(ctx, plan, fieldBytes, fieldOffset);
    case 'RAW':
      return decodeRaw(fieldBytes);
    default: {
      const unreachable: never = plan.decode;
      return unreachable;
    }
  }
}
