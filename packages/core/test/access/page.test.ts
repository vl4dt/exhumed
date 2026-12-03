import { describe, expect, it } from 'vitest';
import { makeSource } from '../../src/bytes/source.js';
import { pageAt, pageType } from '../../src/access/page.js';

// Builds a buffer of `pages` full pages plus `extra` trailing bytes. Every byte of page n is
// filled with (n + 1) so a page's contents identify it.
function build(pageSize: 2048 | 4096, pages: number, extra: number): Uint8Array {
  const out = new Uint8Array(pages * pageSize + extra);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.floor(i / pageSize) + 1;
  }
  return out;
}

describe('pageAt', () => {
  it.each([2048, 4096] as const)('returns a full page of %i bytes', (pageSize) => {
    const src = makeSource(build(pageSize, 3, 0));
    const page = pageAt(src, pageSize, 1);
    expect(page).not.toBeNull();
    expect(page?.pageNumber).toBe(1);
    expect(page?.offsetInFile).toBe(pageSize);
    expect(page?.bytes.length).toBe(pageSize);
    expect(page?.view.byteLength).toBe(pageSize);
    expect(page?.bytes[0]).toBe(2);
    expect(page?.bytes[pageSize - 1]).toBe(2);
  });

  it('returns the first page at offset 0', () => {
    const src = makeSource(build(4096, 2, 0));
    const page = pageAt(src, 4096, 0);
    expect(page?.offsetInFile).toBe(0);
    expect(page?.bytes.length).toBe(4096);
  });

  it('returns a short final page without padding', () => {
    const src = makeSource(build(4096, 2, 100));
    const page = pageAt(src, 4096, 2);
    expect(page).not.toBeNull();
    expect(page?.offsetInFile).toBe(8192);
    expect(page?.bytes.length).toBe(100);
    expect(page?.view.byteLength).toBe(100);
    expect(page?.bytes[99]).toBe(3);
  });

  it('returns a one-byte final page', () => {
    const src = makeSource(build(2048, 1, 1));
    const page = pageAt(src, 2048, 1);
    expect(page?.bytes.length).toBe(1);
  });

  it('returns null for the page number equal to the page count of an exact-fit buffer', () => {
    const src = makeSource(build(4096, 2, 0));
    expect(pageAt(src, 4096, 2)).toBeNull();
  });

  it('returns null for a page number far past the end', () => {
    const src = makeSource(build(4096, 2, 0));
    expect(pageAt(src, 4096, 1000)).toBeNull();
  });

  it('returns null for any page of an empty buffer', () => {
    const src = makeSource(new Uint8Array(0));
    expect(pageAt(src, 2048, 0)).toBeNull();
  });

  it.each([-1, -4096, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'returns null for the invalid page number %s',
    (pageNumber) => {
      const src = makeSource(build(4096, 2, 0));
      expect(pageAt(src, 4096, pageNumber)).toBeNull();
    },
  );

  it('returns null for an unsafe integer page number', () => {
    const src = makeSource(build(4096, 2, 0));
    expect(pageAt(src, 4096, Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(pageAt(src, 4096, 2 ** 60)).toBeNull();
  });

  it('returns null when the page offset overflows the safe integer range', () => {
    const src = makeSource(build(4096, 2, 0));
    // Safe as a page number, but times 4096 exceeds Number.MAX_SAFE_INTEGER.
    expect(pageAt(src, 4096, Number.MAX_SAFE_INTEGER)).toBeNull();
  });

  it('returns a view into the caller bytes, not a copy', () => {
    const bytes = build(2048, 2, 0);
    const page = pageAt(makeSource(bytes), 2048, 1);
    expect(page?.bytes.buffer).toBe(bytes.buffer);
    expect(page?.bytes.byteOffset).toBe(bytes.byteOffset + 2048);
  });

  it('offsets are relative to the start of a subarray source', () => {
    const outer = build(2048, 4, 0);
    const inner = outer.subarray(2048, 2048 * 3);
    const page = pageAt(makeSource(inner), 2048, 1);
    expect(page?.offsetInFile).toBe(2048);
    expect(page?.bytes[0]).toBe(3);
    expect(pageAt(makeSource(inner), 2048, 2)).toBeNull();
  });

  it('does not mutate the input', () => {
    const bytes = build(4096, 2, 10);
    const copy = bytes.slice();
    pageAt(makeSource(bytes), 4096, 2);
    expect(bytes).toEqual(copy);
  });
});

describe('pageType', () => {
  // Page-type byte table from design.md "Page abstraction".
  it.each([
    [0x00, 'Database_Definition_Page'],
    [0x01, 'Data_Page'],
    [0x02, 'Table_Definition_Page'],
    [0x03, 'intermediate index page'],
    [0x04, 'leaf index page'],
    [0x05, 'page usage bitmap'],
  ])('returns 0x%s for %s', (typeByte) => {
    const bytes = new Uint8Array(2048);
    bytes[0] = typeByte;
    const page = pageAt(makeSource(bytes), 2048, 0);
    expect(page).not.toBeNull();
    if (page === null) return;
    expect(pageType(page)).toBe(typeByte);
  });

  it('returns the raw byte for an unrecognized type', () => {
    const bytes = new Uint8Array(2048);
    bytes[0] = 0xff;
    const page = pageAt(makeSource(bytes), 2048, 0);
    if (page === null) return;
    expect(pageType(page)).toBe(0xff);
  });

  it('reads the type byte of the requested page, not page 0', () => {
    const bytes = new Uint8Array(4096);
    bytes[0] = 0x00;
    bytes[2048] = 0x02;
    const page = pageAt(makeSource(bytes), 2048, 1);
    if (page === null) return;
    expect(pageType(page)).toBe(0x02);
  });

  it('reads the type byte of a one-byte short final page', () => {
    const bytes = new Uint8Array(2049);
    bytes[2048] = 0x01;
    const page = pageAt(makeSource(bytes), 2048, 1);
    expect(page?.bytes.length).toBe(1);
    if (page === null) return;
    expect(pageType(page)).toBe(0x01);
  });

  it('returns -1 for an empty page', () => {
    const empty = new Uint8Array(0);
    const page = {
      bytes: empty,
      view: new DataView(empty.buffer),
      pageNumber: 0,
      offsetInFile: 0,
    };
    expect(pageType(page)).toBe(-1);
  });
});
