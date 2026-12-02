import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { classifyVersion, parseHeader, rulesFor } from '../../src/dbf/header.js';
import type { Family } from '../../src/dbf/types.js';

const DBASE_III = [0x03, 0x83];
const DBASE_IV = [0x04, 0x7b, 0x8b, 0x8e];
const FOXPRO_2 = [0x02, 0xf5, 0xfb];
const VFP = [0x30, 0x31, 0x32];

function expectedFamily(byte: number): Family {
  if (DBASE_III.includes(byte)) return 'DBASE_III';
  if (DBASE_IV.includes(byte)) return 'DBASE_IV';
  if (FOXPRO_2.includes(byte)) return 'FOXPRO_2';
  if (VFP.includes(byte)) return 'VFP';
  return 'UNKNOWN';
}

function headerBytes(fields: {
  version?: number;
  count?: number;
  headerLength?: number;
  recordLength?: number;
  driver?: number;
}): Uint8Array {
  const bytes = new Uint8Array(32);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, fields.version ?? 0x03);
  view.setUint32(4, fields.count ?? 0, true);
  view.setUint16(8, fields.headerLength ?? 0, true);
  view.setUint16(10, fields.recordLength ?? 0, true);
  view.setUint8(29, fields.driver ?? 0);
  return bytes;
}

describe('classifyVersion and parseHeader version byte', () => {
  it('maps every version byte 0x00-0xFF to the family in R1.1-R1.5 (R1.1-R1.5)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (byte) => {
        expect(classifyVersion(byte)).toBe(expectedFamily(byte));
        const result = parseHeader(makeSource(headerBytes({ version: byte })));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.family).toBe(expectedFamily(byte));
      }),
      { numRuns: 256 },
    );
  });

  it('returns the raw version byte (R1.6)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (byte) => {
        const result = parseHeader(makeSource(headerBytes({ version: byte })));
        expect(result.ok && result.value.versionByte).toBe(byte);
      }),
      { numRuns: 256 },
    );
  });

  it('warns DBF_VERSION_UNKNOWN at offset 0 exactly for unknown bytes (R1.5)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (byte) => {
        const result = parseHeader(makeSource(headerBytes({ version: byte })));
        expect(result.ok).toBe(true);
        const codes = result.warnings.map((w) => w.code);
        if (expectedFamily(byte) === 'UNKNOWN') {
          expect(codes).toEqual(['DBF_VERSION_UNKNOWN']);
          expect(result.warnings[0]?.offset).toBe(0);
        } else {
          expect(codes).toEqual([]);
        }
      }),
      { numRuns: 256 },
    );
  });

  it('applies DBASE_III rules to UNKNOWN (R1.5)', () => {
    expect(rulesFor('UNKNOWN')).toEqual(rulesFor('DBASE_III'));
    expect(rulesFor('UNKNOWN').hasBacklink).toBe(false);
    expect(rulesFor('UNKNOWN').memoPointerBinary).toBe(false);
    expect(rulesFor('UNKNOWN').memoFormat).toBe('dbt');
  });
});

describe('parseHeader declared fields', () => {
  it('reads count, header length, record length and driver at their offsets (R2.2)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 255 }),
        (count, headerLength, recordLength, driver) => {
          const result = parseHeader(
            makeSource(headerBytes({ count, headerLength, recordLength, driver })),
          );
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(result.value.declared).toEqual({ recordCount: count, headerLength, recordLength });
          expect(result.value.languageDriver).toBe(driver);
        },
      ),
    );
  });

  it('reads multi-byte fields little-endian (R2.2)', () => {
    const bytes = new Uint8Array(32);
    bytes.set([0x03, 0, 0, 0, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08], 0);
    bytes[29] = 0x65;
    const result = parseHeader(makeSource(bytes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.declared).toEqual({
      recordCount: 0x04030201,
      headerLength: 0x0605,
      recordLength: 0x0807,
    });
    expect(result.value.languageDriver).toBe(0x65);
  });

  it('ignores bytes outside the declared offsets (R2.2)', () => {
    const base = headerBytes({ count: 7, headerLength: 65, recordLength: 12, driver: 3 });
    const noisy = base.slice();
    for (const i of [1, 2, 3, 12, 20, 28, 30, 31]) noisy[i] = 0xff;
    const a = parseHeader(makeSource(base));
    const b = parseHeader(makeSource(noisy));
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(b.value).toEqual(a.value);
  });
});

describe('parseHeader truncation', () => {
  it('returns DBF_HEADER_TRUNCATED at the input length for every input under 32 bytes (R2.1)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 31 }), (bytes) => {
        const result = parseHeader(makeSource(bytes));
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.code).toBe('DBF_HEADER_TRUNCATED');
        expect(result.error.offset).toBe(bytes.length);
        expect(result.error.expected).toBe('32');
        expect(result.error.found).toBe(String(bytes.length));
      }),
    );
  });

  it('zero-byte-input and one-byte-input are truncated headers (R2.1)', () => {
    for (const bytes of [new Uint8Array(0), new Uint8Array([0x03])]) {
      const result = parseHeader(makeSource(bytes));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.offset).toBe(bytes.length);
    }
  });

  it('accepts exactly 32 bytes (R2.1)', () => {
    expect(parseHeader(makeSource(headerBytes({}))).ok).toBe(true);
  });
});
