import { asciiToString, trimPadding } from '../bytes/ascii.js';
import { makeDiag } from '../bytes/diag.js';
import { readU16BE, readU32LE } from '../bytes/read.js';
import { makeSource, type Source } from '../bytes/source.js';
import type { Codepage } from '../dbf/codepage/decode.js';
import type { ColumnPlan } from '../dbf/descriptors.js';
import type { Decoded } from '../dbf/fields/decoded.js';
import { decodeTextValue } from '../dbf/fields/text.js';
import type { FamilyRules } from '../dbf/header.js';
import type { Diagnostic } from '../result.js';
import type { MemoBlock } from './block.js';
import { readDbtBlock } from './dbt.js';
import { readFptBlock } from './fpt.js';

const DBT_BLOCK_SIZE = 512;
const FPT_HEADER_LENGTH = 8;
const FPT_BLOCK_SIZE_OFFSET = 6;
/** Longest digit string accepted for an ASCII pointer, after leading zeros are dropped. */
const MAX_POINTER_DIGITS = 16;

export interface MemoContext {
  src: Source;
  format: 'dbt' | 'fpt';
  /** Validated once. Null for `.dbt` and when the `.fpt` block size is invalid. */
  fptBlockSize: number | null;
  /** False after `MEMO_HEADER_TRUNCATED` or `MEMO_BLOCK_SIZE_INVALID`. */
  headerOk: boolean;
  /**
   * The header diagnostic when `headerOk` is false, otherwise null. It is the same object as
   * the first per-column diagnostic written to `out`, so a caller that carries it on a value
   * can drop it again by identity (R12.2 is met by the per-column diagnostic).
   */
  unusable: Diagnostic | null;
}

function buildHeaderDiagnostic(memo: Source, format: 'dbt' | 'fpt'): Diagnostic | null {
  if (format === 'dbt') {
    if (memo.length >= DBT_BLOCK_SIZE) return null;
    return makeDiag(
      memo,
      'MEMO_HEADER_TRUNCATED',
      memo.length,
      String(DBT_BLOCK_SIZE),
      String(memo.length),
    );
  }
  if (memo.length < FPT_HEADER_LENGTH) {
    return makeDiag(
      memo,
      'MEMO_HEADER_TRUNCATED',
      memo.length,
      String(FPT_HEADER_LENGTH),
      String(memo.length),
    );
  }
  return null;
}

/**
 * Validates the memo header once per table. Emits one diagnostic per memo column when the
 * header is unusable (R10.6, R10.10). Offsets refer to the memo buffer (R10.14).
 */
export function makeMemoContext(
  memo: Uint8Array,
  rules: FamilyRules,
  memoColumns: ColumnPlan[],
  out: Diagnostic[],
): MemoContext {
  const src = makeSource(memo);
  const format = rules.memoFormat;
  let fptBlockSize: number | null = null;
  let header = buildHeaderDiagnostic(src, format);

  if (format === 'fpt' && header === null) {
    const size = readU16BE(src, FPT_BLOCK_SIZE_OFFSET, 'MEMO_HEADER_TRUNCATED');
    if (!size.ok) {
      header = size.diagnostic;
    } else if (size.value === 0) {
      header = makeDiag(
        src,
        'MEMO_BLOCK_SIZE_INVALID',
        FPT_BLOCK_SIZE_OFFSET,
        'a block size from 1 to 65535',
        '0',
      );
    } else {
      fptBlockSize = size.value;
    }
  }

  if (header === null) {
    return { src, format, fptBlockSize, headerOk: true, unusable: null };
  }

  // One diagnostic per memo column. Distinct objects, so each column's entry is its own.
  let first: Diagnostic | null = null;
  for (let i = 0; i < memoColumns.length; i++) {
    const d: Diagnostic = i === 0 ? header : { ...header };
    out.push(d);
    first ??= d;
  }
  return { src, format, fptBlockSize: null, headerOk: false, unusable: first ?? header };
}

type PointerResult =
  | { kind: 'block'; pointer: number }
  | { kind: 'empty' }
  | { kind: 'invalid'; diagnostic: Diagnostic };

function parsePointer(
  ctx: MemoContext,
  pointerBytes: Uint8Array,
  pointerOffset: number,
  dbf: Source,
  rules: FamilyRules,
): PointerResult {
  if (rules.memoPointerBinary && pointerBytes.length === 4) {
    const r = readU32LE(makeSource(pointerBytes), 0, 'MEMO_POINTER_INVALID');
    if (!r.ok) {
      return {
        kind: 'invalid',
        diagnostic: makeDiag(
          dbf,
          'MEMO_POINTER_INVALID',
          pointerOffset,
          'a 4-byte little-endian block number',
          pointerBytes,
        ),
      };
    }
    return r.value === 0 ? { kind: 'empty' } : { kind: 'block', pointer: r.value };
  }

  const trimmed = trimPadding(pointerBytes);
  if (trimmed.length === 0) return { kind: 'empty' };

  for (let i = 0; i < trimmed.length; i++) {
    const b = trimmed[i] ?? 0;
    if (b < 0x30 || b > 0x39) {
      return {
        kind: 'invalid',
        diagnostic: makeDiag(
          dbf,
          'MEMO_POINTER_INVALID',
          pointerOffset,
          'blank, or ASCII digits giving a non-negative integer',
          pointerBytes,
        ),
      };
    }
  }

  let start = 0;
  while (start < trimmed.length && trimmed[start] === 0x30) start++;
  const digits = trimmed.subarray(start);
  if (digits.length === 0) return { kind: 'empty' };

  const pointer = digits.length > MAX_POINTER_DIGITS ? Infinity : Number(asciiToString(digits));
  if (!Number.isSafeInteger(pointer)) {
    return {
      kind: 'invalid',
      diagnostic: makeDiag(
        ctx.src,
        'MEMO_POINTER_OUT_OF_RANGE',
        ctx.src.length,
        'a block pointer inside the memo file',
        trimmed,
      ),
    };
  }
  return { kind: 'block', pointer };
}

/** Decodes the block into a value. Text uses the table codepage (R10.15). */
function blockToValue(
  ctx: MemoContext,
  block: MemoBlock,
  readerDiagnostics: readonly Diagnostic[],
  codepage: Codepage,
): Decoded<string | Uint8Array> {
  if (!block.text) {
    // Copy, so the output does not alias the caller's memo bytes (R11.6).
    return { kind: 'value', value: block.data.slice(), diagnostics: readerDiagnostics };
  }
  const text = decodeTextValue(
    ctx.src,
    block.data,
    block.dataOffset,
    codepage,
    'MEMO_CODEPAGE_UNMAPPABLE_BYTE',
  );
  if (text.kind !== 'value') return text;
  return {
    kind: 'value',
    value: text.value,
    diagnostics: [...readerDiagnostics, ...text.diagnostics],
  };
}

/**
 * Resolves one memo pointer to a value. `ctx` is the context built for a memo file that was
 * provided; the caller handles a missing file (R10.1) before calling.
 *
 * Blank and zero pointers are `empty` (R10.4). An unusable context returns `invalid` carrying
 * `ctx.unusable`, which the caller drops by identity because `makeMemoContext` already wrote
 * it to the output.
 */
export function resolveMemoValue(
  ctx: MemoContext,
  pointerBytes: Uint8Array,
  pointerOffset: number,
  dbf: Source,
  codepage: Codepage,
  rules: FamilyRules,
): Decoded<string | Uint8Array> {
  const parsed = parsePointer(ctx, pointerBytes, pointerOffset, dbf, rules);
  if (parsed.kind === 'empty') return { kind: 'empty' };
  if (parsed.kind === 'invalid') return { kind: 'invalid', diagnostics: [parsed.diagnostic] };

  if (!ctx.headerOk) {
    const covering =
      ctx.unusable ??
      makeDiag(
        ctx.src,
        'MEMO_HEADER_TRUNCATED',
        ctx.src.length,
        'a usable memo header',
        String(ctx.src.length),
      );
    return { kind: 'invalid', diagnostics: [covering] };
  }

  let read: Decoded<MemoBlock>;
  if (ctx.format === 'dbt') {
    read = readDbtBlock(ctx.src, parsed.pointer);
  } else if (ctx.fptBlockSize !== null) {
    read = readFptBlock(ctx.src, parsed.pointer, ctx.fptBlockSize);
  } else {
    read = {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          ctx.src,
          'MEMO_BLOCK_SIZE_INVALID',
          FPT_BLOCK_SIZE_OFFSET,
          'a block size from 1 to 65535',
          'unusable',
        ),
      ],
    };
  }

  switch (read.kind) {
    case 'empty':
      return { kind: 'empty' };
    case 'invalid':
      return read;
    case 'value':
      return blockToValue(ctx, read.value, read.diagnostics, codepage);
    default: {
      const unreachable: never = read;
      return unreachable;
    }
  }
}
