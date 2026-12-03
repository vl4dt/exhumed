import { expect, it, vi } from 'vitest';
import { parseAccess } from '../../src/access-parse.js';
import type { AccessSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';
import { covers } from './covers.js';

// MDB_TABLE_INTERNAL_ERROR is the per-table defect guard (R4.5). No input reaches it. The seam
// is vi.mock on an internal module, in this file only: decodeTable returns undefined for the
// table with two columns (readTable then fails with a TypeError) and is otherwise the
// real function. The test files may not contain `throw`.
vi.mock('../../src/access/rows.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/access/rows.js')>();
  const decodeTable = (...args: Parameters<typeof actual.decodeTable>): unknown =>
    args[3].length === 2 ? undefined : actual.decodeTable(...args);
  return { ...actual, decodeTable };
});

const spec: AccessSpec = {
  engine: 'JET4',
  tables: [
    {
      name: 'Good',
      columns: [{ name: 'id', type: 'LONGINT' }],
      rows: [{ deleted: false, cells: [{ kind: 'value', value: 1 }] }],
    },
    {
      name: 'Broken',
      columns: [
        { name: 'a', type: 'LONGINT' },
        { name: 'b', type: 'LONGINT' },
      ],
      rows: [
        {
          deleted: false,
          cells: [
            { kind: 'value', value: 2 },
            { kind: 'value', value: 3 },
          ],
        },
      ],
    },
  ],
};

it('MDB_TABLE_INTERNAL_ERROR: a defect in one table is reported and the other table is returned', () => {
  const written = writeAccess(spec);
  expect(written.problems).toEqual([]);
  const result = parseAccess(written.bytes);
  const diagnostic = covers('MDB_TABLE_INTERNAL_ERROR', result);
  expect(diagnostic.expected).not.toBe('');
  expect(diagnostic.found).not.toBe('');
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const good = result.value.tables.find((t) => t.name === 'Good');
  const broken = result.value.tables.find((t) => t.name === 'Broken');
  expect(good?.rows.map((r) => r.values)).toEqual([[1]]);
  expect(broken?.rows).toEqual([]);
  expect(result.warnings.some((d) => d.code === 'MDB_INTERNAL_ERROR')).toBe(false);
});
