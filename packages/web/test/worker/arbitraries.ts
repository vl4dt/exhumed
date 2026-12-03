// Generators and a counting fake for the worker protocol tests (Requirements 3.2, 3.6, 4.2).
// Test-only. Imports only the ExhumeDeps type from src/worker/handler.ts.
//
// Byte generators mirror packages/core/test/properties/classify.test.ts; web tests cannot
// import core test files. Real dBase bytes come from a small local writer below, and real
// Access bytes from the licensed files under samples/ (read with Node fs, tests only).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { ExhumeDeps } from '../../src/worker/handler.js';

// ---------------------------------------------------------------------------------------
// Access-shaped and arbitrary bytes (shape of core's classify.test.ts generators)
// ---------------------------------------------------------------------------------------

export const ENGINE_OFFSET = 0x04;
export const ENGINE_LENGTH = 15;
/** Shortest buffer that can hold an engine name. */
export const MIN_CLASSIFY_LENGTH = ENGINE_OFFSET + ENGINE_LENGTH; // 19

export function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

export const JET = ascii('Standard Jet DB');
export const ACE = ascii('Standard ACE DB');

const arbByte = fc.integer({ min: 0, max: 255 });
export const arbBytes = (max: number): fc.Arbitrary<Uint8Array> =>
  fc.uint8Array({ minLength: 0, maxLength: max });

/** Buffer holding a Jet or ACE engine name at 0x04, with arbitrary prefix and tail. */
export const arbAccessLike: fc.Arbitrary<Uint8Array> = fc
  .record({
    name: fc.constantFrom(JET, ACE),
    prefix: fc.uint8Array({ minLength: ENGINE_OFFSET, maxLength: ENGINE_OFFSET }),
    tail: arbBytes(64),
  })
  .map(({ name, prefix, tail }) => {
    const out = new Uint8Array(prefix.length + name.length + tail.length);
    out.set(prefix, 0);
    out.set(name, prefix.length);
    out.set(tail, prefix.length + name.length);
    return out;
  });

/** Access-shaped buffer with 1..4 byte mutations anywhere. */
export const arbMutated: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    arbAccessLike,
    fc.array(fc.tuple(fc.nat({ max: 200 }), arbByte), { minLength: 1, maxLength: 4 }),
  )
  .map(([base, edits]) => {
    const out = base.slice();
    for (const [pos, value] of edits) out[pos % out.length] = value;
    return out;
  });

/** Access-shaped buffer cut at any length, including below 19. */
export const arbTruncated: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbAccessLike, fc.nat({ max: 100 }))
  .map(([base, cut]) => base.slice(0, Math.min(cut, base.length)));

/** Any of the above, for classification properties. */
export const arbClassifyBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  arbBytes(128),
  arbAccessLike,
  arbMutated,
  arbTruncated,
);

/** Oracle: independent restatement of the engine-name rule. */
export function expectedFormat(bytes: Uint8Array): 'ACCESS' | 'DBF' {
  if (bytes.length < MIN_CLASSIFY_LENGTH) return 'DBF';
  const field = bytes.slice(ENGINE_OFFSET, ENGINE_OFFSET + ENGINE_LENGTH);
  for (const name of [JET, ACE]) {
    if (name.every((b, i) => field[i] === b)) return 'ACCESS';
  }
  return 'DBF';
}

// ---------------------------------------------------------------------------------------
// Real dBase bytes (test-only writer; never ships)
// ---------------------------------------------------------------------------------------

export interface DbfRowSpec {
  name: string;
  amount: number | null;
  note: string | null;
  deleted: boolean;
}

export interface DbfSpec {
  rows: DbfRowSpec[];
  withMemo: boolean;
}

export interface DbfInput {
  spec: DbfSpec;
  bytes: Uint8Array;
  /** The .dbt sidecar; null when the table has no memo field. */
  memoBytes: Uint8Array | null;
}

const NAME_WIDTH = 12;
const AMOUNT_WIDTH = 8;
const MEMO_WIDTH = 10;
const DBT_BLOCK = 512;

function putAscii(out: Uint8Array, offset: number, text: string, width: number, pad: number): void {
  out.fill(pad, offset, offset + width);
  for (let i = 0; i < Math.min(text.length, width); i++)
    out[offset + i] = text.charCodeAt(i) & 0x7f;
}

/** Builds a dBase III table (and a .dbt when memo is requested) from the spec. */
export function writeDbf(spec: DbfSpec): DbfInput {
  const fields: Array<{ name: string; type: string; length: number }> = [
    { name: 'NAME', type: 'C', length: NAME_WIDTH },
    { name: 'AMOUNT', type: 'N', length: AMOUNT_WIDTH },
  ];
  if (spec.withMemo) fields.push({ name: 'NOTE', type: 'M', length: MEMO_WIDTH });
  const recordLength = 1 + fields.reduce((sum, f) => sum + f.length, 0);
  const headerLength = 32 + 32 * fields.length + 1;
  const total = headerLength + recordLength * spec.rows.length + 1;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out[0] = spec.withMemo ? 0x83 : 0x03;
  out[1] = 99;
  out[2] = 1;
  out[3] = 1;
  view.setUint32(4, spec.rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  out[29] = 0x03; // language driver: Windows ANSI (1252)
  fields.forEach((f, i) => {
    const at = 32 + 32 * i;
    putAscii(out, at, f.name, 10, 0);
    out[at + 11] = f.type.charCodeAt(0);
    out[at + 16] = f.length;
  });
  out[headerLength - 1] = 0x0d;

  const memos: string[] = [];
  spec.rows.forEach((row, i) => {
    const at = headerLength + recordLength * i;
    out[at] = row.deleted ? 0x2a : 0x20;
    putAscii(out, at + 1, row.name, NAME_WIDTH, 0x20);
    const amount = row.amount === null ? '' : String(row.amount);
    putAscii(out, at + 1 + NAME_WIDTH, amount.padStart(AMOUNT_WIDTH, ' '), AMOUNT_WIDTH, 0x20);
    if (spec.withMemo) {
      const memoAt = at + 1 + NAME_WIDTH + AMOUNT_WIDTH;
      if (row.note === null) {
        out.fill(0x20, memoAt, memoAt + MEMO_WIDTH);
      } else {
        memos.push(row.note);
        putAscii(out, memoAt, String(memos.length).padStart(MEMO_WIDTH, ' '), MEMO_WIDTH, 0x20);
      }
    }
  });
  out[total - 1] = 0x1a;

  if (!spec.withMemo) return { spec, bytes: out, memoBytes: null };
  const dbt = new Uint8Array(DBT_BLOCK * (1 + memos.length));
  new DataView(dbt.buffer).setUint32(0, 1 + memos.length, true);
  memos.forEach((text, i) => {
    const at = DBT_BLOCK * (1 + i);
    putAscii(dbt, at, text, DBT_BLOCK - 2, 0);
    dbt[at + Math.min(text.length, DBT_BLOCK - 2)] = 0x1a;
    dbt[at + Math.min(text.length, DBT_BLOCK - 2) + 1] = 0x1a;
  });
  return { spec, bytes: out, memoBytes: dbt };
}

const PRINTABLE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';
const arbText = (max: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...PRINTABLE.split('')), { minLength: 0, maxLength: max })
    .map((chars) => chars.join(''));

export const arbDbfRow: fc.Arbitrary<DbfRowSpec> = fc.record({
  name: arbText(NAME_WIDTH),
  amount: fc.option(
    fc.integer({ min: -9_999_999, max: 99_999_999 }).map((n) => n % 10 ** (AMOUNT_WIDTH - 1)),
    {
      nil: null,
    },
  ),
  note: fc.option(arbText(40), { nil: null }),
  deleted: fc.boolean(),
});

export const arbDbfSpec: fc.Arbitrary<DbfSpec> = fc.record({
  rows: fc.array(arbDbfRow, { minLength: 0, maxLength: 8 }),
  withMemo: fc.boolean(),
});

/** Real dBase bytes, with the matching memo sidecar when the table has a memo field. */
export const arbDbfInput: fc.Arbitrary<DbfInput> = arbDbfSpec.map(writeDbf);

/** A real dBase file cut at any length, including inside the header. */
export const arbTruncatedDbf: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbDbfInput, fc.nat({ max: 1_000 }))
  .map(([input, cut]) => input.bytes.slice(0, Math.min(cut, input.bytes.length)));

/** A plausible dBase header followed by an arbitrary body. Random bytes alone rarely pass the header. */
export const arbDbfHeaderPlusRandomBody: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbDbfInput, arbBytes(256))
  .map(([input, body]) => {
    const headerLength = new DataView(input.bytes.buffer).getUint16(8, true);
    const out = new Uint8Array(headerLength + body.length);
    out.set(input.bytes.subarray(0, headerLength), 0);
    out.set(body, headerLength);
    return out;
  });

// ---------------------------------------------------------------------------------------
// Sample files (Node fs, tests only)
// ---------------------------------------------------------------------------------------

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const SAMPLES_DIR = join(REPO_ROOT, 'samples');

export interface SampleFile {
  /** Path relative to the samples directory, with `/` separators. */
  path: string;
  format: 'DBF' | 'ACCESS';
}

function listSamples(dir: string, format: 'DBF' | 'ACCESS', pattern: RegExp): SampleFile[] {
  if (!existsSync(dir)) return [];
  const found: SampleFile[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (pattern.test(entry.name)) {
        found.push({
          path: full
            .slice(SAMPLES_DIR.length + 1)
            .split('\\')
            .join('/'),
          format,
        });
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

/** Sample files present on disk, smallest-risk first; Access files over 1 MB are left out to keep runs short. */
export const SAMPLE_FILES: readonly SampleFile[] = [
  ...listSamples(join(SAMPLES_DIR, 'dbf'), 'DBF', /\.dbf$/i),
  ...listSamples(join(SAMPLES_DIR, 'access'), 'ACCESS', /\.(mdb|accdb)$/i).filter(
    (s) => readFileSync(join(SAMPLES_DIR, s.path)).length <= 1_000_000,
  ),
];

export function readSample(sample: SampleFile): Uint8Array {
  return new Uint8Array(readFileSync(join(SAMPLES_DIR, sample.path)));
}

/** Picks one of the sample files; the pick is shrinkable. Fails fast when samples/ is absent. */
export const arbSampleFile: fc.Arbitrary<SampleFile> = fc.constantFrom(...SAMPLE_FILES);

// ---------------------------------------------------------------------------------------
// Run inputs: format and memo-presence combinations
// ---------------------------------------------------------------------------------------

export type RunFormat = 'DBF' | 'ACCESS';

/** Fields of a 'run' request that the test controls; `stem` is a plain file stem. */
export interface RunInput {
  /** The main-thread hint. The worker ignores it (Requirement 3.2). */
  format: RunFormat | null;
  bytes: ArrayBuffer;
  memoBytes: ArrayBuffer | null;
  stem: string;
  /** The format the bytes really are, by construction. */
  truth: RunFormat | 'UNKNOWN';
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return copy;
}

const arbStem = fc
  .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-'.split('')), {
    minLength: 1,
    maxLength: 12,
  })
  .map((chars) => chars.join(''));

/** Hint on the request: absent, correct, or wrong. */
const arbHint: fc.Arbitrary<RunFormat | null> = fc.constantFrom<RunFormat | null>(
  null,
  'DBF',
  'ACCESS',
);

/** Every format by memo-presence combination: memo supplied or not, for either format. */
export const arbFormatMemoCombo: fc.Arbitrary<{ format: RunFormat; memoPresent: boolean }> =
  fc.record({
    format: fc.constantFrom<RunFormat>('DBF', 'ACCESS'),
    memoPresent: fc.boolean(),
  });

/** Synthetic run input of the given combination; bytes are cheap (header-only or arbitrary). */
export const arbRunInput: fc.Arbitrary<RunInput> = fc
  .tuple(arbFormatMemoCombo, arbAccessLike, arbDbfInput, arbBytes(64), arbHint, arbStem)
  .map(([combo, access, dbf, memo, hint, stem]) => {
    const main = combo.format === 'ACCESS' ? access : dbf.bytes;
    const memoSource = dbf.memoBytes ?? memo;
    return {
      format: hint,
      bytes: toArrayBuffer(main),
      memoBytes: combo.memoPresent ? toArrayBuffer(memoSource) : null,
      stem,
      truth: combo.format,
    };
  });

/** Run input over arbitrary or damaged bytes; the true format is whatever classifyInput says. */
export const arbRawRunInput: fc.Arbitrary<RunInput> = fc
  .tuple(
    fc.oneof(arbClassifyBytes, arbTruncatedDbf, arbDbfHeaderPlusRandomBody),
    fc.option(arbBytes(64), { nil: null }),
    arbHint,
    arbStem,
  )
  .map(([bytes, memo, hint, stem]) => ({
    format: hint,
    bytes: toArrayBuffer(bytes),
    memoBytes: memo === null ? null : toArrayBuffer(memo),
    stem,
    truth: 'UNKNOWN' as const,
  }));

/** Run input over a real sample file (bytes read from samples/). */
export const arbSampleRunInput: fc.Arbitrary<RunInput> = fc
  .tuple(arbSampleFile, arbHint, arbStem)
  .map(([sample, hint, stem]) => ({
    format: hint,
    bytes: toArrayBuffer(readSample(sample)),
    memoBytes: null,
    stem,
    truth: sample.format,
  }));

// ---------------------------------------------------------------------------------------
// Counting fake for the injected exhumation dependencies
// ---------------------------------------------------------------------------------------

export interface DbfCall {
  bytes: Uint8Array;
  /** Number of arguments actually passed; 1 means no memo argument. */
  argCount: number;
  memo: Uint8Array | undefined;
}

export interface AccessCall {
  bytes: Uint8Array;
  argCount: number;
}

export interface CountingExhume {
  deps: ExhumeDeps;
  dbfCalls: DbfCall[];
  accessCalls: AccessCall[];
  /** Total calls to either function. */
  total(): number;
  reset(): void;
}

/**
 * Builds deps that record every call, then delegate to the real parsers by default so
 * the worker's real exhume path is exercised. Pass `impl` to substitute either function.
 */
export function createCountingExhume(impl: Partial<ExhumeDeps> = {}): CountingExhume {
  const dbfCalls: DbfCall[] = [];
  const accessCalls: AccessCall[] = [];
  const realDbf = impl.exhumeDbf ?? exhumeDbf;
  const realAccess = impl.exhumeAccess ?? exhumeAccess;
  const deps: ExhumeDeps = {
    exhumeDbf: (...args: [Uint8Array, Uint8Array?]) => {
      dbfCalls.push({ bytes: args[0], argCount: args.length, memo: args[1] });
      return realDbf(...args);
    },
    exhumeAccess: (...args: [Uint8Array]) => {
      accessCalls.push({ bytes: args[0], argCount: args.length });
      return realAccess(...args);
    },
  };
  return {
    deps,
    dbfCalls,
    accessCalls,
    total: () => dbfCalls.length + accessCalls.length,
    reset: () => {
      dbfCalls.length = 0;
      accessCalls.length = 0;
    },
  };
}
