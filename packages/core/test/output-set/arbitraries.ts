// Generators for the buildOutputSet property tests (web-app, task 4.1).
//
// Every value is real: a file is encoded by the test writer (`test/writer/`,
// `test/access-writer/`), optionally damaged, then run through `exhumeDbf` or `exhumeAccess`.
// Each case carries the input bytes, the memo sidecar when there is one, an input file name, and
// the `{ format, exhumation }` pair that `OutputSetInput` (design.md, Components 2) describes.
//
// Everything is composed with fast-check combinators so that shrinking works. Row, column, and
// table counts are capped so 100 runs finish in a few seconds.

import fc from 'fast-check';
import { exhumeAccess } from '../../src/access-exhume.js';
import { exhumeDbf } from '../../src/exhume.js';
import type { OutputSetInput } from '../../src/output-set.js';
import type { AccessExhumation, Exhumation } from '../../src/report/types.js';
import {
  applyMemoMutation,
  applyMutation,
  arbMemoMutation,
  arbMutation,
  arbValidFileWith,
  type MemoFormatName,
  type ValidFile,
} from '../arbitraries.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessColumnType,
  AccessEngine,
  AccessSpec,
  AccessTableSpec,
} from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// ---- Shapes ------------------------------------------------------------------------------------

/** One generated case: the exhumation plus what it was built from. */
export interface OutputSetCase {
  /** Input file name, with extension. Pass `outputStem(fileName)` as the stem. */
  fileName: string;
  /** Bytes handed to the exhume function (after any damage). */
  bytes: Uint8Array;
  /** dBase memo sidecar bytes handed to `exhumeDbf`, when one was passed. */
  memoBytes?: Uint8Array;
  /** Names of the damage steps applied, in order. Empty for an undamaged file. */
  damage: string[];
  input: OutputSetInput;
}

export interface DbfOutputSetCase extends OutputSetCase {
  input: { format: 'DBF'; exhumation: Exhumation };
}

export interface AccessOutputSetCase extends OutputSetCase {
  input: { format: 'ACCESS'; exhumation: AccessExhumation };
  /** Table names given to the writer, in order. */
  tableNames: string[];
}

// ---- File names --------------------------------------------------------------------------------

const arbStem: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.stringMatching(/^[A-Za-z0-9_-]{1,8}$/) },
  fc.constantFrom('client.2019', '.hidden', 'Q1 report', 'a.b.c', 'LEDGER'),
);

function arbFileName(extensions: readonly string[]): fc.Arbitrary<string> {
  return fc
    .tuple(arbStem, fc.constantFrom(...extensions))
    .map(([stem, extension]) => `${stem}${extension}`);
}

// ---- dBase -------------------------------------------------------------------------------------

/** Damage applied after writing. Positions are fractions so a step fits any file length. */
type DbfDamage =
  | { kind: 'truncate'; fraction: number }
  | { kind: 'dropEofMarker' }
  | { kind: 'staleRecordCount'; extra: number }
  | { kind: 'mutation'; index: number }
  | { kind: 'memoShort'; fraction: number }
  | { kind: 'memoOmitted' }
  | { kind: 'memoMutation'; index: number };

const arbFraction: fc.Arbitrary<number> = fc.double({ min: 0, max: 1, noNaN: true });

const arbDbfDamage: fc.Arbitrary<DbfDamage> = fc.oneof(
  fc.record({ kind: fc.constant<'truncate'>('truncate'), fraction: arbFraction }),
  fc.constant<DbfDamage>({ kind: 'dropEofMarker' }),
  fc.record({
    kind: fc.constant<'staleRecordCount'>('staleRecordCount'),
    extra: fc.integer({ min: 1, max: 1000 }),
  }),
  fc.record({ kind: fc.constant<'mutation'>('mutation'), index: fc.nat() }),
  fc.record({ kind: fc.constant<'memoShort'>('memoShort'), fraction: arbFraction }),
  fc.constant<DbfDamage>({ kind: 'memoOmitted' }),
  fc.record({ kind: fc.constant<'memoMutation'>('memoMutation'), index: fc.nat() }),
);

function readU32LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function writeU32LE(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, true);
}

interface DbfBytes {
  dbf: Uint8Array;
  memo?: Uint8Array;
  damage: string[];
}

function memoFormatOf(file: ValidFile): MemoFormatName {
  return file.spec.memo?.format ?? 'dbt3';
}

function applyDbfDamage(
  file: ValidFile,
  steps: readonly DbfDamage[],
  mutations: readonly Parameters<typeof applyMutation>[1][],
  memoMutations: readonly Parameters<typeof applyMemoMutation>[1][],
): DbfBytes {
  let dbf: Uint8Array = file.dbf.slice();
  let memo: Uint8Array | undefined = file.memo?.slice();
  const damage: string[] = [];
  for (const step of steps) {
    switch (step.kind) {
      case 'truncate':
        dbf = dbf.slice(0, Math.floor(step.fraction * dbf.length));
        break;
      case 'dropEofMarker':
        if (dbf.length > 0 && dbf[dbf.length - 1] === 0x1a) dbf = dbf.slice(0, dbf.length - 1);
        break;
      case 'staleRecordCount':
        if (dbf.length >= 8) {
          // Both directions are stale: the declared count exceeds what the buffer holds.
          writeU32LE(dbf, 4, Math.min(0xffffffff, readU32LE(dbf, 4) + step.extra));
        }
        break;
      case 'mutation': {
        const m = mutations[step.index % Math.max(1, mutations.length)];
        if (m !== undefined) dbf = applyMutation(dbf, m);
        break;
      }
      case 'memoShort':
        if (memo !== undefined) memo = memo.slice(0, Math.floor(step.fraction * memo.length));
        break;
      case 'memoOmitted':
        memo = undefined;
        break;
      case 'memoMutation': {
        const m = memoMutations[step.index % Math.max(1, memoMutations.length)];
        if (m !== undefined && memo !== undefined) {
          memo = applyMemoMutation(memo, m, memoFormatOf(file));
        }
        break;
      }
    }
    damage.push(step.kind);
  }
  return memo === undefined ? { dbf, damage } : { dbf, memo, damage };
}

function dbfCase(
  fileName: string,
  file: ValidFile,
  steps: readonly DbfDamage[],
  mutations: readonly Parameters<typeof applyMutation>[1][],
  memoMutations: readonly Parameters<typeof applyMemoMutation>[1][],
): DbfOutputSetCase {
  const built = applyDbfDamage(file, steps, mutations, memoMutations);
  const exhumation = exhumeDbf(built.dbf, built.memo);
  const result: DbfOutputSetCase = {
    fileName,
    bytes: built.dbf,
    damage: built.damage,
    input: { format: 'DBF', exhumation },
  };
  if (built.memo !== undefined) result.memoBytes = built.memo;
  return result;
}

const DBF_LIMITS = { maxColumns: 5, maxRows: 8 } as const;

/** An undamaged dBase file, with its memo sidecar when the table has a memo column. */
export const arbDbfCase: fc.Arbitrary<DbfOutputSetCase> = fc
  .tuple(arbFileName(['.dbf', '.DBF', '.Dbf']), arbValidFileWith(DBF_LIMITS))
  .map(([fileName, file]) => dbfCase(fileName, file, [], [], []));

/**
 * A dBase file with 1-3 damage steps: truncation, a stale record count, a missing EOF marker,
 * header or body mutations, and a short, missing, or damaged memo sidecar.
 */
export const arbDamagedDbfCase: fc.Arbitrary<DbfOutputSetCase> = fc
  .record({
    fileName: arbFileName(['.dbf', '.DBF']),
    file: arbValidFileWith(DBF_LIMITS),
    steps: fc.array(arbDbfDamage, { minLength: 1, maxLength: 3 }),
    mutations: fc.array(arbMutation, { minLength: 1, maxLength: 2 }),
    memoMutations: fc.array(arbMemoMutation, { minLength: 1, maxLength: 2 }),
  })
  .map(({ fileName, file, steps, mutations, memoMutations }) =>
    dbfCase(fileName, file, steps, mutations, memoMutations),
  );

/** A dBase file whose bytes the parser can read, so the exhumation has `ok: true` and a table. */
export const arbReadableDbfCase: fc.Arbitrary<DbfOutputSetCase> = arbDbfCase.filter(
  (c) => c.input.exhumation.ok,
);

/** A dBase file with a memo column and its sidecar passed to `exhumeDbf`. */
export const arbDbfCaseWithMemo: fc.Arbitrary<DbfOutputSetCase> = arbDbfCase.filter(
  (c) => c.memoBytes !== undefined,
);

// ---- Access ------------------------------------------------------------------------------------

const ENGINES: readonly AccessEngine[] = [
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
  'ACE_2016',
  'ACE_2019',
];

const COLUMN_TYPES: readonly AccessColumnType[] = [
  'LONGINT',
  'INT',
  'BYTE',
  'DOUBLE',
  'BOOL',
  'TEXT',
];

function arbCell(type: AccessColumnType): fc.Arbitrary<AccessCellSpec> {
  const nul = fc.constant<AccessCellSpec>({ kind: 'null' });
  const value = (v: fc.Arbitrary<string | number | boolean>): fc.Arbitrary<AccessCellSpec> =>
    v.map((x): AccessCellSpec => ({ kind: 'value', value: x }));
  switch (type) {
    case 'LONGINT':
      return fc.oneof(value(fc.integer({ min: -100000, max: 100000 })), nul);
    case 'INT':
      return fc.oneof(value(fc.integer({ min: -30000, max: 30000 })), nul);
    case 'BYTE':
      return fc.oneof(value(fc.integer({ min: 0, max: 255 })), nul);
    case 'DOUBLE':
      return fc.oneof(value(fc.integer({ min: -100000, max: 100000 }).map((n) => n / 4)), nul);
    case 'BOOL':
      return value(fc.boolean());
    default:
      return fc.oneof(value(fc.stringMatching(/^[A-Za-z0-9]{0,12}$/)), nul);
  }
}

function arbAccessTable(name: string): fc.Arbitrary<AccessTableSpec> {
  return fc.array(fc.constantFrom(...COLUMN_TYPES), { minLength: 1, maxLength: 4 }).chain((types) =>
    fc
      .array(
        fc.record({
          deleted: fc.boolean(),
          cells: fc.tuple(...types.map(arbCell)),
        }),
        { maxLength: 5 },
      )
      .map((rows): AccessTableSpec => ({
        name,
        columns: types.map((type, i): AccessColumnSpec => ({ name: `C${i}`, type })),
        rows: rows.map((r) => ({ deleted: r.deleted, cells: r.cells })),
      })),
  );
}

const arbBaseName: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,7}$/);

/** Distinct table names, no two of which slug to the same value. */
const arbPlainNames: fc.Arbitrary<string[]> = fc
  .array(arbBaseName, { minLength: 1, maxLength: 4 })
  .map((bases) => bases.map((base, i) => `${base}${i}`));

/**
 * Distinct table names of which at least two slug to the same value, ignoring case. `Ab!` and
 * `Ab?` both slug to `Ab_`; `Ab` and `AB` differ only in case. A name that slugs to nothing
 * safe is covered by `arbBaseName` never producing one.
 */
const arbCollidingNames: fc.Arbitrary<string[]> = fc
  .record({
    base: arbBaseName,
    extras: fc.shuffledSubarray(['u', 'l', 'p'], { minLength: 0, maxLength: 3 }),
    other: fc.option(arbBaseName, { nil: undefined }),
  })
  .map(({ base, extras, other }) => {
    const names = [`${base}!`, `${base}?`];
    for (const extra of extras) {
      if (extra === 'u') names.push(`${base.toUpperCase()}!`);
      if (extra === 'l') names.push(`${base.toLowerCase()}?`);
      if (extra === 'p') names.push(`${base}#`);
    }
    if (other !== undefined) names.push(`${other}_x`);
    return [...new Set(names)].slice(0, 4);
  });

function specFromNames(names: readonly string[]): fc.Arbitrary<AccessSpec> {
  return fc
    .tuple(fc.constantFrom(...ENGINES), ...names.map(arbAccessTable))
    .map(([engine, ...tables]): AccessSpec => ({ engine, tables }));
}

function toAccessBytes(spec: AccessSpec): Uint8Array {
  return writeAccess(spec).bytes;
}

/** Damage applied to Access bytes. Positions are fractions so a step fits any file length. */
type AccessDamage =
  | { kind: 'truncate'; fraction: number }
  | { kind: 'flipBytes'; fraction: number; mask: number; count: number }
  | { kind: 'zeroRange'; fraction: number; length: number };

const arbAccessDamage: fc.Arbitrary<AccessDamage> = fc.oneof(
  fc.record({ kind: fc.constant<'truncate'>('truncate'), fraction: arbFraction }),
  fc.record({
    kind: fc.constant<'flipBytes'>('flipBytes'),
    fraction: arbFraction,
    mask: fc.integer({ min: 1, max: 255 }),
    count: fc.integer({ min: 1, max: 8 }),
  }),
  fc.record({
    kind: fc.constant<'zeroRange'>('zeroRange'),
    fraction: arbFraction,
    length: fc.integer({ min: 1, max: 4096 }),
  }),
);

function applyAccessDamage(bytes: Uint8Array, step: AccessDamage): Uint8Array {
  const out = bytes.slice();
  const start = Math.min(out.length, Math.floor(step.fraction * out.length));
  switch (step.kind) {
    case 'truncate':
      return out.slice(0, start);
    case 'flipBytes':
      for (let i = 0; i < step.count && out.length > 0; i++) {
        const at = (start + i) % out.length;
        out[at] = (out[at] ?? 0) ^ step.mask;
      }
      return out;
    case 'zeroRange':
      out.fill(0, start, Math.min(out.length, start + step.length));
      return out;
  }
}

function accessCase(
  fileName: string,
  names: readonly string[],
  bytes: Uint8Array,
  steps: readonly AccessDamage[],
): AccessOutputSetCase {
  const damaged = steps.reduce(applyAccessDamage, bytes);
  return {
    fileName,
    bytes: damaged,
    damage: steps.map((s) => s.kind),
    tableNames: [...names],
    input: { format: 'ACCESS', exhumation: exhumeAccess(damaged) },
  };
}

const arbAccessFileName: fc.Arbitrary<string> = arbFileName(['.mdb', '.accdb', '.MDB', '.ACCDB']);

function arbAccessCaseFrom(
  arbNames: fc.Arbitrary<string[]>,
  arbDamage: fc.Arbitrary<AccessDamage[]>,
): fc.Arbitrary<AccessOutputSetCase> {
  return fc
    .tuple(arbAccessFileName, arbNames)
    .chain(([fileName, names]) =>
      fc
        .tuple(specFromNames(names).map(toAccessBytes), arbDamage)
        .map(([bytes, steps]) => accessCase(fileName, names, bytes, steps)),
    );
}

const noDamage: fc.Arbitrary<AccessDamage[]> = fc.constant([]);

/**
 * An undamaged Access file with 1-4 tables, no two of which slug alike. `ok` is true and
 * `database.tables.length` equals `tableReports.length` and `tableNames.length`.
 */
export const arbAccessCase: fc.Arbitrary<AccessOutputSetCase> = arbAccessCaseFrom(
  arbPlainNames,
  noDamage,
);

/** An undamaged Access file with 2-4 tables, at least two of which slug to the same value. */
export const arbAccessCollisionCase: fc.Arbitrary<AccessOutputSetCase> = arbAccessCaseFrom(
  arbCollidingNames.filter((names) => names.length >= 2),
  noDamage,
);

/** An undamaged Access file with no tables. `ok` is true, with an empty table list. */
export const arbAccessEmptyCase: fc.Arbitrary<AccessOutputSetCase> = arbAccessCaseFrom(
  fc.constant<string[]>([]),
  noDamage,
);

/**
 * An Access file with 1-3 damage steps (truncation, flipped bytes, zeroed ranges), with plain or
 * colliding table names. The exhumation may be `ok: false`, or `ok: true` with warnings.
 */
export const arbDamagedAccessCase: fc.Arbitrary<AccessOutputSetCase> = arbAccessCaseFrom(
  fc.oneof(arbPlainNames, arbCollidingNames),
  fc.array(arbAccessDamage, { minLength: 1, maxLength: 3 }),
);

// ---- Mixed -------------------------------------------------------------------------------------

/** Any readable-or-damaged case, dBase or Access. */
export const arbOutputSetCase: fc.Arbitrary<OutputSetCase> = fc.oneof(
  { weight: 3, arbitrary: arbDbfCase },
  { weight: 3, arbitrary: arbDamagedDbfCase },
  { weight: 3, arbitrary: arbAccessCase },
  { weight: 2, arbitrary: arbAccessCollisionCase },
  { weight: 1, arbitrary: arbAccessEmptyCase },
  { weight: 2, arbitrary: arbDamagedAccessCase },
);
