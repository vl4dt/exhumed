/**
 * The fixed sentence carried in the `statement` field of every Report.
 * It is the only place the word "correct" may appear in report text.
 */
export const STATEMENT =
  'This report lists the checks performed and their results. It does not state that the conversion is correct.';

/**
 * Words that must not appear in text authored by the report builder or
 * renderer. Matching is case-insensitive. `correct` also covers its
 * derivatives (correctly, correctness, incorrect). The Statement is exempt.
 * Strings copied from the input file are exempt.
 */
export const BANNED_TERMS: readonly string[] = Object.freeze([
  'correct',
  'accurate',
  'perfect',
  'guaranteed',
  'lossless',
  'magic',
  'seamless',
  'effortless',
  'haunted',
  'grave',
  'necromancy',
  'ghost',
  'spooky',
]);
