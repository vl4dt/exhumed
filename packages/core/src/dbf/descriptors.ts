import { asciiToString } from '../bytes/ascii.js';
import { makeDiag } from '../bytes/diag.js';
import { readU8, sliceBytes } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import type { ParseResult } from '../result.js';
import type { Diagnostic } from '../result.js';
import { HEADER_LENGTH, type FamilyRules } from './header.js';
import type { DbfColumn } from './types.js';

export const DESCRIPTOR_LENGTH = 32;
const TERMINATOR = 0x0d;
const NAME_LENGTH = 11;

export interface RawDescriptor {
  /** Position among all descriptors, including hidden ones. */
  index: number;
  /** Absolute offset of the descriptor in the input. */
  offset: number;
  /** Bytes up to the first NUL, as ASCII. Bytes above 0x7F become U+FFFD. */
  name: string;
  typeChar: string;
  byte16: number;
  byte17: number;
  /** Descriptor byte 18. */
  flags: number;
}

export interface DescriptorBlock {
  descriptors: RawDescriptor[];
  /** Absolute offset of the 0x0D byte. */
  terminatorOffset: number;
}

function unterminated(src: Source, offset: number, found: string): ParseResult<DescriptorBlock> {
  return {
    ok: false,
    error: makeDiag(
      src,
      'DBF_FIELD_DESCRIPTORS_UNTERMINATED',
      offset,
      'a 0x0D terminator after the last 32-byte field descriptor',
      found,
    ),
    warnings: [],
  };
}

/**
 * Reads 32-byte field descriptors from offset 32 until a 0x0D byte at a descriptor boundary.
 * The loop is bounded by the input length, never by the declared header length (R3.1, R3.2).
 */
export function parseDescriptors(src: Source): ParseResult<DescriptorBlock> {
  const descriptors: RawDescriptor[] = [];
  let pos = HEADER_LENGTH;

  // Each iteration either returns or advances pos by 32, so it ends within src.length.
  while (pos < src.length) {
    const first = readU8(src, pos, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    if (!first.ok) return unterminated(src, pos, 'end of input');
    if (first.value === TERMINATOR) {
      return { ok: true, value: { descriptors, terminatorOffset: pos }, warnings: [] };
    }

    const raw = sliceBytes(src, pos, DESCRIPTOR_LENGTH, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    if (!raw.ok) {
      return unterminated(src, pos, `an incomplete descriptor of ${String(src.length - pos)}`);
    }
    const bytes = raw.value;

    let nameEnd = bytes.subarray(0, NAME_LENGTH).indexOf(0);
    if (nameEnd < 0) nameEnd = NAME_LENGTH;

    const type = readU8(src, pos + 11, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    const b16 = readU8(src, pos + 16, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    const b17 = readU8(src, pos + 17, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    const flags = readU8(src, pos + 18, 'DBF_FIELD_DESCRIPTORS_UNTERMINATED');
    // Unreachable after the 32-byte slice check. A failed read is reported, not thrown.
    if (!type.ok || !b16.ok || !b17.ok || !flags.ok) {
      return unterminated(src, pos, 'an unreadable descriptor');
    }

    descriptors.push({
      index: descriptors.length,
      offset: pos,
      name: asciiToString(bytes.subarray(0, nameEnd)),
      typeChar: String.fromCharCode(type.value),
      byte16: b16.value,
      byte17: b17.value,
      flags: flags.value,
    });
    pos += DESCRIPTOR_LENGTH;
  }

  return unterminated(src, pos, 'end of input');
}

export interface ResolvedColumn {
  descriptor: RawDescriptor;
  length: number;
  decimals: number;
  /** `_NullFlags` in a VFP table. Counted in the record length, not emitted as a column. */
  hidden: boolean;
  /** Sum of preceding resolved lengths, starting at 1 after the deletion flag (R3.5). */
  recordOffset: number;
}

export interface ResolvedLayout {
  /** Includes hidden columns. */
  columns: ResolvedColumn[];
  /** 1 plus the sum of all resolved lengths (R6.2). */
  computedRecordLength: number;
  /** `DBF_FIELD_LENGTH_EXTENDED`, one per affected field, in descriptor order. */
  diagnostics: Diagnostic[];
}

/**
 * Chooses field widths (R3.4) and computes record offsets as a running sum (R3.5). The
 * displacement at descriptor bytes 12-15 is not read. Widths are chosen here; the record
 * stride is still the computed one (R6.2).
 */
export function resolveLengths(
  src: Source,
  block: DescriptorBlock,
  declaredRecordLength: number,
  rules: FamilyRules,
): ResolvedLayout {
  const { descriptors } = block;
  const isClipperCandidate = (d: RawDescriptor): boolean => d.typeChar === 'C' && d.byte17 !== 0;

  let plain = 1;
  let extended = 1;
  let anyCandidate = false;
  for (const d of descriptors) {
    plain += d.byte16;
    if (isClipperCandidate(d)) {
      anyCandidate = true;
      extended += d.byte16 + 256 * d.byte17;
    } else {
      extended += d.byte16;
    }
  }
  const usePlain =
    !anyCandidate || (declaredRecordLength === plain && declaredRecordLength !== extended);

  const columns: ResolvedColumn[] = [];
  const diagnostics: Diagnostic[] = [];
  let recordOffset = 1;
  for (const d of descriptors) {
    let length = d.byte16;
    let decimals = d.byte17;
    if (!usePlain && isClipperCandidate(d)) {
      length = d.byte16 + 256 * d.byte17;
      decimals = 0;
      diagnostics.push(
        makeDiag(src, 'DBF_FIELD_LENGTH_EXTENDED', d.offset, String(d.byte16), String(length)),
      );
    }
    columns.push({
      descriptor: d,
      length,
      decimals,
      hidden: rules.supportsNullFlags && d.name === '_NullFlags',
      recordOffset,
    });
    recordOffset += length;
  }

  return { columns, computedRecordLength: recordOffset, diagnostics };
}

export type FieldKind = 'C' | 'N' | 'F' | 'L' | 'D' | 'M' | 'I' | 'O' | 'B' | 'Y' | 'T' | 'RAW';

export interface ColumnPlan {
  /** Public shape. `index` counts visible columns only. */
  column: DbfColumn;
  recordOffset: number;
  length: number;
  decode: FieldKind;
  /** Bit index in `_NullFlags`, or null (R3.9, R3.10). */
  nullBit: number | null;
}

export interface ColumnLayout {
  /** Visible columns only, in descriptor order. */
  columns: DbfColumn[];
  plans: ColumnPlan[];
  /** The hidden `_NullFlags` field, when present. */
  nullFlags: { recordOffset: number; length: number } | null;
  /** Name, length, type and null-flag diagnostics, in descriptor order. */
  diagnostics: Diagnostic[];
}

export interface Classification {
  type: DbfColumn['type'];
  decode: FieldKind;
  /** Set when the column falls back to raw bytes. */
  problem: 'TYPE_UNKNOWN' | 'LENGTH_INVALID' | null;
  /** Required length, as text, when `problem` is `LENGTH_INVALID`. */
  requiredLength: string;
}

/** Maps a descriptor type character and resolved length to a type and decode kind (R3.7, R3.8, R4.1). */
export function classifyColumn(
  typeChar: string,
  length: number,
  rules: FamilyRules,
): Classification {
  let type: DbfColumn['type'];
  let decode: FieldKind;
  let fixed: number | null = null;
  switch (typeChar) {
    case 'C':
      type = 'string';
      decode = 'C';
      break;
    case 'N':
      type = 'number';
      decode = 'N';
      break;
    case 'F':
      type = 'float';
      decode = 'F';
      break;
    case 'M':
      type = 'memo';
      decode = 'M';
      break;
    case 'B':
      type = rules.bFieldIsDouble ? 'double' : 'memo';
      decode = 'B';
      fixed = rules.bFieldIsDouble ? 8 : null;
      break;
    case 'L':
      type = 'boolean';
      decode = 'L';
      fixed = 1;
      break;
    case 'D':
      type = 'date';
      decode = 'D';
      fixed = 8;
      break;
    case 'I':
      type = 'integer';
      decode = 'I';
      fixed = 4;
      break;
    case 'O':
      type = 'double';
      decode = 'O';
      fixed = 8;
      break;
    case 'Y':
      type = 'currency';
      decode = 'Y';
      fixed = 8;
      break;
    case 'T':
    case '@':
      type = 'datetime';
      decode = 'T';
      fixed = 8;
      break;
    default:
      return { type: 'unknown', decode: 'RAW', problem: 'TYPE_UNKNOWN', requiredLength: '' };
  }

  const valid = fixed === null ? length > 0 : length === fixed;
  if (!valid) {
    return {
      type: 'unknown',
      decode: 'RAW',
      problem: 'LENGTH_INVALID',
      requiredLength: fixed === null ? 'at least 1' : `${fixed}`,
    };
  }
  return { type, decode, problem: null, requiredLength: '' };
}

function lowerAscii(s: string): string {
  return s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

/**
 * Builds the public columns and the internal plans from resolved lengths (R3.6-R3.10, R4.1).
 * Each diagnostic is emitted once, at the descriptor offset.
 */
export function planColumns(
  src: Source,
  resolved: ResolvedLayout,
  rules: FamilyRules,
): ColumnLayout {
  const columns: DbfColumn[] = [];
  const plans: ColumnPlan[] = [];
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();
  let nullFlags: ColumnLayout['nullFlags'] = null;
  let nullFlagsOffset = 0;
  let unreliableType = false;
  let nextBit = 0;
  /** Descriptor offset of each plan, for diagnostics raised after the loop. */
  const planOffsets: number[] = [];

  for (const rc of resolved.columns) {
    const d = rc.descriptor;
    // The first `_NullFlags` is hidden. A repeat is planned as an ordinary column.
    if (rc.hidden && nullFlags === null) {
      nullFlags = { recordOffset: rc.recordOffset, length: rc.length };
      nullFlagsOffset = d.offset;
      continue;
    }

    if (d.name === '') {
      diagnostics.push(
        makeDiag(src, 'DBF_FIELD_NAME_EMPTY', d.offset, 'a non-empty field name', 'an empty name'),
      );
    } else {
      const key = lowerAscii(d.name);
      if (seen.has(key)) {
        diagnostics.push(
          makeDiag(
            src,
            'DBF_FIELD_NAME_DUPLICATE',
            d.offset,
            'a field name not used by an earlier field (ASCII case-insensitive)',
            `"${d.name}"`,
          ),
        );
      }
      seen.add(key);
    }

    const cls = classifyColumn(d.typeChar, rc.length, rules);
    if (cls.problem === 'TYPE_UNKNOWN') {
      const hex = d.typeChar.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
      diagnostics.push(
        makeDiag(
          src,
          'DBF_FIELD_TYPE_UNKNOWN',
          d.offset,
          'a supported field type character',
          `type character "${d.typeChar}" (0x${hex})`,
        ),
      );
    } else if (cls.problem === 'LENGTH_INVALID') {
      diagnostics.push(
        makeDiag(
          src,
          'DBF_FIELD_LENGTH_INVALID',
          d.offset,
          `a length of ${cls.requiredLength} for type "${d.typeChar}"`,
          `a length of ${rc.length}`,
        ),
      );
    }
    if (d.typeChar === 'V' || d.typeChar === 'Q' || d.typeChar === 'W') unreliableType = true;

    const flagged = rules.supportsNullFlags && (d.flags & 0x02) !== 0;
    const column: DbfColumn = {
      index: columns.length,
      name: d.name,
      sourceType: d.typeChar,
      type: cls.type,
      length: rc.length,
      decimals: rc.decimals,
      nullable: flagged,
    };
    columns.push(column);
    plans.push({
      column,
      recordOffset: rc.recordOffset,
      length: rc.length,
      decode: cls.decode,
      nullBit: flagged ? nextBit++ : null,
    });
    planOffsets.push(d.offset);
  }

  if (nullFlags === null) {
    for (const p of plans) p.nullBit = null;
  } else if (unreliableType) {
    for (const p of plans) p.nullBit = null;
    diagnostics.push(
      makeDiag(
        src,
        'DBF_NULLFLAGS_UNRELIABLE',
        nullFlagsOffset,
        'no V, Q, or W columns in a table with _NullFlags',
        'a V, Q, or W column; null flags were not applied',
      ),
    );
  } else {
    // A bit beyond the _NullFlags bytes cannot be read. The column is decoded without a null
    // flag and reported at its own descriptor (R3.12).
    const bits = nullFlags.length * 8;
    plans.forEach((p, i) => {
      if (p.nullBit === null || p.nullBit < bits) return;
      diagnostics.push(
        makeDiag(
          src,
          'DBF_NULLFLAGS_BIT_OUT_OF_RANGE',
          planOffsets[i] ?? 0,
          String(bits),
          String(p.nullBit),
        ),
      );
      p.nullBit = null;
    });
  }

  return { columns, plans, nullFlags, diagnostics };
}
