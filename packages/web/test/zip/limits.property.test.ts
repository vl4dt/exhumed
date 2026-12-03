// Property 38: buildZip fails closed over its stated limits, without throwing.
// Test-first for task 16.5 (src/zip/writer.ts). Limits are exercised through
// `checkZipLimits` on size descriptors, so no multi-gigabyte buffer is allocated.
// Assertions use reason codes only.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildZip, checkZipLimits } from '../../src/zip/writer.js';
import type { ZipLimitReason } from '../../src/zip/writer.js';
import {
  ZIP_MAX_BYTES,
  ZIP_MAX_ENTRIES,
  asciiNameArb,
  descriptorsOfCount,
  duplicateNameEntriesArb,
  hostileNameEntriesArb,
  zipEntriesArb,
} from './zip-arbitraries.js';

type Descriptor = { name: string; size: number };

const REASONS: readonly ZipLimitReason[] = [
  'TOO_MANY_ENTRIES',
  'INVALID_SIZE',
  'UNSAFE_NAME',
  'DUPLICATE_NAME',
  'ENTRY_TOO_LARGE',
  'ARCHIVE_TOO_LARGE',
];

const MAX_NAME_BYTES = 65_535;
const utf8 = new TextEncoder();

/** Exact STORE archive size: local header 30 + name, central header 46 + name, EOCD 22. */
function archiveSize(ds: readonly Descriptor[]): number {
  let total = 22;
  for (const d of ds) total += 30 + 46 + 2 * utf8.encode(d.name).length + d.size;
  return total;
}

function reasonOf(ds: readonly Descriptor[]): ZipLimitReason | 'OK' {
  const r = checkZipLimits(ds);
  return r.ok ? 'OK' : r.reason;
}

/** Distinct, safe names. */
const safeNamesArb = (min: number, max: number): fc.Arbitrary<string[]> =>
  fc
    .array(asciiNameArb, { minLength: min, maxLength: max })
    .map((names) => names.map((n, i) => `${i}-${n}`));

/** Names that fail the safety rule. */
const unsafeNameArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('', '.', '..'),
  fc
    .tuple(asciiNameArb, fc.constantFrom('/', '\\', '\0'), asciiNameArb)
    .map(([a, sep, b]) => `${a}${sep}${b}`),
);

const invalidSizeArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 1.5),
  fc.integer({ min: -(2 ** 40), max: -1 }),
  fc.double({ noNaN: false }).filter((n) => !(Number.isInteger(n) && n >= 0)),
);

describe('Property 38: buildZip fails closed over its stated limits', () => {
  // Feature: web-app, Property 38: buildZip fails closed over its stated limits, without throwing
  // **Validates: Requirements 9.5, 9.7**

  it('entry count over the limit gives TOO_MANY_ENTRIES', () => {
    fc.assert(
      fc.property(fc.integer({ min: ZIP_MAX_ENTRIES + 1, max: ZIP_MAX_ENTRIES + 40 }), (n) => {
        expect(reasonOf(descriptorsOfCount(n).map((d) => ({ name: d.name, size: 0 })))).toBe(
          'TOO_MANY_ENTRIES',
        );
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  it('entry count at the limit is accepted', () => {
    fc.assert(
      fc.property(fc.integer({ min: ZIP_MAX_ENTRIES - 2, max: ZIP_MAX_ENTRIES }), (n) => {
        expect(reasonOf(descriptorsOfCount(n).map((d) => ({ name: d.name, size: 0 })))).toBe('OK');
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  it('a single entry over the per-entry limit gives ENTRY_TOO_LARGE', () => {
    fc.assert(
      fc.property(
        safeNamesArb(0, 3),
        asciiNameArb,
        fc.oneof(
          fc.integer({ min: ZIP_MAX_BYTES + 1, max: 2 ** 40 }),
          fc.constant(ZIP_MAX_BYTES + 1),
        ),
        (others, name, size) => {
          const ds = [
            ...others.map((n) => ({ name: `o-${n}`, size: 0 })),
            { name: `x-${name}`, size: size },
          ];
          expect(reasonOf(ds)).toBe('ENTRY_TOO_LARGE');
        },
      ),
      { numRuns: 100 },
    );
  });

  it('entries within the per-entry limit but over the archive limit give ARCHIVE_TOO_LARGE', () => {
    fc.assert(
      fc.property(safeNamesArb(1, 6), fc.integer({ min: 1, max: 4096 }), (names, extra) => {
        const overhead = archiveSize(names.map((name) => ({ name, size: 0 })));
        // Total archive size is MAX + extra; every entry stays <= ZIP_MAX_BYTES.
        const remaining = ZIP_MAX_BYTES - overhead + extra;
        const each = Math.floor(remaining / names.length);
        const ds = names.map((name, i) => ({
          name,
          size: i === names.length - 1 ? remaining - each * (names.length - 1) : each,
        }));
        // With one short name and a large `extra`, the single entry itself exceeds the
        // per-entry limit (ENTRY_TOO_LARGE, covered above). Discard those inputs.
        fc.pre(ds.every((d) => d.size <= ZIP_MAX_BYTES));
        expect(archiveSize(ds)).toBe(ZIP_MAX_BYTES + extra);
        expect(reasonOf(ds)).toBe('ARCHIVE_TOO_LARGE');
      }),
      { numRuns: 100 },
    );
  });

  it('the archive limit counts headers and EOCD, not only contents (boundary)', () => {
    fc.assert(
      fc.property(safeNamesArb(1, 6), (names) => {
        const overhead = archiveSize(names.map((name) => ({ name, size: 0 })));
        const remaining = ZIP_MAX_BYTES - overhead;
        const each = Math.floor(remaining / names.length);
        const sizes = names.map((_, i) =>
          i === names.length - 1 ? remaining - each * (names.length - 1) : each,
        );
        const atLimit = names.map((name, i) => ({ name, size: sizes[i] ?? 0 }));
        expect(archiveSize(atLimit)).toBe(ZIP_MAX_BYTES);
        expect(reasonOf(atLimit)).toBe('OK');
        const last = atLimit[atLimit.length - 1];
        const over = [
          ...atLimit.slice(0, -1),
          { name: last?.name ?? '', size: (last?.size ?? 0) + 1 },
        ];
        expect(reasonOf(over)).toBe('ARCHIVE_TOO_LARGE');
      }),
      { numRuns: 100 },
    );
  });

  it('a single entry of exactly ZIP_MAX_BYTES is within the entry limit but not the archive limit', () => {
    expect(reasonOf([{ name: 'a', size: ZIP_MAX_BYTES }])).toBe('ARCHIVE_TOO_LARGE');
    expect(reasonOf([{ name: 'a', size: ZIP_MAX_BYTES + 1 }])).toBe('ENTRY_TOO_LARGE');
  });

  it('non-finite, negative, or non-integer sizes give INVALID_SIZE', () => {
    fc.assert(
      fc.property(asciiNameArb, invalidSizeArb, (name, size) => {
        expect(reasonOf([{ name, size }])).toBe('INVALID_SIZE');
      }),
      { numRuns: 100 },
    );
  });

  it('unsafe names give UNSAFE_NAME', () => {
    fc.assert(
      fc.property(safeNamesArb(0, 3), unsafeNameArb, fc.nat(3), (others, bad, at) => {
        const ds = others.map((n) => ({ name: n, size: 0 }));
        ds.splice(Math.min(at, ds.length), 0, { name: bad, size: 0 });
        expect(reasonOf(ds)).toBe('UNSAFE_NAME');
      }),
      { numRuns: 100 },
    );
  });

  it('a name over 65,535 UTF-8 bytes gives UNSAFE_NAME; exactly 65,535 is accepted', () => {
    expect(reasonOf([{ name: 'a'.repeat(MAX_NAME_BYTES + 1), size: 0 }])).toBe('UNSAFE_NAME');
    // 'é' is 2 bytes and '表' is 3 bytes in UTF-8; 21,845 * 3 = 65,535.
    expect(reasonOf([{ name: 'é'.repeat(32_767) + 'a', size: 0 }])).toBe('OK');
    expect(reasonOf([{ name: '表'.repeat(21_845), size: 0 }])).toBe('OK');
    expect(reasonOf([{ name: '表'.repeat(21_845) + 'a', size: 0 }])).toBe('UNSAFE_NAME');
    expect(reasonOf([{ name: 'a'.repeat(MAX_NAME_BYTES), size: 0 }])).toBe('OK');
  });

  it('repeated names give DUPLICATE_NAME', () => {
    fc.assert(
      fc.property(safeNamesArb(1, 4), fc.nat(3), (names, pick) => {
        const ds = names.map((name) => ({ name, size: 0 }));
        const dup = names[pick % names.length] ?? '';
        expect(reasonOf([...ds, { name: dup, size: 0 }])).toBe('DUPLICATE_NAME');
      }),
      { numRuns: 100 },
    );
  });

  it('names equal after UTF-8 encoding count as duplicates (lone surrogate and U+FFFD)', () => {
    expect(
      reasonOf([
        { name: '\ud800', size: 0 },
        { name: '\ufffd', size: 0 },
      ]),
    ).toBe('DUPLICATE_NAME');
  });

  it('checkZipLimits never throws and returns a known reason, for any descriptor list', () => {
    const sizeArb = fc.oneof(
      invalidSizeArb,
      fc.integer({ min: 0, max: 2 ** 40 }),
      fc.constantFrom(0, ZIP_MAX_BYTES, ZIP_MAX_BYTES + 1),
    );
    fc.assert(
      fc.property(
        fc.array(fc.record({ name: fc.oneof(fc.string(), unsafeNameArb), size: sizeArb }), {
          maxLength: 10,
        }),
        (ds) => {
          const r = checkZipLimits(ds);
          if (!r.ok) expect(REASONS).toContain(r.reason);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('checkZipLimits and buildZip do not throw on arbitrary non-conforming input', () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const arg = input as unknown as readonly Descriptor[];
        const r = checkZipLimits(arg);
        if (!r.ok) expect(REASONS).toContain(r.reason);
        const z = buildZip(input as unknown as Parameters<typeof buildZip>[0]);
        if (!z.ok) expect(REASONS).toContain(z.reason);
      }),
      { numRuns: 200 },
    );
  });

  it('buildZip agrees with checkZipLimits for real small entries', () => {
    fc.assert(
      fc.property(
        fc.oneof(zipEntriesArb, duplicateNameEntriesArb, hostileNameEntriesArb),
        (entries) => {
          const expected = checkZipLimits(
            entries.map((e) => ({ name: e.name, size: e.bytes.length })),
          );
          const actual = buildZip(entries);
          expect(actual.ok).toBe(expected.ok);
          if (!actual.ok && !expected.ok) expect(actual.reason).toBe(expected.reason);
          if (actual.ok) expect(actual.bytes).toBeInstanceOf(Uint8Array);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('buildZip does not throw on hostile names, and reports failures as a known reason', () => {
    fc.assert(
      fc.property(hostileNameEntriesArb, (entries) => {
        const z = buildZip(entries);
        if (!z.ok) expect(REASONS).toContain(z.reason);
      }),
      { numRuns: 200 },
    );
  });

  it('buildZip accepts safe, distinct, small entries', () => {
    fc.assert(
      fc.property(safeNamesArb(0, 6), fc.uint8Array({ maxLength: 32 }), (names, bytes) => {
        expect(buildZip(names.map((name) => ({ name, bytes }))).ok).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('65,536 real empty entries give TOO_MANY_ENTRIES from buildZip', () => {
    const empty = new Uint8Array(0);
    const entries = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
      name: `e${i}`,
      bytes: empty,
    }));
    const z = buildZip(entries);
    expect(z.ok).toBe(false);
    if (!z.ok) expect(z.reason).toBe('TOO_MANY_ENTRIES');
  });
});
