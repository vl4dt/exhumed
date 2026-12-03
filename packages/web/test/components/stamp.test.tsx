// Stamp component (requirements 10.1, 15.5).
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Stamp } from '../../src/components/Stamp.js';
import { strings, type Verdict } from '../../src/strings.js';

afterEach(cleanup);

const CASES: ReadonlyArray<readonly [Verdict, string, string]> = [
  ['RECOVERED', 'Verdict: RECOVERED', 'stamp--ok'],
  ['RECOVERED_WITH_WARNINGS', 'Verdict: RECOVERED WITH WARNINGS', 'stamp--warn'],
  ['UNREADABLE', 'Verdict: UNREADABLE', 'stamp--bad'],
];

describe('Stamp', () => {
  for (const [verdict, text, tone] of CASES) {
    describe(verdict, () => {
      it('renders exact plain-text verdict sibling', () => {
        const { container } = render(<Stamp verdict={verdict} />);
        const plain = container.querySelector('.stamp-verdict');
        expect(plain?.textContent).toBe(text);
        expect(plain?.closest('[aria-hidden="true"]')).toBeNull();
      });

      it('renders an aria-hidden stamp with the verdict label and expected classes', () => {
        const { container } = render(<Stamp verdict={verdict} />);
        const stamp = container.querySelector('.stamp');
        expect(stamp?.getAttribute('aria-hidden')).toBe('true');
        expect(stamp?.textContent).toBe(strings.verdict[verdict]);
        expect(stamp?.className).toBe(`stamp ${tone}`);
        expect(stamp?.parentElement?.className).toBe('stamp-block');
      });

      it('sets --stamp-rotation within 3 degrees', () => {
        const { container } = render(<Stamp verdict={verdict} />);
        const stamp = container.querySelector<HTMLElement>('.stamp');
        const value = stamp?.style.getPropertyValue('--stamp-rotation') ?? '';
        expect(value).toMatch(/^-?\d+(\.\d+)?deg$/);
        expect(Math.abs(Number.parseFloat(value))).toBeLessThanOrEqual(3);
      });
    });
  }
});
