// STORE-only ZIP writer (design section 11). No imports: pure bytes in, bytes out.
// Never throws. All sizes are checked by checkZipLimits before the single allocation.

export interface ZipEntryInput {
  name: string;
  bytes: Uint8Array;
}

export type ZipLimitReason =
  | 'TOO_MANY_ENTRIES'
  | 'INVALID_SIZE'
  | 'UNSAFE_NAME'
  | 'DUPLICATE_NAME'
  | 'ENTRY_TOO_LARGE'
  | 'ARCHIVE_TOO_LARGE';

export type ZipResult = { ok: true; bytes: Uint8Array } | { ok: false; reason: ZipLimitReason };

export type ZipLimitResult = { ok: true } | { ok: false; reason: ZipLimitReason };

const MAX_ENTRIES = 65_535;
const MAX_BYTES = 4_294_967_295;
const MAX_NAME_BYTES = 65_535;
const EOCD_SIZE = 22;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const VERSION_NEEDED = 20;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const DOS_TIME = 0x0000; // 00:00:00
const DOS_DATE = 0x0021; // 1980-01-01: ((1980 - 1980) << 9) | (1 << 5) | 1

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable !== null) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (table[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Name bytes as a string key; equal keys iff equal UTF-8 bytes. */
function byteKey(encoded: Uint8Array): string {
  let key = '';
  const chunk = 8192;
  for (let i = 0; i < encoded.length; i += chunk) {
    key += String.fromCharCode(...encoded.subarray(i, i + chunk));
  }
  return key;
}

/**
 * Pure limit check over entry descriptors. Checks run in a fixed order and the first
 * failure is reported: TOO_MANY_ENTRIES, INVALID_SIZE, UNSAFE_NAME, DUPLICATE_NAME,
 * ENTRY_TOO_LARGE, ARCHIVE_TOO_LARGE. Never throws.
 */
export function checkZipLimits(
  descriptors: readonly { name: string; size: number }[],
): ZipLimitResult {
  try {
    if (!Array.isArray(descriptors)) return { ok: false, reason: 'INVALID_SIZE' };
    const list: readonly unknown[] = descriptors;
    const count = list.length;
    if (count > MAX_ENTRIES) return { ok: false, reason: 'TOO_MANY_ENTRIES' };

    const names: unknown[] = [];
    const sizes: unknown[] = [];
    for (let i = 0; i < count; i += 1) {
      const d: unknown = list[i];
      if (typeof d === 'object' && d !== null) {
        names.push((d as { name?: unknown }).name);
        sizes.push((d as { size?: unknown }).size);
      } else {
        names.push(undefined);
        sizes.push(undefined);
      }
    }

    for (const size of sizes) {
      if (!isNonNegativeInteger(size)) return { ok: false, reason: 'INVALID_SIZE' };
    }

    const encoder = new TextEncoder();
    const encoded: Uint8Array[] = [];
    for (const name of names) {
      if (
        typeof name !== 'string' ||
        name === '' ||
        name === '.' ||
        name === '..' ||
        name.includes('/') ||
        name.includes('\\') ||
        name.includes('\u0000')
      ) {
        return { ok: false, reason: 'UNSAFE_NAME' };
      }
      const bytes = encoder.encode(name);
      if (bytes.length > MAX_NAME_BYTES) return { ok: false, reason: 'UNSAFE_NAME' };
      encoded.push(bytes);
    }

    const seen = new Set<string>();
    for (const bytes of encoded) {
      const key = byteKey(bytes);
      if (seen.has(key)) return { ok: false, reason: 'DUPLICATE_NAME' };
      seen.add(key);
    }

    for (const size of sizes) {
      if ((size as number) > MAX_BYTES) return { ok: false, reason: 'ENTRY_TOO_LARGE' };
    }

    let total = EOCD_SIZE;
    for (let i = 0; i < count; i += 1) {
      const nameLength = encoded[i]?.length ?? 0;
      total += LOCAL_HEADER_SIZE + nameLength + (sizes[i] as number);
      total += CENTRAL_HEADER_SIZE + nameLength;
    }
    if (total > MAX_BYTES) return { ok: false, reason: 'ARCHIVE_TOO_LARGE' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'INVALID_SIZE' };
  }
}

/** STORE-only (uncompressed) ZIP, UTF-8 names, fixed 1980-01-01 DOS timestamp. Never throws. */
export function buildZip(entries: readonly ZipEntryInput[]): ZipResult {
  try {
    if (!Array.isArray(entries)) return { ok: false, reason: 'INVALID_SIZE' };
    const list: readonly unknown[] = entries;

    // Read each entry once. A value that is not a Uint8Array gets an invalid size.
    const names: unknown[] = [];
    const contents: (Uint8Array | null)[] = [];
    const descriptors: { name: string; size: number }[] = [];
    for (let i = 0; i < list.length; i += 1) {
      const e: unknown = list[i];
      let name: unknown;
      let bytes: unknown;
      if (typeof e === 'object' && e !== null) {
        name = (e as { name?: unknown }).name;
        bytes = (e as { bytes?: unknown }).bytes;
      }
      const content = bytes instanceof Uint8Array ? bytes : null;
      names.push(name);
      contents.push(content);
      descriptors.push({
        name: name as string,
        size: content === null ? Number.NaN : content.length,
      });
    }

    const check = checkZipLimits(descriptors);
    if (!check.ok) return check;

    const encoder = new TextEncoder();
    const encodedNames = names.map((n) => encoder.encode(n as string));

    let total = EOCD_SIZE;
    for (let i = 0; i < encodedNames.length; i += 1) {
      const nameLength = encodedNames[i]?.length ?? 0;
      total += LOCAL_HEADER_SIZE + CENTRAL_HEADER_SIZE + 2 * nameLength;
      total += contents[i]?.length ?? 0;
    }

    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let pos = 0;
    const offsets: number[] = [];
    const crcs: number[] = [];

    for (let i = 0; i < encodedNames.length; i += 1) {
      const name = encodedNames[i] ?? new Uint8Array(0);
      const content = contents[i] ?? new Uint8Array(0);
      const crc = crc32(content);
      crcs.push(crc);
      offsets.push(pos);
      view.setUint32(pos, SIG_LOCAL, true);
      view.setUint16(pos + 4, VERSION_NEEDED, true);
      view.setUint16(pos + 6, FLAG_UTF8, true);
      view.setUint16(pos + 8, METHOD_STORE, true);
      view.setUint16(pos + 10, DOS_TIME, true);
      view.setUint16(pos + 12, DOS_DATE, true);
      view.setUint32(pos + 14, crc, true);
      view.setUint32(pos + 18, content.length, true);
      view.setUint32(pos + 22, content.length, true);
      view.setUint16(pos + 26, name.length, true);
      view.setUint16(pos + 28, 0, true);
      pos += LOCAL_HEADER_SIZE;
      out.set(name, pos);
      pos += name.length;
      out.set(content, pos);
      pos += content.length;
    }

    const centralStart = pos;
    for (let i = 0; i < encodedNames.length; i += 1) {
      const name = encodedNames[i] ?? new Uint8Array(0);
      const size = contents[i]?.length ?? 0;
      view.setUint32(pos, SIG_CENTRAL, true);
      view.setUint16(pos + 4, VERSION_NEEDED, true); // version made by
      view.setUint16(pos + 6, VERSION_NEEDED, true); // version needed
      view.setUint16(pos + 8, FLAG_UTF8, true);
      view.setUint16(pos + 10, METHOD_STORE, true);
      view.setUint16(pos + 12, DOS_TIME, true);
      view.setUint16(pos + 14, DOS_DATE, true);
      view.setUint32(pos + 16, crcs[i] ?? 0, true);
      view.setUint32(pos + 20, size, true);
      view.setUint32(pos + 24, size, true);
      view.setUint16(pos + 28, name.length, true);
      view.setUint16(pos + 30, 0, true); // extra length
      view.setUint16(pos + 32, 0, true); // comment length
      view.setUint16(pos + 34, 0, true); // disk number start
      view.setUint16(pos + 36, 0, true); // internal attributes
      view.setUint32(pos + 38, 0, true); // external attributes
      view.setUint32(pos + 42, offsets[i] ?? 0, true);
      pos += CENTRAL_HEADER_SIZE;
      out.set(name, pos);
      pos += name.length;
    }

    const centralSize = pos - centralStart;
    view.setUint32(pos, SIG_EOCD, true);
    view.setUint16(pos + 4, 0, true);
    view.setUint16(pos + 6, 0, true);
    view.setUint16(pos + 8, encodedNames.length, true);
    view.setUint16(pos + 10, encodedNames.length, true);
    view.setUint32(pos + 12, centralSize, true);
    view.setUint32(pos + 16, centralStart, true);
    view.setUint16(pos + 20, 0, true);
    return { ok: true, bytes: out };
  } catch {
    // Allocation failure is the only expected cause once the limits have passed.
    return { ok: false, reason: 'ARCHIVE_TOO_LARGE' };
  }
}
