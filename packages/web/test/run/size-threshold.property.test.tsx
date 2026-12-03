// Feature: web-app, Property 20: The size advisory and refusal thresholds are mutually exclusive and correct
// Validates: Requirements 4.8, 4.9.
//
// Test-first for src/model/size-check.ts and src/components/SizeAdvisory.tsx (task 24.x).
// Contract fixed by the orchestrator:
//   - `sizeCheck(size: number): 'OK' | 'ADVISORY' | 'REFUSED'`, pure, never throws.
//   - Requirement 4.8: ADVISORY when size EXCEEDS the advisory threshold and does not exceed
//     the limit. Requirement 4.9: REFUSED when size EXCEEDS the limit. So exactly 32 MiB is
//     OK, exactly 512 MiB is ADVISORY, and 512 MiB + 1 is REFUSED.
//   - A negative or non-finite size returns REFUSED.
//   - `<SizeAdvisory size={n} />` renders `strings.size.advisory(name, n)` for ADVISORY,
//     `strings.size.refusal(name, n)` for REFUSED, and nothing for OK. Requirement 4.8 and
//     4.9 name the file, so the component is given `name` as well; if 24.x names the prop
//     differently, only `renderAdvisory` below needs to change.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { SizeAdvisory } from '../../src/components/SizeAdvisory.js';
import { sizeCheck } from '../../src/model/size-check.js';
import { SIZE_ADVISORY_THRESHOLD, SIZE_LIMIT, strings } from '../../src/strings.js';

const NUM_RUNS = 100;
const FILE_NAME = 'ledger.dbf';

afterEach(cleanup);

/** Independent oracle written straight from Requirements 4.8 and 4.9. */
function expected(size: number): 'OK' | 'ADVISORY' | 'REFUSED' {
  if (!Number.isFinite(size) || size < 0) return 'REFUSED';
  if (size > SIZE_LIMIT) return 'REFUSED';
  if (size > SIZE_ADVISORY_THRESHOLD) return 'ADVISORY';
  return 'OK';
}

/** Sizes drawn from each region, plus values hugging both thresholds. */
const arbSize: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: SIZE_ADVISORY_THRESHOLD }),
  fc.integer({ min: SIZE_ADVISORY_THRESHOLD + 1, max: SIZE_LIMIT }),
  fc.integer({ min: SIZE_LIMIT + 1, max: Number.MAX_SAFE_INTEGER }),
  fc
    .tuple(fc.constantFrom(SIZE_ADVISORY_THRESHOLD, SIZE_LIMIT), fc.integer({ min: -3, max: 3 }))
    .map(([threshold, delta]) => threshold + delta),
);

const arbInvalidSize: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
  fc.integer({ min: Number.MIN_SAFE_INTEGER, max: -1 }),
  fc.double({ min: -1e300, max: -Number.MIN_VALUE, noNaN: true }),
);

function renderAdvisory(size: number) {
  return render(<SizeAdvisory name={FILE_NAME} size={size} />);
}

describe('Property 20: size thresholds', () => {
  it('returns exactly one of OK, ADVISORY, REFUSED, matching Requirements 4.8 and 4.9', () => {
    // Feature: web-app, Property 20: The size advisory and refusal thresholds are mutually exclusive and correct
    // **Validates: Requirements 4.8, 4.9**
    fc.assert(
      fc.property(arbSize, (size) => {
        const result = sizeCheck(size);
        expect(['OK', 'ADVISORY', 'REFUSED']).toContain(result);
        expect(result).toBe(expected(size));
        // Mutual exclusivity: the advisory band and the refusal band never overlap.
        const advisory = result === 'ADVISORY';
        const refused = result === 'REFUSED';
        expect(advisory && refused).toBe(false);
        expect(advisory).toBe(size > SIZE_ADVISORY_THRESHOLD && size <= SIZE_LIMIT);
        expect(refused).toBe(size > SIZE_LIMIT);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('is monotonic: a larger size never moves to a lower band', () => {
    // Feature: web-app, Property 20: The size advisory and refusal thresholds are mutually exclusive and correct
    // **Validates: Requirements 4.8, 4.9**
    const rank = { OK: 0, ADVISORY: 1, REFUSED: 2 } as const;
    fc.assert(
      fc.property(arbSize, arbSize, (a, b) => {
        const [small, large] = a <= b ? [a, b] : [b, a];
        expect(rank[sizeCheck(small)]).toBeLessThanOrEqual(rank[sizeCheck(large)]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('returns REFUSED without throwing for negative or non-finite sizes', () => {
    // Feature: web-app, Property 20: The size advisory and refusal thresholds are mutually exclusive and correct
    // **Validates: Requirements 4.8, 4.9**
    fc.assert(
      fc.property(arbInvalidSize, (size) => {
        expect(() => sizeCheck(size)).not.toThrow();
        expect(sizeCheck(size)).toBe('REFUSED');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('boundary examples around the advisory threshold (32 MiB)', () => {
    expect(SIZE_ADVISORY_THRESHOLD).toBe(33_554_432);
    expect(sizeCheck(SIZE_ADVISORY_THRESHOLD - 1)).toBe('OK');
    expect(sizeCheck(SIZE_ADVISORY_THRESHOLD)).toBe('OK');
    expect(sizeCheck(SIZE_ADVISORY_THRESHOLD + 1)).toBe('ADVISORY');
  });

  it('boundary examples around the limit (512 MiB)', () => {
    expect(SIZE_LIMIT).toBe(536_870_912);
    expect(sizeCheck(SIZE_LIMIT - 1)).toBe('ADVISORY');
    expect(sizeCheck(SIZE_LIMIT)).toBe('ADVISORY');
    expect(sizeCheck(SIZE_LIMIT + 1)).toBe('REFUSED');
  });

  it('boundary examples at zero and below', () => {
    expect(sizeCheck(0)).toBe('OK');
    expect(sizeCheck(-1)).toBe('REFUSED');
    expect(sizeCheck(Number.NaN)).toBe('REFUSED');
    expect(sizeCheck(Number.POSITIVE_INFINITY)).toBe('REFUSED');
  });
});

describe('Property 20: SizeAdvisory rendering', () => {
  it('renders the advisory, the refusal, or nothing according to sizeCheck', () => {
    // Feature: web-app, Property 20: The size advisory and refusal thresholds are mutually exclusive and correct
    // **Validates: Requirements 4.8, 4.9**
    fc.assert(
      fc.property(arbSize, (size) => {
        const { container, unmount } = renderAdvisory(size);
        const text = container.textContent ?? '';
        const verdict = sizeCheck(size);
        if (verdict === 'OK') {
          expect(text).toBe('');
        } else if (verdict === 'ADVISORY') {
          expect(text).toContain(strings.size.advisory(FILE_NAME, size));
          expect(text).not.toContain(strings.size.refusal(FILE_NAME, size));
        } else {
          expect(text).toContain(strings.size.refusal(FILE_NAME, size));
          expect(text).not.toContain(strings.size.advisory(FILE_NAME, size));
        }
        unmount();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('boundary examples: nothing at 32 MiB, advisory at 32 MiB + 1, refusal at 512 MiB + 1', () => {
    const at = (size: number): string => {
      const { container, unmount } = renderAdvisory(size);
      const text = container.textContent ?? '';
      unmount();
      return text;
    };
    expect(at(SIZE_ADVISORY_THRESHOLD)).toBe('');
    expect(at(SIZE_ADVISORY_THRESHOLD + 1)).toContain(
      strings.size.advisory(FILE_NAME, SIZE_ADVISORY_THRESHOLD + 1),
    );
    expect(at(SIZE_LIMIT)).toContain(strings.size.advisory(FILE_NAME, SIZE_LIMIT));
    expect(at(SIZE_LIMIT + 1)).toContain(strings.size.refusal(FILE_NAME, SIZE_LIMIT + 1));
  });
});
