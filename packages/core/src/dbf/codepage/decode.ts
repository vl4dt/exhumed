import { CP1252_HIGH, CP437_HIGH, CP850_HIGH, CP852_HIGH, CP866_HIGH } from './tables.js';

export type Codepage = 'CP437' | 'CP850' | 'CP1252' | 'CP852' | 'CP866';

export interface TextResult {
  text: string;
  /** Index into the bytes passed in, not an absolute offset. */
  firstUnmappable: number | null;
}

const REPLACEMENT = 0xfffd;
const CHUNK = 4096;

/** Full 256-entry lookup, -1 for an undefined byte. */
function build(high: readonly (number | null)[]): Int32Array {
  const t = new Int32Array(256);
  for (let i = 0; i < 128; i++) {
    t[i] = i;
    const v = high[i];
    t[128 + i] = v === null || v === undefined ? -1 : v;
  }
  return t;
}

const LOOKUP: Readonly<Record<Codepage, Int32Array>> = {
  CP437: build(CP437_HIGH),
  CP850: build(CP850_HIGH),
  CP1252: build(CP1252_HIGH),
  CP852: build(CP852_HIGH),
  CP866: build(CP866_HIGH),
};

/**
 * Decodes bytes by table lookup. Total and pure: the result depends only on the
 * bytes and the codepage name. An undefined byte becomes U+FFFD.
 */
export function decodeText(bytes: Uint8Array, codepage: Codepage): TextResult {
  const table = LOOKUP[codepage];
  const chunks: string[] = [];
  let firstUnmappable: number | null = null;
  const n = bytes.length;
  for (let start = 0; start < n; start += CHUNK) {
    const end = Math.min(start + CHUNK, n);
    const units = new Array<number>(end - start);
    for (let i = start; i < end; i++) {
      let u = table[bytes[i] as number] as number;
      if (u < 0) {
        u = REPLACEMENT;
        if (firstUnmappable === null) firstUnmappable = i;
      }
      units[i - start] = u;
    }
    chunks.push(String.fromCharCode(...units));
  }
  return { text: chunks.join(''), firstUnmappable };
}
