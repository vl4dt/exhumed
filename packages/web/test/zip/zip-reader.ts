// Test-only ZIP reader used as the oracle for the ZIP writer (Requirements 9.2, 9.3, 9.4).
// It is deliberately strict: it accepts only the archive shape the design specifies
// (STORE, UTF-8 names, fixed DOS timestamp, no data descriptors, no ZIP64, no comment)
// and reports every deviation. It shares no code with src/zip/writer.ts.
// It never throws; problems are returned in `errors`.

export interface ZipReadEntry {
  name: string;
  bytes: Uint8Array;
  crc32: number;
}

export interface ZipReadResult {
  entries: ZipReadEntry[];
  /** Empty when the archive is conformant. */
  errors: string[];
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
/** 1980-01-01 00:00 in DOS format: time 0, date (year 0 << 9) | (month 1 << 5) | day 1. */
const DOS_TIME = 0x0000;
const DOS_DATE = 0x0021;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Independent CRC-32 (IEEE 802.3), as used by ZIP. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface CentralRecord {
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  compressedSize: number;
  size: number;
  nameBytes: Uint8Array;
  localOffset: number;
}

function decodeName(nameBytes: Uint8Array, errors: string[], where: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
  } catch {
    errors.push(`${where}: name is not valid UTF-8`);
    return '';
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Reads and validates a ZIP archive. Entries come back in central directory order. */
export function readZip(input: Uint8Array): ZipReadResult {
  const errors: string[] = [];
  const entries: ZipReadEntry[] = [];
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const len = input.length;

  // End of central directory: fixed position, since the archive carries no comment.
  const eocd = len - EOCD_SIZE;
  if (eocd < 0 || view.getUint32(eocd, true) !== SIG_EOCD) {
    return { entries, errors: ['end of central directory record missing at end of archive'] };
  }
  const diskNo = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const countOnDisk = view.getUint16(eocd + 8, true);
  const countTotal = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const commentLen = view.getUint16(eocd + 20, true);
  if (diskNo !== 0 || cdDisk !== 0) errors.push('EOCD: multi-disk archive');
  if (countOnDisk !== countTotal) errors.push('EOCD: entry counts disagree');
  if (commentLen !== 0) errors.push('EOCD: unexpected comment');
  if (cdOffset + cdSize !== eocd) {
    errors.push('EOCD: central directory does not end where the EOCD begins');
    return { entries, errors };
  }

  // Central directory walk.
  const central: CentralRecord[] = [];
  let pos = cdOffset;
  for (let i = 0; i < countTotal; i += 1) {
    if (pos + CENTRAL_HEADER_SIZE > eocd) {
      errors.push(`central entry ${i}: truncated header`);
      return { entries, errors };
    }
    if (view.getUint32(pos, true) !== SIG_CENTRAL) {
      errors.push(`central entry ${i}: bad signature`);
      return { entries, errors };
    }
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLenC = view.getUint16(pos + 32, true);
    const end = pos + CENTRAL_HEADER_SIZE + nameLen + extraLen + commentLenC;
    if (end > eocd) {
      errors.push(`central entry ${i}: variable fields overrun the directory`);
      return { entries, errors };
    }
    if (extraLen !== 0 || commentLenC !== 0) errors.push(`central entry ${i}: extra or comment`);
    if (view.getUint16(pos + 34, true) !== 0) errors.push(`central entry ${i}: disk start != 0`);
    central.push({
      flags: view.getUint16(pos + 8, true),
      method: view.getUint16(pos + 10, true),
      time: view.getUint16(pos + 12, true),
      date: view.getUint16(pos + 14, true),
      crc: view.getUint32(pos + 16, true),
      compressedSize: view.getUint32(pos + 20, true),
      size: view.getUint32(pos + 24, true),
      nameBytes: input.subarray(pos + CENTRAL_HEADER_SIZE, pos + CENTRAL_HEADER_SIZE + nameLen),
      localOffset: view.getUint32(pos + 42, true),
    });
    pos = end;
  }
  if (pos !== eocd) errors.push('central directory: trailing bytes after the last entry');

  // Local header walk. Local entries must tile [0, cdOffset) in central order.
  let local = 0;
  for (let i = 0; i < central.length; i += 1) {
    const c = central[i];
    if (c === undefined) continue;
    const where = `entry ${i}`;
    if (c.localOffset !== local) errors.push(`${where}: local offset ${c.localOffset} != ${local}`);
    if (local + LOCAL_HEADER_SIZE > cdOffset) {
      errors.push(`${where}: truncated local header`);
      return { entries, errors };
    }
    if (view.getUint32(local, true) !== SIG_LOCAL) {
      errors.push(`${where}: bad local signature`);
      return { entries, errors };
    }
    const flags = view.getUint16(local + 6, true);
    const method = view.getUint16(local + 8, true);
    const time = view.getUint16(local + 10, true);
    const date = view.getUint16(local + 12, true);
    const crc = view.getUint32(local + 14, true);
    const compressedSize = view.getUint32(local + 18, true);
    const size = view.getUint32(local + 22, true);
    const nameLen = view.getUint16(local + 26, true);
    const extraLen = view.getUint16(local + 28, true);
    const dataStart = local + LOCAL_HEADER_SIZE + nameLen + extraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      errors.push(`${where}: data overruns the local section`);
      return { entries, errors };
    }
    const nameBytes = input.subarray(
      local + LOCAL_HEADER_SIZE,
      local + LOCAL_HEADER_SIZE + nameLen,
    );
    const bytes = input.slice(dataStart, dataEnd);

    if (extraLen !== 0) errors.push(`${where}: unexpected local extra field`);
    for (const [label, f] of [
      ['local', flags],
      ['central', c.flags],
    ] as const) {
      if ((f & FLAG_UTF8) === 0) errors.push(`${where}: ${label} UTF-8 flag (bit 11) not set`);
      if ((f & FLAG_DATA_DESCRIPTOR) !== 0) errors.push(`${where}: ${label} data descriptor flag`);
    }
    if (method !== METHOD_STORE || c.method !== METHOD_STORE) {
      errors.push(`${where}: method is not STORE`);
    }
    if (time !== DOS_TIME || c.time !== DOS_TIME) errors.push(`${where}: DOS time is not 00:00`);
    if (date !== DOS_DATE || c.date !== DOS_DATE)
      errors.push(`${where}: DOS date is not 1980-01-01`);
    if (compressedSize !== size) errors.push(`${where}: STORE sizes differ`);
    const actual = crc32(bytes);
    if (crc !== actual) errors.push(`${where}: local CRC-32 does not match the data`);

    // Local and central must agree.
    if (flags !== c.flags) errors.push(`${where}: flags differ between local and central`);
    if (crc !== c.crc) errors.push(`${where}: CRC-32 differs between local and central`);
    if (compressedSize !== c.compressedSize || size !== c.size) {
      errors.push(`${where}: sizes differ between local and central`);
    }
    if (!sameBytes(nameBytes, c.nameBytes)) errors.push(`${where}: name differs between headers`);

    entries.push({ name: decodeName(nameBytes, errors, where), bytes, crc32: crc });
    local = dataEnd;
  }
  if (local !== cdOffset)
    errors.push('local section: gap or trailing bytes before central directory');

  return { entries, errors };
}
