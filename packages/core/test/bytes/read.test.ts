import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import {
  readF32LE,
  readF64LE,
  readI16LE,
  readI32LE,
  readI64LE,
  readU16BE,
  readU16LE,
  readU32BE,
  readU32LE,
  readU8,
  sliceBytes,
  type Read,
} from '../../src/bytes/read.js';
import type { Source } from '../../src/bytes/source.js';
import type { DiagnosticCode } from '../../src/codes.js';

const CODE: DiagnosticCode = 'DBF_HEADER_TRUNCATED';

type Reader = (src: Source, offset: number, code: DiagnosticCode) => Read<unknown>;

const FIXED: ReadonlyArray<{ name: string; width: number; read: Reader }> = [
  { name: 'readU8', width: 1, read: readU8 },
  { name: 'readU16LE', width: 2, read: readU16LE },
  { name: 'readU32LE', width: 4, read: readU32LE },
  { name: 'readI16LE', width: 2, read: readI16LE },
  { name: 'readI32LE', width: 4, read: readI32LE },
  { name: 'readF32LE', width: 4, read: readF32LE },
  { name: 'readF64LE', width: 8, read: readF64LE },
  { name: 'readI64LE', width: 8, read: readI64LE },
  { name: 'readU16BE', width: 2, read: readU16BE },
  { name: 'readU32BE', width: 4, read: readU32BE },
];

const arbBytes = fc.uint8Array({ maxLength: 64 });

// Valid, negative, fractional, non-finite, and huge values.
const arbOffset = fc.oneof(
  fc.integer({ min: -8, max: 80 }),
  fc.integer(),
  fc.double({ noDefaultInfinity: false, noNaN: false }),
  fc.constantFrom(
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER + 1,
    Number.MAX_VALUE,
    -0,
    0.5,
    -1,
  ),
);

const arbLength = fc.oneof(arbOffset, fc.integer({ min: 0, max: 80 }));

function inBounds(offset: number, length: number, total: number): boolean {
  return (
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(length) &&
    offset >= 0 &&
    length >= 0 &&
    offset + length <= total
  );
}

describe('bounds-checked readers', () => {
  for (const { name, width, read } of FIXED) {
    describe(name, () => {
      it('never throws, fails exactly when out of bounds, and reports an in-range offset', () => {
        fc.assert(
          fc.property(arbBytes, arbOffset, (bytes, offset) => {
            const src = makeSource(bytes);
            const result = read(src, offset, CODE);
            if (inBounds(offset, width, bytes.length)) {
              expect(result.ok).toBe(true);
            } else {
              expect(result.ok).toBe(false);
              if (!result.ok) {
                const d = result.diagnostic;
                expect(d.code).toBe(CODE);
                expect(Number.isInteger(d.offset)).toBe(true);
                expect(d.offset).toBeGreaterThanOrEqual(0);
                expect(d.offset).toBeLessThanOrEqual(bytes.length);
                expect(d.expected).not.toBe('');
                expect(d.found).not.toBe('');
              }
            }
          }),
        );
      });
    });
  }

  describe('sliceBytes', () => {
    it('never throws, fails exactly when out of bounds, and reports an in-range offset', () => {
      fc.assert(
        fc.property(arbBytes, arbOffset, arbLength, (bytes, offset, length) => {
          const src = makeSource(bytes);
          const result = sliceBytes(src, offset, length, CODE);
          if (inBounds(offset, length, bytes.length)) {
            expect(result.ok).toBe(true);
            if (result.ok) {
              // `toBe` uses Object.is, so a generated length of -0 must be normalised.
              expect(result.value.length).toBe(length + 0);
              expect(Array.from(result.value)).toEqual(
                Array.from(bytes.slice(offset, offset + length)),
              );
            }
          } else {
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.diagnostic.code).toBe(CODE);
              expect(Number.isInteger(result.diagnostic.offset)).toBe(true);
              expect(result.diagnostic.offset).toBeGreaterThanOrEqual(0);
              expect(result.diagnostic.offset).toBeLessThanOrEqual(bytes.length);
            }
          }
        }),
      );
    });
  });

  describe('values and endianness', () => {
    it('reads each width at an in-bounds offset with the stated byte order', () => {
      fc.assert(
        fc.property(fc.uint8Array({ minLength: 8, maxLength: 32 }), fc.nat(24), (bytes, raw) => {
          const o = raw % (bytes.length - 7);
          const src = makeSource(bytes);
          const ref = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const value = <T>(r: Read<T>): T | undefined => (r.ok ? r.value : undefined);
          expect(value(readU8(src, o, CODE))).toBe(ref.getUint8(o));
          expect(value(readU16LE(src, o, CODE))).toBe(ref.getUint16(o, true));
          expect(value(readU16BE(src, o, CODE))).toBe(ref.getUint16(o, false));
          expect(value(readU32LE(src, o, CODE))).toBe(ref.getUint32(o, true));
          expect(value(readU32BE(src, o, CODE))).toBe(ref.getUint32(o, false));
          expect(value(readI16LE(src, o, CODE))).toBe(ref.getInt16(o, true));
          expect(value(readI32LE(src, o, CODE))).toBe(ref.getInt32(o, true));
          const f32 = value(readF32LE(src, o, CODE));
          const g32 = ref.getFloat32(o, true);
          expect(Object.is(f32, g32) || (Number.isNaN(f32) && Number.isNaN(g32))).toBe(true);
          expect(value(readI64LE(src, o, CODE))).toBe(ref.getBigInt64(o, true));
          const f = value(readF64LE(src, o, CODE));
          const g = ref.getFloat64(o, true);
          expect(Object.is(f, g) || (Number.isNaN(f) && Number.isNaN(g))).toBe(true);
        }),
      );
    });

    it('reads relative to the start of a subarray, not the underlying buffer', () => {
      fc.assert(
        fc.property(
          fc.uint8Array({ minLength: 4, maxLength: 16 }),
          fc.uint8Array({ maxLength: 8 }),
          fc.uint8Array({ maxLength: 8 }),
          (body, pre, post) => {
            const all = new Uint8Array(pre.length + body.length + post.length);
            all.set(pre, 0);
            all.set(body, pre.length);
            all.set(post, pre.length + body.length);
            const view = all.subarray(pre.length, pre.length + body.length);
            const a = readU32LE(makeSource(view), 0, CODE);
            const b = readU32LE(makeSource(body), 0, CODE);
            expect(a).toEqual(b);
            // One past the end of the view fails even when the parent buffer has more bytes.
            expect(readU8(makeSource(view), body.length, CODE).ok).toBe(false);
          },
        ),
      );
    });
  });

  describe('known values', () => {
    it('u16 little-endian and big-endian differ on the same bytes', () => {
      const src = makeSource(new Uint8Array([0x01, 0x02]));
      expect(readU16LE(src, 0, CODE)).toEqual({ ok: true, value: 0x0201 });
      expect(readU16BE(src, 0, CODE)).toEqual({ ok: true, value: 0x0102 });
    });

    it('i16 little-endian is signed', () => {
      const src = makeSource(new Uint8Array([0xff, 0xff, 0x00, 0x80, 0x34, 0x12]));
      expect(readI16LE(src, 0, CODE)).toEqual({ ok: true, value: -1 });
      expect(readI16LE(src, 2, CODE)).toEqual({ ok: true, value: -32768 });
      expect(readI16LE(src, 4, CODE)).toEqual({ ok: true, value: 0x1234 });
    });

    it('f32 little-endian reads IEEE 754 single precision', () => {
      // 1.5 = 0x3FC00000, -2 = 0xC0000000.
      const src = makeSource(new Uint8Array([0x00, 0x00, 0xc0, 0x3f, 0x00, 0x00, 0x00, 0xc0]));
      expect(readF32LE(src, 0, CODE)).toEqual({ ok: true, value: 1.5 });
      expect(readF32LE(src, 4, CODE)).toEqual({ ok: true, value: -2 });
    });

    it('i16 and f32 reject a buffer one byte short of the read width', () => {
      const short16 = readI16LE(makeSource(new Uint8Array(1)), 0, 'DBF_RECORD_TRUNCATED');
      expect(short16.ok).toBe(false);
      if (!short16.ok) {
        expect(short16.diagnostic.code).toBe('DBF_RECORD_TRUNCATED');
        expect(short16.diagnostic.offset).toBe(0);
      }
      const short32 = readF32LE(makeSource(new Uint8Array(3)), 0, CODE);
      expect(short32.ok).toBe(false);
      if (!short32.ok) {
        expect(short32.diagnostic.code).toBe(CODE);
        expect(short32.diagnostic.offset).toBe(0);
      }
    });

    it('i16 and f32 reject an offset past the end and read the last valid position', () => {
      const src = makeSource(new Uint8Array(6));
      expect(readI16LE(src, 4, CODE).ok).toBe(true);
      expect(readI16LE(src, 5, CODE).ok).toBe(false);
      expect(readF32LE(src, 2, CODE).ok).toBe(true);
      expect(readF32LE(src, 3, CODE).ok).toBe(false);
      const far = readF32LE(src, 100, CODE);
      expect(far.ok).toBe(false);
      if (!far.ok) expect(far.diagnostic.offset).toBe(6);
    });

    it('an empty buffer fails every read at offset 0', () => {
      const src = makeSource(new Uint8Array(0));
      const r = readU8(src, 0, CODE);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.diagnostic.offset).toBe(0);
    });

    it('a zero-length slice at the end of the buffer succeeds', () => {
      const src = makeSource(new Uint8Array(3));
      const r = sliceBytes(src, 3, 0, CODE);
      expect(r.ok).toBe(true);
    });

    it('a read past the end reports the buffer length as the offset', () => {
      const src = makeSource(new Uint8Array(3));
      const r = readU32LE(src, 100, CODE);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.diagnostic.offset).toBe(3);
    });

    it('the diagnostic carries the code the caller supplied', () => {
      const src = makeSource(new Uint8Array(0));
      const r = readU16LE(src, 0, 'DBF_RECORD_TRUNCATED');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.diagnostic.code).toBe('DBF_RECORD_TRUNCATED');
    });
  });
});
