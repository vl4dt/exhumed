// Property tests for the WCAG 2.1 contrast-ratio function (Requirements 16.1, 16.2).
// Written ahead of packages/web/src/theme/contrast.ts (task 13.2).
//
// Reference values below are computed by hand from the WCAG 2.1 definitions:
//   relative luminance: https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
//     c = channel / 255; c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ^ 2.4
//     L = 0.2126 R + 0.7152 G + 0.0722 B
//   contrast ratio: https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio
//     (L1 + 0.05) / (L2 + 0.05), L1 the lighter luminance.
// Worked examples:
//   #777777: c = 119/255 = 0.46667; ((0.46667 + 0.055) / 1.055) ^ 2.4 = 0.18447 = L;
//            1.05 / (0.18447 + 0.05) = 4.478 on #FFFFFF.
//   #767676: c = 118/255 = 0.46275; L = 0.18116; 1.05 / 0.23116 = 4.542 on #FFFFFF.
//   #FF0000: L = 0.2126; 1.05 / 0.2626 = 3.998 on #FFFFFF.
//   #0000FF: L = 0.0722; 1.05 / 0.1222 = 8.592 on #FFFFFF.
//   #FFFFFF vs #000000: 1.05 / 0.05 = 21.
//
// The design does not state a monotonicity property or a defined result for malformed
// input, so neither is asserted beyond what the `number` return type implies.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../src/theme/contrast';

const RUNS = { numRuns: 200 };

/** A valid color: `#` plus six hex digits, mixed case. */
const hexColor = fc.tuple(fc.integer({ min: 0, max: 0xffffff }), fc.boolean()).map(([n, upper]) => {
  const digits = n.toString(16).padStart(6, '0');
  return `#${upper ? digits.toUpperCase() : digits}`;
});

/** A color that is lighter than or equal to `hex` in every channel. */
const lightenChannel = (hex: string, step: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((c) => Math.min(255, c + step));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
};

describe('contrastRatio', () => {
  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1, 16.2**
  it('is within [1, 21]', () => {
    fc.assert(
      fc.property(hexColor, hexColor, (a, b) => {
        const r = contrastRatio(a, b);
        expect(Number.isNaN(r)).toBe(false);
        expect(r).toBeGreaterThanOrEqual(1);
        expect(r).toBeLessThanOrEqual(21);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.2**
  it('is symmetric in its arguments', () => {
    fc.assert(
      fc.property(hexColor, hexColor, (a, b) => {
        expect(contrastRatio(a, b)).toBe(contrastRatio(b, a));
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1, 16.2**
  it('is exactly 1 for a color against itself', () => {
    fc.assert(
      fc.property(hexColor, (a) => {
        expect(contrastRatio(a, a)).toBe(1);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1**
  it('ignores hex digit case', () => {
    fc.assert(
      fc.property(hexColor, hexColor, (a, b) => {
        expect(contrastRatio(a.toLowerCase(), b.toUpperCase())).toBe(
          contrastRatio(a.toUpperCase(), b.toLowerCase()),
        );
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1**
  it('does not decrease against black when the other color is lightened', () => {
    // Relative luminance is monotonic in each channel, so against black (the darkest color)
    // lightening can only raise the ratio. This follows from the WCAG definition.
    fc.assert(
      fc.property(hexColor, fc.integer({ min: 0, max: 255 }), (a, step) => {
        const lighter = lightenChannel(a, step);
        expect(contrastRatio(lighter, '#000000')).toBeGreaterThanOrEqual(
          contrastRatio(a, '#000000'),
        );
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1**
  it('is 21 for black on white, in either order', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 9);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 9);
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1**
  it.each([
    ['#777777', '#ffffff', 4.478],
    ['#767676', '#ffffff', 4.542],
    ['#ff0000', '#ffffff', 3.998],
    ['#0000ff', '#ffffff', 8.592],
  ])('matches the WCAG 2.1 hand-computed ratio for %s on %s', (fg, bg, expected) => {
    expect(contrastRatio(fg, bg)).toBeCloseTo(expected, 2);
    expect(contrastRatio(bg, fg)).toBeCloseTo(expected, 2);
  });

  // Feature: web-app, Property 32: The contrast-ratio function is bounded and symmetric
  // **Validates: Requirements 16.1**
  it('does not throw on input that is not a 6-digit hex color', () => {
    // The signature returns `number`, so malformed input can only yield a number (NaN
    // included); a throw would escape to the caller.
    const malformed = fc.oneof(
      fc.string(),
      fc.constantFrom('', '#', '#fff', '#12345', '#1234567', '#gggggg', 'ffffff ', 'rgb(0,0,0)'),
    );
    fc.assert(
      fc.property(malformed, hexColor, (bad, good) => {
        expect(typeof contrastRatio(bad, good)).toBe('number');
        expect(typeof contrastRatio(good, bad)).toBe('number');
      }),
      RUNS,
    );
  });
});
