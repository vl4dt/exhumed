// Contrast check of the literal colour values in tokens.css against TOKEN_PAIRS
// (Requirements 16.3, 16.4, 14.7). A pair below its stated minimum fails the test.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, TOKEN_PAIRS } from '../../src/theme/contrast';

const TOKENS_CSS = fileURLToPath(new URL('../../src/theme/tokens.css', import.meta.url));

/** `--color-*` tokens that no TOKEN_PAIRS entry needs to cover. Each needs a reason. */
const CONTRAST_ALLOW_LIST: ReadonlyMap<string, string> = new Map<string, string>([
  // Empty: every colour token is currently covered by a TOKEN_PAIRS entry.
]);

/** Custom-property declarations in tokens.css, comments removed. Last declaration wins. */
function parseTokens(css: string): Map<string, string> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens = new Map<string, string>();
  for (const match of stripped.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;}]*)/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) tokens.set(name, value.trim());
  }
  return tokens;
}

const tokens = parseTokens(readFileSync(TOKENS_CSS, 'utf8'));
const HEX_6 = /^#[0-9a-fA-F]{6}$/;

/** Value of a token, or a failure that names the token and what was found. */
function hexOf(name: string): string {
  const value = tokens.get(name);
  if (value === undefined) {
    expect.fail(`${name} is not defined in tokens.css`);
  }
  if (!HEX_6.test(value)) {
    expect.fail(
      `${name} is "${value}" in tokens.css; colour tokens must be 6-digit hex (#rrggbb) for the contrast check`,
    );
  }
  return value;
}

describe('tokens.css colour contrast', () => {
  it.each(
    TOKEN_PAIRS.map((pair) => ({ ...pair, title: `${pair.fg} on ${pair.bg} ≥ ${pair.minRatio}` })),
  )('$title ($kind: $context)', ({ fg, bg, minRatio }) => {
    const ratio = contrastRatio(hexOf(fg), hexOf(bg));
    expect(Number.isNaN(ratio), `${fg} on ${bg}: ratio is not a number`).toBe(false);
    expect(
      ratio,
      `${fg} on ${bg}: ratio ${ratio.toFixed(2)}, minimum ${minRatio}`,
    ).toBeGreaterThanOrEqual(minRatio);
  });

  it('defines every token named in TOKEN_PAIRS', () => {
    const names = new Set(TOKEN_PAIRS.flatMap((pair) => [pair.fg, pair.bg]));
    const missing = [...names].filter((name) => !tokens.has(name));
    expect(missing, `tokens named in TOKEN_PAIRS but missing from tokens.css`).toEqual([]);
  });

  it('writes every --color-* token as 6-digit hex', () => {
    const bad = [...tokens]
      .filter(([name, value]) => name.startsWith('--color-') && !HEX_6.test(value))
      .map(([name, value]) => `${name}: ${value}`);
    expect(bad, 'colour tokens that are not #rrggbb').toEqual([]);
  });

  it('covers every --color-* token in TOKEN_PAIRS or the allow-list', () => {
    const covered = new Set(TOKEN_PAIRS.flatMap((pair) => [pair.fg, pair.bg]));
    const uncovered = [...tokens.keys()].filter(
      (name) => name.startsWith('--color-') && !covered.has(name) && !CONTRAST_ALLOW_LIST.has(name),
    );
    expect(uncovered, 'colour tokens with no contrast pair and no allow-list entry').toEqual([]);
  });

  it('allow-list names only defined tokens, each with a reason, none also paired', () => {
    const covered = new Set(TOKEN_PAIRS.flatMap((pair) => [pair.fg, pair.bg]));
    for (const [name, reason] of CONTRAST_ALLOW_LIST) {
      expect(tokens.has(name), `${name} is allow-listed but not defined`).toBe(true);
      expect(reason.trim().length, `${name} needs a reason`).toBeGreaterThan(0);
      expect(covered.has(name), `${name} is allow-listed but already paired`).toBe(false);
    }
  });
});
