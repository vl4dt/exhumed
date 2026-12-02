import { makeSource, type Source } from '../../../src/bytes/source.js';
import type { Decoded } from '../../../src/dbf/fields/decoded.js';
import type { Diagnostic } from '../../../src/result.js';

/** Bytes of an ASCII string. */
export function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

export const LEAD = 7;

export interface Placed {
  src: Source;
  field: Uint8Array;
  offset: number;
}

/**
 * Places `field` at a non-zero absolute offset inside a larger buffer, so a decoder that
 * reports a relative offset, or reads from the wrong base, is detected.
 */
export function place(field: Uint8Array): Placed {
  const buf = new Uint8Array(LEAD + field.length + 3).fill(0xee);
  buf.set(field, LEAD);
  const src = makeSource(buf);
  return { src, field: src.bytes.subarray(LEAD, LEAD + field.length), offset: LEAD };
}

export function codesOf(d: Decoded<unknown>): string[] {
  if (d.kind === 'empty') return [];
  return d.diagnostics.map((x: Diagnostic) => x.code);
}

export function le32(value: number): number[] {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, value, true);
  return [...b];
}

export function le64(value: bigint): number[] {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, value, true);
  return [...b];
}
