const CHUNK = 4096;

function isPadding(b: number): boolean {
  return b === 0x20 || b === 0x00;
}

/** Returns a view without leading and trailing 0x20 and 0x00 bytes. */
export function trimPadding(bytes: Uint8Array): Uint8Array {
  let start = 0;
  let end = bytes.length;
  while (start < end && isPadding(bytes[start] ?? 0)) start++;
  while (end > start && isPadding(bytes[end - 1] ?? 0)) end--;
  return bytes.subarray(start, end);
}

/** Decodes bytes as ASCII. Bytes above 0x7F become U+FFFD. */
export function asciiToString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const codes: number[] = [];
    const end = Math.min(i + CHUNK, bytes.length);
    for (let j = i; j < end; j++) {
      const b = bytes[j] ?? 0;
      codes.push(b < 0x80 ? b : 0xfffd);
    }
    out += String.fromCharCode(...codes);
  }
  return out;
}

/** True when every byte equals `value`. An empty array is true. */
export function isAllOf(bytes: Uint8Array, value: number): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== value) return false;
  }
  return true;
}

/** Lower-cases A-Z only. No locale APIs, so output is identical on every runtime. */
export function asciiLower(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out += c >= 0x41 && c <= 0x5a ? String.fromCharCode(c + 0x20) : text.charAt(i);
  }
  return out;
}
