// Static check that src/zip/writer.ts imports nothing beyond relative paths
// (requirement 9.6). Source text is parsed; no module is loaded or executed.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
const writerPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/zip/writer.ts');
// Replaces comments with spaces, keeping string contents and offsets.
function blankComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === '/' && next === '/') {
      while (i < source.length && source.charAt(i) !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < source.length && source.charAt(j) !== c) {
        j += source.charAt(j) === '\\' ? 2 : 1;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
// Specifiers of static imports, `export ... from`, side-effect imports and dynamic import().
function findSpecifiers(source: string): string[] {
  const code = blankComments(source);
  const found: string[] = [];
  for (const m of code.matchAll(
    /\b(?:import|export)\s+(?:type\s+)?[^'"`;()]*?\s*\bfrom\s*(['"])([^'"\n]*)\1/g,
  )) {
    found.push(m[2] ?? '');
  }
  for (const m of code.matchAll(/\bimport\s*(['"])([^'"\n]*)\1/g)) {
    found.push(m[2] ?? '');
  }
  for (const m of code.matchAll(/\bimport\s*\(\s*(['"`])([^'"`\n]*)\1/g)) {
    found.push(m[2] ?? '');
  }
  // import(expr) with a non-literal argument cannot be resolved statically.
  for (const m of code.matchAll(/\bimport\s*\(\s*(?!['"`])/g)) {
    found.push(`<dynamic:${String(m.index)}>`);
  }
  return found;
}
function isRelative(specifier: string): boolean {
  return /^\.{1,2}\//.test(specifier);
}
function nonRelative(source: string): string[] {
  return findSpecifiers(source).filter((s) => !isRelative(s));
}
function globalReferences(source: string): string[] {
  const code = blankComments(source);
  return [...code.matchAll(/(?<![.\w$])(Buffer|require)\b/g)].map((m) => m[1] ?? '');
}
describe('fixture self-check', () => {
  it('flags a static import of fflate', () => {
    expect(nonRelative("import { zipSync } from 'fflate';")).toEqual(['fflate']);
  });
  it('flags export-from, dynamic import and side-effect import of packages', () => {
    const snippet = [
      "export * from 'fflate';",
      "const m = await import('node:zlib');",
      "import 'pako';",
    ].join('\n');
    expect(nonRelative(snippet)).toEqual(['fflate', 'pako', 'node:zlib']);
  });
  it('flags a dynamic import with a computed specifier', () => {
    expect(nonRelative('const m = import(name);')).toHaveLength(1);
  });
  it('ignores specifiers inside comments and accepts relative paths', () => {
    const snippet = [
      "// import x from 'fflate';",
      "/* import('fflate') */",
      "import { a } from './a.js';",
      "export { b } from '../b.js';",
    ].join('\n');
    expect(nonRelative(snippet)).toEqual([]);
  });
  it('detects Buffer and require, not member names or comments', () => {
    expect(globalReferences('const b = Buffer.from(x); require("y");')).toEqual([
      'Buffer',
      'require',
    ]);
    expect(globalReferences('// Buffer\nconst o = { require: 1 }; o.require;')).toEqual([
      'require',
    ]);
  });
});
describe('src/zip/writer.ts', () => {
  it('exists', () => {
    expect(existsSync(writerPath)).toBe(true);
  });
  it('imports nothing beyond relative paths', () => {
    expect(existsSync(writerPath)).toBe(true);
    expect(nonRelative(readFileSync(writerPath, 'utf8'))).toEqual([]);
  });
  it('does not reference the global Buffer or require', () => {
    expect(existsSync(writerPath)).toBe(true);
    expect(globalReferences(readFileSync(writerPath, 'utf8'))).toEqual([]);
  });
});
