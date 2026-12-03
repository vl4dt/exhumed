import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildZip } from '../../src/zip/writer.js';
import { safeZipEntriesArb, type ZipEntryInputLike } from './zip-arbitraries.js';

const RUNS = 100;

function copyEntries(entries: readonly ZipEntryInputLike[]): ZipEntryInputLike[] {
  return entries.map((e) => ({ name: `${e.name}`, bytes: new Uint8Array(e.bytes) }));
}

function outputBytes(entries: readonly ZipEntryInputLike[]): Uint8Array {
  const result = buildZip(entries);
  if (!result.ok) throw new Error(`buildZip refused input: ${result.reason}`);
  return result.bytes;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('buildZip determinism', () => {
  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('produces identical bytes on repeated calls with the same entries', () => {
    fc.assert(
      fc.property(safeZipEntriesArb, (entries) => {
        expect(outputBytes(entries)).toEqual(outputBytes(entries));
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('produces identical bytes for structurally equal, separately allocated input', () => {
    fc.assert(
      fc.property(safeZipEntriesArb, (entries) => {
        const copy = copyEntries(entries);
        expect(copy).toEqual(entries);
        expect(outputBytes(copy)).toEqual(outputBytes(entries));
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('does not depend on the wall clock', () => {
    fc.assert(
      fc.property(
        safeZipEntriesArb,
        fc.date({ min: new Date('1981-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z') }),
        fc.date({ min: new Date('1981-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z') }),
        (entries, first, second) => {
          vi.useFakeTimers();
          try {
            vi.setSystemTime(first);
            const a = outputBytes(entries);
            vi.setSystemTime(second);
            const b = outputBytes(entries);
            expect(b).toEqual(a);
          } finally {
            vi.useRealTimers();
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('stamps every entry with the fixed 1980-01-01 DOS timestamp', () => {
    // DOS time 0x0000 and date 0x0021 (year 1980, month 1, day 1), little-endian.
    // Local header: time at offset 10, date at offset 12. Checked on the first entry.
    fc.assert(
      fc.property(
        safeZipEntriesArb,
        fc.date({ min: new Date('1981-01-01T00:00:00Z'), max: new Date('2099-12-31T00:00:00Z') }),
        (entries, now) => {
          fc.pre(entries.length > 0);
          vi.useFakeTimers();
          try {
            vi.setSystemTime(now);
            const bytes = outputBytes(entries);
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            expect(view.getUint32(0, true)).toBe(0x04034b50);
            expect(view.getUint16(10, true)).toBe(0x0000);
            expect(view.getUint16(12, true)).toBe(0x0021);
          } finally {
            vi.useRealTimers();
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('does not mutate its input arrays', () => {
    fc.assert(
      fc.property(safeZipEntriesArb, (entries) => {
        const snapshot = copyEntries(entries);
        const refs = entries.map((e) => e.bytes);
        outputBytes(entries);
        expect(entries).toHaveLength(snapshot.length);
        entries.forEach((e, i) => {
          expect(e.bytes).toBe(refs[i]);
          expect(e.name).toBe(snapshot[i]?.name);
          expect(e.bytes).toEqual(snapshot[i]?.bytes);
        });
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: web-app, Property 37: Calling buildZip twice on equal input produces identical bytes
  // Validates: Requirements 9.3
  it('preserves entry order rather than sorting by name', () => {
    // The design's Property 36 recovers entries "in the same order", so reversing
    // distinct-content entries must change the output.
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 255 }), { minLength: 2, maxLength: 6 }),
        (ids) => {
          const entries = ids.map((id) => ({
            name: `n${String(id).padStart(3, '0')}`,
            bytes: Uint8Array.of(id),
          }));
          const reversed = [...entries].reverse();
          const forward = outputBytes(entries);
          expect(outputBytes(reversed)).not.toEqual(forward);
          // Local header of the first entry carries the first entry's name.
          const nameLen = new DataView(forward.buffer, forward.byteOffset).getUint16(26, true);
          const first = new TextDecoder().decode(forward.subarray(30, 30 + nameLen));
          expect(first).toBe(entries[0]?.name);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
