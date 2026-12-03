import type { AccessExhumation, AccessFileReport } from '@exhumed/core';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { tableNotFoundError } from '../src/errors.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 15: An unmatched table selector is rejected without a
// second parse call
// **Validates: Requirements 6.5**
//
// Ambiguities in Requirement 6.5, so the generators avoid them:
// - Whether name matching is case-sensitive or trimmed is not stated. Unmatched string
//   selectors differ from every table name even after trim and case folding.
// - Whether an all-digit string such as "0" is a name miss or an index is not stated.
//   Unmatched string selectors are never all digits.
// Unmatched numbers are integers >= N, which are unambiguous.

const core = vi.hoisted(() => ({
  calls: [] as unknown[][],
  next: undefined as unknown,
}));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (...args: Parameters<typeof actual.exhumeAccess>) => {
      core.calls.push(args);
      return core.next;
    },
  };
});

const ROOT = '/root';
const MDB = `${ROOT}/t.mdb`;

/** Bytes 4..18 carry the engine name, so classifyInput returns ACCESS. */
function accessBytes(): Uint8Array {
  const bytes = new Uint8Array(64);
  const name = 'Standard Jet DB';
  for (let i = 0; i < name.length; i++) bytes[4 + i] = name.charCodeAt(i);
  return bytes;
}

const genericReport = (() => {
  // A real table report, reused for every fake table.
  const fixture = buildDbf(SMALL_SPEC);
  return { dbf: fixture.dbf };
})();

async function makeExhumation(names: readonly string[]): Promise<AccessExhumation> {
  const { exhumeDbf } = await vi.importActual<typeof import('@exhumed/core')>('@exhumed/core');
  const exhumed = exhumeDbf(genericReport.dbf);
  const tableReport = exhumed.report;
  const fileReport: AccessFileReport = {
    schemaVersion: 2,
    statement: 'Fake exhumation for selector tests.',
    outcome: 'RECOVERED',
    source: {
      format: 'ACCESS',
      engine: 'JET4',
      formatByte: '01',
      pageSize: 4096,
      encrypted: false,
      input: { byteLength: 64, sha256: null },
    },
    encoding: { codepage: null, textEncoding: 'UCS2' },
    tables: names.map((name, index) => ({
      index,
      name,
      tableDefPage: index + 2,
      rowCount: 0,
      diagnosticCount: 0,
    })),
    skippedObjects: [],
    diagnostics: [],
    summary: { tableCount: names.length, skippedObjectCount: 0, errorCount: 0, warningCount: 0 },
  };
  return {
    ok: true,
    database: {
      version: { formatByte: 1, subVersionByte: 0, engine: 'JET4' },
      pageSize: 4096,
      encoding: { codepage: null, textEncoding: 'UCS2' },
      encrypted: false,
      tables: names.map((name, index) => ({
        name,
        tableDefPage: index + 2,
        columns: [],
        rows: [],
        header: { declared: { recordCount: 0 }, computed: { recordCount: 0 } },
        diagnostics: [],
      })),
      skippedObjects: [],
    },
    fileReport,
    tableReports: names.map(() => tableReport),
  };
}

beforeEach(() => {
  core.calls = [];
  core.next = undefined;
});

const arbNames: fc.Arbitrary<string[]> = fc.uniqueArray(fc.string({ maxLength: 12 }), {
  maxLength: 6,
});

const ALL_DIGITS = /^\d+$/;

function arbUnmatchedSelector(names: readonly string[]): fc.Arbitrary<string | number> {
  const folded = new Set(names.map((n) => n.trim().toLowerCase()));
  const arbString = fc
    .string({ maxLength: 12 })
    .filter((s) => !ALL_DIGITS.test(s) && !folded.has(s.trim().toLowerCase()));
  const arbIndex = fc.integer({ min: names.length, max: names.length + 1000 });
  return fc.oneof(arbString, arbIndex);
}

const arbScenario = arbNames.chain((names) =>
  arbUnmatchedSelector(names).map((selector) => ({ names, selector })),
);

describe('handleExhumeAccess unmatched table selector', () => {
  it('returns tableNotFound, calls exhumeAccess once, writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async ({ names, selector }) => {
        core.calls = [];
        core.next = await makeExhumation(names);
        const fake = createFakeDeps({ [MDB]: accessBytes() }, { allowedRoot: ROOT });

        const result = await handleExhumeAccess(fake.deps, { path: MDB, table: selector });

        expect(result).toStrictEqual(tableNotFoundError(selector));
        expect(result.isError).toBe(true);
        expect(core.calls).toHaveLength(1);
        expect(fake.writes).toHaveLength(0);
      }),
    );
  });

  it('does not return tableNotFound for a name or index that matches', async () => {
    const arbMatched = arbNames
      .filter((names) => names.length > 0)
      .chain((names) =>
        fc.nat({ max: names.length - 1 }).chain((i) =>
          fc.constantFrom<string | number>(names[i] ?? '', i).map((selector) => ({
            names,
            selector,
          })),
        ),
      );

    await fc.assert(
      fc.asyncProperty(arbMatched, async ({ names, selector }) => {
        core.calls = [];
        core.next = await makeExhumation(names);
        const fake = createFakeDeps({ [MDB]: accessBytes() }, { allowedRoot: ROOT });

        const result = await handleExhumeAccess(fake.deps, { path: MDB, table: selector });

        expect(result).not.toStrictEqual(tableNotFoundError(selector));
        expect(core.calls).toHaveLength(1);
      }),
    );
  });
});

describe('selector rejection examples', () => {
  it('rejects index 0 when the file has no tables', async () => {
    core.next = await makeExhumation([]);
    const fake = createFakeDeps({ [MDB]: accessBytes() }, { allowedRoot: ROOT });

    const result = await handleExhumeAccess(fake.deps, { path: MDB, table: 0 });

    expect(result).toStrictEqual(tableNotFoundError(0));
    expect(core.calls).toHaveLength(1);
  });
});
