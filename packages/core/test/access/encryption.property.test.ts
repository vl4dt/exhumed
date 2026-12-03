import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { detectEncryption } from '../../src/access/encryption.js';
import {
  DATABASE_KEY_OFFSET,
  OFFICE_DESCRIPTOR_OFFSET,
  parseDatabaseDefinitionPage,
  type DatabaseHeader,
} from '../../src/access/header.js';
import { makeSource } from '../../src/bytes/source.js';
import { enginePageSize, type AccessEngine, type AccessTableSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Property 6 (encryption refusal), tested at the level available before parseAccess exists
// (task 16.1). detectEncryption consumes only the DatabaseHeader and reads no page. That is
// shown here by running it on a header parsed from page 0 alone, with every later byte absent,
// and requiring the same result as for the whole file. The end-to-end form (parseAccess returns
// ok: false with MDB_DATABASE_ENCRYPTED and `pageAt` is never called with a page number >= 1)
// is asserted again in the 16.x tasks.

const RUNS = { numRuns: 100 };

// The writer lays out Jet4 and Ace only until task 18.1 adds Jet3.
const JET4_ENGINES: readonly AccessEngine[] = ['JET4'];
const ACE_ENGINES: readonly AccessEngine[] = ['ACE_2007', 'ACE_2010', 'ACE_2016', 'ACE_2019'];
const ALL_ENGINES: readonly AccessEngine[] = [...JET4_ENGINES, ...ACE_ENGINES];

const arbNonZeroKey = fc.integer({ min: 1, max: 0xffffffff });
const arbDescriptorLength = fc.integer({ min: 1, max: 400 });

const arbCodepage = fc.integer({ min: 0, max: 0xffff });

const arbTables = fc.constantFrom<AccessTableSpec[]>(
  [],
  [
    {
      name: 'T',
      columns: [{ name: 'A', type: 'LONGINT' }],
      rows: [
        { deleted: false, cells: [{ kind: 'value', value: 1 }] },
        { deleted: false, cells: [{ kind: 'value', value: 2 }] },
      ],
    },
  ],
);

interface Page0Run {
  full: ReturnType<typeof detectEncryption>;
  page0Only: ReturnType<typeof detectEncryption>;
  header: DatabaseHeader;
}

function runBoth(spec: Parameters<typeof writeAccess>[0]): Page0Run | null {
  const written = writeAccess(spec);
  if (written.problems.length > 0) return null;
  const bytes = written.bytes;
  const copy = bytes.slice();
  const fullSource = makeSource(bytes);
  const fullHeader = parseDatabaseDefinitionPage(fullSource);
  const page0 = bytes.slice(0, enginePageSize(spec.engine));
  const page0Source = makeSource(page0);
  const page0Header = parseDatabaseDefinitionPage(page0Source);
  if (!fullHeader.ok || !page0Header.ok) return null;
  const full = detectEncryption(fullSource, fullHeader.value);
  const page0Only = detectEncryption(page0Source, page0Header.value);
  // The input is not mutated.
  expect(Array.from(bytes)).toEqual(Array.from(copy));
  return { full, page0Only, header: page0Header.value };
}

describe('detectEncryption: Property 6', () => {
  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.1**
  it('refuses a non-zero database key for every engine', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_ENGINES),
        arbNonZeroKey,
        fc.option(arbDescriptorLength, { nil: undefined }),
        arbCodepage,
        arbTables,
        (engine, databaseKey, descriptor, codepage, tables) => {
          const ran = runBoth({
            engine,
            databaseKey,
            codepage,
            ...descriptorField(ACE_ENGINES.includes(engine) ? descriptor : undefined),
            tables,
          });
          expect(ran).not.toBeNull();
          if (ran === null) return;
          expect(ran.header.databaseKey).toBe(databaseKey);
          for (const check of [ran.full, ran.page0Only]) {
            expect(check.encrypted).toBe(true);
            expect(check.refusalDiagnostic?.code).toBe('MDB_DATABASE_ENCRYPTED');
            expect(check.refusalDiagnostic?.offset).toBe(DATABASE_KEY_OFFSET);
          }
        },
      ),
      RUNS,
    );
  });

  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.2**
  it('refuses an Ace file with a non-empty Office descriptor even when the key is zero', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ACE_ENGINES),
        arbDescriptorLength,
        arbCodepage,
        arbTables,
        (engine, length, codepage, tables) => {
          const ran = runBoth({
            engine,
            databaseKey: 0,
            codepage,
            officeEncryptionDescriptorLength: length,
            tables,
          });
          expect(ran).not.toBeNull();
          if (ran === null) return;
          for (const check of [ran.full, ran.page0Only]) {
            expect(check.encrypted).toBe(true);
            expect(check.refusalDiagnostic?.code).toBe('MDB_DATABASE_ENCRYPTED');
            expect(check.refusalDiagnostic?.offset).toBe(OFFICE_DESCRIPTOR_OFFSET);
          }
        },
      ),
      RUNS,
    );
  });

  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.3**
  it('accepts a zero key with no descriptor, for every engine', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_ENGINES),
        fc.constantFrom(undefined, 0),
        arbCodepage,
        arbTables,
        (engine, descriptor, codepage, tables) => {
          const ran = runBoth({
            engine,
            databaseKey: 0,
            codepage,
            ...descriptorField(descriptor),
            tables,
          });
          expect(ran).not.toBeNull();
          if (ran === null) return;
          for (const check of [ran.full, ran.page0Only]) {
            expect(check).toEqual({ encrypted: false, refusalDiagnostic: null });
          }
        },
      ),
      RUNS,
    );
  });

  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.2, 3.3**
  it('does not treat an Office descriptor as encryption for Jet4', () => {
    fc.assert(
      fc.property(arbDescriptorLength, arbCodepage, (length, codepage) => {
        // The writer ignores the descriptor for Jet4, so set the header field directly.
        const ran = runBoth({ engine: 'JET4', databaseKey: 0, codepage, tables: [] });
        expect(ran).not.toBeNull();
        if (ran === null) return;
        const header: DatabaseHeader = { ...ran.header, officeEncryptionDescriptorLength: length };
        const check = detectEncryption(makeSource(new Uint8Array(0)), header);
        expect(check).toEqual({ encrypted: false, refusalDiagnostic: null });
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.1, 3.2, 3.3**
  it('gives the same verdict from page 0 alone as from the whole file', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_ENGINES),
        fc.oneof(fc.constant(0), arbNonZeroKey),
        fc.oneof(fc.constant(0), arbDescriptorLength),
        arbTables,
        (engine, databaseKey, descriptor, tables) => {
          const ran = runBoth({
            engine,
            databaseKey,
            ...descriptorField(ACE_ENGINES.includes(engine) ? descriptor : undefined),
            tables,
          });
          expect(ran).not.toBeNull();
          if (ran === null) return;
          expect(ran.page0Only).toEqual(ran.full);
          const expected = databaseKey !== 0 || (ACE_ENGINES.includes(engine) && descriptor > 0);
          expect(ran.full.encrypted).toBe(expected);
          expect(ran.full.refusalDiagnostic === null).toBe(!expected);
        },
      ),
      RUNS,
    );
  });
});

function descriptorField(n: number | undefined): { officeEncryptionDescriptorLength?: number } {
  return n === undefined ? {} : { officeEncryptionDescriptorLength: n };
}
