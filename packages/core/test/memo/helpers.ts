import type { ColumnPlan } from '../../src/dbf/descriptors.js';

/** Memo file of `size` zero bytes with the given bytes written at the given offsets. */
export function memoFile(
  size: number,
  parts: ReadonlyArray<readonly [number, ArrayLike<number>]>,
): Uint8Array {
  const out = new Uint8Array(size);
  for (const [offset, bytes] of parts) out.set(bytes, offset);
  return out;
}

export function ascii(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}

export function u32be(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

export function u32le(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

/** A space-padded 10-byte ASCII memo pointer, as in dBASE III/IV `M` fields. */
export function asciiPointer(text: string): Uint8Array {
  const out = new Uint8Array(10).fill(0x20);
  out.set(ascii(text), 10 - text.length);
  return out;
}

export function memoPlan(name: string, length: number): ColumnPlan {
  return {
    column: {
      index: 0,
      name,
      sourceType: 'M',
      type: 'memo',
      length,
      decimals: 0,
      nullable: false,
    },
    recordOffset: 1,
    length,
    decode: 'M',
    nullBit: null,
  };
}
