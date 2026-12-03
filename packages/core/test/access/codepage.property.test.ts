// Property 5 for Access text: codepage stability (R10.1, R10.3, R10.4, R10.5, R10.6).
// Jet3 expectations come from test/data/*.json through test/writer/codepage.ts. The Jet4
// encoders below are test-local and never ship. Pure Uint8Array code, no host APIs.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeJet3Text, decodeJet4Text, jet3CodepageFor } from '../../src/access/codepage.js';
import { decodeTextBytes } from '../../src/access/columns/text.js';
import { makeSource } from '../../src/bytes/source.js';
import type { Codepage } from '../../src/dbf/codepage/decode.js';
import {
  definedBytes,
  encodableChars,
  encode,
  WRITER_CODEPAGES,
  type WriterCodepage,
} from '../writer/codepage.js';
import cp437 from '../data/cp437.json';
import cp850 from '../data/cp850.json';
import cp852 from '../data/cp852.json';
import cp866 from '../data/cp866.json';
import cp1252 from '../data/cp1252.json';

const RUNS = { numRuns: 100 };
const REPLACEMENT = 0xfffd;

const REFERENCE: Readonly<Record<WriterCodepage, readonly (string | null)[]>> = {
  CP437: cp437,
  CP850: cp850,
  CP852: cp852,
  CP866: cp866,
  CP1252: cp1252,
};
const JET3_NUMBER: Readonly<Record<WriterCodepage, number>> = {
  CP437: 437,
  CP850: 850,
  CP852: 852,
  CP866: 866,
  CP1252: 1252,
};

/** Absolute offset of the value inside the buffer handed to the decoder. */
const arbPrefix = fc.integer({ min: 0, max: 8 });

function placed(bytes: Uint8Array, prefix: number): Uint8Array {
  const out = new Uint8Array(prefix + bytes.length + 3);
  out.fill(0xaa);
  out.set(bytes, prefix);
  return out;
}

function unitsToString(units: readonly number[]): string {
  let s = '';
  for (const u of units) s += String.fromCharCode(u);
  return s;
}

function utf16le(units: readonly number[]): number[] {
  const out: number[] = [];
  for (const u of units) out.push(u & 0xff, u >> 8);
  return out;
}

function isHigh(u: number): boolean {
  return u >= 0xd800 && u <= 0xdbff;
}
function isLow(u: number): boolean {
  return u >= 0xdc00 && u <= 0xdfff;
}

/** Independent reference: replace each unpaired surrogate unit with U+FFFD. */
function replaceLone(units: readonly number[]): { units: number[]; lone: number } {
  const out: number[] = [];
  let lone = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i] as number;
    const next = units[i + 1];
    if (isHigh(u) && next !== undefined && isLow(next)) {
      out.push(u, next);
      i++;
    } else if (isHigh(u) || isLow(u)) {
      out.push(REPLACEMENT);
      lone++;
    } else {
      out.push(u);
    }
  }
  return { units: out, lone };
}

// Generators. Code units are composed from arbitraries so shrinking works.
const arbNonSurrogateUnit = fc
  .integer({ min: 0, max: 0xffff })
  .filter((u) => !isHigh(u) && !isLow(u));
const arbPair = fc
  .tuple(fc.integer({ min: 0xd800, max: 0xdbff }), fc.integer({ min: 0xdc00, max: 0xdfff }))
  .map(([h, l]) => [h, l]);
/** Valid UTF-16: BMP units and well-formed surrogate pairs. */
const arbValidUnits = fc
  .array(
    fc.oneof(
      arbNonSurrogateUnit.map((u) => [u]),
      arbPair,
    ),
    { maxLength: 40 },
  )
  .map((parts) => parts.flat())
  .filter((u) => u[0] !== 0xfeff); // 0xFF 0xFE would read as the compressed marker
/** Any units, lone surrogates included. */
const arbAnyUnits = fc
  .array(
    fc.oneof(
      fc.integer({ min: 0, max: 0xffff }),
      fc.integer({ min: 0xd800, max: 0xdfff }),
      fc.integer({ min: 0x20, max: 0x7e }),
    ),
    { maxLength: 40 },
  )
  .filter((u) => u[0] !== 0xfeff);

/** Compressed-segment characters: Latin-1 range, no NUL (NUL is the toggle). */
const arbLatin1Char = fc.integer({ min: 0x01, max: 0xff });
/** Uncompressed-segment units with no zero byte, so they never act as a toggle. */
const arbNoZeroByteUnit = fc
  .integer({ min: 0x0101, max: 0xffff })
  .filter((u) => (u & 0xff) !== 0 && u >> 8 !== 0 && !isHigh(u) && !isLow(u));

/** Jackcess scheme: FF FE, then segments joined by 0x00, starting compressed. */
function encodeCompressed(segments: readonly (readonly number[])[]): Uint8Array {
  const out: number[] = [0xff, 0xfe];
  segments.forEach((seg, i) => {
    if (i > 0) out.push(0x00);
    if (i % 2 === 0) out.push(...seg);
    else out.push(...utf16le(seg));
  });
  return Uint8Array.from(out);
}

/** Segments alternate compressed, uncompressed, compressed, ... Empty segments are allowed. */
const arbSegments = fc
  .array(
    fc.tuple(
      fc.array(arbLatin1Char, { maxLength: 12 }),
      fc.array(arbNoZeroByteUnit, { maxLength: 8 }),
    ),
    {
      maxLength: 4,
    },
  )
  .map((pairs) => pairs.flatMap(([c, u]) => [c, u]));

describe('Jet3 codepage stability', () => {
  for (const cp of WRITER_CODEPAGES) {
    describe(cp, () => {
      // Feature: access-parser, Property 5: codepage stability
      // **Validates: Requirements 10.1**
      it('characters the codepage defines survive encode, then decode', () => {
        const arbText = fc
          .array(fc.constantFrom(...encodableChars(cp)), { maxLength: 60 })
          .map((chars) => chars.join(''));
        fc.assert(
          fc.property(arbText, arbPrefix, (text, prefix) => {
            const enc = encode(text, cp);
            expect(enc.ok).toBe(true);
            if (!enc.ok) return;
            const buf = placed(enc.bytes, prefix);
            const src = makeSource(buf);
            const sel = jet3CodepageFor(src, JET3_NUMBER[cp], 0x3c);
            expect(sel.diagnostic).toBeNull();
            expect(sel.codepage).toBe(cp);
            const r = decodeJet3Text(src, enc.bytes, prefix, sel.codepage);
            expect(r.text).toBe(text);
            expect(r.diagnostics).toEqual([]);
            // The same path through the column-level entry point.
            const viaColumn = decodeTextBytes(
              src,
              { engine: 'JET3', codepage: JET3_NUMBER[cp] },
              enc.bytes,
              prefix,
            );
            expect(viaColumn).toEqual(r);
          }),
          RUNS,
        );
      });

      // Feature: access-parser, Property 5: codepage stability
      // **Validates: Requirements 10.4**
      it('undefined bytes give U+FFFD at their positions and one diagnostic at the first', () => {
        const defined = new Set(definedBytes(cp));
        fc.assert(
          fc.property(fc.uint8Array({ maxLength: 80 }), arbPrefix, (bytes, prefix) => {
            const buf = placed(bytes, prefix);
            const src = makeSource(buf);
            const r = decodeJet3Text(src, bytes, prefix, cp as Codepage);
            const ref = REFERENCE[cp];
            let expected = '';
            let first = -1;
            bytes.forEach((b, i) => {
              if (defined.has(b)) {
                expected += ref[b] as string;
              } else {
                expected += '\uFFFD';
                if (first < 0) first = i;
              }
            });
            expect(r.text).toBe(expected);
            if (first < 0) {
              expect(r.diagnostics).toEqual([]);
            } else {
              expect(r.diagnostics.map((d) => d.code)).toEqual(['MDB_CODEPAGE_UNMAPPABLE_BYTE']);
              const d = r.diagnostics[0];
              expect(d?.offset).toBe(prefix + first);
              expect(d?.offset).toBeGreaterThanOrEqual(0);
              expect(d?.offset).toBeLessThanOrEqual(buf.length);
            }
            // Repeat run is identical and the input is untouched.
            const copy = bytes.slice();
            expect(decodeJet3Text(src, bytes, prefix, cp as Codepage)).toEqual(r);
            expect(Array.from(bytes)).toEqual(Array.from(copy));
          }),
          RUNS,
        );
      });
    });
  }

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.1**
  it('a codepage number outside the supported set gives CP1252 and MDB_CODEPAGE_UNSUPPORTED', () => {
    const supported = new Set([437, 850, 852, 866, 1252]);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffff }).filter((n) => !supported.has(n)),
        fc.uint8Array({ maxLength: 40 }),
        (num, bytes) => {
          const src = makeSource(placed(bytes, 0));
          const sel = jet3CodepageFor(src, num, 0x3c);
          expect(sel.codepage).toBe('CP1252');
          expect(sel.diagnostic?.code).toBe('MDB_CODEPAGE_UNSUPPORTED');
          expect(sel.diagnostic?.offset).toBe(Math.min(0x3c, src.length));
          const viaColumn = decodeTextBytes(src, { engine: 'JET3', codepage: num }, bytes, 0);
          expect(viaColumn.text).toBe(decodeJet3Text(src, bytes, 0, 'CP1252').text);
          expect(viaColumn.diagnostics.map((d) => d.code)).not.toContain(
            'MDB_CODEPAGE_UNSUPPORTED',
          );
        },
      ),
      RUNS,
    );
  });
});

describe('Jet4 text stability', () => {
  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.3**
  it('uncompressed UCS-2LE of BMP characters and surrogate pairs decodes back exactly', () => {
    fc.assert(
      fc.property(arbValidUnits, arbPrefix, (units, prefix) => {
        const bytes = Uint8Array.from(utf16le(units));
        const src = makeSource(placed(bytes, prefix));
        const r = decodeJet4Text(src, bytes, prefix);
        expect(r.text).toBe(unitsToString(units));
        expect(r.diagnostics).toEqual([]);
        const viaColumn = decodeTextBytes(src, { engine: 'JET4', codepage: 1252 }, bytes, prefix);
        expect(viaColumn).toEqual(r);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.3**
  it('compressed Latin-1 text (FF FE marker) decodes back exactly', () => {
    fc.assert(
      fc.property(fc.array(arbLatin1Char, { maxLength: 60 }), arbPrefix, (chars, prefix) => {
        const bytes = encodeCompressed([chars]);
        const src = makeSource(placed(bytes, prefix));
        const r = decodeJet4Text(src, bytes, prefix);
        expect(r.text).toBe(unitsToString(chars));
        expect(r.diagnostics).toEqual([]);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.3**
  it('compressed text with 0x00 toggles into uncompressed segments decodes back exactly', () => {
    fc.assert(
      fc.property(arbSegments, arbPrefix, (segments, prefix) => {
        const bytes = encodeCompressed(segments);
        const src = makeSource(placed(bytes, prefix));
        const r = decodeJet4Text(src, bytes, prefix);
        expect(r.text).toBe(segments.map(unitsToString).join(''));
        expect(r.diagnostics).toEqual([]);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.5**
  it('unpaired surrogates become U+FFFD with one MDB_TEXT_UNPAIRED_SURROGATE at the value start', () => {
    fc.assert(
      fc.property(arbAnyUnits, arbPrefix, (units, prefix) => {
        const bytes = Uint8Array.from(utf16le(units));
        const buf = placed(bytes, prefix);
        const src = makeSource(buf);
        const ref = replaceLone(units);
        const r = decodeJet4Text(src, bytes, prefix);
        expect(r.text).toBe(unitsToString(ref.units));
        if (ref.lone === 0) {
          expect(r.diagnostics).toEqual([]);
        } else {
          expect(r.diagnostics.map((d) => d.code)).toEqual(['MDB_TEXT_UNPAIRED_SURROGATE']);
          expect(r.diagnostics[0]?.offset).toBe(prefix);
        }
        expect(decodeJet4Text(src, bytes, prefix)).toEqual(r);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.6**
  it('an odd trailing byte becomes U+FFFD with one MDB_TEXT_TRAILING_BYTE at its offset', () => {
    fc.assert(
      fc.property(
        arbAnyUnits,
        fc.integer({ min: 0, max: 255 }),
        arbPrefix,
        (units, extra, prefix) => {
          const bytes = Uint8Array.from([...utf16le(units), extra]);
          const src = makeSource(placed(bytes, prefix));
          const ref = replaceLone([...units, REPLACEMENT]);
          const r = decodeJet4Text(src, bytes, prefix);
          expect(r.text).toBe(unitsToString(ref.units));
          const codes = r.diagnostics.map((d) => d.code);
          expect(codes.filter((c) => c === 'MDB_TEXT_TRAILING_BYTE').length).toBe(1);
          const trailing = r.diagnostics.find((d) => d.code === 'MDB_TEXT_TRAILING_BYTE');
          expect(trailing?.offset).toBe(prefix + bytes.length - 1);
          const lone = codes.filter((c) => c === 'MDB_TEXT_UNPAIRED_SURROGATE').length;
          expect(lone).toBe(ref.lone > 0 ? 1 : 0);
          expect(codes.length).toBe(1 + lone);
        },
      ),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5: codepage stability
  // **Validates: Requirements 10.3, 10.5, 10.6**
  it('arbitrary bytes: stable output, input unchanged, offsets inside the buffer', () => {
    const arbBytes = fc.oneof(
      fc.uint8Array({ maxLength: 80 }),
      fc.uint8Array({ maxLength: 80 }).map((b) => Uint8Array.from([0xff, 0xfe, ...b])),
    );
    fc.assert(
      fc.property(arbBytes, arbPrefix, (bytes, prefix) => {
        const buf = placed(bytes, prefix);
        const src = makeSource(buf);
        const copy = bytes.slice();
        const a = decodeJet4Text(src, bytes, prefix);
        const b = decodeJet4Text(src, bytes, prefix);
        expect(b).toEqual(a);
        expect(Array.from(bytes)).toEqual(Array.from(copy));
        for (const d of a.diagnostics) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(buf.length);
        }
        // No lone surrogate survives into the output.
        const units = Array.from({ length: a.text.length }, (_, i) => a.text.charCodeAt(i));
        expect(replaceLone(units).lone).toBe(0);
      }),
      RUNS,
    );
  });
});
