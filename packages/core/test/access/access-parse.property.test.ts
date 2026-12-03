import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseAccess } from '../../src/access-parse.js';
import type { Diagnostic } from '../../src/result.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessColumnType,
  AccessEngine,
  AccessRowSpec,
  AccessSpec,
  AccessTableSpec,
  LongValueForm,
  OverflowPlacement,
} from '../access-writer/model.js';
import { enginePageSize } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

// Property 4 (idempotence and input immutability) and the end-to-end half of Property 6
// (encryption refusal reads page 0 only), both on parseAccess. Inputs: writer-built valid files,
// the same files damaged (cut at any point, hostile field writes), a valid first page followed by
// random bytes, and arbitrary bytes.

const RUNS = { numRuns: 100 };

// The writer lays out Jet3 only after task 18.1.
const ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007', 'ACE_2010', 'ACE_2016', 'ACE_2019'];
const ACE_ENGINES: readonly AccessEngine[] = ['ACE_2007', 'ACE_2010', 'ACE_2016', 'ACE_2019'];

// ---- Generators -----------------------------------------------------------------------------------

const ALL_TYPES: readonly AccessColumnType[] = [
  'BOOL',
  'BYTE',
  'INT',
  'LONGINT',
  'MONEY',
  'FLOAT',
  'DOUBLE',
  'DATETIME',
  'BINARY',
  'TEXT',
  'OLE',
  'MEMO',
  'REPID',
  'NUMERIC',
  'BIGBINARY',
];

function columnSpec(type: AccessColumnType, name: string): AccessColumnSpec {
  switch (type) {
    case 'NUMERIC':
      return { name, type, precision: 18, scale: 2 };
    case 'BINARY':
      return { name, type, length: 255 };
    default:
      return { name, type };
  }
}

const arbForm = fc.constantFrom<LongValueForm>('inline', 'single', 'chained');

function value(v: string | number | boolean | Uint8Array): AccessCellSpec {
  return { kind: 'value', value: v };
}

/** Decimal text with exactly `scale` fraction digits. */
function arbDecimal(scale: number): fc.Arbitrary<string> {
  return fc
    .tuple(
      fc.boolean(),
      fc.integer({ min: 0, max: 999_999 }),
      fc.integer({ min: 0, max: 10 ** scale - 1 }),
    )
    .map(([neg, whole, frac]) => `${neg ? '-' : ''}${whole}.${String(frac).padStart(scale, '0')}`);
}

function arbCell(type: AccessColumnType): fc.Arbitrary<AccessCellSpec> {
  const nul = fc.constant<AccessCellSpec>({ kind: 'null' });
  const some = ((): fc.Arbitrary<AccessCellSpec> => {
    switch (type) {
      case 'BOOL':
        return fc.boolean().map(value);
      case 'BYTE':
        return fc.integer({ min: 0, max: 0xff }).map(value);
      case 'INT':
        return fc.integer({ min: -0x8000, max: 0x7fff }).map(value);
      case 'LONGINT':
        return fc.integer({ min: -0x80000000, max: 0x7fffffff }).map(value);
      case 'FLOAT':
        return fc.float({ noNaN: true }).map(value);
      case 'DOUBLE':
        return fc.double({ noNaN: true }).map(value);
      case 'DATETIME':
        return fc.double({ min: -1000, max: 60000, noNaN: true }).map(value);
      case 'MONEY':
        return arbDecimal(4).map(value);
      case 'NUMERIC':
        return arbDecimal(2).map(value);
      case 'REPID':
        return fc.uuid().map(value);
      case 'BINARY':
        return fc.uint8Array({ maxLength: 80 }).map(value);
      case 'BIGBINARY':
        return fc.uint8Array({ maxLength: 120 }).map(value);
      case 'TEXT':
        return fc.string({ maxLength: 40 }).map(value);
      case 'MEMO':
      case 'OLE':
        return fc
          .tuple(arbForm, fc.uint8Array({ maxLength: 300 }))
          .map(([form, bytes]): AccessCellSpec => {
            // Empty content is written inline only.
            const f = bytes.length === 0 ? 'inline' : form;
            return { kind: 'long', value: { form: f, bytes } };
          });
    }
  })();
  // BOOL stores its value in the null mask, so the writer cannot write it as null.
  if (type === 'BOOL') return some;
  return fc.oneof({ weight: 1, arbitrary: nul }, { weight: 5, arbitrary: some });
}

const arbTable: fc.Arbitrary<AccessTableSpec> = fc
  .array(fc.constantFrom(...ALL_TYPES), { minLength: 1, maxLength: 8 })
  .chain((types) => {
    const columns = types.map((t, i) => columnSpec(t, `c${i}`));
    const arbRow = fc
      .record({
        deleted: fc.boolean(),
        overflow: fc.boolean(),
        placement: fc.constantFrom<OverflowPlacement>('unowned', 'owned-deleted'),
        cells: fc.tuple(...types.map(arbCell)),
      })
      .map((d): AccessRowSpec => ({
        deleted: d.deleted,
        overflow: d.overflow,
        overflowPlacement: d.placement,
        cells: d.cells,
      }));
    return fc
      .record({
        rows: fc.array(arbRow, { maxLength: 15 }),
        dataPageCount: fc.integer({ min: 0, max: 3 }),
      })
      .map(({ rows, dataPageCount }): AccessTableSpec => ({
        name: 'T',
        columns,
        rows,
        dataPageCount,
      }));
  });

/** One to three tables and one query row in the catalog, so a skipped object is present. */
const arbSpec: fc.Arbitrary<AccessSpec> = fc
  .record({
    engine: fc.constantFrom(...ENGINES),
    tables: fc.array(arbTable, { minLength: 1, maxLength: 3 }),
  })
  .map(({ engine, tables }): AccessSpec => {
    const named = tables.map((t, i): AccessTableSpec => ({ ...t, name: `T${i}` }));
    return {
      engine,
      tables: named,
      catalog: [
        ...named.map((t, i) => ({ tableIndex: i, name: t.name, type: 1, flags: 0 })),
        { id: 0, name: 'Q', type: 5, flags: 0 },
      ],
    };
  });

function written(spec: AccessSpec): Uint8Array {
  const out = writeAccess(spec);
  expect(out.problems).toEqual([]);
  return out.bytes;
}

type Mutation =
  | { kind: 'byte'; at: number; value: number }
  | { kind: 'u32'; at: number; value: number }
  | { kind: 'u16'; at: number; value: number };

const arbMutation: fc.Arbitrary<Mutation> = fc.record({
  kind: fc.constantFrom<'byte' | 'u16' | 'u32'>('byte', 'u16', 'u32'),
  // Either anywhere in the file, or near the start of one of the first pages.
  at: fc.oneof(
    fc.integer({ min: 0, max: 0x7fffffff }),
    fc
      .tuple(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 0x1ff }))
      .map(([page, inner]) => page * 4096 + inner),
  ),
  value: fc.oneof(
    fc.constantFrom(0, 1, 0xff, 0xffff, 0x7fffffff, 0xffffffff),
    fc.integer({ min: 0, max: 0xffffffff }),
  ),
});

function mutate(bytes: Uint8Array, mutations: Mutation[]): Uint8Array {
  const out = bytes.slice();
  if (out.length === 0) return out;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (const m of mutations) {
    const at = m.at % out.length;
    if (m.kind === 'byte') out[at] = m.value & 0xff;
    else if (m.kind === 'u16' && at + 2 <= out.length) view.setUint16(at, m.value & 0xffff, true);
    else if (m.kind === 'u32' && at + 4 <= out.length) view.setUint32(at, m.value >>> 0, true);
  }
  return out;
}

const arbValid: fc.Arbitrary<Uint8Array> = arbSpec.map(written);

const arbTruncated: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbValid, fc.double({ min: 0, max: 1, noNaN: true }))
  .map(([bytes, f]) => bytes.slice(0, Math.floor(f * bytes.length)));

const arbHostile: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbValid, fc.array(arbMutation, { minLength: 1, maxLength: 8 }))
  .map(([bytes, ms]) => mutate(bytes, ms));

const arbHostileCut: fc.Arbitrary<Uint8Array> = fc
  .tuple(
    arbValid,
    fc.array(arbMutation, { minLength: 1, maxLength: 4 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
  )
  .map(([bytes, ms, f]) => {
    const m = mutate(bytes, ms);
    return m.slice(0, Math.floor(f * m.length));
  });

/** A valid page 0 followed by random bytes. */
const arbValidHeaderRandomBody: fc.Arbitrary<Uint8Array> = fc
  .tuple(arbSpec, fc.uint8Array({ maxLength: 20_000 }))
  .map(([spec, body]) => {
    const head = written(spec).slice(0, enginePageSize(spec.engine));
    const out = new Uint8Array(head.length + body.length);
    out.set(head, 0);
    out.set(body, head.length);
    return out;
  });

const arbRandom: fc.Arbitrary<Uint8Array> = fc.uint8Array({ maxLength: 3000 });

// ---- Checks ---------------------------------------------------------------------------------------

/** JSON text where Uint8Array values are compared by content, and non-finite numbers by name. */
function stable(result: unknown): string {
  return JSON.stringify(result, (_key, v: unknown) => {
    if (v instanceof Uint8Array) return { bytes: Array.from(v) };
    if (typeof v === 'number' && !Number.isFinite(v)) return `number:${String(v)}`;
    if (typeof v === 'number' && Object.is(v, -0)) return 'number:-0';
    return v;
  });
}

function allDiagnostics(result: ReturnType<typeof parseAccess>): Diagnostic[] {
  const out: Diagnostic[] = [...result.warnings];
  if (!result.ok) {
    out.push(result.error);
  } else {
    for (const t of result.value.tables) out.push(...t.diagnostics);
  }
  return out;
}

function checkInput(bytes: Uint8Array): void {
  const copy = bytes.slice();
  const first = parseAccess(bytes);
  expect(bytes).toEqual(copy);
  const second = parseAccess(bytes);
  expect(bytes).toEqual(copy);

  // Same bytes twice, and the same content in a separate buffer, give deeply equal results.
  expect(second).toEqual(first);
  expect(parseAccess(copy)).toEqual(first);
  expect(stable(second)).toBe(stable(first));

  // Result is well formed. A usable result is never reported alongside an error.
  expect(typeof first.ok).toBe('boolean');
  expect(Array.isArray(first.warnings)).toBe(true);
  if (!first.ok) expect(first.error.code).toMatch(/^MDB_[A-Z0-9_]+$/);

  for (const d of allDiagnostics(first)) {
    expect(Number.isInteger(d.offset)).toBe(true);
    expect(d.offset).toBeGreaterThanOrEqual(0);
    expect(d.offset).toBeLessThanOrEqual(bytes.length);
  }
}

// ---- Properties -----------------------------------------------------------------------------------

describe('parseAccess: Property 4', () => {
  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('parses a valid file twice to equal results and leaves the input untouched', () => {
    fc.assert(
      fc.property(arbValid, (bytes) => {
        checkInput(bytes);
        // The writer's output is readable.
        expect(parseAccess(bytes).ok).toBe(true);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for a valid file cut at any point', () => {
    fc.assert(fc.property(arbTruncated, checkInput), RUNS);
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for a valid file with hostile length, count and offset writes', () => {
    fc.assert(fc.property(arbHostile, checkInput), RUNS);
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for hostile writes followed by a cut', () => {
    fc.assert(fc.property(arbHostileCut, checkInput), RUNS);
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for a valid page 0 followed by random bytes', () => {
    fc.assert(fc.property(arbValidHeaderRandomBody, checkInput), RUNS);
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for arbitrary bytes', () => {
    fc.assert(fc.property(arbRandom, checkInput), RUNS);
  });

  // Feature: access-parser, Property 4: Idempotence and input immutability
  // **Validates: Requirements 13.6**
  it('holds for a view into a larger buffer', () => {
    fc.assert(
      fc.property(arbValid, fc.integer({ min: 1, max: 64 }), (bytes, pad) => {
        const host = new Uint8Array(bytes.length + pad * 2).fill(0xa5);
        host.set(bytes, pad);
        const view = host.subarray(pad, pad + bytes.length);
        const hostCopy = host.slice();
        expect(parseAccess(view)).toEqual(parseAccess(bytes));
        expect(host).toEqual(hostCopy);
      }),
      RUNS,
    );
  });
});

describe('parseAccess: Property 6, encryption refusal end to end', () => {
  const arbEncrypted: fc.Arbitrary<AccessSpec> = fc
    .record({
      engine: fc.constantFrom(...ENGINES),
      key: fc.integer({ min: 1, max: 0xffffffff }),
      descriptor: fc.integer({ min: 1, max: 400 }),
      useDescriptorOnly: fc.boolean(),
      tables: fc.array(arbTable, { minLength: 0, maxLength: 2 }),
    })
    .map(({ engine, key, descriptor, useDescriptorOnly, tables }): AccessSpec => {
      const named = tables.map((t, i): AccessTableSpec => ({ ...t, name: `T${i}` }));
      const spec: AccessSpec = { engine, tables: named };
      // An Ace file with a descriptor and a zero key is also encrypted.
      if (useDescriptorOnly && ACE_ENGINES.includes(engine)) {
        spec.databaseKey = 0;
        spec.officeEncryptionDescriptorLength = descriptor;
      } else {
        spec.databaseKey = key;
      }
      return spec;
    });

  // Feature: access-parser, Property 6: Encryption refusal
  // **Validates: Requirements 3.1, 3.2**
  it('returns ok: false from page 0 alone exactly as from the whole file', () => {
    fc.assert(
      fc.property(arbEncrypted, (spec) => {
        const bytes = written(spec);
        const page0 = bytes.slice(0, enginePageSize(spec.engine));
        const copy = bytes.slice();

        const full = parseAccess(bytes);
        const only = parseAccess(page0);

        expect(bytes).toEqual(copy);
        expect(full.ok).toBe(false);
        if (full.ok) return;
        expect(full.error.code).toBe('MDB_DATABASE_ENCRYPTED');
        // Nothing past page 0 was consulted: removing it changes nothing.
        expect(only).toEqual(full);
        expect(stable(only)).toBe(stable(full));
        for (const d of allDiagnostics(full)) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(page0.length);
        }
      }),
      RUNS,
    );
  });
});
