import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeCharacter } from '../../../src/dbf/fields/character.js';
import { ascii, codesOf, place } from './helpers.js';

function run(bytes: Uint8Array, cp: 'CP437' | 'CP1252' = 'CP1252') {
  const p = place(bytes);
  return { d: decodeCharacter(p.src, p.field, p.offset, cp), p };
}

describe('character decoder', () => {
  it('character-all-padding-is-empty-string-not-null', () => {
    for (const bytes of [ascii('      '), new Uint8Array(6), Uint8Array.from([0x20, 0, 0x20, 0])]) {
      const { d } = run(bytes);
      expect(d).toEqual({ kind: 'value', value: '', diagnostics: [] });
    }
  });

  it('character-trailing-padding-stripped-embedded-nul-kept', () => {
    const { d } = run(Uint8Array.from([0x41, 0x00, 0x42, 0x20, 0x00, 0x20]));
    expect(d.kind === 'value' && d.value).toBe('A\u0000B');
  });

  it('character-leading-spaces-kept', () => {
    const { d } = run(ascii('  ab  '));
    expect(d.kind === 'value' && d.value).toBe('  ab');
  });

  it('cp1252-undefined-byte-0x81', () => {
    const { d, p } = run(Uint8Array.from([0x41, 0x42, 0x81, 0x81, 0x43]));
    expect(codesOf(d)).toEqual(['DBF_CODEPAGE_UNMAPPABLE_BYTE']);
    if (d.kind === 'value') {
      expect(d.value).toBe('AB\ufffd\ufffdC');
      expect(d.diagnostics[0]?.offset).toBe(p.offset + 2);
    }
  });

  it('character-high-byte-follows-codepage', () => {
    expect(run(Uint8Array.from([0x80]), 'CP437').d).toMatchObject({ value: '\u00c7' });
    expect(run(Uint8Array.from([0x80]), 'CP1252').d).toMatchObject({ value: '\u20ac' });
  });

  it('property: at most one diagnostic, none for ASCII, result independent of repeat calls', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 64 }),
        fc.constantFrom<'CP437' | 'CP1252'>('CP437', 'CP1252'),
        (bytes, cp) => {
          const a = run(bytes, cp).d;
          const b = run(bytes, cp).d;
          expect(a).toEqual(b);
          expect(a.kind).toBe('value');
          if (a.kind === 'value') expect(a.diagnostics.length).toBeLessThanOrEqual(1);
        },
      ),
    );
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 64 }).map((b) => b.map((x) => x & 0x7f)),
        (bytes) => {
          const { d } = run(bytes);
          expect(d.kind === 'value' && d.diagnostics).toEqual([]);
        },
      ),
    );
  });
});
