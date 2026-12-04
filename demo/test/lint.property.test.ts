import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BANNED_TERMS, lintNarration, lintScene } from '../lib/lint.mjs';

// Feature: demo-video, Property 4: The narration linter finds every exclamation mark and banned term

const SAFE_WORDS = [
  'the',
  'archive',
  'record',
  'recovered',
  'verified',
  'rows',
  'column',
  'checksum',
  'report',
  'file',
  'unreadable',
  'offset',
  'found',
  'expected',
];

type Piece =
  | { kind: 'safe'; text: string }
  | { kind: 'exclamation'; text: string }
  | { kind: 'banned-term'; text: string; term: string };

const casedTerm = fc
  .tuple(fc.constantFrom(...BANNED_TERMS), fc.array(fc.boolean(), { minLength: 32, maxLength: 32 }))
  .map(([term, flips]): Piece => ({
    kind: 'banned-term',
    term,
    text: [...term].map((ch, i) => (flips[i] ? ch.toUpperCase() : ch)).join(''),
  }));

const safePiece: fc.Arbitrary<Piece> = fc
  .constantFrom(...SAFE_WORDS)
  .map((text) => ({ kind: 'safe', text }));

const exclamationPiece: fc.Arbitrary<Piece> = fc.constant({
  kind: 'exclamation',
  text: '!',
});

const pieces = fc.array(fc.oneof(safePiece, safePiece, exclamationPiece, casedTerm), {
  maxLength: 30,
});

const sceneId = fc.string({ minLength: 1, maxLength: 12 });

/** Join pieces with single spaces, recording the expected finding for each insertion. */
function build(list: Piece[]) {
  let text = '';
  const expected: Array<{ kind: string; text: string; index: number }> = [];
  list.forEach((piece, i) => {
    if (i > 0) text += ' ';
    if (piece.kind !== 'safe') {
      expected.push({ kind: piece.kind, text: piece.text, index: text.length });
    }
    text += piece.text;
  });
  return { text, expected };
}

describe('lintScene (Property 4)', () => {
  it('reports exactly one finding per inserted "!" and banned term, with matching index and text', () => {
    fc.assert(
      fc.property(sceneId, pieces, (id, list) => {
        const { text, expected } = build(list);
        const findings = lintScene(id, text);
        expect(findings).toHaveLength(expected.length);
        const key = (f: { kind: string; text: string; index: number }) =>
          `${f.index}:${f.kind}:${f.text}`;
        expect(findings.map(key).sort()).toEqual(expected.map(key).sort());
        for (const f of findings) {
          expect(f.sceneId).toBe(id);
          expect(text.slice(f.index, f.index + f.text.length)).toBe(f.text);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('reports nothing for text with no insertions', () => {
    fc.assert(
      fc.property(
        sceneId,
        fc.array(fc.constantFrom(...SAFE_WORDS), { maxLength: 30 }),
        (id, words) => {
          expect(lintScene(id, words.join(' '))).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('reports repeated occurrences of the same banned term separately', () => {
    fc.assert(
      fc.property(fc.constantFrom(...BANNED_TERMS), fc.integer({ min: 1, max: 6 }), (term, n) => {
        const text = Array.from({ length: n }, () => term).join(' ');
        expect(lintScene('s', text).filter((f) => f.kind === 'banned-term')).toHaveLength(n);
      }),
      { numRuns: 100 },
    );
  });
});

describe('lintNarration (Property 4)', () => {
  it('concatenates per-scene findings and tags each with its own scene id', () => {
    fc.assert(
      fc.property(fc.array(pieces, { minLength: 1, maxLength: 6 }), (lists) => {
        const scenes = lists.map((list, i) => ({ id: `scene-${i}`, text: build(list).text }));
        const findings = lintNarration(scenes);
        const total = lists.reduce((sum, l) => sum + build(l).expected.length, 0);
        expect(findings).toHaveLength(total);
        for (const [i, list] of lists.entries()) {
          expect(findings.filter((f) => f.sceneId === `scene-${i}`)).toHaveLength(
            build(list).expected.length,
          );
        }
      }),
      { numRuns: 100 },
    );
  });
});
