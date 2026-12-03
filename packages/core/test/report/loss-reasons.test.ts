import { describe, expect, it } from 'vitest';
import { LOSS_REASON_EXPLANATIONS, type LossReason } from '../../src/report/loss.js';
import { BANNED_TERMS } from '../../src/report/statement.js';

// Validates: Requirements 5.10

// Compile-time check: this record must list every LossReason member and nothing else.
const EXPECTED: Record<LossReason, true> = {
  UNINTERPRETED_BYTES: true,
  POSSIBLE_NUMERIC_PRECISION_LOSS: true,
  REPLACEMENT_CHARACTERS_PRESENT: true,
  MEMO_RETURNED_AS_BYTES: true,
  MEMO_NOT_PROVIDED: true,
};

const EMOJI = /\p{Extended_Pictographic}/u;

describe('loss-reason registry', () => {
  it('has an explanation for exactly the LossReason members', () => {
    expect(Object.keys(LOSS_REASON_EXPLANATIONS).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  for (const [reason, text] of Object.entries(LOSS_REASON_EXPLANATIONS)) {
    describe(reason, () => {
      it('is non-empty', () => {
        expect(text.trim().length).toBeGreaterThan(0);
      });

      it('passes the tone scan', () => {
        const lower = text.toLowerCase();
        for (const term of BANNED_TERMS) {
          expect(lower.includes(term), `banned term "${term}"`).toBe(false);
        }
        expect(text.includes('!')).toBe(false);
        expect(EMOJI.test(text)).toBe(false);
      });
    });
  }
});
