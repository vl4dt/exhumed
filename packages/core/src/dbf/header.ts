import { makeDiag } from '../bytes/diag.js';
import { readU16LE, readU32LE, readU8 } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import type { Diagnostic, ParseResult } from '../result.js';
import type { Family } from './types.js';

export type { Family } from './types.js';

export const HEADER_LENGTH = 32;

export interface RawHeader {
  versionByte: number;
  family: Family;
  declared: { recordCount: number; headerLength: number; recordLength: number };
  languageDriver: number;
}

/** Per-family behavior flags. Later stages branch on these, not on the family name. */
export interface FamilyRules {
  /** VFP only (R6.1). */
  hasBacklink: boolean;
  /** VFP with field length 4 only (R10.3). The length condition is checked by the caller. */
  memoPointerBinary: boolean;
  /** R10 preamble. */
  memoFormat: 'dbt' | 'fpt';
  /** VFP only (R4). Other families read `B` as a memo column. */
  bFieldIsDouble: boolean;
  /** VFP only (R3.9). */
  supportsNullFlags: boolean;
}

export function classifyVersion(byte: number): Family {
  switch (byte) {
    case 0x03:
    case 0x83:
      return 'DBASE_III';
    case 0x04:
    case 0x7b:
    case 0x8b:
    case 0x8e:
      return 'DBASE_IV';
    case 0x02:
    case 0xf5:
    case 0xfb:
      return 'FOXPRO_2';
    case 0x30:
    case 0x31:
    case 0x32:
      return 'VFP';
    default:
      return 'UNKNOWN';
  }
}

/** `UNKNOWN` follows the `DBASE_III` rules (R1.5). */
export function rulesFor(family: Family): FamilyRules {
  const vfp = family === 'VFP';
  return {
    hasBacklink: vfp,
    memoPointerBinary: vfp,
    memoFormat: family === 'FOXPRO_2' || vfp ? 'fpt' : 'dbt',
    bFieldIsDouble: vfp,
    supportsNullFlags: vfp,
  };
}

export function parseHeader(src: Source): ParseResult<RawHeader> {
  if (src.length < HEADER_LENGTH) {
    return {
      ok: false,
      error: makeDiag(
        src,
        'DBF_HEADER_TRUNCATED',
        src.length,
        String(HEADER_LENGTH),
        String(src.length),
      ),
      warnings: [],
    };
  }

  const version = readU8(src, 0, 'DBF_HEADER_TRUNCATED');
  const count = readU32LE(src, 4, 'DBF_HEADER_TRUNCATED');
  const headerLength = readU16LE(src, 8, 'DBF_HEADER_TRUNCATED');
  const recordLength = readU16LE(src, 10, 'DBF_HEADER_TRUNCATED');
  const driver = readU8(src, 29, 'DBF_HEADER_TRUNCATED');
  // Unreachable after the length check. A failed read is reported, not thrown.
  if (!version.ok) return { ok: false, error: version.diagnostic, warnings: [] };
  if (!count.ok) return { ok: false, error: count.diagnostic, warnings: [] };
  if (!headerLength.ok) return { ok: false, error: headerLength.diagnostic, warnings: [] };
  if (!recordLength.ok) return { ok: false, error: recordLength.diagnostic, warnings: [] };
  if (!driver.ok) return { ok: false, error: driver.diagnostic, warnings: [] };

  const family = classifyVersion(version.value);
  const warnings: Diagnostic[] = [];
  if (family === 'UNKNOWN') {
    warnings.push(
      makeDiag(
        src,
        'DBF_VERSION_UNKNOWN',
        0,
        'a known dBASE, FoxPro or Visual FoxPro version byte',
        `0x${(version.value < 16 ? '0' : '') + version.value.toString(16).toUpperCase()}`,
      ),
    );
  }

  return {
    ok: true,
    value: {
      versionByte: version.value,
      family,
      declared: {
        recordCount: count.value,
        headerLength: headerLength.value,
        recordLength: recordLength.value,
      },
      languageDriver: driver.value,
    },
    warnings,
  };
}
