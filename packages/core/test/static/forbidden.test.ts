import { describe, expect, it, inject } from 'vitest';

const OWN_FILE = 'test/static/forbidden.test.ts';

const FORBIDDEN: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'Buffer', pattern: /\bBuffer\b/ },
  { name: 'TextDecoder', pattern: /\bTextDecoder\b/ },
  { name: 'node:', pattern: /\bnode:/ },
  { name: 'throw ', pattern: /\bthrow\s/ },
];

// Comments may name the forbidden APIs to explain the ban. Only code is scanned.
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function violations(files: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (file === OWN_FILE) continue;
    const code = stripComments(text);
    for (const { name, pattern } of FORBIDDEN) {
      if (pattern.test(code)) found.push(`${file}: ${name}`);
    }
  }
  return found;
}

describe('forbidden APIs in core', () => {
  it('src/ contains none of Buffer, TextDecoder, node:, throw', () => {
    expect(violations(inject('srcFiles'))).toEqual([]);
  });

  it('test/ contains none of Buffer, TextDecoder, node:, throw', () => {
    expect(violations(inject('testFiles'))).toEqual([]);
  });

  it('the scan flags a file that uses a forbidden API', () => {
    expect(violations({ 'src/x.ts': 'const b = Buffer.from([1]);' })).toEqual(['src/x.ts: Buffer']);
    expect(violations({ 'src/x.ts': '// Buffer is banned\nconst a = 1;' })).toEqual([]);
  });
});
