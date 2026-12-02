import { describe, expect, it } from 'vitest';
import { decodeText, type Codepage } from '../../src/dbf/codepage/decode.js';
import { codepageForDriver } from '../../src/dbf/codepage/driver.js';
import cp437 from '../data/cp437.json';
import cp850 from '../data/cp850.json';
import cp852 from '../data/cp852.json';
import cp866 from '../data/cp866.json';
import cp1252 from '../data/cp1252.json';

const REPLACEMENT = '\uFFFD';

const REFERENCE: ReadonlyArray<readonly [Codepage, readonly (string | null)[]]> = [
  ['CP437', cp437],
  ['CP850', cp850],
  ['CP852', cp852],
  ['CP866', cp866],
  ['CP1252', cp1252],
];

describe('codepage tables against independent reference data', () => {
  for (const [name, ref] of REFERENCE) {
    describe(name, () => {
      it('reference has 256 entries', () => {
        expect(ref.length).toBe(256);
      });

      it('decodes every byte 0x00-0xFF to the reference character', () => {
        for (let b = 0; b < 256; b++) {
          const expected = ref[b];
          const result = decodeText(Uint8Array.of(b), name);
          if (expected === null || expected === undefined) {
            expect(result.text, `byte 0x${b.toString(16)}`).toBe(REPLACEMENT);
            expect(result.firstUnmappable, `byte 0x${b.toString(16)}`).toBe(0);
          } else {
            expect(result.text, `byte 0x${b.toString(16)}`).toBe(expected);
            expect(result.firstUnmappable, `byte 0x${b.toString(16)}`).toBeNull();
          }
        }
      });

      it('decodes all 256 bytes in one call and reports the first unmappable index', () => {
        const all = new Uint8Array(256);
        for (let b = 0; b < 256; b++) all[b] = b;
        const expectedText = ref.map((c) => c ?? REPLACEMENT).join('');
        const firstUndefined = ref.findIndex((c) => c === null);
        const result = decodeText(all, name);
        expect(result.text).toBe(expectedText);
        expect(result.firstUnmappable).toBe(firstUndefined === -1 ? null : firstUndefined);
      });
    });
  }

  it('cp1252 undefined bytes are exactly 0x81, 0x8D, 0x8F, 0x90, 0x9D', () => {
    const undefinedBytes: number[] = [];
    for (let b = 0; b < 256; b++) {
      if (decodeText(Uint8Array.of(b), 'CP1252').firstUnmappable !== null) undefinedBytes.push(b);
    }
    expect(undefinedBytes).toEqual([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
  });

  it('the other codepages define every byte', () => {
    for (const name of ['CP437', 'CP850', 'CP852', 'CP866'] as const) {
      for (let b = 0; b < 256; b++) {
        expect(
          decodeText(Uint8Array.of(b), name).firstUnmappable,
          `${name} 0x${b.toString(16)}`,
        ).toBeNull();
      }
    }
  });
});

describe('language driver mapping', () => {
  it.each([
    [0x01, 'CP437'],
    [0x02, 'CP850'],
    [0x03, 'CP1252'],
    [0x64, 'CP852'],
    [0x65, 'CP866'],
  ] as const)('driver byte 0x%s maps to %s', (byte, codepage) => {
    expect(codepageForDriver(byte)).toEqual({ codepage, status: 'mapped' });
  });

  it('driver byte 0x00 is absent and falls back to CP1252', () => {
    expect(codepageForDriver(0x00)).toEqual({ codepage: 'CP1252', status: 'absent' });
  });

  it('an unsupported driver byte falls back to CP1252', () => {
    expect(codepageForDriver(0x7f)).toEqual({ codepage: 'CP1252', status: 'unsupported' });
    expect(codepageForDriver(0xff)).toEqual({ codepage: 'CP1252', status: 'unsupported' });
  });
});
