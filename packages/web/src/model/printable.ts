// Makes text from a file safe to read as a single visible string (requirement 10.8).
//
// The rule is core's escapeControlAndSurrogates, so web and text reports escape identically:
// C0 controls including tab and newline, DEL and C1 controls become `\u{XX}`, and unpaired
// surrogates become `\u{XXXX}`. Valid surrogate pairs are copied unchanged. The web adds one
// step: bidirectional controls U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069
// are written in the same `\u{XXXX}` notation. Core's own output does not change.
import { escapeControlAndSurrogates } from '@exhumed/core';

const BIDI_CONTROLS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function printable(s: string): string {
  return escapeControlAndSurrogates(s).replace(
    BIDI_CONTROLS,
    (c) => `\\u{${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}}`,
  );
}
