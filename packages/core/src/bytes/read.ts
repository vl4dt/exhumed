import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import { makeDiag } from './diag.js';
import type { Source } from './source.js';

export type Read<T> = { ok: true; value: T } | { ok: false; diagnostic: Diagnostic };

// codes.ts has no generic read-overrun code, so every reader takes the code of the
// condition the caller is checking. All DataView getters are confined to this file.

/** Returns a diagnostic when [offset, offset + length) is not inside the buffer. */
function check(
  src: Source,
  offset: number,
  length: number,
  code: DiagnosticCode,
): Diagnostic | undefined {
  if (
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(length) &&
    offset >= 0 &&
    length >= 0 &&
    offset + length <= src.length
  ) {
    return undefined;
  }
  const valid =
    Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset >= 0 && length >= 0;
  const found = valid
    ? String(Math.max(0, src.length - offset))
    : `invalid offset ${String(offset)} or length ${String(length)} (buffer length ${String(src.length)})`;
  return makeDiag(src, code, offset, String(length), found);
}

function fail<T>(diagnostic: Diagnostic): Read<T> {
  return { ok: false, diagnostic };
}

export function readU8(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 1, code);
  return d ? fail(d) : { ok: true, value: src.view.getUint8(offset) };
}

export function readU16LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 2, code);
  return d ? fail(d) : { ok: true, value: src.view.getUint16(offset, true) };
}

export function readU32LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 4, code);
  return d ? fail(d) : { ok: true, value: src.view.getUint32(offset, true) };
}

export function readI16LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 2, code);
  return d ? fail(d) : { ok: true, value: src.view.getInt16(offset, true) };
}

export function readI32LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 4, code);
  return d ? fail(d) : { ok: true, value: src.view.getInt32(offset, true) };
}

export function readF32LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 4, code);
  return d ? fail(d) : { ok: true, value: src.view.getFloat32(offset, true) };
}

export function readF64LE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 8, code);
  return d ? fail(d) : { ok: true, value: src.view.getFloat64(offset, true) };
}

export function readI64LE(src: Source, offset: number, code: DiagnosticCode): Read<bigint> {
  const d = check(src, offset, 8, code);
  return d ? fail(d) : { ok: true, value: src.view.getBigInt64(offset, true) };
}

export function readU16BE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 2, code);
  return d ? fail(d) : { ok: true, value: src.view.getUint16(offset, false) };
}

export function readU32BE(src: Source, offset: number, code: DiagnosticCode): Read<number> {
  const d = check(src, offset, 4, code);
  return d ? fail(d) : { ok: true, value: src.view.getUint32(offset, false) };
}

/**
 * Returns a view (`subarray`) of the input. Callers that store the bytes in output must copy
 * with `slice` so the result does not alias the input (R11.6).
 */
export function sliceBytes(
  src: Source,
  offset: number,
  length: number,
  code: DiagnosticCode,
): Read<Uint8Array> {
  const d = check(src, offset, length, code);
  return d ? fail(d) : { ok: true, value: src.bytes.subarray(offset, offset + length) };
}
