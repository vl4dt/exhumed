import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyInput, exhumeDbf } from '@exhumed/core';
import {
  SAMPLE_FILES,
  arbClassifyBytes,
  arbDbfHeaderPlusRandomBody,
  arbDbfInput,
  arbFormatMemoCombo,
  arbRawRunInput,
  arbRunInput,
  arbSampleRunInput,
  arbTruncatedDbf,
  createCountingExhume,
  expectedFormat,
} from './arbitraries.js';

describe('worker arbitraries', () => {
  it('byte generators agree with the classification oracle', () => {
    fc.assert(
      fc.property(arbClassifyBytes, (bytes) => {
        expect(classifyInput(bytes)).toBe(expectedFormat(bytes));
      }),
    );
  });

  it('writes dBase bytes that the real parser reads with the generated row count', () => {
    fc.assert(
      fc.property(arbDbfInput, (input) => {
        const result = exhumeDbf(input.bytes, input.memoBytes ?? undefined);
        expect(result.ok).toBe(true);
        expect(result.table?.rows.length).toBe(input.spec.rows.length);
        expect(classifyInput(input.bytes)).toBe('DBF');
      }),
    );
  });

  it('produces damaged and header-plus-random inputs and every combination', () => {
    fc.assert(
      fc.property(arbTruncatedDbf, arbDbfHeaderPlusRandomBody, arbFormatMemoCombo, (a, b, c) => {
        expect(a).toBeInstanceOf(Uint8Array);
        expect(b.length).toBeGreaterThanOrEqual(32);
        expect(['DBF', 'ACCESS']).toContain(c.format);
      }),
    );
    fc.assert(
      fc.property(arbRunInput, (run) => {
        expect(classifyInput(new Uint8Array(run.bytes))).toBe(run.truth);
      }),
    );
    fc.assert(
      fc.property(arbRawRunInput, (run) => {
        expect(run.bytes).toBeInstanceOf(ArrayBuffer);
      }),
      { numRuns: 100 },
    );
  });

  it('picks sample files whose bytes classify as their stated format', () => {
    expect(SAMPLE_FILES.length).toBeGreaterThan(0);
    fc.assert(
      fc.property(arbSampleRunInput, (run) => {
        expect(classifyInput(new Uint8Array(run.bytes))).toBe(run.truth);
      }),
      { numRuns: 100 },
    );
  });

  it('counting fake records calls and delegates to the real parsers', () => {
    const counter = createCountingExhume();
    const dbf = fc.sample(arbDbfInput, 1)[0]!;
    const withMemo = counter.deps.exhumeDbf(dbf.bytes, new Uint8Array(0));
    const without = counter.deps.exhumeDbf(dbf.bytes);
    expect(withMemo.report).toBeDefined();
    expect(without.report).toBeDefined();
    counter.deps.exhumeAccess(new Uint8Array(0));
    expect(counter.dbfCalls.map((c) => c.argCount)).toEqual([2, 1]);
    expect(counter.accessCalls.map((c) => c.argCount)).toEqual([1]);
    expect(counter.total()).toBe(3);
    counter.reset();
    expect(counter.total()).toBe(0);
  });
});
