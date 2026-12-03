// WCAG 2.1 contrast ratio and the foreground/background token pairs that must meet it
// (Requirements 16.1, 16.2, 16.3). Pure: no imports, no I/O.

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Linearize one sRGB channel in [0, 255] (WCAG 2.1 relative-luminance definition). */
function linearChannel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Relative luminance of a validated `#rrggbb` string. */
function relativeLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = linearChannel((n >> 16) & 0xff);
  const g = linearChannel((n >> 8) & 0xff);
  const b = linearChannel(n & 0xff);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 contrast ratio of two `#rrggbb` colors, in [1, 21]. Order of arguments does
 * not matter. Returns NaN, and never throws, when either argument is not a 6-digit hex color.
 */
export function contrastRatio(hexA: string, hexB: string): number {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') return NaN;
  if (!HEX_COLOR.test(hexA) || !HEX_COLOR.test(hexB)) return NaN;
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface TokenPair {
  /** CSS custom property name of the foreground color, defined in tokens.css. */
  fg: string;
  /** CSS custom property name of the background color, defined in tokens.css. */
  bg: string;
  /** Minimum contrast ratio. 0 means the pair is not AA-scoped. */
  minRatio: number;
  /** `text`: 4.5:1. `ui`: 3:1 boundary or focus ring. `decorative`: not relied on. */
  kind: 'text' | 'ui' | 'decorative';
  /** Where the pair is used. */
  context: string;
}

const text = (fg: string, bg: string, context: string): TokenPair => ({
  fg: `--color-${fg}`,
  bg: `--color-${bg}`,
  minRatio: 4.5,
  kind: 'text',
  context,
});

const ui = (fg: string, bg: string, context: string): TokenPair => ({
  fg: `--color-${fg}`,
  bg: `--color-${bg}`,
  minRatio: 3,
  kind: 'ui',
  context,
});

/** Every pair in design.md's "Palette and contrast table", in the same order. */
export const TOKEN_PAIRS: readonly TokenPair[] = [
  text('text', 'ink', 'body text, headings on ink, stamp verdict line'),
  text('text', 'panel', 'body text'),
  text('text', 'raised', 'body text, Start over and download button labels'),
  text('muted', 'ink', 'secondary text'),
  text('muted', 'panel', 'secondary text'),
  text('muted', 'raised', 'secondary text'),
  text('amber', 'ink', 'links, active labels'),
  text('amber', 'panel', 'links, active labels'),
  text('cold', 'ink', 'informational text'),
  text('cold', 'panel', 'informational text'),
  text('btn-text', 'amber', 'Start button label on the amber fill'),
  ui('focus-dark', 'ink', 'focus ring (UI boundary)'),
  ui('focus-dark', 'panel', 'focus ring (UI boundary)'),
  text('paper-ink', 'paper', 'report body text and headings on paper'),
  text('paper-muted', 'paper', 'report secondary text'),
  text('paper-null', 'paper', 'NULL/"" marker'),
  text('stamp-ok', 'paper', 'RECOVERED stamp'),
  text('stamp-warn', 'paper', 'RECOVERED WITH WARNINGS stamp'),
  text('stamp-bad', 'paper', 'UNREADABLE stamp'),
  ui('focus-paper', 'paper', 'focus ring on paper (UI boundary)'),
  ui('border', 'ink', 'panel border (UI boundary only, never text)'),
  ui('focus-dark', 'raised', 'focus ring on Start over and download buttons (UI boundary)'),
  ui('amber', 'raised', 'button hover border (UI boundary)'),
  ui('muted', 'raised', 'button border (UI boundary)'),
  {
    fg: '--color-border',
    bg: '--color-panel',
    minRatio: 0,
    kind: 'decorative',
    context: 'inner divider inside an already-bordered panel (decoration, not AA-scoped)',
  },
];
