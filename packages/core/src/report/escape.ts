/**
 * Escapes characters that must not appear in rendered report text (R14.9).
 *
 * C0 controls (including LF), DEL and C1 controls become `\u{XX}` (two uppercase
 * hex digits). Unpaired surrogates become `\u{XXXX}` (four uppercase hex digits).
 * Valid surrogate pairs and all other characters are copied unchanged.
 * Walks the string by UTF-16 code unit.
 */
export function escapeControlAndSurrogates(text: string): string {
  let out = '';
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) {
      out += '\\u{' + c.toString(16).toUpperCase().padStart(2, '0') + '}';
    } else if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < n ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text.charAt(i) + text.charAt(i + 1);
        i++;
      } else {
        out += '\\u{' + c.toString(16).toUpperCase().padStart(4, '0') + '}';
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += '\\u{' + c.toString(16).toUpperCase().padStart(4, '0') + '}';
    } else {
      out += text.charAt(i);
    }
  }
  return out;
}
