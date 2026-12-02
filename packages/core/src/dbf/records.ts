import { makeDiag } from '../bytes/diag.js';
import { readU8, sliceBytes } from '../bytes/read.js';
import type { Diagnostic } from '../result.js';
import type { ColumnPlan } from './descriptors.js';
import { decodeField, type FieldContext } from './fields/index.js';
import { toDbfValue } from './fields/decoded.js';
import type { DbfTable, DbfValue } from './types.js';

const DELETION_FLAG_LIVE = 0x20;
const DELETION_FLAG_DELETED = 0x2a;

/**
 * Everything `decodeRecords` needs. `headerLength`, `recordLength` and `recordCount` are the
 * computed values (R6), never the declared ones.
 */
export interface RecordContext extends FieldContext {
  plans: ColumnPlan[];
  /** The hidden VFP `_NullFlags` field, or null (R3.9). */
  nullFlags: { recordOffset: number; length: number } | null;
  headerLength: number;
  recordLength: number;
  recordCount: number;
}

function hex(byte: number): string {
  return `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * True when the column's bit is set in the record's `_NullFlags` bytes. A failed read is
 * reported and treated as "not null", so the field bytes are still decoded.
 */
function isNullFlagged(
  ctx: RecordContext,
  plan: ColumnPlan,
  recordStart: number,
  out: Diagnostic[],
): boolean {
  if (plan.nullBit === null || ctx.nullFlags === null) return false;
  const byteIndex = Math.floor(plan.nullBit / 8);
  const bitIndex = plan.nullBit % 8;
  const r = readU8(
    ctx.src,
    recordStart + ctx.nullFlags.recordOffset + byteIndex,
    'DBF_RECORD_TRUNCATED',
  );
  if (!r.ok) {
    out.push(r.diagnostic);
    return false;
  }
  return (r.value & (1 << bitIndex)) !== 0;
}

/**
 * Decodes one record. Appends diagnostics to `out` in field order. Never drops a record and
 * never throws. A failed read inside a validated record yields `null` plus the reader's
 * diagnostic.
 */
export function decodeRecord(
  ctx: RecordContext,
  rowIndex: number,
  out: Diagnostic[],
  emitted: Set<Diagnostic> = new Set(),
): { deleted: boolean; values: DbfValue[] } {
  const recordStart = ctx.headerLength + rowIndex * ctx.recordLength;

  let deleted = false;
  const flag = readU8(ctx.src, recordStart, 'DBF_RECORD_TRUNCATED');
  if (!flag.ok) {
    out.push(flag.diagnostic);
  } else if (flag.value === DELETION_FLAG_DELETED) {
    deleted = true;
  } else if (flag.value !== DELETION_FLAG_LIVE) {
    out.push(
      makeDiag(
        ctx.src,
        'DBF_DELETION_FLAG_INVALID',
        recordStart,
        'a deletion flag of 0x20 or 0x2A',
        `a deletion flag of ${hex(flag.value)}; the record is reported as not deleted`,
      ),
    );
  }

  const values: DbfValue[] = [];
  for (const plan of ctx.plans) {
    if (isNullFlagged(ctx, plan, recordStart, out)) {
      values.push(null);
      continue;
    }
    const fieldOffset = recordStart + plan.recordOffset;
    const bytes = sliceBytes(ctx.src, fieldOffset, plan.length, 'DBF_RECORD_TRUNCATED');
    if (!bytes.ok) {
      out.push(bytes.diagnostic);
      values.push(null);
      continue;
    }
    const decoded = decodeField(ctx, plan, bytes.value, fieldOffset);
    if (decoded.kind !== 'empty') {
      for (const d of decoded.diagnostics) {
        // The unusable-header diagnostic is already in `out` (one per memo column).
        if (ctx.memo !== null && d === ctx.memo.unusable) continue;
        // The per-column MEMO_FILE_MISSING object is shared by every row of the column.
        if (ctx.memoMissing.get(plan) === d) {
          if (emitted.has(d)) continue;
          emitted.add(d);
        }
        out.push(d);
      }
    }
    values.push(toDbfValue(decoded));
  }
  return { deleted, values };
}

/**
 * Decodes rows `0..recordCount - 1`. The count comes from the buffer (R6.3), so the loop is
 * bounded by the input. Deleted records are kept and flagged (R8.1).
 */
export function decodeRecords(ctx: RecordContext, out: Diagnostic[]): DbfTable['rows'] {
  const rows: DbfTable['rows'] = [];
  // The caller emits each column's MEMO_FILE_MISSING once, before the rows (R10.1), so a
  // column with no rows still reports it. Seeding keeps the record loop from repeating it.
  const emitted = new Set<Diagnostic>(ctx.memoMissing.values());
  for (let rowIndex = 0; rowIndex < ctx.recordCount; rowIndex++) {
    rows.push(decodeRecord(ctx, rowIndex, out, emitted));
  }
  return rows;
}
