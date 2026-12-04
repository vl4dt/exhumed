import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { responseBytes, previewRowCandidates } from '../src/response-size.js';

// Validates: Requirements 2.4, 2.7

function resultWith(text: string): CallToolResult {
  const output = { value: text };
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

function utf8Length(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

describe('responseBytes', () => {
  const samples: [string, string][] = [
    ['empty text', ''],
    ['NUL characters', '\u0000'.repeat(40)],
    ['double quotes', '"quoted" "text"'],
    ['backslashes', 'C:\\clients\\ledger\\'],
    ['lone high surrogate', 'a\ud800b'],
    ['lone low surrogate', 'a\udc00b'],
    ['non-ASCII text', 'Kunden \u00dcbersicht \u65e5\u672c\u8a9e'],
    ['astral characters', '\u{1F4C1}\u{10FFFF}'],
    ['mixed escapes', '\u0000"\\\ud800\u00e9\u65e5'],
  ];

  it.each(samples)('equals the UTF-8 length of JSON.stringify for %s', (_name, text) => {
    const result = resultWith(text);
    expect(responseBytes(result)).toBe(utf8Length(result));
  });

  it('counts the text block escapes a second time', () => {
    const result = resultWith('"'.repeat(10));
    const structured = utf8Length(result.structuredContent);
    const textBlock = utf8Length(result.content);
    expect(textBlock).toBeGreaterThan(structured);
    expect(responseBytes(result)).toBe(utf8Length(result));
  });

  it('counts bytes, not UTF-16 code units', () => {
    const result = resultWith('\u65e5\u672c\u8a9e');
    expect(responseBytes(result)).toBeGreaterThan(JSON.stringify(result).length);
  });
});

describe('previewRowCandidates', () => {
  it.each([
    [0, [0]],
    [1, [1, 0]],
    [46, [46, 23, 11, 5, 2, 1, 0]],
    [50, [50, 25, 12, 6, 3, 1, 0]],
  ])('halves %i down to zero', (first, expected) => {
    expect(previewRowCandidates(first)).toEqual(expected);
  });
});
