import { expect } from 'vitest';
import { CODES, type DiagnosticCode } from '../../src/codes.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic, ParseResult } from '../../src/index.js';
import { descriptor, table, type TableSpec } from '../quirks/helpers.js';

/**
 * Marks the calling test as the triggering test for `code`, and checks that `result` carries
 * it (as the error or as a warning). The check in `test/codes.test.ts` reads these calls from
 * the files under `test/codes/`, so a call that is not backed by a real diagnostic fails here,
 * and a code with no call fails there.
 */
export function covers(code: DiagnosticCode, result: ParseResult<unknown>): Diagnostic {
  expect(Object.keys(CODES)).toContain(code);
  const all = result.ok ? result.warnings : [result.error, ...result.warnings];
  const found = all.find((d) => d.code === code);
  expect(
    found,
    `${code} among ${all.map((d) => d.code).join(', ') || 'no diagnostics'}`,
  ).toBeDefined();
  return found as Diagnostic;
}

export interface SingleOptions extends Partial<Omit<TableSpec, 'descriptors' | 'body'>> {
  name?: string;
}

/** One-column table with one record. `cell` is the field's bytes; its length is the field length. */
export function single(
  type: string,
  cell: number[],
  options: SingleOptions = {},
  decimals = 0,
  body?: number[],
): Uint8Array {
  const { name, ...rest } = options;
  return table({
    version: 0x03,
    count: 1,
    recordLength: cell.length + 1,
    descriptors: [descriptor(name ?? 'F', type, cell.length, decimals)],
    body: body ?? [0x20, ...cell, 0x1a],
    ...rest,
  });
}

export function parse(bytes: Uint8Array, memo?: Uint8Array): ParseResult<unknown> {
  return parseDbf(bytes, memo);
}
