// A read-only view over the caller's bytes. Offsets are relative to the start of the view,
// so a subarray inside a larger buffer parses the same as a standalone copy (R11.5).
export interface Source {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly length: number;
}

export function makeSource(bytes: Uint8Array): Source {
  return {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    length: bytes.byteLength,
  };
}
