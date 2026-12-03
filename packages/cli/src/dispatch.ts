import { classifyInput, exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { AccessExhumation, Exhumation } from '@exhumed/core';

export type DispatchedExhumation =
  { format: 'DBF'; exhumation: Exhumation } | { format: 'ACCESS'; exhumation: AccessExhumation };

/**
 * Classifies the bytes with core's classifyInput and calls exhumeDbf (with
 * memoBytes, when present) or exhumeAccess. Access inputs never receive memo
 * bytes. Core's exhume functions do not throw, so neither does this.
 */
export function dispatchExhumation(
  bytes: Uint8Array,
  memoBytes: Uint8Array | undefined,
): DispatchedExhumation {
  if (classifyInput(bytes) === 'ACCESS') {
    return { format: 'ACCESS', exhumation: exhumeAccess(bytes) };
  }
  return {
    format: 'DBF',
    exhumation: memoBytes === undefined ? exhumeDbf(bytes) : exhumeDbf(bytes, memoBytes),
  };
}
