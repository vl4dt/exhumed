import { makeDiag } from '../bytes/diag.js';
import { readU16LE, readU32LE, readU8, sliceBytes } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import { makeSource } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic, ParseResult } from '../result.js';
import type { AccessEngine } from './types.js';

// Database definition page (page 0): engine name, format and sub-version bytes, the masked
// region holding the code page and database key, and the Office encryption descriptor length.

/** Codes this module raises. Registered in codes.ts by task 22.1. */
type HeaderCode = 'MDB_HEADER_TRUNCATED' | 'MDB_ENGINE_UNRECOGNIZED' | 'MDB_VERSION_UNKNOWN';

// codes.ts does not yet list the MDB_ codes, and makeDiag and the read helpers take the
// registry's code type. This is the only place the gap is bridged. Remove the cast once
// task 22.1 registers the codes above.
function code(c: HeaderCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

export const ENGINE_NAME_OFFSET = 0x04;
export const ENGINE_NAME_LENGTH = 15;
export const FORMAT_BYTE_OFFSET = 0x14;
export const SUBVERSION_BYTE_OFFSET = 0x15;
/** First byte of the masked region. */
export const MASKED_REGION_OFFSET = 0x18;
export const CODE_PAGE_OFFSET = 0x3c;
export const DATABASE_KEY_OFFSET = 0x3e;
export const OFFICE_DESCRIPTOR_OFFSET = 0x299;
/** Smallest input that holds the format and sub-version bytes (R1.1). */
export const MIN_HEADER_LENGTH = 21;

/** Length of the mask applied to a Jet3 page 0. */
export const JET3_MASK_LENGTH = 126;
/** Length of the mask applied to a Jet4 or Ace page 0. */
export const JET4_MASK_LENGTH = 128;

/** Fixed 128-byte key stream, restated from the public Jackcess `BASE_HEADER_MASK`. */
export const HEADER_MASK: Uint8Array = Uint8Array.from([
  0xb5, 0x6f, 0x03, 0x62, 0x61, 0x08, 0xc2, 0x55, 0xeb, 0xa9, 0x67, 0x72, 0x43, 0x3f, 0x00, 0x9c,
  0x7a, 0x9f, 0x90, 0xff, 0x80, 0x9a, 0x31, 0xc5, 0x79, 0xba, 0xed, 0x30, 0xbc, 0xdf, 0xcc, 0x9d,
  0x63, 0xd9, 0xe4, 0xc3, 0x7b, 0x42, 0xfb, 0x8a, 0xbc, 0x4e, 0x86, 0xfb, 0xec, 0x37, 0x5d, 0x44,
  0x9c, 0xfa, 0xc6, 0x5e, 0x28, 0xe6, 0x13, 0xb6, 0x8a, 0x60, 0x54, 0x94, 0x7b, 0x36, 0xf5, 0x72,
  0xdf, 0xb1, 0x77, 0xf4, 0x13, 0x43, 0xcf, 0xaf, 0xb1, 0x33, 0x34, 0x61, 0x79, 0x5b, 0x92, 0xb5,
  0x7c, 0x2a, 0x05, 0xf1, 0x7c, 0x99, 0x01, 0x1b, 0x98, 0xfd, 0x12, 0x4f, 0x4a, 0x94, 0x6c, 0x3e,
  0x60, 0x26, 0x5f, 0x95, 0xf8, 0xd0, 0x89, 0x24, 0x85, 0x67, 0xc6, 0x1f, 0x27, 0x44, 0xd2, 0xee,
  0xcf, 0x65, 0xed, 0xff, 0x07, 0xc7, 0x46, 0xa1, 0x78, 0x16, 0x0c, 0xed, 0xe9, 0x2d, 0x62, 0xd4,
]);

const JET_NAME = 'Standard Jet DB';
const ACE_NAME = 'Standard ACE DB';

export interface DatabaseHeader {
  engine: AccessEngine;
  formatByte: number;
  subVersionByte: number;
  pageSize: 2048 | 4096;
  /** uint32. Zero means no Jet page encryption. */
  databaseKey: number;
  /** uint16 at masked offset 0x3C. */
  codepage: number;
  /** Non-null only for Ace engines (R3.2). */
  officeEncryptionDescriptorLength: number | null;
}

/**
 * XORs `region` with the first `region.length` bytes of the mask and returns a fresh array.
 * The input is not modified. XOR is its own inverse, so the same call masks and unmasks.
 * A region longer than the mask is XORed only over the mask's 128 bytes; the rest is copied.
 */
export function removeHeaderMask(region: Uint8Array): Uint8Array {
  const out = region.slice();
  const n = Math.min(out.length, HEADER_MASK.length);
  for (let i = 0; i < n; i++) {
    out[i] = (out[i] ?? 0) ^ (HEADER_MASK[i] ?? 0);
  }
  return out;
}

function engineFor(formatByte: number): AccessEngine {
  switch (formatByte) {
    case 0x00:
      return 'JET3';
    case 0x01:
      return 'JET4';
    case 0x02:
      return 'ACE_2007';
    case 0x03:
      return 'ACE_2010';
    case 0x05:
      return 'ACE_2016';
    case 0x06:
      return 'ACE_2019';
    default:
      return 'UNKNOWN';
  }
}

function hex2(n: number): string {
  return (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
}

function matchesAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length !== text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function fail(error: Diagnostic): ParseResult<DatabaseHeader> {
  return { ok: false, error, warnings: [] };
}

export function parseDatabaseDefinitionPage(src: Source): ParseResult<DatabaseHeader> {
  // R1.1: the format and sub-version bytes must exist before anything else is read.
  if (src.length < MIN_HEADER_LENGTH) {
    return fail(
      makeDiag(
        src,
        code('MDB_HEADER_TRUNCATED'),
        src.length,
        String(MIN_HEADER_LENGTH),
        String(src.length),
      ),
    );
  }

  // R1.2: compared as bytes, not decoded as text.
  const name = sliceBytes(
    src,
    ENGINE_NAME_OFFSET,
    ENGINE_NAME_LENGTH,
    code('MDB_HEADER_TRUNCATED'),
  );
  if (!name.ok) return fail(name.diagnostic);
  if (!matchesAscii(name.value, JET_NAME) && !matchesAscii(name.value, ACE_NAME)) {
    return fail(
      makeDiag(
        src,
        code('MDB_ENGINE_UNRECOGNIZED'),
        ENGINE_NAME_OFFSET,
        `"${JET_NAME}" or "${ACE_NAME}"`,
        name.value,
      ),
    );
  }

  // R1.3-R1.5.
  const format = readU8(src, FORMAT_BYTE_OFFSET, code('MDB_HEADER_TRUNCATED'));
  if (!format.ok) return fail(format.diagnostic);
  const sub = readU8(src, SUBVERSION_BYTE_OFFSET, code('MDB_HEADER_TRUNCATED'));
  if (!sub.ok) return fail(sub.diagnostic);

  const warnings: Diagnostic[] = [];
  const formatByte = format.value;
  const engine = engineFor(formatByte);
  if (engine === 'UNKNOWN') {
    // The Jet4 layout is used for every format byte other than 0x00.
    warnings.push(
      makeDiag(
        src,
        code('MDB_VERSION_UNKNOWN'),
        FORMAT_BYTE_OFFSET,
        'a format byte of 0x00, 0x01, 0x02, 0x03, 0x05 or 0x06',
        `0x${hex2(formatByte)}`,
      ),
    );
  }

  // R1.4, R1.6.
  const pageSize: 2048 | 4096 = engine === 'JET3' ? 2048 : 4096;
  if (src.length < pageSize) {
    return fail(
      makeDiag(src, code('MDB_HEADER_TRUNCATED'), src.length, String(pageSize), String(src.length)),
    );
  }

  // R2.1: unmask a fresh copy of bytes [0, 0x18 + maskLength). Offsets in the copy equal
  // absolute file offsets. The caller's bytes are not modified.
  const maskLength = engine === 'JET3' ? JET3_MASK_LENGTH : JET4_MASK_LENGTH;
  const prefix = src.bytes.slice(0, MASKED_REGION_OFFSET + maskLength);
  const unmasked = makeSource(prefix);
  const region = removeHeaderMask(prefix.subarray(MASKED_REGION_OFFSET));
  prefix.set(region, MASKED_REGION_OFFSET);

  // R2.3, R2.2.
  const codepage = readU16LE(unmasked, CODE_PAGE_OFFSET, code('MDB_HEADER_TRUNCATED'));
  if (!codepage.ok) return fail(codepage.diagnostic);
  const key = readU32LE(unmasked, DATABASE_KEY_OFFSET, code('MDB_HEADER_TRUNCATED'));
  if (!key.ok) return fail(key.diagnostic);

  // Unmasked field past the masked region, read from the original bytes (R3.2).
  let descriptorLength: number | null = null;
  if (engine.startsWith('ACE_')) {
    const d = readU16LE(src, OFFICE_DESCRIPTOR_OFFSET, code('MDB_HEADER_TRUNCATED'));
    if (!d.ok) return fail(d.diagnostic);
    descriptorLength = d.value;
  }

  return {
    ok: true,
    value: {
      engine,
      formatByte,
      subVersionByte: sub.value,
      pageSize,
      databaseKey: key.value,
      codepage: codepage.value,
      officeEncryptionDescriptorLength: descriptorLength,
    },
    warnings,
  };
}
