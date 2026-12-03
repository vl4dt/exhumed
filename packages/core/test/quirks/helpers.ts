import { assert } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable, Diagnostic } from '../../src/index.js';

// Hand-assembled tables for the quirk tests. No test writer is involved: each quirk is a
// specific malformed byte pattern, so the bytes are written out.

export function ascii(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

export function descriptor(
  name: string,
  type: string,
  byte16: number,
  byte17: number,
  flags = 0,
): number[] {
  const out = new Array<number>(32).fill(0);
  ascii(name).forEach((b, i) => {
    out[i] = b;
  });
  out[11] = type.charCodeAt(0);
  out[16] = byte16;
  out[17] = byte17;
  out[18] = flags;
  return out;
}

export interface TableSpec {
  version: number;
  /** Declared record count, header offset 4. */
  count: number;
  /** Declared record length, header offset 10. */
  recordLength: number;
  /** Language driver byte, header offset 29. Defaults to 0x03 (CP1252). */
  driver?: number;
  descriptors: number[][];
  /** Bytes between the descriptor terminator and the first record. */
  backlink?: number[];
  /** Declared header length. Defaults to the offset after the terminator plus the backlink. */
  headerLength?: number;
  /** Record bytes and anything after them. */
  body: number[];
}

export function table(spec: TableSpec): Uint8Array {
  const backlink = spec.backlink ?? [];
  const terminatorEnd = 32 + spec.descriptors.length * 32 + 1;
  const headerLength = spec.headerLength ?? terminatorEnd + backlink.length;
  const header = new Array<number>(32).fill(0);
  header[0] = spec.version;
  header[1] = 126;
  header[2] = 10;
  header[3] = 15;
  header[4] = spec.count & 0xff;
  header[5] = Math.floor(spec.count / 0x100) & 0xff;
  header[6] = Math.floor(spec.count / 0x10000) & 0xff;
  header[7] = Math.floor(spec.count / 0x1000000) & 0xff;
  header[8] = headerLength & 0xff;
  header[9] = (headerLength >> 8) & 0xff;
  header[10] = spec.recordLength & 0xff;
  header[11] = (spec.recordLength >> 8) & 0xff;
  header[29] = spec.driver ?? 0x03;
  return new Uint8Array([...header, ...spec.descriptors.flat(), 0x0d, ...backlink, ...spec.body]);
}

export function codesOf(diagnostics: Diagnostic[]): string[] {
  return diagnostics.map((d) => d.code);
}

export function parseOk(
  bytes: Uint8Array,
  memo?: Uint8Array,
): { table: DbfTable; warnings: Diagnostic[] } {
  const result = parseDbf(bytes, memo);
  if (!result.ok) assert.fail(`expected ok, got ${result.error.code}`);
  return { table: result.value, warnings: result.warnings };
}
