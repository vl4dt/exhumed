// Property 5: codepage stability.
// Expected text comes from test/data/*.json, never from src/dbf/codepage/tables.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeText, type Codepage } from '../../src/dbf/codepage/decode.js';
import { parseDbf } from '../../src/dbf-parse.js';
import { arbCodepageBytes } from '../arbitraries.js';
import cp437 from '../data/cp437.json';
import cp850 from '../data/cp850.json';
import cp852 from '../data/cp852.json';
import cp866 from '../data/cp866.json';
import cp1252 from '../data/cp1252.json';
import { WRITER_CODEPAGES, type WriterCodepage } from '../writer/codepage.js';
import { writeDbf, type TableSpec } from '../writer/model.js';

const REFERENCE: Readonly<Record<WriterCodepage, readonly (string | null)[]>> = {
  CP437: cp437,
  CP850: cp850,
  CP852: cp852,
  CP866: cp866,
  CP1252: cp1252,
};
const DRIVER_BYTE: Readonly<Record<WriterCodepage, number>> = {
  CP437: 0x01,
  CP850: 0x02,
  CP1252: 0x03,
  CP852: 0x64,
  CP866: 0x65,
};
const REPLACEMENT = '\uFFFD';
const GUARD = 0x58; // 'X'. Stops the C-field trailing space and NUL strip from eating test bytes.
const MAX_FIELD_BYTES = 200;

function referenceText(cp: WriterCodepage, bytes: Uint8Array): string {
  const ref = REFERENCE[cp];
  let out = '';
  for (const b of bytes) out += ref[b] ?? REPLACEMENT;
  return out;
}

function undefinedPositions(cp: WriterCodepage, bytes: Uint8Array): number[] {
  const ref = REFERENCE[cp];
  const out: number[] = [];
  bytes.forEach((b, i) => {
    if (ref[b] === null || ref[b] === undefined) out.push(i);
  });
  return out;
}

/** One C column holding `rows` guarded byte strings, written with raw cells. */
function fileWith(languageDriver: number, rows: Uint8Array[]): Uint8Array {
  const width = Math.max(1, ...rows.map((r) => r.length)) + 1;
  const spec: TableSpec = {
    family: 'DBASE_III',
    languageDriver,
    columns: [{ name: 'TXT', type: 'C', length: width, decimals: 0, nullable: false }],
    rows: rows.map((r) => {
      const bytes = new Uint8Array(width).fill(0x20);
      bytes.set(r, 0);
      bytes[r.length] = GUARD;
      return { deleted: false, cells: [{ kind: 'raw', bytes }] };
    }),
    eofMarker: true,
    vfpBacklink: false,
    clipperExtended: false,
    header: {},
  };
  return writeDbf(spec).dbf;
}

function guarded(bytes: Uint8Array): Uint8Array {
  return bytes.subarray(0, MAX_FIELD_BYTES);
}

const arbAnyBytes = fc
  .array(fc.integer({ min: 0, max: 255 }), { maxLength: MAX_FIELD_BYTES })
  .map((a) => Uint8Array.from(a));

describe('Property 5: codepage stability', () => {
  for (const cp of WRITER_CODEPAGES) {
    describe(cp, () => {
      it('decodeText equals the independent table, same length, no U+FFFD for defined bytes', () => {
        fc.assert(
          fc.property(arbCodepageBytes(cp), (bytes) => {
            const r = decodeText(bytes, cp as Codepage);
            expect(r.text).toBe(referenceText(cp, bytes));
            expect(r.text.length).toBe(bytes.length);
            expect(r.text.includes(REPLACEMENT)).toBe(false);
            expect(r.firstUnmappable).toBeNull();
          }),
        );
      });

      it('undefined bytes give U+FFFD at exactly their positions', () => {
        fc.assert(
          fc.property(arbAnyBytes, (bytes) => {
            const r = decodeText(bytes, cp as Codepage);
            const bad = undefinedPositions(cp, bytes);
            const found: number[] = [];
            for (let i = 0; i < r.text.length; i++) if (r.text[i] === REPLACEMENT) found.push(i);
            // Reference characters are never U+FFFD, so positions must match exactly.
            expect(found).toEqual(bad);
            expect(r.text.length).toBe(bytes.length);
            expect(r.firstUnmappable).toBe(bad.length > 0 ? (bad[0] as number) : null);
          }),
        );
      });

      it('a C field decoded through parseDbf with its language driver gives the table characters', () => {
        fc.assert(
          fc.property(fc.array(arbCodepageBytes(cp), { minLength: 1, maxLength: 3 }), (rows) => {
            const trimmed = rows.map(guarded);
            const result = parseDbf(fileWith(DRIVER_BYTE[cp], trimmed));
            expect(result.ok).toBe(true);
            if (!result.ok) return;
            expect(result.value.header.codepage).toBe(cp);
            expect(result.value.rows.map((r) => r.values[0])).toEqual(
              trimmed.map((b) => referenceText(cp, b) + 'X'),
            );
            const codes = result.warnings.map((w) => w.code);
            expect(codes).not.toContain('DBF_CODEPAGE_UNMAPPABLE_BYTE');
            expect(codes).not.toContain('DBF_LANGUAGE_DRIVER_ABSENT');
            expect(codes).not.toContain('DBF_LANGUAGE_DRIVER_UNSUPPORTED');
          }),
        );
      });
    });
  }

  it('CP1252 raises exactly one DBF_CODEPAGE_UNMAPPABLE_BYTE per affected field value', () => {
    fc.assert(
      fc.property(fc.array(arbAnyBytes, { minLength: 1, maxLength: 4 }), (rows) => {
        const trimmed = rows.map(guarded);
        const file = fileWith(0x03, trimmed);
        const result = parseDbf(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const diags = result.warnings.filter((w) => w.code === 'DBF_CODEPAGE_UNMAPPABLE_BYTE');
        const affected = trimmed.filter((b) => undefinedPositions('CP1252', b).length > 0);
        expect(diags.length).toBe(affected.length);
        trimmed.forEach((b, i) => {
          const bad = undefinedPositions('CP1252', b);
          const value = result.value.rows[i]?.values[0];
          expect(value).toBe(referenceText('CP1252', b) + 'X');
          if (bad.length > 0) {
            // Offset is absolute: header + this record's start + deletion flag + first bad byte.
            const recordLength = result.value.header.computed.recordLength;
            const expectedOffset =
              result.value.header.computed.headerLength + i * recordLength + 1 + (bad[0] as number);
            const hits = diags.filter((d) => d.offset === expectedOffset);
            expect(hits.length).toBe(1);
          }
        });
        for (const d of diags) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(file.length);
        }
      }),
    );
  });

  it('driver 0x00 gives DBF_LANGUAGE_DRIVER_ABSENT and CP1252', () => {
    fc.assert(
      fc.property(arbCodepageBytes('CP1252'), (bytes) => {
        const b = guarded(bytes);
        const result = parseDbf(fileWith(0x00, [b]));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const codes = result.warnings.map((w) => w.code);
        expect(codes.filter((c) => c === 'DBF_LANGUAGE_DRIVER_ABSENT').length).toBe(1);
        expect(codes).not.toContain('DBF_LANGUAGE_DRIVER_UNSUPPORTED');
        expect(result.value.header.codepage).toBe('CP1252');
        expect(result.value.rows[0]?.values[0]).toBe(referenceText('CP1252', b) + 'X');
      }),
    );
  });

  it('unsupported driver bytes give DBF_LANGUAGE_DRIVER_UNSUPPORTED and CP1252', () => {
    const supported = new Set([0x00, 0x01, 0x02, 0x03, 0x64, 0x65]);
    const arbDriver = fc.integer({ min: 0, max: 255 }).filter((d) => !supported.has(d));
    fc.assert(
      fc.property(arbDriver, arbCodepageBytes('CP1252'), (driver, bytes) => {
        const b = guarded(bytes);
        const result = parseDbf(fileWith(driver, [b]));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const codes = result.warnings.map((w) => w.code);
        expect(codes.filter((c) => c === 'DBF_LANGUAGE_DRIVER_UNSUPPORTED').length).toBe(1);
        expect(codes).not.toContain('DBF_LANGUAGE_DRIVER_ABSENT');
        expect(result.value.header.languageDriver).toBe(driver);
        expect(result.value.header.codepage).toBe('CP1252');
        expect(result.value.rows[0]?.values[0]).toBe(referenceText('CP1252', b) + 'X');
      }),
    );
  });

  it('output does not vary across repeated calls', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...WRITER_CODEPAGES),
        arbAnyBytes,
        fc.integer({ min: 0, max: 255 }),
        (cp, bytes, driver) => {
          const a = decodeText(bytes, cp as Codepage);
          const b = decodeText(bytes, cp as Codepage);
          expect(b).toEqual(a);
          const file = fileWith(driver, [guarded(bytes)]);
          expect(parseDbf(file)).toEqual(parseDbf(file));
        },
      ),
    );
  });
});
