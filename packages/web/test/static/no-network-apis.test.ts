// Static scan for network APIs (requirements 1.4, 1.5). The web bundle contains
// packages/web/src and packages/core/src, so both trees are scanned.
//
// Comments and the text of string literals are ignored for identifier matching
// (a message that says "fetch" is not a call). String literal text is still read for
// two cases: a bracket access such as window['fetch'], and import() of a remote URL.
// The tokenizer does not model regex literals; a regex containing an unbalanced quote
// would misalign it. The self-check and the file-count assertion bound that risk.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

const FORBIDDEN = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon'] as const;

interface Finding {
  rule: string;
  text: string;
}

interface Lexed {
  /** Source with comments removed and string literal text replaced by spaces. */
  code: string;
  /** Source with comments removed and string literals intact. */
  withStrings: string;
  /** Text of each string or template literal segment. */
  strings: string[];
}

function lex(src: string): Lexed {
  let code = '';
  let withStrings = '';
  const strings: string[] = [];
  // Each entry is the brace depth at which a template literal resumes after `${ ... }`.
  const templateStack: number[] = [];
  let depth = 0;
  let i = 0;

  const readString = (quote: string, isTemplate: boolean): void => {
    let text = '';
    code += quote;
    withStrings += quote;
    i += 1;
    while (i < src.length) {
      const ch = src.charAt(i);
      if (ch === '\\') {
        text += src.slice(i, i + 2);
        code += '  ';
        withStrings += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === quote) {
        code += quote;
        withStrings += quote;
        i += 1;
        strings.push(text);
        return;
      }
      if (isTemplate && ch === '$' && src.charAt(i + 1) === '{') {
        code += '${';
        withStrings += '${';
        i += 2;
        strings.push(text);
        templateStack.push(depth);
        depth += 1;
        return;
      }
      if (!isTemplate && ch === '\n') {
        // Unterminated string: stop so one bad line cannot swallow the file.
        strings.push(text);
        return;
      }
      text += ch;
      code += ch === '\n' ? '\n' : ' ';
      withStrings += ch;
      i += 1;
    }
    strings.push(text);
  };

  while (i < src.length) {
    const ch = src.charAt(i);
    const next = src.charAt(i + 1);
    if (ch === '/' && next === '/') {
      while (i < src.length && src.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      const blanked = src.slice(i, stop).replace(/[^\n]/g, ' ');
      code += blanked;
      withStrings += blanked;
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      readString(ch, false);
      continue;
    }
    if (ch === '`') {
      readString('`', true);
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (templateStack.length > 0 && templateStack[templateStack.length - 1] === depth) {
        templateStack.pop();
        code += '}';
        withStrings += '}';
        i += 1;
        // i now points at the first character after the closing brace.
        // Resume the template literal body after the closing brace.
        readTemplateRemainder();
        continue;
      }
    }
    code += ch;
    withStrings += ch;
    i += 1;
  }

  function readTemplateRemainder(): void {
    let text = '';
    while (i < src.length) {
      const ch = src.charAt(i);
      if (ch === '\\') {
        text += src.slice(i, i + 2);
        code += '  ';
        withStrings += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '`') {
        code += '`';
        withStrings += '`';
        i += 1;
        strings.push(text);
        return;
      }
      if (ch === '$' && src.charAt(i + 1) === '{') {
        code += '${';
        withStrings += '${';
        i += 2;
        strings.push(text);
        templateStack.push(depth);
        depth += 1;
        return;
      }
      text += ch;
      code += ch === '\n' ? '\n' : ' ';
      withStrings += ch;
      i += 1;
    }
    strings.push(text);
  }

  return { code, withStrings, strings };
}

export function scanSource(src: string): Finding[] {
  const { code, withStrings, strings } = lex(src);
  const findings: Finding[] = [];

  for (const name of FORBIDDEN) {
    const re = new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g');
    for (const m of code.matchAll(re)) findings.push({ rule: 'identifier', text: m[0] });
  }
  for (const m of code.matchAll(/(?<![\w$])importScripts(?![\w$])/g)) {
    findings.push({ rule: 'identifier', text: m[0] });
  }
  for (const m of code.matchAll(/(?<![\w$])new\s+Image\s*\(/g)) {
    findings.push({ rule: 'image-beacon', text: m[0] });
  }
  for (const s of strings) {
    if ((FORBIDDEN as readonly string[]).includes(s.trim())) {
      findings.push({ rule: 'bracket-access', text: s });
    }
  }
  for (const m of withStrings.matchAll(
    /(?<![\w$.])import\s*\(\s*(["'`])\s*((?:https?:)?\/\/[^"'`]*)/gi,
  )) {
    findings.push({ rule: 'remote-import', text: m[2] ?? '' });
  }
  return findings;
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

const trees = [
  { name: 'web', dir: join(repoRoot, 'packages/web/src') },
  { name: 'core', dir: join(repoRoot, 'packages/core/src') },
];

describe('no-network-apis scanner self-check', () => {
  it.each([
    ['fetch call', 'const r = await fetch(url);', 'fetch'],
    ['window.fetch', 'window.fetch(url);', 'fetch'],
    ['XMLHttpRequest', 'const x = new XMLHttpRequest();', 'XMLHttpRequest'],
    ['WebSocket', 'const s = new WebSocket(u);', 'WebSocket'],
    ['EventSource', 'const e = new EventSource(u);', 'EventSource'],
    ['sendBeacon', 'navigator.sendBeacon(u, d);', 'sendBeacon'],
    ['importScripts', 'importScripts(u);', 'importScripts'],
    ['fetch in template expression', 'const a = `x ${fetch(u)} y`;', 'fetch'],
    ['bracket access', "globalThis['fetch'](u);", 'fetch'],
    ['Image beacon', "new Image().src = 'x';", 'new Image('],
    ['remote import', "await import('https://cdn.example/x.js');", 'https://cdn.example/x.js'],
    ['protocol-relative import', 'await import("//cdn.example/x.js");', '//cdn.example/x.js'],
  ])('flags %s', (_label, src, text) => {
    expect(scanSource(src).map((f) => f.text)).toContain(text);
  });

  it.each(FORBIDDEN)('flags %s with surrounding punctuation only', (name) => {
    expect(scanSource(`;${name}(`).length).toBeGreaterThan(0);
  });

  it.each([
    ['prefetchRows', 'prefetchRows();'],
    ['fetchedRows', 'const fetchedRows = 1;'],
    ['$fetch', '$fetch();'],
    ['line comment', '// call fetch here\nconst a = 1;'],
    ['block comment', '/* XMLHttpRequest\n WebSocket */ const a = 1;'],
    ['string text', "const m = 'could not fetch the file';"],
    ['template text', 'const m = `sendBeacon is unused`;'],
    ['local import', "await import('./local.js');"],
    ['comment after string', "const a = 'x'; // EventSource"],
  ])('does not flag %s', (_label, src) => {
    expect(scanSource(src)).toEqual([]);
  });

  it('resumes code scanning after a template expression', () => {
    expect(scanSource('const a = `${1} text`; fetch(u);').map((f) => f.text)).toContain('fetch');
  });
});

describe.each(trees)('no network APIs in $name source', ({ dir }) => {
  const files = walk(dir);

  it('matches at least one source file', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('contains no forbidden identifier or remote import', () => {
    const offenders = files.flatMap((file) =>
      scanSource(readFileSync(file, 'utf8')).map(
        (f) => `${relative(repoRoot, file)}: ${f.rule} ${f.text}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
