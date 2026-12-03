import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { rulesFor } from '../../src/dbf/header.js';
import {
  VFP_BACKLINK_LENGTH,
  checkRemainder,
  reconcile,
  type ComputedLayout,
} from '../../src/dbf/layout.js';
import type { Family } from '../../src/dbf/types.js';

type Declared = { recordCount: number; headerLength: number; recordLength: number };

const EOF = 0x1a;

/** Builds an input of `length` bytes. Bytes in `at` are placed at their offsets, the rest are 0x41. */
function input(length: number, at: Record<number, number> = {}): Uint8Array {
  const bytes = new Uint8Array(length).fill(0x41);
  for (const [offset, value] of Object.entries(at)) bytes[Number(offset)] = value;
  return bytes;
}

function run(
  length: number,
  declared: Declared,
  terminatorOffset: number,
  recordLength: number,
  family: Family = 'DBASE_III',
) {
  return reconcile(
    makeSource(input(length)),
    declared,
    terminatorOffset,
    recordLength,
    rulesFor(family),
  );
}

function codes(diagnostics: { code: string }[]): string[] {
  return diagnostics.map((d) => d.code);
}

function layout(overrides: Partial<ComputedLayout> = {}): ComputedLayout {
  return {
    headerLength: 33,
    recordLength: 10,
    recordCount: 2,
    headerTruncated: false,
    ...overrides,
  };
}

describe('reconcile', () => {
  it('derives count from the buffer and ignores a declared count of 0xFFFFFFFF (R6.3, R11.8)', () => {
    // Header 33 bytes, record length 10, three whole records: 33 + 30 = 63.
    const r = run(63, { recordCount: 0xffffffff, headerLength: 33, recordLength: 10 }, 32, 10);
    expect(r.computed).toEqual({
      headerLength: 33,
      recordLength: 10,
      recordCount: 3,
      headerTruncated: false,
    });
    expect(codes(r.diagnostics)).toEqual(['DBF_RECORD_COUNT_MISMATCH']);
    const d = r.diagnostics[0];
    expect(d?.offset).toBe(4);
    expect(d?.expected).toBe('3');
    expect(d?.found).toBe('4294967295');
  });

  it('uses the terminator offset when the declared header length is smaller (R6.1, R6.4, R6.5)', () => {
    // Terminator at 97 gives header length 98. Declared says 32.
    const r = run(98 + 20, { recordCount: 2, headerLength: 32, recordLength: 10 }, 97, 10);
    expect(r.computed.headerLength).toBe(98);
    expect(r.computed.recordCount).toBe(2);
    expect(codes(r.diagnostics)).toEqual(['DBF_HEADER_LENGTH_MISMATCH']);
    const d = r.diagnostics[0];
    expect(d?.offset).toBe(8);
    expect(d?.expected).toBe('98');
    expect(d?.found).toBe('32');
  });

  it('uses the terminator offset when the declared header length is larger on a non-VFP file (R6.1, R6.4)', () => {
    const r = run(98 + 20, { recordCount: 2, headerLength: 400, recordLength: 10 }, 97, 10);
    expect(r.computed.headerLength).toBe(98);
    expect(codes(r.diagnostics)).toEqual(['DBF_HEADER_LENGTH_MISMATCH']);
  });

  it('vfp-without-backlink: declared header length equal to the terminator end is kept (R6.1, R6.6)', () => {
    const r = run(98 + 20, { recordCount: 2, headerLength: 98, recordLength: 10 }, 97, 10, 'VFP');
    expect(r.computed.headerLength).toBe(98);
    expect(r.computed.recordCount).toBe(2);
    expect(r.diagnostics).toEqual([]);
  });

  it('vfp-with-backlink: declared header length other than the terminator end adds 263 (R6.1)', () => {
    const headerLength = 98 + VFP_BACKLINK_LENGTH;
    const r = run(
      headerLength + 20,
      { recordCount: 2, headerLength, recordLength: 10 },
      97,
      10,
      'VFP',
    );
    expect(VFP_BACKLINK_LENGTH).toBe(263);
    expect(r.computed.headerLength).toBe(361);
    expect(r.computed.recordCount).toBe(2);
    expect(r.diagnostics).toEqual([]);
  });

  it('vfp with a declared header length matching neither case still computes +263 and reports it (R6.1, R6.4)', () => {
    const r = run(361 + 20, { recordCount: 2, headerLength: 5, recordLength: 10 }, 97, 10, 'VFP');
    expect(r.computed.headerLength).toBe(361);
    expect(codes(r.diagnostics)).toEqual(['DBF_HEADER_LENGTH_MISMATCH']);
    expect(r.diagnostics[0]?.expected).toBe('361');
    expect(r.diagnostics[0]?.found).toBe('5');
  });

  it('does not apply the backlink rule to other families (R6.1)', () => {
    for (const family of ['DBASE_III', 'DBASE_IV', 'FOXPRO_2', 'UNKNOWN'] as const) {
      const r = run(98 + 20, { recordCount: 2, headerLength: 5, recordLength: 10 }, 97, 10, family);
      expect(r.computed.headerLength).toBe(98);
    }
  });

  it('reports a record length mismatch at offset 10 and uses the computed length (R6.2, R6.4, R6.5)', () => {
    const r = run(33 + 30, { recordCount: 3, headerLength: 33, recordLength: 7 }, 32, 10);
    expect(r.computed.recordLength).toBe(10);
    expect(r.computed.recordCount).toBe(3);
    expect(codes(r.diagnostics)).toEqual(['DBF_RECORD_LENGTH_MISMATCH']);
    const d = r.diagnostics[0];
    expect(d?.offset).toBe(10);
    expect(d?.expected).toBe('10');
    expect(d?.found).toBe('7');
  });

  it('emits no mismatch diagnostics when declared equals computed (R6.6)', () => {
    const r = run(33 + 30, { recordCount: 3, headerLength: 33, recordLength: 10 }, 32, 10);
    expect(r.diagnostics).toEqual([]);
  });

  it('emits the three mismatch codes in offset order 8, 10, 4 (R6.4)', () => {
    const r = run(33 + 30, { recordCount: 9, headerLength: 40, recordLength: 3 }, 32, 10);
    expect(codes(r.diagnostics)).toEqual([
      'DBF_HEADER_LENGTH_MISMATCH',
      'DBF_RECORD_LENGTH_MISMATCH',
      'DBF_RECORD_COUNT_MISMATCH',
    ]);
    expect(r.diagnostics.map((d) => d.offset)).toEqual([8, 10, 4]);
  });

  it('keeps a count of zero when the data region is shorter than one record (R6.3)', () => {
    const r = run(33 + 9, { recordCount: 0, headerLength: 33, recordLength: 10 }, 32, 10);
    expect(r.computed.recordCount).toBe(0);
    expect(r.diagnostics).toEqual([]);
  });

  it('header-past-end: count 0 and DBF_HEADER_TRUNCATED_BODY at the input length (R6.7)', () => {
    const r = run(40, { recordCount: 5, headerLength: 98, recordLength: 10 }, 97, 10);
    expect(r.computed.headerTruncated).toBe(true);
    expect(r.computed.recordCount).toBe(0);
    const body = r.diagnostics.find((d) => d.code === 'DBF_HEADER_TRUNCATED_BODY');
    expect(body?.offset).toBe(40);
    // R6.7: expected is the computed header length, found is the input length.
    expect(body?.expected).toBe('98');
    expect(body?.found).toBe('40');
  });

  it('header-past-end: mismatch diagnostics still apply independently (R6.7, R6.4, R6.6)', () => {
    const r = run(40, { recordCount: 5, headerLength: 98, recordLength: 10 }, 97, 10);
    // Header and record length agree. Count 5 differs from computed 0.
    expect(codes(r.diagnostics)).toEqual([
      'DBF_RECORD_COUNT_MISMATCH',
      'DBF_HEADER_TRUNCATED_BODY',
    ]);
  });

  it('header ending exactly at the input end is not truncated (R6.7)', () => {
    const r = run(98, { recordCount: 0, headerLength: 98, recordLength: 10 }, 97, 10);
    expect(r.computed.headerTruncated).toBe(false);
    expect(r.computed.recordCount).toBe(0);
    expect(r.diagnostics).toEqual([]);
  });

  it('keeps every offset inside the input for a very short input (R11.4)', () => {
    const r = run(0, { recordCount: 1, headerLength: 98, recordLength: 10 }, 97, 10);
    for (const d of r.diagnostics) {
      expect(d.offset).toBeGreaterThanOrEqual(0);
      expect(d.offset).toBeLessThanOrEqual(0);
    }
  });

  it('property: computed count follows R6.3, mismatches appear exactly when values differ (R6.3, R6.4, R6.6, R6.7)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 32, max: 2000 }),
        fc.integer({ min: 32, max: 600 }),
        fc.integer({ min: 1, max: 300 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        (length, terminatorOffset, recordLength, declaredCount, declaredHeader, declaredRecord) => {
          const declared = {
            recordCount: declaredCount,
            headerLength: declaredHeader,
            recordLength: declaredRecord,
          };
          const r = run(length, declared, terminatorOffset, recordLength);
          const headerLength = terminatorOffset + 1;
          const expectedCount = Math.max(0, Math.floor((length - headerLength) / recordLength));

          expect(r.computed.headerLength).toBe(headerLength);
          expect(r.computed.recordLength).toBe(recordLength);
          expect(r.computed.recordCount).toBe(expectedCount);
          expect(r.computed.headerTruncated).toBe(headerLength > length);

          const has = (code: string) => r.diagnostics.some((d) => d.code === code);
          expect(has('DBF_HEADER_LENGTH_MISMATCH')).toBe(declaredHeader !== headerLength);
          expect(has('DBF_RECORD_LENGTH_MISMATCH')).toBe(declaredRecord !== recordLength);
          expect(has('DBF_RECORD_COUNT_MISMATCH')).toBe(declaredCount !== expectedCount);
          expect(has('DBF_HEADER_TRUNCATED_BODY')).toBe(headerLength > length);
          for (const d of r.diagnostics) {
            expect(d.offset).toBeGreaterThanOrEqual(0);
            expect(d.offset).toBeLessThanOrEqual(length);
          }
        },
      ),
    );
  });
});

describe('checkRemainder', () => {
  // layout(): header 33, record length 10, count 2, so p = 53.
  const p = 53;

  it('input ends at p: DBF_EOF_MARKER_MISSING at p with expected and found filled (R1.2, R1.3, R1.4, R1.5)', () => {
    const out = checkRemainder(makeSource(input(p)), layout());
    expect(codes(out)).toEqual(['DBF_EOF_MARKER_MISSING']);
    expect(out[0]?.offset).toBe(p);
    expect(out[0]?.expected).not.toBe('');
    expect(out[0]?.found).not.toBe('');
  });

  it('input ends at p with a count of zero: DBF_EOF_MARKER_MISSING at the header length (R1.2, R1.3)', () => {
    const out = checkRemainder(makeSource(input(33)), layout({ recordCount: 0 }));
    expect(codes(out)).toEqual(['DBF_EOF_MARKER_MISSING']);
    expect(out[0]?.offset).toBe(33);
  });

  it('does not report a missing marker when the marker or other bytes are present at p (R1.6, R1.7)', () => {
    for (const bytes of [input(p + 1, { [p]: EOF }), input(p + 4, { [p]: EOF }), input(p + 4)]) {
      expect(codes(checkRemainder(makeSource(bytes), layout()))).not.toContain(
        'DBF_EOF_MARKER_MISSING',
      );
    }
  });

  it('reports nothing for a lone EOF marker at p (R6.8, R7.1)', () => {
    expect(checkRemainder(makeSource(input(p + 1, { [p]: EOF })), layout())).toEqual([]);
  });

  it('eof-marker-followed-by-junk: DBF_TRAILING_BYTES at p + 1 with found r - 1 (R6.8)', () => {
    const out = checkRemainder(makeSource(input(p + 4, { [p]: EOF })), layout());
    expect(codes(out)).toEqual(['DBF_TRAILING_BYTES']);
    expect(out[0]?.offset).toBe(p + 1);
    expect(out[0]?.found).toBe('3');
  });

  it('emits no diagnostic for the marker itself (R7.1)', () => {
    const out = checkRemainder(makeSource(input(p + 2, { [p]: EOF })), layout());
    expect(out.some((d) => d.offset === p)).toBe(false);
  });

  it('partial record without marker: DBF_RECORD_TRUNCATED at p, expected record length, found r (R6.8)', () => {
    const out = checkRemainder(makeSource(input(p + 4)), layout());
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
    expect(out[0]?.offset).toBe(p);
    expect(out[0]?.expected).toBe('10');
    expect(out[0]?.found).toBe('4');
  });

  it('a single non-marker byte at p is a truncated record (R6.8, R7.2)', () => {
    const out = checkRemainder(makeSource(input(p + 1)), layout());
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
    expect(out[0]?.found).toBe('1');
  });

  it('looks for the marker only at p, not later (R6.8)', () => {
    const out = checkRemainder(makeSource(input(p + 3, { [p + 2]: EOF })), layout());
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
  });

  it('works with a count of zero (R6.8)', () => {
    const c = layout({ recordCount: 0 });
    const out = checkRemainder(makeSource(input(33 + 5)), c);
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
    expect(out[0]?.offset).toBe(33);
    expect(out[0]?.found).toBe('5');
  });

  it('is skipped when the header does not fit in the input (R6.7)', () => {
    const c = layout({ headerLength: 98, recordCount: 0, headerTruncated: true });
    expect(checkRemainder(makeSource(input(40)), c)).toEqual([]);
  });

  it('composes with reconcile: a partial final record is reported and not counted (R6.3, R6.8)', () => {
    const bytes = input(33 + 25);
    const src = makeSource(bytes);
    const r = reconcile(
      src,
      { recordCount: 2, headerLength: 33, recordLength: 10 },
      32,
      10,
      rulesFor('DBASE_III'),
    );
    expect(r.computed.recordCount).toBe(2);
    const out = checkRemainder(src, r.computed);
    expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
    expect(out[0]?.offset).toBe(53);
    expect(out[0]?.found).toBe('5');
  });

  it('property: remainder diagnostics follow R6.8 for any remainder and trailing bytes (R6.8, R7)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 0, max: 80 }),
        fc.boolean(),
        (count, recordLength, r, marker) => {
          const headerLength = 33;
          const p0 = headerLength + count * recordLength;
          const bytes = input(p0 + r, marker && r > 0 ? { [p0]: EOF } : {});
          const out = checkRemainder(makeSource(bytes), {
            headerLength,
            recordLength,
            recordCount: count,
            headerTruncated: false,
          });
          if (r === 0) {
            expect(codes(out)).toEqual(['DBF_EOF_MARKER_MISSING']);
            expect(out[0]?.offset).toBe(p0);
          } else if (marker) {
            if (r === 1) {
              expect(out).toEqual([]);
            } else {
              expect(codes(out)).toEqual(['DBF_TRAILING_BYTES']);
              expect(out[0]?.offset).toBe(p0 + 1);
              expect(out[0]?.found).toBe(String(r - 1));
            }
          } else {
            expect(codes(out)).toEqual(['DBF_RECORD_TRUNCATED']);
            expect(out[0]?.offset).toBe(p0);
            expect(out[0]?.expected).toBe(String(recordLength));
            expect(out[0]?.found).toBe(String(r));
          }
        },
      ),
    );
  });
});
