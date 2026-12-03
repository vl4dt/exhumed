import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildZip } from '../../src/zip/writer.js';
import { safeZipEntriesArb } from './zip-arbitraries.js';
import { crc32, readZip } from './zip-reader.js';

describe('ZIP round trip', () => {
  // Feature: web-app, Property 36: ZIP round trip, every entry's name and bytes are recovered
  // **Validates: Requirements 9.2, 9.3, 9.4**
  it('Property 36: recovers every entry name, in order, and every entry byte', () => {
    fc.assert(
      fc.property(safeZipEntriesArb, (entries) => {
        const inputCopy = entries.map((e) => ({ name: e.name, bytes: e.bytes.slice() }));
        const result = buildZip(entries);
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        const read = readZip(result.bytes);
        expect(read.errors).toEqual([]);
        expect(read.entries.map((e) => e.name)).toEqual(entries.map((e) => e.name));
        read.entries.forEach((e, i) => {
          const expected = entries[i];
          expect(expected).toBeDefined();
          if (expected === undefined) return;
          expect(Array.from(e.bytes)).toEqual(Array.from(expected.bytes));
          expect(e.crc32).toBe(crc32(expected.bytes));
        });

        // buildZip must not mutate its input.
        entries.forEach((e, i) => {
          expect(e.name).toBe(inputCopy[i]?.name);
          expect(Array.from(e.bytes)).toEqual(Array.from(inputCopy[i]?.bytes ?? []));
        });
      }),
      { numRuns: 200 },
    );
  });
});
