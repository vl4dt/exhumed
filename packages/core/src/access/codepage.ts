import { makeDiag } from '../bytes/diag.js';
import { readU16LE } from '../bytes/read.js';
import { makeSource, type Source } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import { decodeText, type Codepage } from '../dbf/codepage/decode.js';
import { codepageForDriver } from '../dbf/codepage/driver.js';
import type { Diagnostic } from '../result.js';

// Text decoding for Access (R10). Jet3 text goes through the dBase codepage tables. Jet4 and
// ACE text is UCS-2LE, optionally in the 0xFF 0xFE compressed form, decoded here by hand with
// no TextDecoder. Nothing here throws and nothing depends on the host locale.

/** Codes this module raises. Registered in codes.ts by task 22.1. */
type CodepageCode =
  | 'MDB_CODEPAGE_UNSUPPORTED'
  | 'MDB_CODEPAGE_UNMAPPABLE_BYTE'
  | 'MDB_TEXT_UNPAIRED_SURROGATE'
  | 'MDB_TEXT_TRAILING_BYTE';

// codes.ts does not yet list the MDB_ codes, and makeDiag takes the registry's code type.
// Same bridge as header.ts. Remove the cast once task 22.1 registers the codes above.
function code(c: CodepageCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

const REPLACEMENT = 0xfffd;
const CHUNK = 4096;

/**
 * Jet3 `encoding.codepage` values (Windows/OEM numbers) paired with the dBase language driver
 * byte that selects the same table in `dbf/codepage/driver.ts`. The codepage name itself comes
 * from `codepageForDriver`, so the two formats share one mapping.
 */
const JET3_CODEPAGE_TO_DRIVER: ReadonlyMap<number, number> = new Map([
  [437, 0x01],
  [850, 0x02],
  [1252, 0x03],
  [852, 0x64],
  [866, 0x65],
]);

/**
 * Maps the Jet3 codepage field to one of the five codepages the DBF decoder implements. A
 * number outside that set falls back to CP1252 with MDB_CODEPAGE_UNSUPPORTED (R10.1).
 *
 * `src` is the buffer holding the field and `fieldOffset` is its absolute offset (0x3C in the
 * database definition page).
 */
export function jet3CodepageFor(
  src: Source,
  codepageField: number,
  fieldOffset: number,
): { codepage: Codepage; diagnostic: Diagnostic | null } {
  const driver = JET3_CODEPAGE_TO_DRIVER.get(codepageField);
  if (driver !== undefined) {
    const mapped = codepageForDriver(driver);
    if (mapped.status === 'mapped') return { codepage: mapped.codepage, diagnostic: null };
  }
  return {
    codepage: 'CP1252',
    diagnostic: makeDiag(
      src,
      code('MDB_CODEPAGE_UNSUPPORTED'),
      fieldOffset,
      'a codepage of 437, 850, 852, 866 or 1252',
      String(codepageField),
    ),
  };
}

/**
 * Decodes Jet3 text bytes through the DBF codepage tables. An unmappable byte becomes U+FFFD
 * and raises one MDB_CODEPAGE_UNMAPPABLE_BYTE per value, at the first such byte (R10.4).
 *
 * `baseOffset` is the absolute offset of `bytes[0]` in `src`.
 */
export function decodeJet3Text(
  src: Source,
  bytes: Uint8Array,
  baseOffset: number,
  codepage: Codepage,
): { text: string; diagnostics: Diagnostic[] } {
  const { text, firstUnmappable } = decodeText(bytes, codepage);
  if (firstUnmappable === null) return { text, diagnostics: [] };
  const bad = bytes.subarray(firstUnmappable, firstUnmappable + 1);
  return {
    text,
    diagnostics: [
      makeDiag(
        src,
        code('MDB_CODEPAGE_UNMAPPABLE_BYTE'),
        baseOffset + firstUnmappable,
        `a byte defined in ${codepage}`,
        bad,
      ),
    ],
  };
}

function hex4(n: number): string {
  const digits = n.toString(16).toUpperCase();
  return '0x' + '0000'.slice(digits.length) + digits;
}

/**
 * Decodes Jet4/ACE text (R10.2, R10.3, R10.5).
 *
 * A value that starts with 0xFF 0xFE is compressed. Decoding starts in compressed mode after
 * those two bytes. Every 0x00 byte, whichever mode is active, ends the current segment, emits
 * nothing, and flips the mode. This is the segmentation Jackcess applies (ColumnImpl
 * decodeTextValue). A compressed segment holds one character per byte (the byte is the code
 * unit, high byte zero). An uncompressed segment holds UTF-16LE code units.
 *
 * Any other value is plain UTF-16LE. An odd byte left at the end of an uncompressed segment
 * becomes U+FFFD with one MDB_TEXT_TRAILING_BYTE per value. An unpaired surrogate, judged over
 * the whole assembled value, becomes U+FFFD with one MDB_TEXT_UNPAIRED_SURROGATE per value at
 * the value's start.
 *
 * `baseOffset` is the absolute offset of `bytes[0]` in `src`.
 */
export function decodeJet4Text(
  src: Source,
  bytes: Uint8Array,
  baseOffset: number,
): { text: string; diagnostics: Diagnostic[] } {
  const n = bytes.length;
  const own = makeSource(bytes);
  // Each code unit consumes at least one input byte, so n bounds the output.
  const units = new Uint16Array(n);
  let count = 0;
  let trailingAt: number | null = null;

  const segment = (start: number, end: number, compressed: boolean): void => {
    if (end <= start) return;
    if (compressed) {
      for (let i = start; i < end; i++) units[count++] = bytes[i] as number;
      return;
    }
    let i = start;
    for (; i + 2 <= end; i += 2) {
      const r = readU16LE(own, i, code('MDB_TEXT_TRAILING_BYTE'));
      units[count++] = r.ok ? r.value : REPLACEMENT;
    }
    if (i < end) {
      units[count++] = REPLACEMENT;
      if (trailingAt === null) trailingAt = i;
    }
  };

  const isCompressed = n > 1 && bytes[0] === 0xff && bytes[1] === 0xfe;
  if (isCompressed) {
    let compressedMode = true;
    let segStart = 2;
    for (let i = 2; i < n; i++) {
      if (bytes[i] === 0x00) {
        segment(segStart, i, compressedMode);
        compressedMode = !compressedMode;
        segStart = i + 1;
      }
    }
    segment(segStart, n, compressedMode);
  } else {
    segment(0, n, false);
  }

  let firstLone: number | null = null;
  for (let i = 0; i < count; i++) {
    const u = units[i] as number;
    if (u >= 0xd800 && u <= 0xdbff) {
      const next = i + 1 < count ? (units[i + 1] as number) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
    } else if (!(u >= 0xdc00 && u <= 0xdfff)) {
      continue;
    }
    if (firstLone === null) firstLone = u;
    units[i] = REPLACEMENT;
  }

  const chunks: string[] = [];
  for (let start = 0; start < count; start += CHUNK) {
    const slice = units.subarray(start, Math.min(start + CHUNK, count));
    chunks.push(String.fromCharCode(...slice));
  }

  const diagnostics: Diagnostic[] = [];
  if (trailingAt !== null) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_TEXT_TRAILING_BYTE'),
        baseOffset + trailingAt,
        'an even number of bytes in an uncompressed text segment',
        bytes.subarray(trailingAt, trailingAt + 1),
      ),
    );
  }
  if (firstLone !== null) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_TEXT_UNPAIRED_SURROGATE'),
        baseOffset,
        'surrogate code units in high-then-low pairs',
        `unpaired surrogate ${hex4(firstLone)}`,
      ),
    );
  }
  return { text: chunks.join(''), diagnostics };
}
