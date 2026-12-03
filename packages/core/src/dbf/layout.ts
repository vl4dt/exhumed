import { makeDiag } from '../bytes/diag.js';
import { readU8 } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import type { Diagnostic } from '../result.js';
import type { FamilyRules, RawHeader } from './header.js';

/** Bytes of the VFP backlink area that follow the descriptor terminator (R6.1). */
export const VFP_BACKLINK_LENGTH = 263;

export interface ComputedLayout {
  headerLength: number;
  recordLength: number;
  recordCount: number;
  /** True when the computed header length does not fit in the input (R6.7). */
  headerTruncated: boolean;
}

export interface Reconciliation {
  computed: ComputedLayout;
  /** Mismatch and truncation diagnostics, in discovery order. */
  diagnostics: Diagnostic[];
}

/**
 * Derives header length, record length and record count from the buffer and the
 * descriptors (R6.1-R6.3), and reports each difference from the declared values (R6.4).
 * The declared count is only compared. It is never used as a loop bound or allocation size.
 * The declared header length is consulted only to choose the VFP backlink case (R6.1).
 *
 * @param terminatorOffset offset of the 0x0D byte that ends the descriptor array.
 * @param computedRecordLength 1 plus the sum of resolved field lengths, hidden fields included.
 */
export function reconcile(
  src: Source,
  declared: RawHeader['declared'],
  terminatorOffset: number,
  computedRecordLength: number,
  rules: FamilyRules,
): Reconciliation {
  const terminatorEnd = terminatorOffset + 1;
  const headerLength =
    rules.hasBacklink && declared.headerLength !== terminatorEnd
      ? terminatorEnd + VFP_BACKLINK_LENGTH
      : terminatorEnd;
  // A record length below 1 cannot occur (the deletion flag counts). Guard the division anyway.
  const recordLength = Math.max(1, computedRecordLength);

  const headerTruncated = headerLength > src.length;
  const dataBytes = Math.max(0, src.length - headerLength);
  const recordCount = headerTruncated ? 0 : Math.floor(dataBytes / recordLength);

  const diagnostics: Diagnostic[] = [];
  if (declared.headerLength !== headerLength) {
    diagnostics.push(
      makeDiag(
        src,
        'DBF_HEADER_LENGTH_MISMATCH',
        8,
        String(headerLength),
        String(declared.headerLength),
      ),
    );
  }
  if (declared.recordLength !== recordLength) {
    diagnostics.push(
      makeDiag(
        src,
        'DBF_RECORD_LENGTH_MISMATCH',
        10,
        String(recordLength),
        String(declared.recordLength),
      ),
    );
  }
  if (declared.recordCount !== recordCount) {
    diagnostics.push(
      makeDiag(
        src,
        'DBF_RECORD_COUNT_MISMATCH',
        4,
        String(recordCount),
        String(declared.recordCount),
      ),
    );
  }
  if (headerTruncated) {
    diagnostics.push(
      makeDiag(
        src,
        'DBF_HEADER_TRUNCATED_BODY',
        src.length,
        String(headerLength),
        String(src.length),
      ),
    );
  }

  return {
    computed: { headerLength, recordLength, recordCount, headerTruncated },
    diagnostics,
  };
}

const EOF_MARKER = 0x1a;

/**
 * Checks the bytes after the last whole record (R6.8, R7).
 * No bytes left: the input ends at the last whole record without the EOF marker, reported as
 * `DBF_EOF_MARKER_MISSING` at `p`. A 0x1A at the first remaining byte is the EOF marker and
 * is not reported. Bytes after the marker are `DBF_TRAILING_BYTES`. Any other remainder is a
 * partial record: `DBF_RECORD_TRUNCATED`, and the bytes are not returned as a row.
 * The marker is checked only at that position and never changes the record count.
 * Skipped when the header does not fit in the input, because there is no data region.
 */
export function checkRemainder(src: Source, computed: ComputedLayout): Diagnostic[] {
  if (computed.headerTruncated) return [];
  const p = computed.headerLength + computed.recordCount * computed.recordLength;
  const r = src.length - p;
  if (r <= 0) {
    return [
      makeDiag(
        src,
        'DBF_EOF_MARKER_MISSING',
        p,
        'EOF marker 0x1A at the end of the last record',
        `input ends at offset ${p}`,
      ),
    ];
  }

  const first = readU8(src, p, 'DBF_RECORD_TRUNCATED');
  if (!first.ok) return [first.diagnostic];

  if (first.value === EOF_MARKER) {
    return r > 1
      ? [makeDiag(src, 'DBF_TRAILING_BYTES', p + 1, 'no bytes after the EOF marker', String(r - 1))]
      : [];
  }
  return [makeDiag(src, 'DBF_RECORD_TRUNCATED', p, String(computed.recordLength), String(r))];
}
