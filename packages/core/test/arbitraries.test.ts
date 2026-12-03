import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../src/dbf-parse.js';
import {
  applyMemoMutation,
  applyMutation,
  arbCodepageBytes,
  arbColumn,
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbMemoDamage,
  arbMutation,
  arbPadding,
  arbRandomBytes,
  arbTable,
  arbValidFile,
  arbValidFileWith,
  differsFromOriginal,
  FAMILIES,
  LANGUAGE_DRIVERS,
  sameBytes,
  scanDescriptors,
  type Mutation,
} from './arbitraries.js';
import { definedBytes, WRITER_CODEPAGES } from './writer/codepage.js';
import type { Family } from './writer/model.js';

function u16(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(at, true);
}

function u32(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
}

describe('valid-file arbitraries', () => {
  it('every generated spec encodes with no writer problems', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        expect(file.problems).toEqual([]);
      }),
      { numRuns: 500 },
    );
  });

  it('every generated column has a valid name, and only VFP columns are nullable', () => {
    for (const family of FAMILIES) {
      fc.assert(
        fc.property(arbColumn(family), (column) => {
          expect(column.name.length).toBeGreaterThan(0);
          expect(column.name.length).toBeLessThanOrEqual(11);
          if (family !== 'VFP') expect(column.nullable).toBe(false);
        }),
        { numRuns: 200 },
      );
    }
  });

  it('the expected table is shaped like the spec', () => {
    fc.assert(
      fc.property(arbTable(), ({ spec, expected }) => {
        const { table } = expected;
        expect(table.columns.length).toBe(spec.columns.length);
        expect(table.rows.length).toBe(spec.rows.length);
        for (const row of table.rows) expect(row.values.length).toBe(table.columns.length);
        const names = table.columns.map((c) => c.name.toLowerCase());
        expect(new Set(names).size).toBe(names.length);
        expect(spec.memo !== undefined).toBe(spec.columns.some((c) => c.type === 'M'));
      }),
      { numRuns: 300 },
    );
  });

  it('the expected table equals what parseDbf returns for the written bytes', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const result = parseDbf(file.dbf, file.memo);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).toEqual(file.expected.table);
        expect(result.warnings.map((w) => w.code)).toEqual(file.expected.warningCodes);
      }),
      { numRuns: 300 },
    );
  });

  it('the expected table never holds -0 (R4.7, R5.3)', () => {
    fc.assert(
      fc.property(arbTable({ families: ['VFP'] }), ({ expected }) => {
        for (const row of expected.table.rows) {
          for (const v of row.values) expect(Object.is(v, -0)).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('options restrict families, columns, rows, memo and the EOF marker', () => {
    fc.assert(
      fc.property(
        arbValidFileWith({
          families: ['VFP'],
          maxColumns: 3,
          maxRows: 2,
          memo: false,
          eofMarker: true,
        }),
        (file) => {
          expect(file.problems).toEqual([]);
          expect(file.spec.family).toBe('VFP');
          expect(file.spec.columns.length).toBeLessThanOrEqual(3);
          expect(file.spec.rows.length).toBeLessThanOrEqual(2);
          expect(file.spec.memo).toBeUndefined();
          expect(file.spec.eofMarker).toBe(file.spec.columns.length > 0);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('eofMarker: false yields files with columns and no marker, and lists the warning', () => {
    const files = fc.sample(arbValidFileWith({ eofMarker: false }), { numRuns: 300, seed: 15 });
    expect(files.some((f) => f.spec.columns.length > 0)).toBe(true);
    for (const f of files) {
      expect(f.spec.eofMarker).toBe(false);
      expect(f.expected.warningCodes).toContain('DBF_EOF_MARKER_MISSING');
    }
  });

  it('the generators reach every family, driver, memo format, deleted flag and EOF setting', () => {
    const files = fc.sample(arbValidFile, { numRuns: 600, seed: 14 });
    const families = new Set<Family>(files.map((f) => f.spec.family));
    expect([...families].sort()).toEqual([...FAMILIES].sort());
    expect(new Set(files.map((f) => f.spec.languageDriver))).toEqual(
      new Set(LANGUAGE_DRIVERS.map((d) => d.byte)),
    );
    expect(new Set(files.flatMap((f) => (f.spec.memo ? [f.spec.memo.format] : [])))).toEqual(
      new Set(['dbt3', 'dbt4', 'fpt']),
    );
    expect(files.some((f) => f.spec.rows.some((r) => r.deleted))).toBe(true);
    expect(files.some((f) => f.spec.eofMarker)).toBe(true);
    // The default arbitrary writes the marker for every file with columns (R4.1).
    expect(files.some((f) => f.spec.columns.length > 0)).toBe(true);
    expect(files.every((f) => f.spec.columns.length === 0 || f.spec.eofMarker)).toBe(true);
    expect(files.some((f) => f.spec.columns.some((c) => c.nullable))).toBe(true);
    const types = new Set(files.flatMap((f) => f.spec.columns.map((c) => c.type)));
    expect([...types].sort()).toEqual(['@', 'B', 'C', 'D', 'F', 'I', 'L', 'M', 'N', 'O', 'T', 'Y']);
  });
});

describe('damage and hostile-input arbitraries', () => {
  it('a damaged file differs from its source and keeps the original intact', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        expect(differsFromOriginal(file)).toBe(true);
        expect(file.mutations.length).toBeGreaterThanOrEqual(1);
        expect(file.mutations.length).toBeLessThanOrEqual(3);
        expect(file.original.problems).toEqual([]);
        // The original bytes were not modified by applying the mutations.
        const parsed = parseDbf(file.original.dbf, file.original.memo);
        expect(parsed.ok && parsed.value).toEqual(file.original.expected.table);
        expect(file.memo !== undefined).toBe(file.original.memo !== undefined);
      }),
      { numRuns: 300 },
    );
  });

  it('the damage generators reach every mutation kind and damage memo sidecars', () => {
    const files = fc.sample(arbDamagedFile, { numRuns: 600, seed: 142 });
    const kinds = new Set(files.flatMap((f) => f.mutations.map((m) => m.kind)));
    expect([...kinds].sort()).toEqual(
      [
        'appendJunk',
        'deleteRange',
        'descriptorLength',
        'duplicateRange',
        'flipBytes',
        'headerField',
        'insertBytes',
        'removeTerminator',
        'setVersion',
      ].sort(),
    );
    expect(
      files.some(
        (f) =>
          f.original.memo !== undefined &&
          f.memo !== undefined &&
          !sameBytes(f.memo, f.original.memo),
      ),
    ).toBe(true);
  });

  it('header-field mutations write the intended bytes', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const zero = (field: 'recordCount' | 'headerLength' | 'recordLength'): Mutation => ({
          kind: 'headerField',
          field,
          value: { kind: 'zero' },
        });
        const max = applyMutation(file.dbf, {
          kind: 'headerField',
          field: 'recordCount',
          value: { kind: 'max' },
        });
        expect(u32(max, 4)).toBe(0xffffffff);
        expect(u16(applyMutation(file.dbf, zero('headerLength')), 8)).toBe(0);
        expect(u16(applyMutation(file.dbf, zero('recordLength')), 10)).toBe(0);
        expect(applyMutation(file.dbf, { kind: 'setVersion', version: 0x99 })[0]).toBe(0x99);
      }),
      { numRuns: 50 },
    );
  });

  it('descriptor and terminator mutations hit the descriptor block', () => {
    fc.assert(
      fc.property(
        arbValidFileWith({ families: ['DBASE_III'] }).filter((f) => f.spec.columns.length > 0),
        (file) => {
          const before = scanDescriptors(file.dbf);
          expect(before.terminator).toBeGreaterThan(0);
          const wide = applyMutation(file.dbf, {
            kind: 'descriptorLength',
            index: 0,
            length: 65535,
          });
          const at = before.offsets[0] ?? 0;
          expect(wide[at + 16]).toBe(255);
          expect(wide[at + 17]).toBe(255);
          const zeroed = applyMutation(file.dbf, { kind: 'descriptorLength', index: 0, length: 0 });
          expect(zeroed[at + 16]).toBe(0);
          const open = applyMutation(file.dbf, { kind: 'removeTerminator' });
          expect(open[before.terminator]).not.toBe(0x0d);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('mutations never change their input', () => {
    fc.assert(
      fc.property(arbValidFile, arbMutation, (file, mutation) => {
        const copy = file.dbf.slice();
        applyMutation(file.dbf, mutation);
        expect(sameBytes(file.dbf, copy)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('hostile headers carry the intended hostile fields', () => {
    const samples = fc.sample(arbHostileHeader, { numRuns: 300, seed: 143 });
    for (const h of samples) {
      expect(u32(h.bytes, 4)).toBe(h.recordCount);
      expect(u16(h.bytes, 8)).toBe(h.headerLength);
      expect(u16(h.bytes, 10)).toBe(h.recordLength);
      expect([0, 65535]).toContain(h.headerLength);
      expect([0, 65535]).toContain(h.recordLength);
      expect([0xffffffff, 0x80000000, 0]).toContain(h.recordCount);
    }
    expect(samples.some((h) => h.recordCount === 0xffffffff)).toBe(true);
    expect(samples.some((h) => h.headerLength === 0)).toBe(true);
    expect(samples.some((h) => h.headerLength === 65535)).toBe(true);
    expect(samples.some((h) => h.recordLength === 0)).toBe(true);
    expect(samples.some((h) => h.recordLength === 65535)).toBe(true);
    expect(samples.some((h) => h.descriptorLength === 65535)).toBe(true);
  });

  it('memo damage changes the memo and leaves the dbf alone', () => {
    fc.assert(
      fc.property(arbMemoDamage, (file) => {
        expect(file.original.memo).toBeDefined();
        expect(file.memo).toBeDefined();
        expect(sameBytes(file.dbf, file.original.dbf)).toBe(true);
        expect(differsFromOriginal(file)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('memo mutations hit the intended memo bytes', () => {
    const fpt = new Uint8Array(1024).fill(0x1a);
    fpt[6] = 2;
    expect(u16(applyMemoMutation(fpt, { kind: 'blockSizeZero' }, 'fpt'), 6)).toBe(0);
    expect(applyMemoMutation(fpt, { kind: 'dropBlocks' }, 'fpt').length).toBe(512);
    expect(u32(applyMemoMutation(fpt, { kind: 'hugeBlockLength' }, 'fpt'), 516)).toBe(0xffffffff);
    expect(applyMemoMutation(fpt, { kind: 'clearTerminators' }, 'dbt3').includes(0x1a)).toBe(false);
    expect(applyMemoMutation(fpt, { kind: 'shorten', at: 100 }, 'fpt').length).toBe(100);
  });

  it('random bytes, header-plus-body, padding and codepage bytes stay in their ranges', () => {
    fc.assert(
      fc.property(arbRandomBytes, arbHeaderPlusBody, arbPadding, (random, hb, pad) => {
        expect(random.length).toBeLessThanOrEqual(4096);
        expect(hb.length).toBeGreaterThanOrEqual(32);
        expect(u16(hb, 8)).toBeGreaterThanOrEqual(33);
        expect(pad.before.length).toBeLessThanOrEqual(64);
        expect(pad.after.length).toBeLessThanOrEqual(64);
      }),
      { numRuns: 100 },
    );
    for (const cp of WRITER_CODEPAGES) {
      const defined = new Set(definedBytes(cp));
      fc.assert(
        fc.property(arbCodepageBytes(cp), (bytes) => {
          expect(bytes.every((b) => defined.has(b))).toBe(true);
        }),
        { numRuns: 50 },
      );
    }
    expect(definedBytes('CP1252')).not.toContain(0x81);
  });
});
