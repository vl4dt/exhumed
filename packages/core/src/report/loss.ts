import type { GenericColumn } from './generic-table.js';

/** Stable identifiers. Never rename or reuse one. */
export type LossReason =
  | 'UNINTERPRETED_BYTES'
  | 'POSSIBLE_NUMERIC_PRECISION_LOSS'
  | 'REPLACEMENT_CHARACTERS_PRESENT'
  | 'MEMO_RETURNED_AS_BYTES'
  | 'MEMO_NOT_PROVIDED';

export const LOSS_REASON_EXPLANATIONS: Readonly<Record<LossReason, string>> = {
  UNINTERPRETED_BYTES:
    'The column type is not one this program interprets. The values are returned as raw bytes and have not been converted to text or numbers.',
  POSSIBLE_NUMERIC_PRECISION_LOSS:
    'The column declares more than 15 significant digits. Values are returned as numbers with about 15 digits of precision, so trailing digits may differ from the source.',
  REPLACEMENT_CHARACTERS_PRESENT:
    'At least one value contains the replacement character U+FFFD. Bytes that the codepage does not define were replaced, and the original bytes are not part of the value.',
  MEMO_RETURNED_AS_BYTES:
    'At least one memo value is returned as raw bytes because its text could not be decoded. The bytes are preserved as found.',
  MEMO_NOT_PROVIDED:
    'The table has a memo column and no memo file was supplied. Memo values in this column are null and the memo content was not read.',
};

export interface LossAnalysis {
  /** In the fixed order of the LossReason union. */
  reasons: LossReason[];
  replacementCharacterValues: number;
}

const REPLACEMENT_CHARACTER = '\uFFFD';

export function computeLossReasons(column: GenericColumn, hasMemoInput: boolean): LossAnalysis {
  const reasons: LossReason[] = [];
  const type = column.normalizedType;
  const isMemo = type === 'memo';

  if (type === 'unknown') {
    reasons.push('UNINTERPRETED_BYTES');
  }

  if (
    (column.sourceType === 'N' || column.sourceType === 'F') &&
    column.length - (column.decimals > 0 ? 1 : 0) > 15
  ) {
    reasons.push('POSSIBLE_NUMERIC_PRECISION_LOSS');
  }

  let replacementCharacterValues = 0;
  if (type === 'string' || isMemo) {
    for (const value of column.values) {
      if (typeof value === 'string' && value.includes(REPLACEMENT_CHARACTER)) {
        replacementCharacterValues += 1;
      }
    }
    if (replacementCharacterValues > 0) {
      reasons.push('REPLACEMENT_CHARACTERS_PRESENT');
    }
  }

  if (isMemo) {
    if (column.values.some((value) => value instanceof Uint8Array)) {
      reasons.push('MEMO_RETURNED_AS_BYTES');
    }
    if (!hasMemoInput) {
      reasons.push('MEMO_NOT_PROVIDED');
    }
  }

  return { reasons, replacementCharacterValues };
}
