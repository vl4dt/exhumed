// Vendored font licensing and integrity (Requirement 15.4): each font family
// directory carries its OFL.txt, every woff2 is a real woff2, and tokens.css
// references exactly the vendored files.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FONTS_DIR = fileURLToPath(new URL('../../src/assets/fonts', import.meta.url));
const TOKENS_CSS = fileURLToPath(new URL('../../src/theme/tokens.css', import.meta.url));
const FONT_EXTENSIONS = ['.woff2', '.woff', '.ttf', '.otf', '.eot'];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const allFiles = walk(FONTS_DIR);
const fontFiles = allFiles.filter((f) => FONT_EXTENSIONS.some((e) => f.toLowerCase().endsWith(e)));
const woff2Files = fontFiles.filter((f) => f.endsWith('.woff2'));
const familyDirs = [...new Set(fontFiles.map((f) => dirname(f)))];

function rel(path: string): string {
  return relative(FONTS_DIR, path);
}

describe('vendored fonts', () => {
  it('finds at least one font family directory', () => {
    expect(familyDirs.length).toBeGreaterThan(0);
    expect(woff2Files.length).toBeGreaterThan(0);
  });

  it('has the fonts README.md', () => {
    expect(existsSync(join(FONTS_DIR, 'README.md'))).toBe(true);
  });

  it('has OFL.txt beside the files of every font family directory', () => {
    const missing = familyDirs.filter((d) => !existsSync(join(d, 'OFL.txt'))).map(rel);
    expect(missing).toEqual([]);
  });

  it('has an OFL.txt naming the licence and a copyright line in every family', () => {
    for (const dir of familyDirs) {
      const text = readFileSync(join(dir, 'OFL.txt'), 'utf8');
      expect(text, `${rel(dir)}/OFL.txt licence name`).toContain(
        'SIL OPEN FONT LICENSE Version 1.1',
      );
      expect(text, `${rel(dir)}/OFL.txt copyright`).toMatch(/^Copyright\b.*$/m);
    }
  });

  it('has the wOF2 magic bytes at the start of every woff2 file', () => {
    const bad: string[] = [];
    for (const file of woff2Files) {
      const head = readFileSync(file).subarray(0, 4);
      if (String.fromCharCode(...head) !== 'wOF2') bad.push(rel(file));
    }
    expect(bad).toEqual([]);
  });
});

describe('tokens.css @font-face references', () => {
  const css = readFileSync(TOKENS_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
  const urls = blocks.flatMap((b) =>
    [...b.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)].map((m) => m[2] ?? ''),
  );
  const referenced = urls.map((u) => resolve(dirname(TOKENS_CSS), u));

  it('declares at least one @font-face with a url()', () => {
    expect(blocks.length).toBeGreaterThan(0);
    expect(urls.length).toBeGreaterThan(0);
  });

  it('resolves every url() to an existing file', () => {
    const missing = urls.filter((u) => !existsSync(resolve(dirname(TOKENS_CSS), u)));
    expect(missing).toEqual([]);
  });

  it('references every vendored woff2 file (no unused font files)', () => {
    const set = new Set(referenced);
    const unused = woff2Files.filter((f) => !set.has(f)).map(rel);
    expect(unused).toEqual([]);
  });
});
