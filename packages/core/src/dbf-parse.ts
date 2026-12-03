import { makeDiag } from './bytes/diag.js';
import { makeSource } from './bytes/source.js';
import { codepageForDriver } from './dbf/codepage/driver.js';
import { parseDescriptors, planColumns, resolveLengths } from './dbf/descriptors.js';
import type { ColumnPlan } from './dbf/descriptors.js';
import { parseHeader, rulesFor } from './dbf/header.js';
import { checkRemainder, reconcile } from './dbf/layout.js';
import { decodeRecords } from './dbf/records.js';
import type { DbfTable } from './dbf/types.js';
import { makeMemoContext, type MemoContext } from './memo/resolve.js';
import type { Diagnostic, ParseResult } from './result.js';

export type { DiagnosticCode } from './codes.js';
export type { Codepage, DbfColumn, DbfTable, DbfValue, Family } from './dbf/types.js';
export type { Diagnostic, ParseResult } from './result.js';

function hex2(n: number): string {
  return `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * This file was `src/index.ts`. `parseDbf` is no longer exported from the package root, so that
 * no public function returns a table without a report. Core tests and `exhume.ts` import it
 * from here by relative path.
 *
 * Parses a dBASE, FoxPro or Visual FoxPro table. Never throws. `memo` is the `.dbt` or `.fpt`
 * sidecar, when the caller has one. Diagnostics are returned in discovery order: header,
 * descriptors, layout, codepage, memo, records in file order, then the remainder.
 *
 * The try/catch is a defect guard (R11.10). It is not control flow: a defect is reported as
 * `DBF_INTERNAL_ERROR` instead of being turned into a table.
 */
export function parseDbf(bytes: Uint8Array, memo?: Uint8Array): ParseResult<DbfTable> {
  const warnings: Diagnostic[] = [];
  try {
    const src = makeSource(bytes);

    const header = parseHeader(src);
    if (!header.ok) return header;
    warnings.push(...header.warnings);
    const raw = header.value;
    const rules = rulesFor(raw.family);

    const block = parseDescriptors(src);
    if (!block.ok) {
      return { ok: false, error: block.error, warnings: [...warnings, ...block.warnings] };
    }
    warnings.push(...block.warnings);

    const resolved = resolveLengths(src, block.value, raw.declared.recordLength, rules);
    warnings.push(...resolved.diagnostics);
    const layout = planColumns(src, resolved, rules);
    warnings.push(...layout.diagnostics);
    if (block.value.descriptors.length === 0) {
      warnings.push(
        makeDiag(src, 'DBF_NO_FIELDS', 32, 'at least one field descriptor', 'no field descriptors'),
      );
    }

    const rec = reconcile(
      src,
      raw.declared,
      block.value.terminatorOffset,
      resolved.computedRecordLength,
      rules,
    );
    warnings.push(...rec.diagnostics);
    const computed = rec.computed;

    const driver = codepageForDriver(raw.languageDriver);
    if (driver.status === 'absent') {
      warnings.push(
        makeDiag(
          src,
          'DBF_LANGUAGE_DRIVER_ABSENT',
          29,
          'a language driver byte of 0x01, 0x02, 0x03, 0x64 or 0x65',
          `${hex2(raw.languageDriver)}; ${driver.codepage} was used`,
        ),
      );
    } else if (driver.status === 'unsupported') {
      warnings.push(
        makeDiag(
          src,
          'DBF_LANGUAGE_DRIVER_UNSUPPORTED',
          29,
          'a language driver byte of 0x01, 0x02, 0x03, 0x64 or 0x65',
          `${hex2(raw.languageDriver)}; ${driver.codepage} was used`,
        ),
      );
    }

    const memoColumns: ColumnPlan[] = layout.plans.filter((p) => p.column.type === 'memo');
    const memoMissing = new Map<ColumnPlan, Diagnostic>();
    let memoContext: MemoContext | null = null;
    if (memo === undefined) {
      for (const plan of memoColumns) {
        const d = makeDiag(
          src,
          'MEMO_FILE_MISSING',
          0,
          'a memo file for the memo column',
          'no memo file was provided',
        );
        memoMissing.set(plan, d);
        warnings.push(d);
      }
    } else if (memoColumns.length === 0) {
      warnings.push(
        makeDiag(
          makeSource(memo),
          'MEMO_FILE_UNUSED',
          0,
          'no memo file, because the table has no memo column',
          String(memo.byteLength),
        ),
      );
    } else {
      memoContext = makeMemoContext(memo, rules, memoColumns, warnings);
    }

    const rows = decodeRecords(
      {
        src,
        codepage: driver.codepage,
        family: rules,
        memo: memoContext,
        memoMissing,
        plans: layout.plans,
        nullFlags: layout.nullFlags,
        headerLength: computed.headerLength,
        recordLength: computed.recordLength,
        recordCount: computed.recordCount,
      },
      warnings,
    );
    warnings.push(...checkRemainder(src, computed));

    return {
      ok: true,
      value: {
        version: { byte: raw.versionByte, family: raw.family },
        header: {
          declared: { ...raw.declared },
          computed: {
            recordCount: computed.recordCount,
            headerLength: computed.headerLength,
            recordLength: computed.recordLength,
          },
          languageDriver: raw.languageDriver,
          codepage: driver.codepage,
        },
        columns: layout.columns,
        rows,
      },
      warnings,
    };
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : 'a non-Error value was caught';
    return {
      ok: false,
      error: makeDiag(
        makeSource(new Uint8Array(0)),
        'DBF_INTERNAL_ERROR',
        0,
        'the parser to complete without an internal defect',
        detail,
      ),
      warnings,
    };
  }
}
