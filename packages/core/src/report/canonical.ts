import type { DbfValue } from '../dbf/types.js';

/**
 * One description of the canonical encoding, shared by the Report
 * (`checksum.encodingNote`) and the text renderer so the two cannot diverge.
 */
export const CANONICAL_ENCODING_NOTE =
  'Each column checksum is the SHA-256 digest of a byte stream. The stream begins with the ASCII ' +
  'line "exhumed.column.v1:<type>:<row count>" and a line feed, followed by one entry per ' +
  'returned row in row order. A null value is the tag 0x00. A boolean is the tag 0x01 and one ' +
  'byte, 0x01 for true and 0x00 for false. A number is the tag 0x02 and the eight bytes of its ' +
  'IEEE 754 binary64 form, big-endian; negative zero is written as positive zero and every NaN ' +
  'is written as 0x7FF8000000000000. A string is the tag 0x03, a four-byte big-endian count of ' +
  'UTF-8 bytes, and the UTF-8 bytes; an unpaired surrogate is written in the three-byte form of ' +
  'its own 16-bit value. A byte array is the tag 0x04, a four-byte big-endian length, and the ' +
  'bytes. Column name, source type, and deletion flag are not part of the stream.';

const TAG_NULL = 0x00;
const TAG_BOOLEAN = 0x01;
const TAG_NUMBER = 0x02;
const TAG_STRING = 0x03;
const TAG_BYTES = 0x04;

const NAN_HIGH_WORD = 0x7ff80000;

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

/**
 * Reads the code point at `index`. Returns the code point and the number of UTF-16 units used.
 * An unpaired surrogate is returned as its own 16-bit value with one unit used.
 */
function codePointAt(text: string, index: number): { cp: number; units: number } {
  const unit = text.charCodeAt(index);
  if (isHighSurrogate(unit) && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (isLowSurrogate(next)) {
      return { cp: 0x10000 + ((unit - 0xd800) << 10) + (next - 0xdc00), units: 2 };
    }
  }
  return { cp: unit, units: 1 };
}

function utf8Length(text: string): number {
  let total = 0;
  let i = 0;
  while (i < text.length) {
    const { cp, units } = codePointAt(text, i);
    total += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    i += units;
  }
  return total;
}

/** Writes the UTF-8 form of `text` into `out` at `start`. Returns the end offset. */
function writeUtf8(text: string, out: Uint8Array, start: number): number {
  let pos = start;
  let i = 0;
  while (i < text.length) {
    const { cp, units } = codePointAt(text, i);
    i += units;
    if (cp < 0x80) {
      out[pos++] = cp;
    } else if (cp < 0x800) {
      out[pos++] = 0xc0 | (cp >> 6);
      out[pos++] = 0x80 | (cp & 0x3f);
    } else if (cp < 0x10000) {
      // Includes lone surrogates, written in generalized 3-byte form.
      out[pos++] = 0xe0 | (cp >> 12);
      out[pos++] = 0x80 | ((cp >> 6) & 0x3f);
      out[pos++] = 0x80 | (cp & 0x3f);
    } else {
      out[pos++] = 0xf0 | (cp >> 18);
      out[pos++] = 0x80 | ((cp >> 12) & 0x3f);
      out[pos++] = 0x80 | ((cp >> 6) & 0x3f);
      out[pos++] = 0x80 | (cp & 0x3f);
    }
  }
  return pos;
}

function encodeText(text: string): Uint8Array {
  const out = new Uint8Array(utf8Length(text));
  writeUtf8(text, out, 0);
  return out;
}

/** ASCII bytes of `exhumed.column.v1:<normalizedType>:<rowCount>\n`. */
export function encodeColumnHeader(normalizedType: string, rowCount: number): Uint8Array {
  return encodeText(`exhumed.column.v1:${normalizedType}:${rowCount}\n`);
}

/** ASCII bytes of `exhumed.deleted.v1:<rowCount>\n`. */
export function encodeDeletionHeader(rowCount: number): Uint8Array {
  return encodeText(`exhumed.deleted.v1:${rowCount}\n`);
}

function encodeNumber(value: number): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = TAG_NUMBER;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  if (Number.isNaN(value)) {
    view.setUint32(1, NAN_HIGH_WORD, false);
    view.setUint32(5, 0, false);
  } else {
    view.setFloat64(1, value === 0 ? 0 : value, false);
  }
  return out;
}

function encodeString(value: string): Uint8Array {
  const length = utf8Length(value);
  const out = new Uint8Array(5 + length);
  out[0] = TAG_STRING;
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(1, length, false);
  writeUtf8(value, out, 5);
  return out;
}

function encodeBytes(value: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + value.length);
  out[0] = TAG_BYTES;
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(1, value.length, false);
  out.set(value, 5);
  return out;
}

/** Canonical encoding of one value. Always returns a fresh array. */
export function encodeValue(value: DbfValue): Uint8Array {
  if (value === null) return Uint8Array.of(TAG_NULL);
  if (typeof value === 'boolean') return Uint8Array.of(TAG_BOOLEAN, value ? 0x01 : 0x00);
  if (typeof value === 'number') return encodeNumber(value);
  if (typeof value === 'string') return encodeString(value);
  return encodeBytes(value);
}
