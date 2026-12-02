import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

describe('test harness', () => {
  it('copying a Uint8Array yields equal bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array(), (bytes) => {
        const copy = bytes.slice();
        expect(copy).toEqual(bytes);
        expect(copy.length).toBe(bytes.length);
      }),
    );
  });
});
