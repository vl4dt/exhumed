import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { quoteCsvField } from '../../src/csv/write-csv.js';
import { parseCsv } from './csv-reader.js';

/** Strings dominated by CSV-significant characters, plus arbitrary full-unicode strings. */
const arbCsvString = fc.oneof(
  fc
    .array(fc.constantFrom(',', '"', '\r', '\n', 'a', 'Z', '0', ' ', '=', 'é'), { maxLength: 16 })
    .map((chars) => chars.join('')),
  fc.string({ unit: 'binary', maxLength: 24 }),
);

describe('quoteCsvField', () => {
  // Feature: cli, Property 8: RFC 4180 quoting round-trips any string
  // **Validates: Requirements 3.8**
  it('round-trips any string through the test-only RFC 4180 reader', () => {
    fc.assert(
      fc.property(arbCsvString, (text) => {
        // Sentinel fields on both sides keep a lone empty field from reading as a blank line.
        const record = `a,${quoteCsvField(text)},b\r\n`;
        expect(parseCsv(record)).toEqual([['a', text, 'b']]);
      }),
      { numRuns: 300 },
    );
  });

  // Feature: cli, Property 8: RFC 4180 quoting round-trips any string
  // **Validates: Requirements 3.8**
  it('round-trips several hostile fields in one multi-record document', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(arbCsvString, { minLength: 2, maxLength: 4 }), {
          minLength: 1,
          maxLength: 4,
        }),
        (rows) => {
          const doc = rows.map((row) => row.map(quoteCsvField).join(',') + '\r\n').join('');
          expect(parseCsv(doc)).toEqual(rows);
        },
      ),
      { numRuns: 200 },
    );
  });

  // Feature: cli, Property 8: RFC 4180 quoting round-trips any string
  // **Validates: Requirements 3.8**
  it('quotes exactly the strings containing a comma, quote, CR, or LF', () => {
    fc.assert(
      fc.property(arbCsvString, (text) => {
        const quoted = quoteCsvField(text);
        const needsQuoting = /[,"\r\n]/.test(text);
        expect(quoted.startsWith('"')).toBe(needsQuoting);
        if (!needsQuoting) expect(quoted).toBe(text);
      }),
    );
  });
});
