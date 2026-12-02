import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { rulesFor } from '../../src/dbf/header.js';
import { readFptBlock } from '../../src/memo/fpt.js';
import { makeMemoContext, resolveMemoValue } from '../../src/memo/resolve.js';
import type { Diagnostic } from '../../src/result.js';
import { ascii, asciiPointer, memoFile, memoPlan, u32be, u32le } from './helpers.js';

/** `.fpt` with block size 64: header block 0, further blocks at multiples of 64. */
function fpt(
  size: number,
  blockSize: number,
  blocks: ReadonlyArray<readonly [number, ArrayLike<number>]>,
): Uint8Array {
  return memoFile(size, [[6, [(blockSize >> 8) & 0xff, blockSize & 0xff]], ...blocks]);
}

function block(type: number, data: number[]): number[] {
  return [...u32be(type), ...u32be(data.length), ...data];
}

describe('readFptBlock', () => {
  it('reads a text block of declared length', () => {
    const memo = makeSource(fpt(256, 64, [[64, block(1, ascii('hello'))]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(Array.from(r.value.data)).toEqual(ascii('hello'));
    expect(r.value.dataOffset).toBe(72);
    expect(r.value.text).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('a non-text type returns bytes with MEMO_BLOCK_NOT_TEXT at the block start', () => {
    const memo = makeSource(fpt(256, 64, [[64, block(0, [1, 2, 3])]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value.text).toBe(false);
    expect(Array.from(r.value.data)).toEqual([1, 2, 3]);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_NOT_TEXT']);
    expect(r.diagnostics[0]?.offset).toBe(64);
  });

  it('fpt-block-past-end: declared length beyond the memo is MEMO_BLOCK_TRUNCATED, no data', () => {
    const memo = makeSource(fpt(128, 64, [[64, [...u32be(1), ...u32be(1000), ...ascii('abc')]]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_TRUNCATED']);
    expect(r.diagnostics[0]?.offset).toBe(72);
  });

  it('fpt-block-past-end: a block header cut short is MEMO_BLOCK_TRUNCATED at the block start', () => {
    const memo = makeSource(fpt(70, 64, []));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_TRUNCATED']);
    expect(r.diagnostics[0]?.offset).toBe(64);
  });

  it('fpt-block-past-end: a length of 0xFFFFFFFF does not overrun', () => {
    const memo = makeSource(fpt(128, 64, [[64, [...u32be(1), ...u32be(0xffffffff)]]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_TRUNCATED']);
  });

  it('fpt-block-past-end: a pointer at or past the end is MEMO_POINTER_OUT_OF_RANGE at the length', () => {
    const memo = makeSource(fpt(128, 64, []));
    for (const pointer of [2, 3, 1e12, Number.MAX_SAFE_INTEGER]) {
      const r = readFptBlock(memo, pointer, 64);
      expect(r.kind).toBe('invalid');
      if (r.kind !== 'invalid') return;
      expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_POINTER_OUT_OF_RANGE']);
      expect(r.diagnostics[0]?.offset).toBe(128);
    }
  });

  it('a zero-length text block is an empty block with no diagnostic', () => {
    const memo = makeSource(fpt(128, 64, [[64, block(1, [])]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value.data.length).toBe(0);
    expect(r.value.text).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('a zero-length non-text block is empty bytes with no diagnostic', () => {
    const memo = makeSource(fpt(128, 64, [[64, block(0, [])]]));
    const r = readFptBlock(memo, 1, 64);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value.text).toBe(false);
    expect(r.value.data.length).toBe(0);
    expect(r.diagnostics).toEqual([]);
  });

  it('keeps offsets in range and never mutates the memo, for any bytes, block size and pointer', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 8, maxLength: 512 }),
        fc.integer({ min: 1, max: 65535 }),
        fc.oneof(fc.nat(20), fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })),
        (bytes, blockSize, pointer) => {
          const before = bytes.slice();
          const r = readFptBlock(makeSource(bytes), pointer, blockSize);
          expect(bytes).toEqual(before);
          if (r.kind === 'empty') return;
          for (const d of r.diagnostics) {
            expect(d.offset).toBeGreaterThanOrEqual(0);
            expect(d.offset).toBeLessThanOrEqual(bytes.length);
          }
          if (r.kind === 'value') {
            expect(r.value.dataOffset + r.value.data.length).toBeLessThanOrEqual(bytes.length);
          }
        },
      ),
    );
  });
});

describe('makeMemoContext (.fpt)', () => {
  const rules = rulesFor('VFP');

  it('reads the big-endian block size at offset 6', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(fpt(512, 0x0140, []), rules, [memoPlan('NOTES', 4)], out);
    expect(ctx.headerOk).toBe(true);
    expect(ctx.fptBlockSize).toBe(0x0140);
    expect(out).toEqual([]);
  });

  it('fpt-zero-block-size: gives MEMO_BLOCK_SIZE_INVALID at offset 6, once per memo column', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(fpt(512, 0, []), rules, [memoPlan('A', 4), memoPlan('B', 4)], out);
    expect(ctx.headerOk).toBe(false);
    expect(ctx.fptBlockSize).toBeNull();
    expect(out.map((d) => d.code)).toEqual(['MEMO_BLOCK_SIZE_INVALID', 'MEMO_BLOCK_SIZE_INVALID']);
    expect(out.map((d) => d.offset)).toEqual([6, 6]);
  });

  it('fpt-zero-block-size: a real pointer then resolves to invalid carrying the context diagnostic', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(fpt(512, 0, []), rules, [memoPlan('A', 4)], out);
    const dbf = makeSource(new Uint8Array(64));
    const r = resolveMemoValue(ctx, new Uint8Array(u32le(1)), 40, dbf, 'CP437', rules);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics[0]).toBe(out[0]);
    expect(r.diagnostics[0]?.code).toBe('MEMO_BLOCK_SIZE_INVALID');
  });

  it('a memo under 8 bytes is MEMO_HEADER_TRUNCATED at the memo length', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(new Uint8Array(5), rules, [memoPlan('A', 4)], out);
    expect(ctx.headerOk).toBe(false);
    expect(out.map((d) => d.code)).toEqual(['MEMO_HEADER_TRUNCATED']);
    expect(out[0]?.offset).toBe(5);
  });
});

describe('resolveMemoValue (.fpt)', () => {
  const vfp = rulesFor('VFP');
  const fox = rulesFor('FOXPRO_2');
  const dbf = makeSource(new Uint8Array(64));

  it('memo-zero-length-block-vs-blank-pointer: VFP binary pointers, zero pointer is empty, zero-length block is ""', () => {
    const memo = fpt(256, 64, [[64, block(1, [])]]);
    const ctx = makeMemoContext(memo, vfp, [memoPlan('NOTES', 4)], []);

    const zeroPointer = resolveMemoValue(ctx, new Uint8Array(u32le(0)), 40, dbf, 'CP437', vfp);
    expect(zeroPointer).toEqual({ kind: 'empty' });

    const zeroLength = resolveMemoValue(ctx, new Uint8Array(u32le(1)), 40, dbf, 'CP437', vfp);
    expect(zeroLength).toEqual({ kind: 'value', value: '', diagnostics: [] });
  });

  it('memo-zero-length-block-vs-blank-pointer: ASCII pointers on FoxPro 2', () => {
    const memo = fpt(256, 64, [[64, block(1, [])]]);
    const ctx = makeMemoContext(memo, fox, [memoPlan('NOTES', 10)], []);

    expect(resolveMemoValue(ctx, asciiPointer(''), 40, dbf, 'CP437', fox)).toEqual({
      kind: 'empty',
    });
    expect(resolveMemoValue(ctx, asciiPointer('1'), 40, dbf, 'CP437', fox)).toEqual({
      kind: 'value',
      value: '',
      diagnostics: [],
    });
  });

  it('memo-zero-length-block-vs-blank-pointer: a zero-length non-text block is an empty Uint8Array', () => {
    const memo = fpt(256, 64, [[64, block(0, [])]]);
    const ctx = makeMemoContext(memo, vfp, [memoPlan('NOTES', 4)], []);
    const r = resolveMemoValue(ctx, new Uint8Array(u32le(1)), 40, dbf, 'CP437', vfp);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value).toBeInstanceOf(Uint8Array);
    expect((r.value as Uint8Array).length).toBe(0);
    expect(r.diagnostics).toEqual([]);
  });

  it('a non-text block is returned as a copy, not a view of the memo', () => {
    const bytes = fpt(256, 64, [[64, block(0, [9, 8, 7])]]);
    const ctx = makeMemoContext(bytes, vfp, [memoPlan('NOTES', 4)], []);
    const r = resolveMemoValue(ctx, new Uint8Array(u32le(1)), 40, dbf, 'CP437', vfp);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value' || typeof r.value === 'string') return;
    expect(Array.from(r.value)).toEqual([9, 8, 7]);
    expect(r.value.buffer).not.toBe(bytes.buffer);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_NOT_TEXT']);
  });

  it('fpt-block-past-end: resolves to invalid with MEMO_BLOCK_TRUNCATED', () => {
    const memo = fpt(128, 64, [[64, [...u32be(1), ...u32be(1000)]]]);
    const ctx = makeMemoContext(memo, vfp, [memoPlan('NOTES', 4)], []);
    const r = resolveMemoValue(ctx, new Uint8Array(u32le(1)), 40, dbf, 'CP437', vfp);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_TRUNCATED']);
  });
});
