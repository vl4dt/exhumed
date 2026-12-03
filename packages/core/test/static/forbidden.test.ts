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

// Exemption: the SHA-256 oracle may import the node crypto module (design.md, requirement 8.7).
// It exempts the `node:` check only, for files under test/oracle/. Every other check still applies.
const ORACLE_DIR = 'test/oracle/';

function violations(files: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (file === OWN_FILE) continue;
    const code = stripComments(text);
    const inOracle = file.startsWith(ORACLE_DIR);
    for (const { name, pattern } of FORBIDDEN) {
      if (inOracle && name === 'node:') continue;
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

  it('the oracle exemption covers the node: check only', () => {
    const imp = "import { createHash } from 'node:crypto';\n";
    expect(violations({ 'test/oracle/a.ts': imp })).toEqual([]);
    expect(violations({ 'test/hash/a.ts': imp })).toEqual(['test/hash/a.ts: node:']);
    expect(violations({ 'test/oracle/a.ts': `${imp}const b = Buffer.from([1]);` })).toEqual([
      'test/oracle/a.ts: Buffer',
    ]);
  });
});
