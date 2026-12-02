import { makeDiag } from '../bytes/diag.js';
import { readU32BE, sliceBytes } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import type { Decoded } from '../dbf/fields/decoded.js';
import type { MemoBlock } from './block.js';

const FPT_BLOCK_HEADER_LENGTH = 8;
const FPT_TYPE_TEXT = 1;

/**
 * Reads one `.fpt` block (R10.9 to R10.13).
 *
 * `memo` is the validated `.fpt` (at least 8 bytes), `blockSize` is the non-zero uint16 BE from
 * memo offset 6, `pointer` is a safe non-negative integer block number. The block starts at
 * `pointer * blockSize` and holds a 4-byte big-endian type, a 4-byte big-endian length, then the
 * data. All offsets refer to `memo`.
 *
 * - Start at or past the end of the memo: `MEMO_POINTER_OUT_OF_RANGE`.
 * - Block header or declared data past the end: `MEMO_BLOCK_TRUNCATED`, no partial data.
 * - Type 1 is text. Any other type is returned as bytes with `MEMO_BLOCK_NOT_TEXT`.
 * - Zero length is an empty value of the matching kind, with no diagnostic.
 */
export function readFptBlock(memo: Source, pointer: number, blockSize: number): Decoded<MemoBlock> {
  const start = pointer * blockSize;
  if (!Number.isSafeInteger(start) || start < 0 || start >= memo.length) {
    return {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          memo,
          'MEMO_POINTER_OUT_OF_RANGE',
          memo.length,
          `a block start below the memo length ${String(memo.length)}`,
          `block ${String(pointer)} of size ${String(blockSize)}, starting at byte ${String(start)}`,
        ),
      ],
    };
  }

  const type = readU32BE(memo, start, 'MEMO_BLOCK_TRUNCATED');
  const length = readU32BE(memo, start + 4, 'MEMO_BLOCK_TRUNCATED');
  if (!type.ok || !length.ok) {
    return {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          memo,
          'MEMO_BLOCK_TRUNCATED',
          start,
          String(FPT_BLOCK_HEADER_LENGTH),
          String(memo.length - start),
        ),
      ],
    };
  }

  const dataOffset = start + FPT_BLOCK_HEADER_LENGTH;
  const data = sliceBytes(memo, dataOffset, length.value, 'MEMO_BLOCK_TRUNCATED');
  if (!data.ok) {
    return {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          memo,
          'MEMO_BLOCK_TRUNCATED',
          dataOffset,
          String(length.value),
          String(memo.length - dataOffset),
        ),
      ],
    };
  }

  const text = type.value === FPT_TYPE_TEXT;
  const block: MemoBlock = { data: data.value, dataOffset, text };
  if (text || length.value === 0) {
    return { kind: 'value', value: block, diagnostics: [] };
  }
  return {
    kind: 'value',
    value: block,
    diagnostics: [
      makeDiag(
        memo,
        'MEMO_BLOCK_NOT_TEXT',
        start,
        `block type ${String(FPT_TYPE_TEXT)} (text)`,
        `block type ${String(type.value)}`,
      ),
    ],
  };
}
