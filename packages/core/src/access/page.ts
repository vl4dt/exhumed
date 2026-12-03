import type { Source } from '../bytes/source.js';

// One page of an Access file, as a view into the caller's bytes. `bytes.length` is the number of
// bytes actually present, which is less than the nominal page size for a truncated final page.
// Readers must bound-check against `bytes.length`, not against the nominal page size.
export interface Page {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly pageNumber: number;
  readonly offsetInFile: number;
}

// Returns null when the page does not exist in the buffer at all (including an invalid page
// number). A page that starts inside the buffer but is cut short is returned with fewer bytes.
export function pageAt(src: Source, pageSize: 2048 | 4096, pageNumber: number): Page | null {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 0) return null;
  const offsetInFile = pageNumber * pageSize;
  if (!Number.isSafeInteger(offsetInFile) || offsetInFile >= src.length) return null;
  const end = Math.min(offsetInFile + pageSize, src.length);
  const bytes = src.bytes.subarray(offsetInFile, end);
  return {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    pageNumber,
    offsetInFile,
  };
}

// Page type byte (byte 0). Returns -1 for an empty page, which matches no known page type.
export function pageType(page: Page): number {
  if (page.bytes.length < 1) return -1;
  return page.bytes[0] ?? -1;
}
