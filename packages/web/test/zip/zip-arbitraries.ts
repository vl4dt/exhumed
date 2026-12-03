// Generators for the ZIP writer properties 36-38 (Requirements 9.2, 9.4, 9.5).
// Test-only. Imports nothing from src/, so it exists ahead of zip/writer.ts (task 16.5).
//
// Two modes:
//   - Real entries: `{ name, bytes }`, the shape of the design's ZipEntryInput.
//   - Size descriptors: `{ name, declaredSize }`, plain numbers that describe an entry
//     without allocating it. The design gives buildZip no descriptor input, so the limit
//     property needs a pure pre-check taking these descriptors (see ZipSizeDescriptor).
//
// The design does not define handling of duplicate names, `/`, or `\`. Those generators
// are exported separately so a property can opt in; none is mixed into the defaults.
import fc from 'fast-check';

/** Mirrors the design's ZipEntryInput. */
export interface ZipEntryInputLike {
  name: string;
  bytes: Uint8Array;
}

/** An entry described by name and declared byte size; no content is allocated. */
export interface ZipSizeDescriptor {
  name: string;
  declaredSize: number;
}

/** Non-ZIP64 limits from the design (section 11). */
export const ZIP_MAX_ENTRIES = 65_535;
export const ZIP_MAX_BYTES = 4_294_967_295;

const ASCII_NAME_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789_-. ';

/** Printable ASCII names without path separators. Non-empty. */
export const asciiNameArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...ASCII_NAME_CHARS.split('')), { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join(''));

/** Names with at least one non-ASCII code point (Latin-1, CJK, astral). */
export const nonAsciiNameArb: fc.Arbitrary<string> = fc
  .tuple(
    asciiNameArb,
    fc.array(
      fc.oneof(
        fc.constantFrom('é', 'ß', 'ñ', 'Ω', 'я', '表', '😀'),
        fc.integer({ min: 0x80, max: 0x7ff }).map((c) => String.fromCodePoint(c)),
      ),
      { minLength: 1, maxLength: 4 },
    ),
  )
  .map(([ascii, extra]) => ascii + extra.join(''));

/** The empty name. Valid input to buildZip, which must not throw on it. */
export const emptyNameArb: fc.Arbitrary<string> = fc.constant('');

/** ASCII, non-ASCII, or empty. */
export const entryNameArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: asciiNameArb },
  { weight: 3, arbitrary: nonAsciiNameArb },
  { weight: 1, arbitrary: emptyNameArb },
);

/** Names containing `/` (directory-like, including a trailing slash). */
export const slashNameArb: fc.Arbitrary<string> = fc
  .tuple(asciiNameArb, asciiNameArb, fc.boolean())
  .map(([dir, file, trailing]) => (trailing ? `${dir}/` : `${dir}/${file}`));

/** Names containing `\`. */
export const backslashNameArb: fc.Arbitrary<string> = fc
  .tuple(asciiNameArb, asciiNameArb)
  .map(([dir, file]) => `${dir}\\${file}`);

/** Any of the above plus separator-bearing names. For totality, not round trip. */
export const hostileNameArb: fc.Arbitrary<string> = fc.oneof(
  entryNameArb,
  slashNameArb,
  backslashNameArb,
);

/** Empty content. */
export const emptyBytesArb: fc.Arbitrary<Uint8Array> = fc.constant(new Uint8Array(0));

/** Short content, 1 to 16 bytes. */
export const smallBytesArb: fc.Arbitrary<Uint8Array> = fc.uint8Array({
  minLength: 1,
  maxLength: 16,
});

/** Content of varying length up to 2 KiB. */
export const varyingBytesArb: fc.Arbitrary<Uint8Array> = fc.uint8Array({
  minLength: 0,
  maxLength: 2048,
});

/** Empty, small, or varying. */
export const entryBytesArb: fc.Arbitrary<Uint8Array> = fc.oneof(
  { weight: 1, arbitrary: emptyBytesArb },
  { weight: 3, arbitrary: smallBytesArb },
  { weight: 3, arbitrary: varyingBytesArb },
);

/** One real entry with a non-separator name. */
export const zipEntryArb: fc.Arbitrary<ZipEntryInputLike> = fc.record({
  name: entryNameArb,
  bytes: entryBytesArb,
});

/** Real entry lists for the round-trip and determinism properties. */
export const zipEntriesArb: fc.Arbitrary<ZipEntryInputLike[]> = fc.array(zipEntryArb, {
  minLength: 0,
  maxLength: 12,
});

/** Names buildZip accepts: non-empty, not '.' or '..', no '/', '\\' or NUL. */
function isSafeZipName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[/\\\u0000]/.test(name);
}

/**
 * Entry lists buildZip accepts: unsafe names dropped, the first of each duplicate kept.
 * A map, so shrinking stays intact.
 */
export const safeZipEntriesArb: fc.Arbitrary<ZipEntryInputLike[]> = zipEntriesArb.map((entries) => {
  const seen = new Set<string>();
  const out: ZipEntryInputLike[] = [];
  for (const e of entries) {
    if (!isSafeZipName(e.name) || seen.has(e.name)) continue;
    seen.add(e.name);
    out.push(e);
  }
  return out;
});

/** Entry lists in which at least one name repeats. */
export const duplicateNameEntriesArb: fc.Arbitrary<ZipEntryInputLike[]> = fc
  .tuple(zipEntriesArb, zipEntryArb, fc.array(entryBytesArb, { minLength: 1, maxLength: 3 }))
  .map(([others, first, repeats]) => [
    first,
    ...others,
    ...repeats.map((bytes) => ({ name: first.name, bytes })),
  ]);

/** Entry lists whose names may contain `/` or `\`. */
export const hostileNameEntriesArb: fc.Arbitrary<ZipEntryInputLike[]> = fc.array(
  fc.record({ name: hostileNameArb, bytes: entryBytesArb }),
  { minLength: 1, maxLength: 12 },
);

/** Declared sizes below, at, and beyond ZIP_MAX_BYTES, plus zero. */
export const declaredSizeArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 1 << 20 }) },
  { weight: 2, arbitrary: fc.integer({ min: ZIP_MAX_BYTES - 16, max: ZIP_MAX_BYTES }) },
  { weight: 3, arbitrary: fc.integer({ min: ZIP_MAX_BYTES + 1, max: 2 ** 40 }) },
);

/** One size descriptor. No bytes are allocated. */
export const sizeDescriptorArb: fc.Arbitrary<ZipSizeDescriptor> = fc.record({
  name: entryNameArb,
  declaredSize: declaredSizeArb,
});

/** Descriptor lists of small length; sizes may exceed the per-entry or total limit. */
export const sizeDescriptorsArb: fc.Arbitrary<ZipSizeDescriptor[]> = fc.array(sizeDescriptorArb, {
  minLength: 1,
  maxLength: 8,
});

/**
 * Entry counts around ZIP_MAX_ENTRIES: well below, at, just above, and far above.
 * Use with `descriptorsOfCount` to build a descriptor list without content.
 */
export const entryCountArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 8 }) },
  { weight: 2, arbitrary: fc.integer({ min: ZIP_MAX_ENTRIES - 3, max: ZIP_MAX_ENTRIES }) },
  { weight: 3, arbitrary: fc.integer({ min: ZIP_MAX_ENTRIES + 1, max: ZIP_MAX_ENTRIES + 1000 }) },
);

/** `count` zero-size descriptors with distinct names. Cheap: no content is allocated. */
export function descriptorsOfCount(count: number): ZipSizeDescriptor[] {
  const out: ZipSizeDescriptor[] = [];
  for (let i = 0; i < count; i += 1) out.push({ name: `e${i}`, declaredSize: 0 });
  return out;
}

/** Descriptors whose declared sizes are each within the limit but sum beyond it. */
export const sumOverLimitDescriptorsArb: fc.Arbitrary<ZipSizeDescriptor[]> = fc
  .tuple(fc.integer({ min: 2, max: 6 }), fc.integer({ min: 1, max: 1024 }))
  .map(([n, extra]) => {
    const each = Math.floor((ZIP_MAX_BYTES + extra) / n) + 1;
    return Array.from({ length: n }, (_, i) => ({
      name: `big${i}`,
      declaredSize: Math.min(each, ZIP_MAX_BYTES),
    }));
  })
  .filter((ds) => ds.reduce((s, d) => s + d.declaredSize, 0) > ZIP_MAX_BYTES);
