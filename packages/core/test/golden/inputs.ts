// Fixed synthetic inputs for the golden-file tests (task 17.4). Imported by golden.test.ts and by
// vitest.golden-setup.ts (which regenerates the golden files). No Node-only imports here: the same module
// runs under Node, the edge runtime, and a browser.
//
// The byte fixtures come from two places: the committed writer fixtures (hex JSON, reviewed by
// hand in task 13.5) and small literal tables assembled below. Derived cases cut or edit those
// bytes at fixed offsets. All content is invented.

import ledgerHex from '../writer/fixtures/ledger.hex.json';
import notesHex from '../writer/fixtures/notes.hex.json';
import stockHex from '../writer/fixtures/stock.hex.json';

export interface GoldenInput {
  readonly dbf: Uint8Array;
  readonly memo?: Uint8Array;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function asciiBytes(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

/**
 * One-column table `TEXT C(128)` holding the 128 high-half bytes 0x80-0xFF, with the given
 * language driver byte. Header length 65, record length 129.
 */
function codepageTable(languageDriver: number): Uint8Array {
  const header = new Array<number>(32).fill(0);
  header[0] = 0x03;
  header[1] = 26;
  header[2] = 10;
  header[3] = 15;
  header[4] = 1; // record count 1
  header[8] = 65; // header length
  header[10] = 129; // record length
  header[29] = languageDriver;
  const descriptor = new Array<number>(32).fill(0);
  asciiBytes('TEXT').forEach((b, i) => {
    descriptor[i] = b;
  });
  descriptor[11] = 'C'.charCodeAt(0);
  descriptor[16] = 128;
  const high = Array.from({ length: 128 }, (_, i) => 0x80 + i);
  return new Uint8Array([...header, ...descriptor, 0x0d, 0x20, ...high, 0x1a]);
}

const ledger = fromHex(ledgerHex.dbf);

function withBytes(
  source: Uint8Array,
  edits: ReadonlyArray<readonly [number, number]>,
): Uint8Array {
  const out = source.slice();
  for (const [offset, value] of edits) out[offset] = value;
  return out;
}

/** Case name to input. Each name has a matching `<name>.json` golden file. */
export const goldenInputs: Readonly<Record<string, GoldenInput>> = {
  ledger: { dbf: ledger },
  notes: { dbf: fromHex(notesHex.dbf), memo: fromHex(notesHex.memo) },
  stock: { dbf: fromHex(stockHex.dbf) },
  // Header length 161 + one full record (28) + 10 bytes of the second record.
  'ledger-truncated-mid-record': { dbf: ledger.slice(0, 161 + 28 + 10) },
  // Declared record count 0xFFFFFFFF; the buffer supports three records.
  'ledger-count-0xffffffff': {
    dbf: withBytes(ledger, [
      [4, 0xff],
      [5, 0xff],
      [6, 0xff],
      [7, 0xff],
    ]),
  },
  'header-truncated': { dbf: ledger.slice(0, 10) },
  'codepage-cp437': { dbf: codepageTable(0x01) },
  'codepage-cp850': { dbf: codepageTable(0x02) },
  'codepage-cp1252': { dbf: codepageTable(0x03) },
  'codepage-cp852': { dbf: codepageTable(0x64) },
  'codepage-cp866': { dbf: codepageTable(0x65) },
};
