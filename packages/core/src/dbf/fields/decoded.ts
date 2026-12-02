import type { Diagnostic } from '../../result.js';
import type { DbfValue } from '../types.js';

/**
 * Result of decoding one field.
 *
 * `empty` has no `diagnostics` field, so an empty value cannot carry a diagnostic.
 * `invalid` carries a non-empty tuple, so an undecodable value cannot lack one.
 * `value` may carry diagnostics that do not change the value (R5.5).
 */
export type Decoded<T> =
  | { kind: 'value'; value: T; diagnostics: readonly Diagnostic[] }
  | { kind: 'empty' }
  | { kind: 'invalid'; diagnostics: readonly [Diagnostic, ...Diagnostic[]] };

/**
 * Maps a decode result to the stored value. This is the only producer of `null`
 * in a row's `values`. Callers append `diagnostics` to the output separately.
 */
export function toDbfValue(d: Decoded<DbfValue>): DbfValue {
  switch (d.kind) {
    case 'value':
      return d.value;
    case 'empty':
    case 'invalid':
      return null;
    default: {
      const unreachable: never = d;
      return unreachable;
    }
  }
}
