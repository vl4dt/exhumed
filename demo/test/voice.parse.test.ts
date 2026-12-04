import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { parseInstalledVoices } from '../lib/voice.mjs';

const parse = parseInstalledVoices as (output: string) => string[];

const fixture = readFileSync(new URL('./fixtures/say-voices.txt', import.meta.url), 'utf8');
const fixtureLines = fixture.split('\n').filter((l) => l !== '');

describe('parseInstalledVoices against captured say -v output', () => {
  const voices = parse(fixture);

  it('returns one name per voice line', () => {
    expect(voices).toHaveLength(fixtureLines.length);
  });

  it('nested parentheses stay in the name: Samantha (English (US))', () => {
    expect(voices).toContain('Samantha (English (US))');
  });

  it('nested parentheses stay in the name: Daniel (English (UK))', () => {
    expect(voices).toContain('Daniel (English (UK))');
  });

  it('three-level name with spaces in the region: Eddy (Chinese (China mainland))', () => {
    expect(voices).toContain('Eddy (Chinese (China mainland))');
  });

  it('novelty voice names containing a space: Bad News, Good News', () => {
    expect(voices).toContain('Bad News');
    expect(voices).toContain('Good News');
  });

  it('single-token novelty voices without parentheses: Bells, Trinoids', () => {
    expect(voices).toContain('Bells');
    expect(voices).toContain('Trinoids');
  });

  it('single-parenthesis premium suffix: Ava (Premium)', () => {
    expect(voices).toContain('Ava (Premium)');
  });

  it('padding before the locale column is not part of the name', () => {
    expect(voices).toContain('Flo (English (US))');
    expect(voices.every((v) => v === v.trim())).toBe(true);
  });

  it('locale codes and sample text never leak into names', () => {
    for (const v of voices) {
      expect(v).not.toMatch(/\b[a-z]{2}_[A-Z]{2}\b/);
      expect(v).not.toContain('#');
    }
  });

  it('non-Latin sample text after the # marker is ignored', () => {
    expect(voices).toContain('Eddy (Japanese (Japan))');
    expect(voices).toContain('Flo (Korean (South Korea))');
  });

  it('accented sample text with a typographic apostrophe is ignored', () => {
    expect(voices).toContain('Grandma (French (Canada))');
  });

  it('sample text containing another voice name does not add a voice', () => {
    expect(voices.filter((v) => v === 'Bad News')).toHaveLength(1);
  });
});

describe('parseInstalledVoices on degenerate input', () => {
  it('empty output yields no voices', () => {
    expect(parse('')).toEqual([]);
  });

  it('blank lines and CRLF line endings are tolerated', () => {
    const crlf =
      'Albert              en_US    # Hello!\r\n\r\nFred                en_US    # Hi.\r\n';
    expect(parse(crlf)).toEqual(['Albert', 'Fred']);
  });

  it('lines without a locale and # marker are skipped', () => {
    expect(parse('not a voice line\nAlbert en_US # Hello!')).toEqual(['Albert']);
  });
});
