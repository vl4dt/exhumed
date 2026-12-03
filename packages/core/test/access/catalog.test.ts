import { describe, expect, it } from 'vitest';
import {
  classify,
  hiddenTableDiagnostic,
  readSystemCatalog,
  SYSTEM_CATALOG_PAGE,
  type CatalogEntry,
} from '../../src/access/catalog.js';
import { parseDatabaseDefinitionPage, type DatabaseHeader } from '../../src/access/header.js';
import { makeSource } from '../../src/bytes/source.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import {
  CONTAINER_PARENT_ID,
  TABLES_CONTAINER_ID,
  enginePageSize,
  type AccessEngine,
  type AccessSpec,
  type AccessTableSpec,
  type CatalogRowSpec,
} from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const SYSTEM = 0x80000000 | 0;
const ALT_SYSTEM = 0x02;
const HIDDEN = 0x08;

// The writer lays out Jet3 only from task 18.1; add 'JET3' here then.
const ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007'];

function table(name: string): AccessTableSpec {
  return { name, columns: [{ name: 'A', type: 'LONGINT' }], rows: [] };
}

function codes(ds: readonly Diagnostic[]): string[] {
  return ds.map((d) => String(d.code));
}

function count(ds: readonly Diagnostic[], code: string): number {
  return codes(ds).filter((c) => c === code).length;
}

interface Opened {
  bytes: Uint8Array;
  header: DatabaseHeader;
  result: ParseResult<CatalogEntry[]>;
}

function open(spec: AccessSpec, edit?: (bytes: Uint8Array) => Uint8Array): Opened {
  const written = writeAccess(spec);
  expect(written.problems).toEqual([]);
  const bytes = edit === undefined ? written.bytes : edit(written.bytes);
  const header = parseDatabaseDefinitionPage(makeSource(bytes));
  if (!header.ok) {
    expect.fail(`header unreadable: ${header.error.code}`);
  }
  return {
    bytes,
    header: header.value,
    result: readSystemCatalog(makeSource(bytes), header.value),
  };
}

function entries(o: Opened): CatalogEntry[] {
  if (!o.result.ok) {
    expect.fail(`catalog unreadable: ${o.result.error.code}`);
  }
  return o.result.value;
}

function byName(list: readonly CatalogEntry[], name: string): CatalogEntry {
  const found = list.find((e) => e.name === name);
  if (found === undefined) {
    expect.fail(`no catalog entry named ${name}`);
  }
  return found;
}

/** Every catalog Type and flag combination the classifier distinguishes, over seven tables. */
function mixedSpec(engine: AccessEngine): AccessSpec {
  const catalog: CatalogRowSpec[] = [
    { tableIndex: 0, name: 'Customers', type: 1, flags: 0 },
    { tableIndex: 1, name: 'MSysSomething', type: 1, flags: SYSTEM },
    { tableIndex: 2, name: 'MSysAlt', type: 1, flags: ALT_SYSTEM },
    { tableIndex: 3, name: 'Archive', type: 1, flags: HIDDEN },
    { tableIndex: 4, name: 'HiddenSystem', type: 1, flags: SYSTEM | HIDDEN },
    { tableIndex: 5, name: 'Orphan', type: 1, flags: 0, parentId: 0x1234 },
    { tableIndex: 6, name: 'Invoices', type: 1, flags: 0 },
    { id: 100, name: 'LinkedOdbc', type: 4, flags: 0 },
    { id: 101, name: 'qryTotals', type: 5, flags: 0 },
    { id: 102, name: 'LinkedAccess', type: 6, flags: 0 },
    { id: 103, name: 'Relationship1', type: 8, flags: 0 },
  ];
  return {
    engine,
    tables: [
      'Customers',
      'MSysSomething',
      'MSysAlt',
      'Archive',
      'HiddenSystem',
      'Orphan',
      'Invoices',
    ].map(table),
    catalog,
  };
}

describe('readSystemCatalog and classify over writer fixtures', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      const o = open(mixedSpec(engine));
      const list = entries(o);
      const kind = (name: string): ReturnType<typeof classify> => classify(byName(list, name));

      it('lists every live catalog row in row order with the Tables container first', () => {
        expect(list.map((e) => e.name)).toEqual([
          'Tables',
          'Customers',
          'MSysSomething',
          'MSysAlt',
          'Archive',
          'HiddenSystem',
          'Orphan',
          'Invoices',
          'LinkedOdbc',
          'qryTotals',
          'LinkedAccess',
          'Relationship1',
        ]);
        expect(o.result.warnings).toEqual([]);
      });

      it('gives table rows the Tables container id as ParentId', () => {
        const container = byName(list, 'Tables');
        expect(container.id).toBe(TABLES_CONTAINER_ID);
        expect(container.type).toBe(3);
        expect(container.parentId).toBe(CONTAINER_PARENT_ID);
        expect(byName(list, 'Customers').parentId).toBe(TABLES_CONTAINER_ID);
        expect(byName(list, 'Customers').inTablesContainer).toBe(true);
        expect(byName(list, 'Orphan').inTablesContainer).toBe(false);
      });

      it('reads a table row Id as its TDEF page number', () => {
        expect(byName(list, 'Customers').id).toBe(3);
        expect(byName(list, 'MSysSomething').id).toBeGreaterThan(3);
      });

      it('classifies a Type 1 row with no flags as a visible table', () => {
        expect(kind('Customers')).toEqual({ kind: 'table', hidden: false });
        expect(kind('Invoices')).toEqual({ kind: 'table', hidden: false });
      });

      it('skips a Type 1 row with 0x80000000 as SYSTEM_TABLE', () => {
        expect(byName(list, 'MSysSomething').flags).toBe(SYSTEM);
        expect(kind('MSysSomething')).toEqual({ kind: 'skip', type: 'SYSTEM_TABLE' });
      });

      it('skips a Type 1 row with 0x02 as SYSTEM_TABLE', () => {
        expect(kind('MSysAlt')).toEqual({ kind: 'skip', type: 'SYSTEM_TABLE' });
      });

      it('recovers a hidden Type 1 row as a table marked hidden', () => {
        expect(kind('Archive')).toEqual({ kind: 'table', hidden: true });
      });

      it('skips a hidden Type 1 row that also carries a system flag', () => {
        expect(kind('HiddenSystem')).toEqual({ kind: 'skip', type: 'SYSTEM_TABLE' });
      });

      it('skips a Type 1 row outside the Tables container as OTHER', () => {
        expect(kind('Orphan')).toEqual({ kind: 'skip', type: 'OTHER' });
      });

      it('maps Types 4, 5 and 6 to their own skipped kinds', () => {
        expect(kind('LinkedOdbc')).toEqual({ kind: 'skip', type: 'LINKED_ODBC_TABLE' });
        expect(kind('qryTotals')).toEqual({ kind: 'skip', type: 'QUERY' });
        expect(kind('LinkedAccess')).toEqual({ kind: 'skip', type: 'LINKED_TABLE' });
      });

      it('maps the container row and every other Type to OTHER', () => {
        expect(kind('Tables')).toEqual({ kind: 'skip', type: 'OTHER' });
        expect(kind('Relationship1')).toEqual({ kind: 'skip', type: 'OTHER' });
      });
    });
  }
});

describe('hidden tables', () => {
  it('builds MDB_TABLE_HIDDEN at the catalog table-definition page', () => {
    const o = open(mixedSpec('JET4'));
    const diag = hiddenTableDiagnostic(makeSource(o.bytes), o.header);
    expect(String(diag.code)).toBe('MDB_TABLE_HIDDEN');
    expect(diag.offset).toBe(SYSTEM_CATALOG_PAGE * enginePageSize('JET4'));
    expect(diag.expected).toBe('a visible table');
    expect(diag.found).toBe('hidden flag 0x08 set');
  });

  it('does not raise a catalog warning for a hidden table', () => {
    const o = open(mixedSpec('JET4'));
    expect(count(o.result.warnings, 'MDB_TABLE_HIDDEN')).toBe(0);
  });
});

describe('Tables container missing', () => {
  const spec: AccessSpec = {
    engine: 'JET4',
    omitTablesContainer: true,
    tables: [table('One'), table('Two'), table('Three')],
    catalog: [
      { tableIndex: 0, name: 'One', type: 1, flags: 0 },
      { tableIndex: 1, name: 'Two', type: 1, flags: 0, parentId: 0x7777 },
      { tableIndex: 2, name: 'Three', type: 1, flags: HIDDEN },
      { id: 90, name: 'qryOne', type: 5, flags: 0 },
    ],
  };

  it('warns MDB_CATALOG_TABLES_CONTAINER_MISSING exactly once', () => {
    const o = open(spec);
    entries(o);
    expect(count(o.result.warnings, 'MDB_CATALOG_TABLES_CONTAINER_MISSING')).toBe(1);
    expect(o.result.warnings).toHaveLength(1);
    const diag = o.result.warnings[0];
    expect(diag?.offset).toBe(SYSTEM_CATALOG_PAGE * enginePageSize('JET4'));
  });

  it('does not filter by parent: every entry counts as inside the container', () => {
    const list = entries(open(spec));
    expect(list.map((e) => e.inTablesContainer)).toEqual([true, true, true, true]);
    expect(classify(byName(list, 'Two'))).toEqual({ kind: 'table', hidden: false });
    expect(classify(byName(list, 'Three'))).toEqual({ kind: 'table', hidden: true });
    expect(classify(byName(list, 'qryOne'))).toEqual({ kind: 'skip', type: 'QUERY' });
  });

  it('treats every Type 1 row as in the container for each engine', () => {
    for (const engine of ENGINES) {
      const list = entries(open({ ...spec, engine }));
      expect(list.filter((e) => e.type === 1).every((e) => e.inTablesContainer)).toBe(true);
    }
  });
});

describe('unreadable system catalog', () => {
  it('returns MDB_SYSTEM_CATALOG_UNREADABLE at page 2 when the file ends before page 2', () => {
    const size = enginePageSize('JET4');
    const o = open({ engine: 'JET4', tables: [table('One')] }, (b) => b.slice(0, 2 * size));
    expect(o.result.ok).toBe(false);
    if (!o.result.ok) {
      expect(String(o.result.error.code)).toBe('MDB_SYSTEM_CATALOG_UNREADABLE');
      expect(o.result.error.offset).toBe(2 * size);
      expect(o.result.error.offset).toBeLessThanOrEqual(o.bytes.length);
    }
  });

  it('returns MDB_SYSTEM_CATALOG_UNREADABLE when page 2 is not a table definition', () => {
    const size = enginePageSize('JET4');
    const o = open({ engine: 'JET4', tables: [table('One')] }, (b) => {
      const copy = b.slice();
      copy.fill(0, 2 * size, 3 * size);
      return copy;
    });
    expect(o.result.ok).toBe(false);
    if (!o.result.ok) {
      expect(String(o.result.error.code)).toBe('MDB_SYSTEM_CATALOG_UNREADABLE');
      expect(o.result.error.offset).toBe(2 * size);
    }
  });

  it('returns MDB_SYSTEM_CATALOG_UNREADABLE when the file is only page 0', () => {
    const size = enginePageSize('JET4');
    const o = open({ engine: 'JET4', tables: [] }, (b) => b.slice(0, size));
    expect(o.result.ok).toBe(false);
    if (!o.result.ok) {
      expect(String(o.result.error.code)).toBe('MDB_SYSTEM_CATALOG_UNREADABLE');
    }
  });
});

describe('unusable catalog rows', () => {
  it('leaves out a row with a null Type and warns MDB_CATALOG_ROW_UNREADABLE', () => {
    const o = open({
      engine: 'JET4',
      tables: [table('One'), table('Two')],
      catalog: [
        { tableIndex: 0, name: 'One', type: 1, flags: 0 },
        { tableIndex: 1, name: 'Two', type: null, flags: 0 },
      ],
    });
    const list = entries(o);
    expect(list.map((e) => e.name)).toEqual(['Tables', 'One']);
    expect(count(o.result.warnings, 'MDB_CATALOG_ROW_UNREADABLE')).toBe(1);
    const diag = o.result.warnings.find((d) => String(d.code) === 'MDB_CATALOG_ROW_UNREADABLE');
    expect(diag?.offset).toBe(SYSTEM_CATALOG_PAGE * enginePageSize('JET4'));
    expect(diag?.found).toContain('Type null');
  });
});

describe('null Flags and ParentId', () => {
  it('treats a null Flags as 0 and warns with expected "a numeric Flags"', () => {
    const o = open({
      engine: 'JET4',
      tables: [table('One')],
      catalog: [{ tableIndex: 0, name: 'One', type: 1, flags: null }],
    });
    const one = byName(entries(o), 'One');
    expect(one.flags).toBe(0);
    expect(classify(one)).toEqual({ kind: 'table', hidden: false });
    expect(codes(o.result.warnings)).toEqual(['MDB_CATALOG_ROW_UNREADABLE']);
    const diag = o.result.warnings[0];
    expect(diag?.expected).toBe('a numeric Flags');
    expect(diag?.found).toContain('null');
    expect(diag?.offset).toBe(SYSTEM_CATALOG_PAGE * enginePageSize('JET4'));
  });

  it('treats a null ParentId as 0 and warns with expected "a numeric ParentId"', () => {
    const o = open({
      engine: 'JET4',
      tables: [table('One')],
      catalog: [{ tableIndex: 0, name: 'One', type: 1, flags: 0, parentId: null }],
    });
    const one = byName(entries(o), 'One');
    expect(one.parentId).toBe(0);
    expect(one.inTablesContainer).toBe(false);
    expect(classify(one)).toEqual({ kind: 'skip', type: 'OTHER' });
    expect(codes(o.result.warnings)).toEqual(['MDB_CATALOG_ROW_UNREADABLE']);
    const diag = o.result.warnings[0];
    expect(diag?.expected).toBe('a numeric ParentId');
    expect(diag?.found).toContain('null');
  });

  it('warns once per missing field when both are null', () => {
    const o = open({
      engine: 'JET4',
      tables: [table('One')],
      catalog: [{ tableIndex: 0, name: 'One', type: 1, flags: null, parentId: null }],
    });
    entries(o);
    expect(o.result.warnings.map((d) => d.expected).sort()).toEqual([
      'a numeric Flags',
      'a numeric ParentId',
    ]);
  });
});
