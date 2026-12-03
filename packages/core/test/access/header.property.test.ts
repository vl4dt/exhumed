import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  HEADER_MASK,
  JET3_MASK_LENGTH,
  JET4_MASK_LENGTH,
  parseDatabaseDefinitionPage,
  removeHeaderMask,
} from '../../src/access/header.js';
import { makeSource } from '../../src/bytes/source.js';
import type { AccessEngine } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const RUNS = { numRuns: 100 };

const WRITABLE_ENGINES: readonly AccessEngine[] = [
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
  'ACE_2016',
  'ACE_2019',
];

const arbMaskedRegion = fc
  .constantFrom(JET3_MASK_LENGTH, JET4_MASK_LENGTH)
  .chain((n) => fc.uint8Array({ minLength: n, maxLength: n }));

// Any length, including lengths beyond the mask, to pin the copy-through behaviour.
const arbAnyRegion = fc.uint8Array({ minLength: 0, maxLength: 300 });

describe('removeHeaderMask', () => {
  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('applied twice with the same key stream returns the original bytes', () => {
    fc.assert(
      fc.property(fc.oneof(arbMaskedRegion, arbAnyRegion), (region) => {
        const original = region.slice();
        const once = removeHeaderMask(region);
        const twice = removeHeaderMask(once);
        expect(Array.from(twice)).toEqual(Array.from(original));
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('XORs the first 126 or 128 bytes with the key stream and copies the rest', () => {
    fc.assert(
      fc.property(fc.oneof(arbMaskedRegion, arbAnyRegion), (region) => {
        const out = removeHeaderMask(region);
        expect(out.length).toBe(region.length);
        for (let i = 0; i < region.length; i++) {
          const key = i < HEADER_MASK.length ? (HEADER_MASK[i] ?? 0) : 0;
          expect(out[i]).toBe((region[i] ?? 0) ^ key);
        }
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('leaves the caller bytes unchanged and returns a distinct array', () => {
    fc.assert(
      fc.property(fc.oneof(arbMaskedRegion, arbAnyRegion), (region) => {
        const copy = region.slice();
        const out = removeHeaderMask(region);
        expect(Array.from(region)).toEqual(Array.from(copy));
        expect(out).not.toBe(region);
        expect(out.buffer).not.toBe(region.buffer);
      }),
      RUNS,
    );
  });
});

describe('parseDatabaseDefinitionPage with writer output', () => {
  const arbSpec = fc.record({
    engine: fc.constantFrom(...WRITABLE_ENGINES),
    codepage: fc.integer({ min: 0, max: 0xffff }),
    databaseKey: fc.integer({ min: 0, max: 0xffffffff }),
  });

  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('recovers the code page and database key the writer masked', () => {
    fc.assert(
      fc.property(arbSpec, ({ engine, codepage, databaseKey }) => {
        const written = writeAccess({ engine, codepage, databaseKey, tables: [] });
        // Jet3 stores text in the codepage, so the writer notes codepages it cannot encode
        // even when the file holds no text. The header does not depend on that.
        if (engine !== 'JET3') expect(written.problems).toEqual([]);
        const parsed = parseDatabaseDefinitionPage(makeSource(written.bytes));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.codepage).toBe(codepage);
        expect(parsed.value.databaseKey).toBe(databaseKey);
        expect(parsed.value.engine).toBe(engine);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('Jet3: bytes 126 and 127 of the mask region are neither XORed nor read', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.uint8Array({ minLength: 2, maxLength: 2 }),
        (codepage, databaseKey, tail) => {
          const bytes = writeAccess({ engine: 'JET3', codepage, databaseKey, tables: [] }).bytes;
          const at = 0x18 + JET3_MASK_LENGTH;
          expect(bytes[at]).toBe(0);
          expect(bytes[at + 1]).toBe(0);
          const changed = bytes.slice();
          changed.set(tail, at);
          const parsed = parseDatabaseDefinitionPage(makeSource(changed));
          expect(parsed.ok).toBe(true);
          if (!parsed.ok) return;
          expect(parsed.value.codepage).toBe(codepage);
          expect(parsed.value.databaseKey).toBe(databaseKey);
        },
      ),
      RUNS,
    );
  });

  // Feature: access-parser, Property 5 (partial): header mask removal is its own inverse
  // **Validates: Requirements 2.1**
  it('does not modify the caller bytes and parses the same bytes to equal results', () => {
    fc.assert(
      fc.property(arbSpec, ({ engine, codepage, databaseKey }) => {
        const written = writeAccess({ engine, codepage, databaseKey, tables: [] });
        const bytes = written.bytes;
        const copy = bytes.slice();
        const first = parseDatabaseDefinitionPage(makeSource(bytes));
        const second = parseDatabaseDefinitionPage(makeSource(bytes));
        expect(bytes.length).toBe(copy.length);
        expect(bytes.every((b, i) => b === copy[i])).toBe(true);
        expect(second).toEqual(first);
      }),
      RUNS,
    );
  });
});
