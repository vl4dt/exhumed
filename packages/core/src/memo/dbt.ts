import { makeDiag } from '../bytes/diag.js';
import { readU32LE } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import type { Decoded } from '../dbf/fields/decoded.js';
import type { Diagnostic } from '../result.js';
import type { MemoBlock } from './block.js';

const BLOCK_SIZE = 512;
const TERMINATOR = 0x1a;
/** dBASE IV block signature `FF FF 08 00`. */
const DBASE4_SIGNATURE = [0xff, 0xff, 0x08, 0x00] as const;
const DBASE4_HEADER_LENGTH = 8;

function invalid(d: Diagnostic): Decoded<MemoBlock> {
  return { kind: 'invalid', diagnostics: [d] };
}

function hasDbase4Signature(memo: Source, start: number): boolean {
  if (start + DBASE4_SIGNATURE.length > memo.length) return false;
  for (let i = 0; i < DBASE4_SIGNATURE.length; i++) {
    if (memo.bytes[start + i] !== DBASE4_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Locates one `.dbt` block (R10.6 to R10.8). `memo` is the validated `.dbt` (at least 512
 * bytes) and `pointer` is a safe non-negative block number. Every offset in a returned
 * diagnostic is an absolute offset into `memo`. The returned data is a view into `memo`.
 *
 * Pointers at or past the end give `MEMO_POINTER_OUT_OF_RANGE`. A dBASE IV block whose
 * declared length passes the end gives `MEMO_BLOCK_TRUNCATED` and no data (R10.13).
 */
export function readDbtBlock(memo: Source, pointer: number): Decoded<MemoBlock> {
  const outOfRange = (): Decoded<MemoBlock> =>
    invalid(
      makeDiag(
        memo,
        'MEMO_POINTER_OUT_OF_RANGE',
        memo.length,
        'a block pointer inside the memo file',
        `block ${String(pointer)} (memo length ${String(memo.length)})`,
      ),
    );

  if (!Number.isSafeInteger(pointer) || pointer < 0) return outOfRange();
  // Compared before multiplying, so the product below is always a safe integer.
  if (pointer > Math.floor(memo.length / BLOCK_SIZE)) return outOfRange();
  const start = pointer * BLOCK_SIZE;
  if (start >= memo.length) return outOfRange();

  if (hasDbase4Signature(memo, start)) {
    const declared = readU32LE(memo, start + 4, 'MEMO_BLOCK_TRUNCATED');
    if (!declared.ok) {
      return invalid(
        makeDiag(memo, 'MEMO_BLOCK_TRUNCATED', start + 4, '4', String(memo.length - (start + 4))),
      );
    }
    if (declared.value < DBASE4_HEADER_LENGTH) {
      return invalid(
        makeDiag(
          memo,
          'MEMO_LENGTH_INVALID',
          start + 4,
          `a block length of at least ${String(DBASE4_HEADER_LENGTH)}`,
          String(declared.value),
        ),
      );
    }
    const dataLength = declared.value - DBASE4_HEADER_LENGTH;
    const dataStart = start + DBASE4_HEADER_LENGTH;
    if (dataStart + dataLength > memo.length) {
      return invalid(
        makeDiag(
          memo,
          'MEMO_BLOCK_TRUNCATED',
          start + 4,
          String(dataLength),
          String(memo.length - dataStart),
        ),
      );
    }
    return {
      kind: 'value',
      value: {
        data: memo.bytes.subarray(dataStart, dataStart + dataLength),
        dataOffset: dataStart,
        text: true,
      },
      diagnostics: [],
    };
  }

  // dBASE III form: text up to the first 0x1A 0x1A pair. A lone 0x1A is text.
  const bytes = memo.bytes;
  for (let i = start; i + 1 < memo.length; i++) {
    if (bytes[i] === TERMINATOR && bytes[i + 1] === TERMINATOR) {
      return {
        kind: 'value',
        value: { data: bytes.subarray(start, i), dataOffset: start, text: true },
        diagnostics: [],
      };
    }
  }
  return {
    kind: 'value',
    value: { data: bytes.subarray(start, memo.length), dataOffset: start, text: true },
    diagnostics: [
      makeDiag(
        memo,
        'MEMO_TERMINATOR_MISSING',
        start,
        'a 0x1A 0x1A terminator before the end of the memo file',
        `no terminator in the remaining ${String(memo.length - start)}`,
      ),
    ],
  };
}
