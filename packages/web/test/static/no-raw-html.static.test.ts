// Static scan for raw HTML injection APIs (requirement 10.9). Scans packages/web/src.
//
// Comments are blanked first. String literal text is NOT blanked: a string such as
// 'inner' + 'HTML' is out of reach, but a string holding the API name could feed a
// dynamic property access, so any occurrence in a literal is reported.
// The comment blanker tracks quotes so that '//' inside a string does not hide the rest
// of the line. It does not model regex literals; the self-check bounds that risk.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const srcDir = join(repoRoot, 'packages/web/src');

const FORBIDDEN: readonly { name: string; pattern: RegExp }[] = [
  { name: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/g },
  { name: 'innerHTML', pattern: /innerHTML/gi },
  { name: 'outerHTML', pattern: /outerHTML/gi },
  { name: 'insertAdjacentHTML', pattern: /insertAdjacentHTML/gi },
  { name: 'document.write', pattern: /document\s*(?:\.\s*write|\[\s*['"`]write)/g },
  { name: 'DOMParser', pattern: /DOMParser/g },
  { name: 'createContextualFragment', pattern: /createContextualFragment/g },
];

/** Replace comments with spaces (newlines kept). Quoted text is left intact. */
export function blankComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    const next = src.charAt(i + 1);
    if (ch === '/' && next === '/') {
      while (i < src.length && src.charAt(i) !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      out += ch;
      i += 1;
      while (i < src.length) {
        const c = src.charAt(i);
        if (c === '\\') {
          out += src.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (c === ch) break;
        if (c === '\n' && ch !== '`') break;
        out += c;
        i += 1;
      }
      if (i < src.length && src.charAt(i) === ch) {
        out += ch;
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function scanSource(src: string): string[] {
  const code = blankComments(src);
  return FORBIDDEN.filter(({ pattern }) =>
    new RegExp(pattern.source, pattern.flags).test(code),
  ).map(({ name }) => name);
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out.sort();
}

describe('no-raw-html scanner self-check', () => {
  it.each([
    ['dangerouslySetInnerHTML', '<div dangerouslySetInnerHTML={{ __html: x }} />'],
    ['innerHTML', 'el.innerHTML = x;'],
    ['outerHTML', 'el.outerHTML = x;'],
    ['insertAdjacentHTML', "el.insertAdjacentHTML('beforeend', x);"],
    ['document.write', 'document.write(x);'],
    ['DOMParser', 'new DOMParser().parseFromString(x, "text/html");'],
    ['createContextualFragment', 'range.createContextualFragment(x);'],
  ])('flags %s', (name, src) => {
    expect(scanSource(src)).toContain(name);
  });

  it.each([
    ['innerHTML in a string literal', "const k = 'innerHTML'; el[k] = x;", 'innerHTML'],
    ['document.write in a template literal', 'const s = `document.write`;', 'document.write'],
    ['bracket access to write', "document['write'](x);", 'document.write'],
    ['API after a URL string', "const u = 'http://x'; el.innerHTML = u;", 'innerHTML'],
    ['API after a closed block comment', '/* ok */ el.outerHTML = x;', 'outerHTML'],
  ])('flags %s', (_label, src, name) => {
    expect(scanSource(src)).toContain(name);
  });

  it.each([
    ['plain code', 'const a = textContent + document.title;'],
    ['line comment', '// el.innerHTML = x\nconst a = 1;'],
    ['block comment', '/* dangerouslySetInnerHTML\n DOMParser */ const a = 1;'],
    ['JSX text child', 'const a = <p>{value}</p>;'],
    ['comment after string', "const a = 'x'; // document.write"],
  ])('does not flag %s', (_label, src) => {
    expect(scanSource(src)).toEqual([]);
  });
});

describe('no raw HTML APIs in web source', () => {
  const files = walk(srcDir);

  it('matches at least one .tsx file', () => {
    expect(files.filter((f) => f.endsWith('.tsx')).length).toBeGreaterThan(0);
  });

  it('contains no raw HTML injection API', () => {
    const offenders = files.flatMap((file) =>
      scanSource(readFileSync(file, 'utf8')).map((name) => `${relative(repoRoot, file)}: ${name}`),
    );
    expect(offenders).toEqual([]);
  });
});
