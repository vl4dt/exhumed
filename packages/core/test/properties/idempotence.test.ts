// Property 4: idempotence and input immutability (design.md P4, testing.md invariant 4).
//
// **Property 4: Idempotence and input immutability**
// **Validates: Requirements 11.6, 11.7**

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/index.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbMemoDamage,
  arbRandomBytes,
  arbValidFile,
  sameBytes,
  type ValidFile,
} from '../arbitraries.js';
import { encode } from '../writer/codepage.js';
import {
  writeDbf,
  type CellSpec,
  type ColumnType,
  type MemoBlockSpec,
  type TableSpec,
} from '../writer/model.js';

/** Runs `parseDbf` and reports whether it left `bytes` and `memo` unchanged. */
function parseTwiceChecked(bytes: Uint8Array, memo: Uint8Array | undefined): void {
  const bytesCopy = bytes.slice();
  const memoCopy = memo?.slice();

  const first = parseDbf(bytes, memo);
  expect(sameBytes(bytes, bytesCopy)).toBe(true);
  if (memo !== undefined && memoCopy !== undefined) expect(sameBytes(memo, memoCopy)).toBe(true);

  const second = parseDbf(bytes, memo);
  expect(sameBytes(bytes, bytesCopy)).toBe(true);
  if (memo !== undefined && memoCopy !== undefined) expect(sameBytes(memo, memoCopy)).toBe(true);

  // Same result, same diagnostic order, deeply equal.
  expect(second).toStrictEqual(first);
}

/**
 * Re-expresses a parsed table as a `TableSpec`, taking everything the table does not carry
 * (EOF marker, memo format, block size, backlink) from the original spec.
 */
function specFromTable(table: DbfTable, original: TableSpec): TableSpec | undefined {
  const codepage = table.header.codepage;
  const columns = table.columns.map((c) => ({
    name: c.name,
    type: c.sourceType as ColumnType,
    length: c.length,
    decimals: c.decimals,
    nullable: c.nullable,
  }));
  const blocks: MemoBlockSpec[] = [];
  const rows = table.rows.map((row, r) => ({
    deleted: row.deleted,
    cells: row.values.map((value, c): CellSpec => {
      if (value === null) return { kind: 'null' };
      if (columns[c]?.type === 'M' && typeof value === 'string') {
        const encoded = encode(value, codepage as Parameters<typeof encode>[1]);
        blocks.push({ pointerOwner: [r, c], data: encoded.ok ? encoded.bytes : new Uint8Array(0) });
      }
      return { kind: 'value', value };
    }),
  }));
  const spec: TableSpec = {
    family: table.version.family as TableSpec['family'],
    versionByte: table.version.byte,
    languageDriver: table.header.languageDriver,
    columns,
    rows,
    eofMarker: original.eofMarker,
    vfpBacklink: original.vfpBacklink,
    clipperExtended: false,
    header: {},
  };
  if (original.memo !== undefined) {
    spec.memo = { format: original.memo.format, blockSize: original.memo.blockSize, blocks };
  }
  return spec;
}

describe('P4 idempotence and input immutability', () => {
  it('parsing valid files twice gives deeply equal results and leaves inputs unchanged', () => {
    fc.assert(
      fc.property(arbValidFile, (file: ValidFile) => {
        parseTwiceChecked(file.dbf, file.memo);
      }),
    );
  });

  it('parsing damaged files twice gives deeply equal results and leaves inputs unchanged', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        parseTwiceChecked(file.dbf, file.memo);
      }),
    );
  });

  it('parsing files with damaged memo twice gives deeply equal results', () => {
    fc.assert(
      fc.property(arbMemoDamage, (file) => {
        parseTwiceChecked(file.dbf, file.memo);
      }),
    );
  });

  it('parsing arbitrary bytes twice gives deeply equal results', () => {
    fc.assert(
      fc.property(arbRandomBytes, fc.option(arbRandomBytes, { nil: undefined }), (bytes, memo) => {
        parseTwiceChecked(bytes, memo);
      }),
    );
  });

  it('parsing a valid header with a random body twice gives deeply equal results', () => {
    fc.assert(
      fc.property(
        arbHeaderPlusBody,
        fc.option(arbRandomBytes, { nil: undefined }),
        (bytes, memo) => {
          parseTwiceChecked(bytes, memo);
        },
      ),
    );
  });

  it('parsing hostile headers twice gives deeply equal results', () => {
    fc.assert(
      fc.property(arbHostileHeader, (input) => {
        parseTwiceChecked(input.bytes, undefined);
      }),
    );
  });

  it('re-writing a parsed table and re-parsing gives the same columns and rows', () => {
    fc.assert(
      fc.property(arbValidFile, (file: ValidFile) => {
        const first = parseDbf(file.dbf, file.memo);
        expect(first.ok).toBe(true);
        if (!first.ok) return;

        const spec = specFromTable(first.value, file.spec);
        expect(spec).toBeDefined();
        if (spec === undefined) return;

        const written = writeDbf(spec);
        expect(written.problems).toStrictEqual([]);

        const second = parseDbf(written.dbf, written.memo);
        expect(second.ok).toBe(true);
        if (!second.ok) return;

        expect(second.value.columns).toStrictEqual(first.value.columns);
        expect(second.value.rows).toStrictEqual(first.value.rows);
        expect(second.warnings.map((w) => w.code)).toStrictEqual(first.warnings.map((w) => w.code));
      }),
    );
  });
});
