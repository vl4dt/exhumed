// Property 8: declared-versus-computed reconciliation (design.md P8, requirements 2.2, 2.3,
// 6.1 to 6.6).
//
// A valid file is generated, then each of the three declared header values is overridden
// independently (absent, exact, near the computed value, or arbitrary). The expected computed
// values are derived here from the writer's layout and the input length, not from `src/`.
//
// **Property 8: Declared-versus-computed reconciliation**
// **Validates: Requirements 2.2, 2.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import { arbValidFile, toValidFile, type ValidFile } from '../arbitraries.js';
import { planLayout } from '../writer/header.js';

const BACKLINK = 263;

interface Overrides {
  declaredRecordCount?: number;
  declaredHeaderLength?: number;
  declaredRecordLength?: number;
}

interface Expected {
  headerLength: number;
  recordLength: number;
  recordCount: number;
  headerTruncated: boolean;
}

interface Case {
  file: ValidFile;
  overrides: Overrides;
  declared: { recordCount: number; headerLength: number; recordLength: number };
  expected: Expected;
}

/** Candidate declared values: absent, exact, near, or arbitrary within the field's range. */
function arbDeclared(exact: readonly number[], max: number): fc.Arbitrary<number | undefined> {
  const near = exact.flatMap((v) => [v - 1, v + 1, v * 2]).filter((v) => v >= 0 && v <= max);
  return fc.oneof(
    { weight: 2, arbitrary: fc.constant<number | undefined>(undefined) },
    { weight: 2, arbitrary: fc.constantFrom<number[]>(...exact) },
    { weight: 2, arbitrary: fc.constantFrom<number[]>(...near, 0, max) },
    { weight: 2, arbitrary: fc.integer({ min: 0, max }) },
  );
}

/** Derives the computed values from the layout and the input length (R6.1 to R6.3). */
function derive(file: ValidFile, declaredHeaderLength: number): Expected {
  const layout = planLayout(file.spec, []);
  const terminatorEnd = layout.terminatorOffset + 1;
  const headerLength =
    file.spec.family === 'VFP' && declaredHeaderLength !== terminatorEnd
      ? terminatorEnd + BACKLINK
      : terminatorEnd;
  const recordLength = layout.recordLength;
  const dataBytes = Math.max(0, file.dbf.length - headerLength);
  return {
    headerLength,
    recordLength,
    recordCount: Math.floor(dataBytes / recordLength),
    headerTruncated: headerLength > file.dbf.length,
  };
}

const arbCase: fc.Arbitrary<Case> = arbValidFile.chain((base) => {
  const layout = planLayout(base.spec, []);
  const terminatorEnd = layout.terminatorOffset + 1;
  const headerExact =
    base.spec.family === 'VFP' ? [terminatorEnd, terminatorEnd + BACKLINK] : [terminatorEnd];
  const trueCount = base.spec.rows.length;
  return fc
    .record({
      declaredRecordCount: arbDeclared([trueCount, 0], 0xffffffff),
      declaredHeaderLength: arbDeclared(headerExact, 0xffff),
      declaredRecordLength: arbDeclared([layout.recordLength], 0xffff),
    })
    .map((raw): Case => {
      const overrides: Overrides = {};
      if (raw.declaredRecordCount !== undefined) {
        overrides.declaredRecordCount = raw.declaredRecordCount;
      }
      if (raw.declaredHeaderLength !== undefined) {
        overrides.declaredHeaderLength = raw.declaredHeaderLength;
      }
      if (raw.declaredRecordLength !== undefined) {
        overrides.declaredRecordLength = raw.declaredRecordLength;
      }
      const file = toValidFile({
        spec: { ...base.spec, header: overrides },
        expected: base.expected,
      });
      const declared = {
        recordCount: overrides.declaredRecordCount ?? trueCount,
        headerLength: overrides.declaredHeaderLength ?? layout.headerLength,
        recordLength: overrides.declaredRecordLength ?? layout.recordLength,
      };
      return { file, overrides, declared, expected: derive(file, declared.headerLength) };
    });
});

const MISMATCH_CODES = [
  'DBF_RECORD_COUNT_MISMATCH',
  'DBF_HEADER_LENGTH_MISMATCH',
  'DBF_RECORD_LENGTH_MISMATCH',
] as const;

describe('Property 8: declared-versus-computed reconciliation', () => {
  it('reports declared values, computes from the buffer, and warns exactly on differences', () => {
    fc.assert(
      fc.property(arbCase, ({ file, declared, expected }) => {
        expect(file.problems).toEqual([]);
        const result = parseDbf(file.dbf, file.memo);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { header, rows } = result.value;

        // R2.2, R2.3: overridden declared values are reported as written.
        expect(header.declared).toEqual(declared);
        // R6.1 to R6.3: computed values come from the buffer.
        expect(header.computed).toEqual({
          recordCount: expected.recordCount,
          headerLength: expected.headerLength,
          recordLength: expected.recordLength,
        });
        // R6.5: rows are read with computed values.
        expect(rows.length).toBe(expected.recordCount);

        const pairs = [
          ['DBF_RECORD_COUNT_MISMATCH', 4, declared.recordCount, expected.recordCount],
          ['DBF_HEADER_LENGTH_MISMATCH', 8, declared.headerLength, expected.headerLength],
          ['DBF_RECORD_LENGTH_MISMATCH', 10, declared.recordLength, expected.recordLength],
        ] as const;
        for (const [code, offset, declaredValue, computedValue] of pairs) {
          const found = result.warnings.filter((w) => w.code === code);
          if (declaredValue === computedValue) {
            // R6.6
            expect(found).toEqual([]);
          } else {
            // R6.4: one diagnostic, at the field offset, expected computed, found declared.
            expect(found).toHaveLength(1);
            expect(found[0]?.offset).toBe(offset);
            expect(found[0]?.expected).toBe(String(computedValue));
            expect(found[0]?.found).toBe(String(declaredValue));
          }
        }

        // R6.7: truncated body is reported alongside the mismatch checks.
        const truncated = result.warnings.filter((w) => w.code === 'DBF_HEADER_TRUNCATED_BODY');
        expect(truncated).toHaveLength(expected.headerTruncated ? 1 : 0);
        if (expected.headerTruncated) {
          expect(rows).toEqual([]);
          expect(truncated[0]?.offset).toBe(file.dbf.length);
        }
      }),
    );
  });

  it('reads the same rows whatever the declared record count and record length say', () => {
    fc.assert(
      fc.property(arbCase, ({ file, expected }) => {
        const layout = planLayout(file.spec, []);
        // Rows are comparable only when the computed header length matches the real one.
        fc.pre(expected.headerLength === layout.headerLength);
        const result = parseDbf(file.dbf, file.memo);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.rows).toEqual(file.expected.table.rows);
      }),
    );
  });

  it('without overrides, no mismatch code appears', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const result = parseDbf(file.dbf, file.memo);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const codes = result.warnings.map((w) => w.code);
        for (const code of MISMATCH_CODES) expect(codes).not.toContain(code);
      }),
    );
  });
});
