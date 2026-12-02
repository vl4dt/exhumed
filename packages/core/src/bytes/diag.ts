import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import type { Source } from './source.js';

const MAX_FOUND_CHARS = 64;

function hex2(n: number): string {
  return (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
}

/** Escapes control and non-ASCII bytes as \xNN. */
function escapeBytes(bytes: Uint8Array, limit: number): string {
  let out = '';
  const n = Math.min(bytes.length, limit);
  for (let i = 0; i < n; i++) {
    const b = bytes[i] ?? 0;
    out += b >= 0x20 && b < 0x7f && b !== 0x5c ? String.fromCharCode(b) : '\\x' + hex2(b);
  }
  return out;
}

function escapeText(text: string, limit: number): string {
  let out = '';
  const n = Math.min(text.length, limit);
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x5c) {
      out += '\\x' + hex2(c);
    } else {
      out += text.charAt(i);
    }
  }
  return out;
}

function describeFound(found: string | Uint8Array): string {
  if (typeof found === 'string') {
    const shown = escapeText(found, MAX_FOUND_CHARS);
    return found.length > MAX_FOUND_CHARS ? `${shown}... (${found.length} characters)` : shown;
  }
  const shown = escapeBytes(found, MAX_FOUND_CHARS);
  return found.length > MAX_FOUND_CHARS ? `${shown}... (length ${found.length})` : shown;
}

/**
 * Builds a Diagnostic. `src` is the buffer the offset refers to. The offset is clamped to
 * [0, src.length]; a non-finite offset becomes 0. `found` is escaped and truncated to 64
 * characters, with the original length appended when truncated.
 */
export function makeDiag(
  src: Source,
  code: DiagnosticCode,
  offset: number,
  expected: string,
  found: string | Uint8Array,
): Diagnostic {
  let clamped = 0;
  if (Number.isFinite(offset)) {
    clamped = Math.min(Math.max(Math.trunc(offset), 0), src.length);
  } else if (offset === Infinity) {
    clamped = src.length;
  }
  const foundText = describeFound(found);
  return {
    code,
    message: `${code}: expected ${expected}, found ${foundText}, at offset ${clamped}.`,
    offset: clamped,
    expected,
    found: foundText,
  };
}
