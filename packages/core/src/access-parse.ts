import { makeDiag } from './bytes/diag.js';
import { readU32LE } from './bytes/read.js';
import { makeSource, type Source } from './bytes/source.js';
import type { DiagnosticCode } from './codes.js';
import { classify, hiddenTableDiagnostic, readSystemCatalog } from './access/catalog.js';
import type { CatalogEntry } from './access/catalog.js';
import { jet3CodepageFor } from './access/codepage.js';
import { planColumn } from './access/columns/index.js';
import type { ColumnPlan } from './access/columns/index.js';
import { detectEncryption } from './access/encryption.js';
import { CODE_PAGE_OFFSET, parseDatabaseDefinitionPage } from './access/header.js';
import type { DatabaseHeader } from './access/header.js';
import { pageAt } from './access/page.js';
import { decodeTable } from './access/rows.js';
import { parseTableDefinition, tdefLayoutFor } from './access/tdef.js';
import type { AccessColumn, AccessDatabase, AccessTable, SkippedObject } from './access/types.js';
import { iterateTablePages } from './access/usagemap.js';
import type { Diagnostic, ParseResult } from './result.js';

export type { AccessColumn, AccessDatabase, AccessTable, AccessValue } from './access/types.js';
export type { Diagnostic, ParseResult } from './result.js';

// Top-level Access parser (design.md "Top-level parser"). Pipeline, in discovery order:
//   header -> encryption -> Jet3 codepage -> system catalog -> per table: hidden flag, table
//   definition, column plans, usage map, rows.
//
// `ok: false` only when nothing usable can be produced: header unreadable, file encrypted, system
// catalog unreadable (R4.6). A table that cannot be read stays in `tables` with no columns and no
// rows and carries its own diagnostics (R4.5: one AccessTable per user table); the database
// still returns.
//
// `warnings` holds every diagnostic of the file in discovery order. Each table's own subset is
// also copied to `AccessTable.diagnostics`, so a per-table report can list them without
// filtering the file-wide list.

/** Codes this module raises. Registered in codes.ts by task 22.1. */
type AccessParseCode = 'MDB_INTERNAL_ERROR';

// Same temporary bridge as access/header.ts. Remove the cast once task 22.1 registers the code.
function code(c: AccessParseCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Absolute offset of column `i`'s TDEF block when it lies in the first TDEF page, else the page start. */
function columnBlockOffset(
  header: DatabaseHeader,
  tdefPageOffset: number,
  firstPageLength: number,
  numRealIndexes: number,
  index: number,
): number {
  const layout = tdefLayoutFor(header.engine);
  const inPage =
    layout.indexDefBlock + numRealIndexes * layout.indexEntrySize + index * layout.columnBlockSize;
  return Number.isSafeInteger(inPage) && inPage < firstPageLength
    ? tdefPageOffset + inPage
    : tdefPageOffset;
}

function emptyTable(entry: CatalogEntry, diagnostics: Diagnostic[]): AccessTable {
  return {
    name: entry.name,
    tableDefPage: entry.id,
    columns: [],
    rows: [],
    header: { declared: { recordCount: 0 }, computed: { recordCount: 0 } },
    diagnostics,
  };
}

/** Reads one user table. Diagnostics are returned on the table, in discovery order. */
function readTable(
  src: Source,
  header: DatabaseHeader,
  entry: CatalogEntry,
  hidden: boolean,
): AccessTable {
  const diagnostics: Diagnostic[] = [];
  if (hidden) diagnostics.push(hiddenTableDiagnostic(src, header));

  const tdef = parseTableDefinition(src, header, entry.id);
  diagnostics.push(...tdef.warnings);
  if (!tdef.ok) {
    diagnostics.push(tdef.error);
    return emptyTable(entry, diagnostics);
  }
  const { tdef: head, rawColumns, columnNames } = tdef.value;

  const first = pageAt(src, header.pageSize, entry.id);
  const pageOffset = first === null ? 0 : first.offsetInFile;
  const firstLength = first === null ? 0 : first.bytes.length;

  const plans: ColumnPlan[] = rawColumns.map((raw, i) => {
    const name = columnNames[i];
    const offset = columnBlockOffset(header, pageOffset, firstLength, head.numRealIndexes, i);
    return planColumn(raw, header, name === undefined ? { src, offset } : { name, src, offset });
  });
  for (const plan of plans) diagnostics.push(...plan.diagnostics);

  const columns: AccessColumn[] = plans.map((plan, index) => ({
    index,
    name: plan.name,
    sourceType: plan.raw.sourceType,
    type: plan.normalizedType,
    length: plan.length,
    decimals: plan.decimals,
    // The TDEF column flags carry no required bit (see AccessColumn.nullable), so this is always
    // true: the column is not known to be required.
    nullable: true,
  }));

  // R5.6: with fewer complete column blocks than declared, rows cannot be matched to a column
  // list. The table keeps its partial columns and has no rows; MDB_TDEF_TRUNCATED already says why.
  if (rawColumns.length < head.numCols) {
    return {
      name: entry.name,
      tableDefPage: entry.id,
      columns,
      rows: [],
      header: { declared: { recordCount: head.declaredRowCount }, computed: { recordCount: 0 } },
      diagnostics,
    };
  }

  // Owned-pages usage map pointer: u32 after the real-index count, row number in the low byte and
  // page number in the upper three bytes. An unreadable pointer falls through to the page scan.
  let pointerValue = 0;
  if (first !== null) {
    const at = tdefLayoutFor(header.engine).numRealIndexes + 4;
    const read = readU32LE(makeSource(first.bytes), at, code('MDB_INTERNAL_ERROR'));
    if (read.ok) pointerValue = read.value;
  }
  const pages = iterateTablePages(src, header, entry.id, {
    rowNumber: pointerValue & 0xff,
    pageNumber: pointerValue >>> 8,
  });
  diagnostics.push(...pages.diagnostics);

  const decoded = decodeTable(src, header, pages.pageNumbers, plans, {
    value: head.declaredRowCount,
    offset: head.declaredRowCountOffset,
  });
  diagnostics.push(...decoded.diagnostics);

  return {
    name: entry.name,
    tableDefPage: entry.id,
    columns,
    rows: decoded.rows.map((r) => ({ deleted: r.deleted, values: r.values })),
    header: {
      declared: { recordCount: head.declaredRowCount },
      computed: { recordCount: decoded.rows.length },
    },
    diagnostics,
  };
}

/**
 * Parses a `.mdb` or `.accdb` file. Never throws, never modifies `bytes`.
 *
 * The outer try/catch is a defect guard (R13.8), not control flow: a defect is reported as
 * `MDB_INTERNAL_ERROR` at offset 0. A defect inside one table is confined to that table.
 */
export function parseAccess(bytes: Uint8Array): ParseResult<AccessDatabase> {
  const warnings: Diagnostic[] = [];
  try {
    const src = makeSource(bytes);

    const header = parseDatabaseDefinitionPage(src);
    if (!header.ok) return header;
    warnings.push(...header.warnings);
    const head = header.value;

    // R3: an encrypted file is refused before any page past page 0 is read.
    const encryption = detectEncryption(src, head);
    if (encryption.encrypted && encryption.refusalDiagnostic !== null) {
      return { ok: false, error: encryption.refusalDiagnostic, warnings };
    }

    // R10.1: raised once at open, not per value.
    // The codepage actually used is reported as `encoding.textEncoding`. An unsupported number
    // falls back to CP1252 and the diagnostic below says so.
    let textEncoding: AccessDatabase['encoding']['textEncoding'] = 'UCS2';
    if (head.engine === 'JET3') {
      const mapped = jet3CodepageFor(src, head.codepage, CODE_PAGE_OFFSET);
      textEncoding = mapped.codepage;
      if (mapped.diagnostic !== null) warnings.push(mapped.diagnostic);
    }

    const catalog = readSystemCatalog(src, head);
    if (!catalog.ok) {
      return { ok: false, error: catalog.error, warnings: [...warnings, ...catalog.warnings] };
    }
    warnings.push(...catalog.warnings);

    const tables: AccessTable[] = [];
    const skippedObjects: SkippedObject[] = [];
    for (const entry of catalog.value) {
      const kind = classify(entry);
      if (kind.kind === 'skip') {
        skippedObjects.push({ name: entry.name, type: kind.type });
        continue;
      }
      let table: AccessTable;
      try {
        table = readTable(src, head, entry, kind.hidden);
      } catch (e: unknown) {
        const detail = e instanceof Error ? e.message : 'a non-Error value was caught';
        const at = Number.isSafeInteger(entry.id * head.pageSize) ? entry.id * head.pageSize : 0;
        table = emptyTable(entry, [
          makeDiag(
            src,
            code('MDB_INTERNAL_ERROR'),
            at,
            'the table to be read without an internal defect',
            detail,
          ),
        ]);
      }
      warnings.push(...table.diagnostics);
      tables.push(table);
    }

    return {
      ok: true,
      value: {
        version: {
          formatByte: head.formatByte,
          subVersionByte: head.subVersionByte,
          engine: head.engine,
        },
        pageSize: head.pageSize,
        encoding: {
          codepage: head.codepage,
          textEncoding,
        },
        encrypted: false,
        tables,
        skippedObjects,
      },
      warnings,
    };
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : 'a non-Error value was caught';
    return {
      ok: false,
      error: makeDiag(
        makeSource(new Uint8Array(0)),
        code('MDB_INTERNAL_ERROR'),
        0,
        'the parser to complete without an internal defect',
        detail,
      ),
      warnings,
    };
  }
}
