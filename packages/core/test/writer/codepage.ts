// Test-only inverse codepage encoder. Built from test/data/*.json only; it must
// never import src/dbf/codepage/tables.ts, so that round-trip tests stay independent.
import cp437 from '../data/cp437.json';
import cp850 from '../data/cp850.json';
import cp852 from '../data/cp852.json';
import cp866 from '../data/cp866.json';
import cp1252 from '../data/cp1252.json';
import type { TextEncodeFn } from './model.js';

export type WriterCodepage = 'CP437' | 'CP850' | 'CP852' | 'CP866' | 'CP1252';

export const WRITER_CODEPAGES: readonly WriterCodepage[] = [
  'CP437',
  'CP850',
  'CP852',
  'CP866',
  'CP1252',
];

const REFERENCE: Readonly<Record<WriterCodepage, readonly (string | null)[]>> = {
  CP437: cp437,
  CP850: cp850,
  CP852: cp852,
  CP866: cp866,
  CP1252: cp1252,
};

export type EncodeResult =
  { ok: true; bytes: Uint8Array } | { ok: false; char: string; index: number };

const encoders = new Map<WriterCodepage, ReadonlyMap<string, number>>();

function encoderFor(codepage: WriterCodepage): ReadonlyMap<string, number> {
  const cached = encoders.get(codepage);
  if (cached !== undefined) return cached;
  const map = new Map<string, number>();
  const ref = REFERENCE[codepage];
  for (let b = 0; b < ref.length; b++) {
    const ch = ref[b];
    // First (lowest) byte wins if a character appears more than once.
    if (typeof ch === 'string' && ch.length > 0 && !map.has(ch)) map.set(ch, b);
  }
  encoders.set(codepage, map);
  return map;
}

/** Encode text to codepage bytes. Fails on the first unmappable code point. */
export function encode(text: string, codepage: WriterCodepage): EncodeResult {
  const map = encoderFor(codepage);
  const out: number[] = [];
  let index = 0;
  for (const ch of text) {
    const b = map.get(ch);
    if (b === undefined) return { ok: false, char: ch, index };
    out.push(b);
    index += ch.length;
  }
  return { ok: true, bytes: Uint8Array.from(out) };
}

/** Characters the codepage defines, in byte order, for use by generators. */
export function encodableChars(codepage: WriterCodepage): string[] {
  return [...encoderFor(codepage).keys()];
}

// Language driver byte to codepage (R9.1). Written out here, not read from `src/`. Driver `0x00`
// and any other byte select CP1252, the same fallback the requirements prescribe (R9.2, R9.3).
function codepageForDriverByte(languageDriver: number): WriterCodepage {
  switch (languageDriver) {
    case 0x01:
      return 'CP437';
    case 0x02:
      return 'CP850';
    case 0x64:
      return 'CP852';
    case 0x65:
      return 'CP866';
    default:
      return 'CP1252';
  }
}

/** Text encoder for the codepage a language driver byte selects. Never throws. */
export function textEncoderFor(languageDriver: number): TextEncodeFn {
  const codepage = codepageForDriverByte(languageDriver);
  return (text) => {
    const result = encode(text, codepage);
    if (result.ok) return result;
    const point = result.char.codePointAt(0) ?? 0;
    return {
      ok: false,
      problem: `U+${point.toString(16).toUpperCase().padStart(4, '0')} at index ${result.index} is not defined in ${codepage}`,
    };
  };
}

/** Bytes the reference table defines for `codepage`, ascending. Undefined bytes are excluded. */
export function definedBytes(codepage: WriterCodepage): number[] {
  return REFERENCE[codepage].flatMap((ch, b) =>
    typeof ch === 'string' && ch.length > 0 ? [b] : [],
  );
}
