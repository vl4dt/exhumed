import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { rulesFor } from '../../src/dbf/header.js';
import { readDbtBlock } from '../../src/memo/dbt.js';
import { makeMemoContext, resolveMemoValue } from '../../src/memo/resolve.js';
import type { Diagnostic } from '../../src/result.js';
import { ascii, asciiPointer, memoFile, memoPlan, u32le } from './helpers.js';

const SIG = [0xff, 0xff, 0x08, 0x00];

describe('readDbtBlock', () => {
  it('dbt-lone-1a-in-text: a single 0x1A is text, the 0x1A 0x1A pair ends it', () => {
    const text = [...ascii('ab'), 0x1a, ...ascii('cd')];
    const memo = makeSource(memoFile(1024, [[512, [...text, 0x1a, 0x1a]]]));
    const r = readDbtBlock(memo, 1);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(Array.from(r.value.data)).toEqual(text);
    expect(r.value.dataOffset).toBe(512);
    expect(r.value.text).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('dbt4-length-below-8: dBASE IV length under the 8-byte block header', () => {
    for (const declared of [0, 7]) {
      const memo = makeSource(memoFile(1024, [[512, [...SIG, ...u32le(declared)]]]));
      const r = readDbtBlock(memo, 1);
      expect(r.kind).toBe('invalid');
      if (r.kind !== 'invalid') return;
      expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_LENGTH_INVALID']);
      expect(r.diagnostics[0]?.offset).toBe(516);
    }
  });

  it('reads a dBASE IV block of declared length minus 8', () => {
    const memo = makeSource(memoFile(1024, [[512, [...SIG, ...u32le(8 + 3), ...ascii('xyz')]]]));
    const r = readDbtBlock(memo, 1);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(Array.from(r.value.data)).toEqual(ascii('xyz'));
    expect(r.value.dataOffset).toBe(520);
  });

  it('dBASE IV length of exactly 8 is an empty block with no diagnostic', () => {
    const memo = makeSource(memoFile(1024, [[512, [...SIG, ...u32le(8)]]]));
    const r = readDbtBlock(memo, 1);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value.data.length).toBe(0);
    expect(r.diagnostics).toEqual([]);
  });

  it('dBASE IV declared length past the end is MEMO_BLOCK_TRUNCATED with no data', () => {
    const memo = makeSource(memoFile(1024, [[512, [...SIG, ...u32le(5000)]]]));
    const r = readDbtBlock(memo, 1);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_BLOCK_TRUNCATED']);
  });

  it('a dBASE III block without a terminator pair runs to the end with MEMO_TERMINATOR_MISSING', () => {
    const memo = makeSource(memoFile(1024, [[512, ascii('no end')]]));
    const r = readDbtBlock(memo, 1);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.value.data.length).toBe(512);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_TERMINATOR_MISSING']);
    expect(r.diagnostics[0]?.offset).toBe(512);
  });

  it('a pointer at or past the end is MEMO_POINTER_OUT_OF_RANGE at the memo length', () => {
    const memo = makeSource(new Uint8Array(1024));
    for (const pointer of [2, 3, 1e9, Number.MAX_SAFE_INTEGER, -1, 1.5, NaN]) {
      const r = readDbtBlock(memo, pointer);
      expect(r.kind).toBe('invalid');
      if (r.kind !== 'invalid') return;
      expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_POINTER_OUT_OF_RANGE']);
      expect(r.diagnostics[0]?.offset).toBe(1024);
    }
  });

  it('never fails to return a result and keeps offsets in range, for any bytes and pointer', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 512, maxLength: 2048 }),
        fc.oneof(fc.nat(10), fc.integer(), fc.double()),
        (bytes, pointer) => {
          const before = bytes.slice();
          const memo = makeSource(bytes);
          const r = readDbtBlock(memo, pointer);
          expect(bytes).toEqual(before);
          const all: Diagnostic[] = r.kind === 'empty' ? [] : [...r.diagnostics];
          for (const d of all) {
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

describe('makeMemoContext (.dbt)', () => {
  const rules = rulesFor('DBASE_III');

  it('accepts a memo of at least 512 bytes', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(new Uint8Array(512), rules, [memoPlan('NOTES', 10)], out);
    expect(ctx.headerOk).toBe(true);
    expect(ctx.unusable).toBeNull();
    expect(out).toEqual([]);
  });

  it('a memo under 512 bytes gives one MEMO_HEADER_TRUNCATED per memo column', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(
      new Uint8Array(100),
      rules,
      [memoPlan('A', 10), memoPlan('B', 10)],
      out,
    );
    expect(ctx.headerOk).toBe(false);
    expect(out.map((d) => d.code)).toEqual(['MEMO_HEADER_TRUNCATED', 'MEMO_HEADER_TRUNCATED']);
    expect(out.map((d) => d.offset)).toEqual([100, 100]);
    expect(out[0]).not.toBe(out[1]);
    expect(ctx.unusable).toBe(out[0]);
  });
});

describe('resolveMemoValue (.dbt)', () => {
  const rules = rulesFor('DBASE_III');
  const dbf = makeSource(new Uint8Array(64));

  function ctxFor(memo: Uint8Array): ReturnType<typeof makeMemoContext> {
    return makeMemoContext(memo, rules, [memoPlan('NOTES', 10)], []);
  }

  it('memo-zero-length-block-vs-blank-pointer: empty block is "", blank pointer is empty', () => {
    // Block 1 starts with the terminator pair, so it holds zero bytes of text.
    const ctx = ctxFor(memoFile(1024, [[512, [0x1a, 0x1a]]]));

    const zeroLength = resolveMemoValue(ctx, asciiPointer('1'), 20, dbf, 'CP437', rules);
    expect(zeroLength).toEqual({ kind: 'value', value: '', diagnostics: [] });

    for (const blank of [
      new Uint8Array(10).fill(0x20),
      new Uint8Array(10),
      new Uint8Array(10).fill(0x30),
      new Uint8Array(0),
    ]) {
      expect(resolveMemoValue(ctx, blank, 20, dbf, 'CP437', rules)).toEqual({ kind: 'empty' });
    }
  });

  it('memo-zero-length-block-vs-blank-pointer: dBASE IV block of length 8 is ""', () => {
    const ctx = ctxFor(memoFile(1024, [[512, [...SIG, ...u32le(8)]]]));
    const r = resolveMemoValue(ctx, asciiPointer('1'), 20, dbf, 'CP437', rules);
    expect(r).toEqual({ kind: 'value', value: '', diagnostics: [] });
  });

  it('decodes block text with the table codepage', () => {
    const ctx = ctxFor(memoFile(1024, [[512, [0x80, 0x1a, 0x1a]]]));
    const r = resolveMemoValue(ctx, asciiPointer('1'), 20, dbf, 'CP437', rules);
    expect(r).toEqual({ kind: 'value', value: '\u00c7', diagnostics: [] });
  });

  it('a non-digit pointer is MEMO_POINTER_INVALID at the DBF offset', () => {
    const ctx = ctxFor(new Uint8Array(1024));
    const r = resolveMemoValue(ctx, asciiPointer('1x'), 33, dbf, 'CP437', rules);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_POINTER_INVALID']);
    expect(r.diagnostics[0]?.offset).toBe(33);
  });

  it('a pointer of more than 16 significant digits is MEMO_POINTER_OUT_OF_RANGE', () => {
    const ctx = ctxFor(new Uint8Array(1024));
    const r = resolveMemoValue(ctx, new Uint8Array(20).fill(0x39), 20, dbf, 'CP437', rules);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_POINTER_OUT_OF_RANGE']);
  });

  it('an unusable context returns the context diagnostic for a real pointer', () => {
    const out: Diagnostic[] = [];
    const ctx = makeMemoContext(new Uint8Array(10), rules, [memoPlan('NOTES', 10)], out);
    const r = resolveMemoValue(ctx, asciiPointer('1'), 20, dbf, 'CP437', rules);
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.diagnostics[0]).toBe(out[0]);
    // A blank pointer needs no memo, so it stays empty.
    expect(resolveMemoValue(ctx, asciiPointer(''), 20, dbf, 'CP437', rules)).toEqual({
      kind: 'empty',
    });
  });

  it('MEMO_CODEPAGE_UNMAPPABLE_BYTE offset is absolute in the memo buffer', () => {
    // CP1252 leaves 0x81 undefined.
    const ctx = ctxFor(memoFile(1024, [[512, [...ascii('ab'), 0x81, 0x1a, 0x1a]]]));
    const r = resolveMemoValue(ctx, asciiPointer('1'), 20, dbf, 'CP1252', rules);
    expect(r.kind).toBe('value');
    if (r.kind !== 'value') return;
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MEMO_CODEPAGE_UNMAPPABLE_BYTE']);
    expect(r.diagnostics[0]?.offset).toBe(514);
  });
});
