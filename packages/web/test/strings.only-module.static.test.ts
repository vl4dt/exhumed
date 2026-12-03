// Static check that user-visible text lives only in src/strings.ts (requirement 13.1).
//
// Flagged outside strings.ts:
//   - JSX text children with any non-whitespace content. Punctuation-only text such as ":"
//     or "·" is flagged too, because design.md does not allow it.
//   - String or template literals used directly as a JSX expression child.
//   - Non-empty literal values of user-visible attributes: aria-label, aria-description,
//     aria-placeholder, aria-roledescription, aria-valuetext, title, alt, placeholder,
//     label. Empty values (alt="") carry no text and pass.
//   - Literal text in message-building positions of any .ts/.tsx file: `message:` or
//     `message =` properties, `fail(...)`, `new Error(...)`, `alert(...)`.
// Not flagged: className, id, data-*, type, role, htmlFor, key, rel, href, and any value that
// is an identifier or member expression (file-derived and core-derived values, strings.*).
//
// Limits of this tokenizer (it is not a TypeScript parser):
//   - Regular expression literals are not recognized. A quote inside one may confuse the
//     comment stripper. No such literal exists in the JSX files today.
//   - An apostrophe or "//" inside JSX text is read as a string or comment start by the
//     comment stripper. A quote ends at the end of its line, so damage is limited to that line.
//   - JSX is recognized by the token before "<": an identifier, ")" or "]" means a type
//     argument or comparison, except after the keywords return, case, default, yield, await.
//   - Only literals written directly in a position are found. A literal assigned to a
//     variable and rendered later is not traced.
//   - Dynamic attribute names ({...spread}) are skipped.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const STRINGS_FILE = 'strings.ts';

const USER_VISIBLE_ATTRIBUTES: ReadonlySet<string> = new Set([
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'title',
  'alt',
  'placeholder',
  'label',
]);
const JSX_PRECEDING_KEYWORDS: ReadonlySet<string> = new Set([
  'return',
  'case',
  'default',
  'yield',
  'await',
]);

interface Finding {
  kind: 'jsx-text' | 'jsx-literal-child' | 'attribute' | 'message';
  line: number;
  text: string;
}

function isQuote(c: string): boolean {
  return c === "'" || c === '"' || c === '`';
}
function isIdentChar(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c);
}

// Returns the index just past the string or template literal that starts at `start`.
// Quoted strings end at the closing quote or at the end of the line.
function skipString(code: string, start: number): number {
  const quote = code.charAt(start);
  let i = start + 1;
  while (i < code.length) {
    const c = code.charAt(i);
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === quote) return i + 1;
    if (quote !== '`' && c === '\n') return i;
    if (quote === '`' && c === '$' && code.charAt(i + 1) === '{') {
      i = skipBraces(code, i + 1);
      continue;
    }
    i++;
  }
  return code.length;
}

// `start` is the index of "{". Returns the index just past the matching "}".
function skipBraces(code: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < code.length) {
    const c = code.charAt(i);
    if (isQuote(c)) {
      i = skipString(code, i);
      continue;
    }
    if (c === '{') depth++;
    if (c === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return code.length;
}

// Replaces comments with spaces. Offsets and newlines are preserved.
function stripComments(source: string): string {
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
    } else if (isQuote(c)) {
      const stop = skipString(source, i);
      out += source.slice(i, stop);
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// Text of a literal that is the whole of `expr`, or null when `expr` is anything else.
function wholeLiteral(expr: string): string | null {
  const t = expr.trim();
  if (t.length < 2 || !isQuote(t.charAt(0))) return null;
  if (skipString(t, 0) !== t.length) return null;
  return t.slice(1, -1);
}

function scanSource(source: string, isTsx: boolean): Finding[] {
  const code = stripComments(source);
  const findings: Finding[] = [];
  const lineOf = (index: number): number => code.slice(0, index).split('\n').length;
  const add = (kind: Finding['kind'], index: number, text: string): void => {
    findings.push({ kind, line: lineOf(index), text: text.trim().slice(0, 60) });
  };

  const MESSAGE_PATTERNS: readonly RegExp[] = [
    /\bmessage\s*[:=]\s*(?=['"`])/g,
    /\bfail\(\s*(?=['"`])/g,
    /\bnew Error\(\s*(?=['"`])/g,
    /\balert\(\s*(?=['"`])/g,
  ];
  for (const pattern of MESSAGE_PATTERNS) {
    for (const m of code.matchAll(pattern)) {
      const at = m.index + m[0].length;
      const text = wholeLiteralAt(code, at);
      if (text !== null && text.trim() !== '') add('message', at, text);
    }
  }
  if (!isTsx) return findings;

  function wholeLiteralAt(src: string, at: number): string | null {
    return src.slice(at + 1, skipString(src, at) - 1);
  }

  // Scans code-mode text in [from, to) for JSX elements. Returns nothing; findings accumulate.
  function scanCode(from: number, to: number): void {
    let i = from;
    while (i < to) {
      const c = code.charAt(i);
      if (isQuote(c)) {
        i = skipString(code, i);
        continue;
      }
      if (c === '<' && startsJsx(i)) {
        i = parseElement(i);
        continue;
      }
      i++;
    }
  }

  function startsJsx(index: number): boolean {
    const next = code.charAt(index + 1);
    if (!/[A-Za-z>]/.test(next)) return false;
    let j = index - 1;
    while (j >= 0 && /\s/.test(code.charAt(j))) j--;
    if (j < 0) return true;
    const prev = code.charAt(j);
    if (prev === ')' || prev === ']') return false;
    if (isIdentChar(prev)) {
      let k = j;
      while (k >= 0 && isIdentChar(code.charAt(k))) k--;
      return JSX_PRECEDING_KEYWORDS.has(code.slice(k + 1, j + 1));
    }
    return true;
  }

  // `start` is the index of "<". Returns the index just past the element.
  function parseElement(start: number): number {
    let i = start + 1;
    while (i < code.length && /[A-Za-z0-9_.:$>-]/.test(code.charAt(i)) && code.charAt(i) !== '>')
      i++;
    // Attributes.
    for (;;) {
      while (i < code.length && /\s/.test(code.charAt(i))) i++;
      const c = code.charAt(i);
      if (i >= code.length) return i;
      if (c === '/' && code.charAt(i + 1) === '>') return i + 2;
      if (c === '>') {
        i++;
        break;
      }
      if (c === '{') {
        const end = skipBraces(code, i);
        scanCode(i + 1, end - 1);
        i = end;
        continue;
      }
      let nameEnd = i;
      while (nameEnd < code.length && /[A-Za-z0-9_:.$-]/.test(code.charAt(nameEnd))) nameEnd++;
      if (nameEnd === i) {
        i++;
        continue;
      }
      const name = code.slice(i, nameEnd);
      i = nameEnd;
      while (i < code.length && /\s/.test(code.charAt(i))) i++;
      if (code.charAt(i) !== '=') continue;
      i++;
      while (i < code.length && /\s/.test(code.charAt(i))) i++;
      const v = code.charAt(i);
      if (isQuote(v)) {
        const end = skipString(code, i);
        const text = code.slice(i + 1, end - 1);
        if (USER_VISIBLE_ATTRIBUTES.has(name) && text.trim() !== '')
          add('attribute', i, `${name}=${text}`);
        i = end;
      } else if (v === '{') {
        const end = skipBraces(code, i);
        const inner = code.slice(i + 1, end - 1);
        const text = wholeLiteral(inner);
        if (USER_VISIBLE_ATTRIBUTES.has(name) && text !== null && text.trim() !== '') {
          add('attribute', i, `${name}=${text}`);
        }
        scanCode(i + 1, end - 1);
        i = end;
      } else if (v === '<') {
        i = parseElement(i);
      }
    }
    // Children, up to the matching closing tag.
    for (;;) {
      if (i >= code.length) return i;
      const c = code.charAt(i);
      if (c === '<' && code.charAt(i + 1) === '/') {
        const close = code.indexOf('>', i);
        return close === -1 ? code.length : close + 1;
      }
      if (c === '<') {
        i = parseElement(i);
        continue;
      }
      if (c === '{') {
        const end = skipBraces(code, i);
        const inner = code.slice(i + 1, end - 1);
        const text = wholeLiteral(inner);
        if (text !== null && text.trim() !== '') add('jsx-literal-child', i, text);
        scanCode(i + 1, end - 1);
        i = end;
        continue;
      }
      let end = i;
      while (end < code.length && code.charAt(end) !== '<' && code.charAt(end) !== '{') end++;
      const text = code.slice(i, end);
      if (text.trim() !== '') add('jsx-text', i + text.search(/\S/), text);
      i = end;
    }
  }

  scanCode(0, code.length);
  return findings;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out.sort();
}

function kinds(source: string, isTsx = true): string[] {
  return scanSource(source, isTsx).map((f) => f.kind);
}

describe('scanner fixture self-checks: must be flagged', () => {
  it('flags JSX text children', () => {
    expect(kinds('const a = <p>Recovered rows</p>;')).toEqual(['jsx-text']);
  });
  it('flags multi-line JSX text', () => {
    expect(kinds('const a = (\n  <div>\n    <span>x</span>\n    Verified\n  </div>\n);')).toEqual([
      'jsx-text',
      'jsx-text',
    ]);
  });
  it('flags punctuation-only text', () => {
    expect(kinds('const a = <span>:</span>;')).toEqual(['jsx-text']);
    expect(kinds('const a = <span>·</span>;')).toEqual(['jsx-text']);
  });
  it('flags string and template literal expression children', () => {
    expect(kinds("const a = <p>{'Hello'}</p>;")).toEqual(['jsx-literal-child']);
    expect(kinds('const a = <p>{`Hello`}</p>;')).toEqual(['jsx-literal-child']);
  });
  it('flags user-visible attributes with literal values', () => {
    expect(kinds('const a = <button aria-label="Close" />;')).toEqual(['attribute']);
    expect(kinds("const a = <img alt={'Logo'} src={x} />;")).toEqual(['attribute']);
    expect(
      kinds('const a = <i title="t" placeholder="p" aria-description="d" label="l" />;'),
    ).toEqual(['attribute', 'attribute', 'attribute', 'attribute']);
  });
  it('flags literals inside nested expressions and conditionals', () => {
    expect(kinds('const a = <div>{ok && <b>Done</b>}</div>;')).toEqual(['jsx-text']);
    expect(kinds('const a = <ul>{xs.map((x) => <li key={x}>Row</li>)}</ul>;')).toEqual([
      'jsx-text',
    ]);
  });
  it('flags JSX after return and in parentheses', () => {
    expect(kinds('function f() { return <p>Text</p>; }')).toEqual(['jsx-text']);
  });
  it('flags message-building literals in .ts files', () => {
    expect(kinds("const e = { kind: 'error', message: 'Worker failed' };", false)).toEqual([
      'message',
    ]);
    expect(kinds("fail('The worker stopped.');", false)).toEqual(['message']);
    expect(kinds('throw new Error(`bad`);', false)).toEqual(['message']);
  });
  it('flags text hidden behind a comment-like sequence on another line', () => {
    expect(kinds('const a = <p>\n  // not a comment boundary\n</p>;').length).toBe(0);
    expect(kinds('const a = (\n  <p>Real</p> // trailing\n);')).toEqual(['jsx-text']);
  });
});

describe('scanner fixture self-checks: must not be flagged', () => {
  it('ignores structural attributes', () => {
    const src =
      'const a = <label className="c" id="i" data-testid="t" type="button" role="status" htmlFor="x" key="k" rel="noreferrer" href="#main" />;';
    expect(kinds(src)).toEqual([]);
  });
  it('ignores whitespace-only text and empty alt', () => {
    expect(kinds('const a = <div>\n  <img alt="" />\n</div>;')).toEqual([]);
  });
  it('ignores identifier, member, and call expression children', () => {
    expect(kinds('const a = <p>{strings.title}</p>;')).toEqual([]);
    expect(kinds('const a = <p>{row.name}</p>;')).toEqual([]);
    expect(kinds('const a = <p aria-label={strings.close}>{fmt(n)}</p>;')).toEqual([]);
  });
  it('ignores comments, including commented-out JSX', () => {
    expect(kinds('// <p>Text</p>\n/* <p aria-label="x">Text</p> */\nconst a = <p />;')).toEqual([]);
    expect(kinds('const a = <p>{/* Note */}</p>;')).toEqual([]);
  });
  it('ignores generics, comparisons, and arrow bodies that are not JSX', () => {
    expect(
      kinds('const a: Array<string> = []; const b = x < y; const c = f<Map<string, number>>(z);'),
    ).toEqual([]);
    expect(kinds("const m = new Map<string, number>(); const s = 'a < b > c';")).toEqual([]);
  });
  it('ignores non-message string literals in .ts files', () => {
    expect(kinds("const k = { kind: 'error', format: 'DBF' }; post('preview');", false)).toEqual(
      [],
    );
    expect(kinds('const e = { message: strings.failed };', false)).toEqual([]);
  });
  it('ignores empty-string messages', () => {
    expect(kinds("const e = { message: '' };", false)).toEqual([]);
  });
});

describe('src scan (requirement 13.1)', () => {
  const files = sourceFiles(srcRoot).map((f) => ({ path: f, rel: relative(srcRoot, f) }));

  it('covers every .tsx file under src, including App.tsx and index.tsx', () => {
    const scanned = files.map((f) => f.rel);
    expect(scanned).toContain('App.tsx');
    expect(scanned).toContain('index.tsx');
    expect(scanned).toContain(STRINGS_FILE);
  });

  it('finds no user-visible literal outside strings.ts', () => {
    const offenders: string[] = [];
    for (const f of files) {
      if (f.rel === STRINGS_FILE) continue;
      const found = scanSource(readFileSync(f.path, 'utf8'), f.rel.endsWith('.tsx'));
      for (const x of found)
        offenders.push(`${f.rel}:${x.line} ${x.kind} ${JSON.stringify(x.text)}`);
    }
    expect(offenders).toEqual([]);
  });
});
