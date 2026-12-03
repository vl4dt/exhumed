import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyInput } from '../../src/classify.js';

// Feature: access-surfaces, Property 5: Byte classification matches the Access engine-name field
// **Validates: Requirements 2.1, 2.4**

const ENGINE_OFFSET = 0x04;
const ENGINE_LENGTH = 15;
const MIN_LENGTH = ENGINE_OFFSET + ENGINE_LENGTH; // 19

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

const JET = ascii('Standard Jet DB');
const ACE = ascii('Standard ACE DB');

// Oracle: independent restatement of the requirement.
function expected(bytes: Uint8Array): 'ACCESS' | 'DBF' {
  if (bytes.length < MIN_LENGTH) return 'DBF';
  const field = bytes.slice(ENGINE_OFFSET, ENGINE_OFFSET + ENGINE_LENGTH);
  for (const name of [JET, ACE]) {
    if (name.every((b, i) => field[i] === b)) return 'ACCESS';
  }
  return 'DBF';
}

const arbByte = fc.integer({ min: 0, max: 255 });
const arbBytes = (max: number) => fc.uint8Array({ minLength: 0, maxLength: max });

// Valid Access-shaped buffer: engine name at 0x04, arbitrary prefix and tail.
const arbAccessLike = fc
  .record({
    name: fc.constantFrom(JET, ACE),
    prefix: fc.uint8Array({ minLength: ENGINE_OFFSET, maxLength: ENGINE_OFFSET }),
    tail: arbBytes(64),
  })
  .map(({ name, prefix, tail }) => {
    const out = new Uint8Array(prefix.length + name.length + tail.length);
    out.set(prefix, 0);
    out.set(name, prefix.length);
    out.set(tail, prefix.length + name.length);
    return out;
  });

// Access-shaped buffer with 1..4 byte mutations anywhere (inside or outside the name field).
const arbMutated = fc
  .tuple(
    arbAccessLike,
    fc.array(fc.tuple(fc.nat({ max: 200 }), arbByte), { minLength: 1, maxLength: 4 }),
  )
  .map(([base, edits]) => {
    const out = base.slice();
    for (const [pos, value] of edits) out[pos % out.length] = value;
    return out;
  });

// Access-shaped buffer truncated at any length, including below 19.
const arbTruncated = fc
  .tuple(arbAccessLike, fc.nat({ max: 100 }))
  .map(([base, cut]) => base.slice(0, Math.min(cut, base.length)));

describe('Property 5: byte classification matches the engine-name field', () => {
  it('agrees with the engine-name oracle on arbitrary bytes', () => {
    fc.assert(
      fc.property(arbBytes(128), (bytes) => {
        expect(classifyInput(bytes)).toBe(expected(bytes));
      }),
    );
  });

  it('classifies any buffer holding an engine name at 0x04 as ACCESS', () => {
    fc.assert(
      fc.property(arbAccessLike, (bytes) => {
        expect(classifyInput(bytes)).toBe('ACCESS');
      }),
    );
  });

  it('agrees with the oracle on mutated Access-shaped buffers', () => {
    fc.assert(
      fc.property(arbMutated, (bytes) => {
        expect(classifyInput(bytes)).toBe(expected(bytes));
      }),
    );
  });

  it('classifies every buffer shorter than 19 bytes as DBF', () => {
    fc.assert(
      fc.property(arbBytes(MIN_LENGTH - 1), (bytes) => {
        expect(classifyInput(bytes)).toBe('DBF');
      }),
    );
    fc.assert(
      fc.property(arbTruncated, (bytes) => {
        expect(classifyInput(bytes)).toBe(expected(bytes));
      }),
    );
  });

  it('returns a stable result and leaves its input unmodified', () => {
    fc.assert(
      fc.property(fc.oneof(arbBytes(128), arbMutated), (bytes) => {
        const copy = bytes.slice();
        const first = classifyInput(bytes);
        expect(classifyInput(bytes)).toBe(first);
        expect(bytes).toEqual(copy);
      }),
    );
  });

  it('classifies the exact boundary: 19-byte Jet and ACE names are ACCESS, 18-byte cut is DBF', () => {
    for (const name of [JET, ACE]) {
      const full = new Uint8Array(MIN_LENGTH);
      full.set(name, ENGINE_OFFSET);
      expect(classifyInput(full)).toBe('ACCESS');
      expect(classifyInput(full.slice(0, MIN_LENGTH - 1))).toBe('DBF');
    }
  });
});
