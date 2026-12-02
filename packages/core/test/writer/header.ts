// Test-only DBF writer: layout planning, 32-byte header, field descriptors (design.md 9.1).
// Independent of `src/`. Types come from `./model.js` (type-only import, no runtime cycle).

import type { ColumnSpec, Family, TableSpec } from './model.js';

export function defaultVersionByte(family: Family, hasMemoColumn: boolean): number {
  switch (family) {
    case 'DBASE_III':
      return hasMemoColumn ? 0x83 : 0x03;
    case 'DBASE_IV':
      return hasMemoColumn ? 0x8b : 0x04;
    case 'FOXPRO_2':
      return hasMemoColumn ? 0xf5 : 0x02;
    case 'VFP':
      return 0x30;
  }
}

const HEADER_BYTES = 32;
const DESCRIPTOR_BYTES = 32;
const TERMINATOR = 0x0d;
const BACKLINK_BYTES = 263;
const NAME_BYTES = 11;
const NULL_FLAGS_NAME = '_NullFlags';

export interface ColumnLayout {
  /** Descriptor name. */
  name: string;
  /** Descriptor type character. `0` for the hidden `_NullFlags` field. */
  typeChar: string;
  /** Resolved field width in bytes. */
  length: number;
  /** Descriptor byte 16. */
  byte16: number;
  /** Descriptor byte 17. */
  byte17: number;
  /** Descriptor byte 18. */
  flags: number;
  /** Offset inside a record, starting at 1 after the deletion flag. */
  offset: number;
  /** Bit index in `_NullFlags` for a nullable VFP column, otherwise null. */
  nullBit: number | null;
}

export interface Layout {
  /** `spec.columns` in order (same indices), then the hidden `_NullFlags` field when present. */
  columns: ColumnLayout[];
  nullFlags: ColumnLayout | null;
  /** Actual header length: 32, descriptors, terminator, and the backlink when written. */
  headerLength: number;
  /** Actual record length: 1 plus every field width, `_NullFlags` included. */
  recordLength: number;
  /** Offset of the 0x0D descriptor terminator. */
  terminatorOffset: number;
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7f) return false;
  return true;
}

function resolveBytes(
  column: ColumnSpec,
  spec: TableSpec,
  problems: string[],
): { length: number; byte16: number; byte17: number } {
  const label = `column "${column.name}"`;
  const length = column.length;
  if (!Number.isInteger(length) || length < 0) {
    problems.push(`${label}: length ${length} is not a non-negative integer`);
    return { length: 0, byte16: 0, byte17: column.decimals & 0xff };
  }
  if (column.type === 'C' && spec.clipperExtended && length > 255) {
    if (length > 65535) {
      problems.push(`${label}: length ${length} exceeds 65535`);
      return { length: 65535, byte16: 0xff, byte17: 0xff };
    }
    return { length, byte16: length & 0xff, byte17: length >> 8 };
  }
  if (length > 255) {
    problems.push(`${label}: length ${length} exceeds 255 and clipperExtended is off or not C`);
    return { length: 255, byte16: 255, byte17: column.decimals & 0xff };
  }
  if (!Number.isInteger(column.decimals) || column.decimals < 0 || column.decimals > 255) {
    problems.push(`${label}: decimals ${column.decimals} is outside 0-255`);
  }
  return { length, byte16: length, byte17: column.decimals & 0xff };
}

export function planLayout(spec: TableSpec, problems: string[]): Layout {
  const columns: ColumnLayout[] = [];
  let offset = 1;
  let nullBits = 0;

  for (const column of spec.columns) {
    const label = `column "${column.name}"`;
    if (!isAscii(column.name) || column.name.length > NAME_BYTES) {
      problems.push(`${label}: name must be ASCII and at most ${NAME_BYTES} bytes`);
    }
    const sizes = resolveBytes(column, spec, problems);
    let nullBit: number | null = null;
    if (column.nullable) {
      if (spec.family === 'VFP') {
        nullBit = nullBits++;
      } else {
        problems.push(`${label}: nullable is only supported for VFP`);
      }
    }
    columns.push({
      name: column.name,
      typeChar: column.type,
      length: sizes.length,
      byte16: sizes.byte16,
      byte17: sizes.byte17,
      flags: nullBit === null ? 0 : 0x02,
      offset,
      nullBit,
    });
    offset += sizes.length;
  }

  let nullFlags: ColumnLayout | null = null;
  if (nullBits > 0) {
    // 0x01 system column, 0x04 binary (no codepage translation), as written by VFP.
    nullFlags = {
      name: NULL_FLAGS_NAME,
      typeChar: '0',
      length: Math.ceil(nullBits / 8),
      byte16: Math.ceil(nullBits / 8),
      byte17: 0,
      flags: 0x05,
      offset,
      nullBit: null,
    };
    columns.push(nullFlags);
    offset += nullFlags.length;
  }

  const terminatorOffset = HEADER_BYTES + columns.length * DESCRIPTOR_BYTES;
  const backlink = spec.family === 'VFP' && spec.vfpBacklink ? BACKLINK_BYTES : 0;
  return {
    columns,
    nullFlags,
    headerLength: terminatorOffset + 1 + backlink,
    recordLength: offset,
    terminatorOffset,
  };
}

function checkRange(name: string, value: number, max: number, problems: string[]): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    problems.push(`${name} ${value} is outside 0-${max}`);
    return 0;
  }
  return value;
}

/**
 * Returns `layout.headerLength` bytes: header, descriptors, 0x0D terminator, zeroed backlink.
 * Declared counts and lengths come from `spec.header` overrides, otherwise from the layout and
 * `spec.rows.length`.
 */
export function writeHeaderAndDescriptors(
  spec: TableSpec,
  layout: Layout,
  problems: string[],
): Uint8Array {
  const out = new Uint8Array(layout.headerLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  const hasMemoColumn = spec.columns.some((c) => c.type === 'M');
  const version = spec.versionByte ?? defaultVersionByte(spec.family, hasMemoColumn);
  out[0] = checkRange('versionByte', version, 0xff, problems);

  const date = spec.lastUpdate ?? [24, 1, 1];
  out[1] = checkRange('lastUpdate year', date[0], 0xff, problems);
  out[2] = checkRange('lastUpdate month', date[1], 0xff, problems);
  out[3] = checkRange('lastUpdate day', date[2], 0xff, problems);

  const h = spec.header;
  const count = h.declaredRecordCount ?? spec.rows.length;
  const headerLength = h.declaredHeaderLength ?? layout.headerLength;
  const recordLength = h.declaredRecordLength ?? layout.recordLength;
  view.setUint32(4, checkRange('declaredRecordCount', count, 0xffffffff, problems), true);
  view.setUint16(8, checkRange('declaredHeaderLength', headerLength, 0xffff, problems), true);
  view.setUint16(10, checkRange('declaredRecordLength', recordLength, 0xffff, problems), true);
  if (layout.recordLength > 0xffff && h.declaredRecordLength === undefined) {
    problems.push(`record length ${layout.recordLength} does not fit in 16 bits`);
  }

  // VFP table flags (byte 28): 0x02 when the table has a memo field.
  if (spec.family === 'VFP' && hasMemoColumn) out[28] = 0x02;
  out[29] = checkRange('languageDriver', spec.languageDriver, 0xff, problems);

  const withDisplacement = spec.family === 'FOXPRO_2' || spec.family === 'VFP';
  layout.columns.forEach((col, i) => {
    const at = HEADER_BYTES + i * DESCRIPTOR_BYTES;
    for (let k = 0; k < NAME_BYTES; k++)
      out[at + k] = k < col.name.length ? col.name.charCodeAt(k) & 0x7f : 0;
    out[at + 11] = col.typeChar.charCodeAt(0) & 0xff;
    if (withDisplacement) view.setUint32(at + 12, col.offset, true);
    out[at + 16] = col.byte16;
    out[at + 17] = col.byte17;
    out[at + 18] = col.flags;
  });
  out[layout.terminatorOffset] = TERMINATOR;
  return out;
}
