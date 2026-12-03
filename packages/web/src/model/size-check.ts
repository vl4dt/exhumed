// Size bands for a selected file (requirements 4.8 and 4.9). Pure and never throws.
import { SIZE_ADVISORY_THRESHOLD, SIZE_LIMIT } from '../strings.js';

export type SizeVerdict = 'OK' | 'ADVISORY' | 'REFUSED';

/**
 * Classifies a file size in bytes. A size that exceeds the advisory threshold
 * and does not exceed the limit is ADVISORY. A size that exceeds the limit is
 * REFUSED. A negative or non-finite size is REFUSED.
 */
export function sizeCheck(size: number): SizeVerdict {
  if (!Number.isFinite(size) || size < 0) return 'REFUSED';
  if (size > SIZE_LIMIT) return 'REFUSED';
  if (size > SIZE_ADVISORY_THRESHOLD) return 'ADVISORY';
  return 'OK';
}
