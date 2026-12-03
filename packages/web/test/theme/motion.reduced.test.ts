// Reduced-motion coverage for motion.css (requirements 15.9, 14.8).
//
// Checks, against packages/web/src/theme/motion.css:
//   1. Every selector that declares an animation or transition outside the
//      `@media (prefers-reduced-motion: reduce)` block has a later rule in that block that
//      disables the same property family (`none`, or a zero duration).
//   2. The reduced block never declares motion of its own.
//   3. `.reveal` and `.stamp` get `opacity: 1` in the reduced block, so content is never hidden.
//   4. Every animation name used has a matching `@keyframes`.
// Elsewhere under packages/web/src: no css file and no tsx/ts inline style declares animation,
// transition or @keyframes. Motion lives only in motion.css.
//
// The CSS parser below is deliberately small: it strips comments, splits blocks while honouring
// strings and parentheses, and recurses into at-rules (including nested @media). Limit: rule
// nesting (`a { b { } }`) is walked but child selectors are not combined with their parent.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = join(webRoot, 'src');
const motionPath = join(srcRoot, 'theme', 'motion.css');

// ---------------------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------------------

interface Decl {
  prop: string;
  value: string;
}

interface Node {
  prelude: string;
  decls: Decl[];
  children: Node[];
}

interface FlatRule {
  selectors: string[];
  decls: Decl[];
  reduced: boolean;
  order: number;
}

function stripComments(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i] ?? '';
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      out += ' ';
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === '\\' ? 2 : 1;
      out += css.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Index of the next `{`, `;` or `}` outside strings, parentheses and brackets. */
function nextDelimiter(src: string, from: number): number {
  let depth = 0;
  let i = from;
  while (i < src.length) {
    const c = src[i] ?? '';
    if (c === '"' || c === "'") {
      i += 1;
      while (i < src.length && src[i] !== c) i += src[i] === '\\' ? 2 : 1;
    } else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === '{' || c === ';' || c === '}')) return i;
    i += 1;
  }
  return src.length;
}

function toDecl(text: string): Decl | undefined {
  const colon = text.indexOf(':');
  if (colon === -1 || text.startsWith('@')) return undefined;
  return {
    prop: text.slice(0, colon).trim().toLowerCase(),
    value: text.slice(colon + 1).trim(),
  };
}

function parseBlock(src: string, start: number): { decls: Decl[]; children: Node[]; end: number } {
  const decls: Decl[] = [];
  const children: Node[] = [];
  let i = start;
  while (i < src.length) {
    const j = nextDelimiter(src, i);
    const text = src.slice(i, j).trim();
    const delim = src[j];
    if (delim === '{') {
      const inner = parseBlock(src, j + 1);
      children.push({ prelude: text, decls: inner.decls, children: inner.children });
      i = inner.end;
    } else {
      const d = text === '' ? undefined : toDecl(text);
      if (d) decls.push(d);
      if (delim === '}') return { decls, children, end: j + 1 };
      i = j + 1;
    }
  }
  return { decls, children, end: src.length };
}

function parseCss(css: string): Node[] {
  const src = stripComments(css);
  const nodes: Node[] = [];
  let pos = 0;
  while (pos < src.length) {
    const block = parseBlock(src, pos);
    nodes.push(...block.children);
    pos = block.end;
  }
  return nodes;
}

function splitTopLevel(text: string, isSep: (c: string) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of text) {
    if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && isSep(c)) {
      if (cur !== '') parts.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur !== '') parts.push(cur);
  return parts;
}

const splitSelectors = (prelude: string): string[] =>
  splitTopLevel(prelude, (c) => c === ',')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s !== '');

const KEYFRAMES = /^@(?:-[a-z]+-)?keyframes\b/i;

function isReducedMedia(prelude: string): boolean {
  return (
    /^@media\b/i.test(prelude) &&
    /prefers-reduced-motion\s*:\s*reduce/i.test(prelude) &&
    !/\bnot\b/i.test(prelude)
  );
}

interface Parsed {
  rules: FlatRule[];
  keyframes: Set<string>;
}

function flatten(nodes: Node[], reduced: boolean, out: Parsed, counter: { n: number }): void {
  for (const node of nodes) {
    const p = node.prelude;
    if (KEYFRAMES.test(p)) {
      out.keyframes.add(
        p
          .replace(KEYFRAMES, '')
          .trim()
          .replace(/^["']|["']$/g, ''),
      );
    } else if (p.startsWith('@')) {
      flatten(node.children, reduced || isReducedMedia(p), out, counter);
    } else {
      out.rules.push({
        selectors: splitSelectors(p),
        decls: node.decls,
        reduced,
        order: counter.n,
      });
      counter.n += 1;
      flatten(node.children, reduced, out, counter);
    }
  }
}

function parse(css: string): Parsed {
  const out: Parsed = { rules: [], keyframes: new Set() };
  flatten(parseCss(css), false, out, { n: 0 });
  return out;
}

// ---------------------------------------------------------------------------------------
// Motion semantics
// ---------------------------------------------------------------------------------------

type Family = 'animation' | 'transition';

function familyOf(prop: string): Family | undefined {
  if (prop === 'animation' || prop.startsWith('animation-')) return 'animation';
  if (prop === 'transition' || prop.startsWith('transition-')) return 'transition';
  return undefined;
}

const ZERO_TIME = /^\+?(?:0+\.?0*|0*\.0+)(?:s|ms)$/i;

const cleanValue = (v: string): string =>
  v
    .replace(/!\s*important/i, '')
    .trim()
    .toLowerCase();

/** True when the declaration turns motion off: `none`, or a zero duration. */
function isDisabling(prop: string, rawValue: string): boolean {
  const family = familyOf(prop);
  if (!family) return false;
  const parts = splitTopLevel(cleanValue(rawValue), (c) => c === ',').map((s) => s.trim());
  if (parts.length === 0) return false;
  if (prop === `${family}-name` || prop === `${family}-property`) {
    return parts.every((p) => p === 'none');
  }
  if (prop === `${family}-duration`) return parts.every((p) => ZERO_TIME.test(p));
  if (prop === family) {
    return parts.every((p) => {
      if (p === 'none') return true;
      const first = splitTopLevel(p, (c) => /\s/.test(c)).find((t) => /^[+\d.]/.test(t));
      return first !== undefined && ZERO_TIME.test(first);
    });
  }
  return false; // delay, timing function, fill mode, etc. do not disable motion.
}

const ANIMATION_KEYWORDS = new Set(
  (
    'none infinite normal reverse alternate alternate-reverse forwards backwards both running ' +
    'paused ease ease-in ease-out ease-in-out linear step-start step-end initial inherit unset ' +
    'revert revert-layer'
  ).split(' '),
);

function animationNames(prop: string, value: string): string[] {
  if (prop !== 'animation' && prop !== 'animation-name') return [];
  const names: string[] = [];
  for (const part of splitTopLevel(cleanValue(value), (c) => c === ',')) {
    const tokens = prop === 'animation' ? splitTopLevel(part, (c) => /\s/.test(c)) : [part.trim()];
    for (const t of tokens) {
      const unquoted = t.replace(/^["']|["']$/g, '');
      if (/^-?[_a-z][\w-]*$/i.test(unquoted) && !unquoted.startsWith('--')) {
        if (!ANIMATION_KEYWORDS.has(unquoted)) names.push(unquoted);
      }
    }
  }
  return names;
}

export interface Violation {
  code:
    | 'MISSING_REDUCED_RULE'
    | 'REDUCED_DECLARES_MOTION'
    | 'MISSING_OPACITY_ONE'
    | 'MISSING_KEYFRAMES';
  detail: string;
}

export interface CheckOptions {
  /** Selectors that must set `opacity: 1` inside the reduced block. */
  opaqueInReduced?: string[];
}

export function checkMotionCss(css: string, options: CheckOptions = {}): Violation[] {
  const { rules, keyframes } = parse(css);
  const violations: Violation[] = [];
  const reducedRules = rules.filter((r) => r.reduced);

  for (const rule of rules) {
    if (rule.reduced) {
      for (const d of rule.decls) {
        if (familyOf(d.prop) && !isDisabling(d.prop, d.value)) {
          violations.push({
            code: 'REDUCED_DECLARES_MOTION',
            detail: `${rule.selectors.join(', ')} { ${d.prop}: ${d.value} }`,
          });
        }
      }
      continue;
    }
    const families = new Set<Family>();
    for (const d of rule.decls) {
      const family = familyOf(d.prop);
      if (family && !isDisabling(d.prop, d.value)) families.add(family);
    }
    for (const selector of rule.selectors) {
      for (const family of families) {
        const covered = reducedRules.some(
          (r) =>
            r.order > rule.order &&
            r.selectors.includes(selector) &&
            r.decls.some((d) => familyOf(d.prop) === family && isDisabling(d.prop, d.value)),
        );
        if (!covered)
          violations.push({ code: 'MISSING_REDUCED_RULE', detail: `${selector} ${family}` });
      }
    }
  }

  for (const selector of options.opaqueInReduced ?? []) {
    const ok = reducedRules.some(
      (r) =>
        r.selectors.includes(selector) &&
        r.decls.some(
          (d) => d.prop === 'opacity' && /^(?:1(?:\.0+)?|100%)$/.test(cleanValue(d.value)),
        ),
    );
    if (!ok) violations.push({ code: 'MISSING_OPACITY_ONE', detail: selector });
  }

  const missing = new Set<string>();
  for (const rule of rules) {
    for (const d of rule.decls) {
      for (const name of animationNames(d.prop, d.value)) {
        if (!keyframes.has(name)) missing.add(name);
      }
    }
  }
  for (const name of missing) violations.push({ code: 'MISSING_KEYFRAMES', detail: name });

  return violations;
}

// ---------------------------------------------------------------------------------------
// Motion outside motion.css
// ---------------------------------------------------------------------------------------

const CSS_MOTION_DECL = /(?:^|[;{}])\s*((?:animation|transition)[\w-]*)\s*:/gim;
const CSS_KEYFRAMES = /@(?:-[a-z]+-)?keyframes\b/gi;

/** Motion declarations and @keyframes found in a css string. */
export function scanCssForMotion(css: string): string[] {
  const clean = stripComments(css);
  return [
    ...[...clean.matchAll(CSS_MOTION_DECL)].map((m) => m[1] ?? ''),
    ...[...clean.matchAll(CSS_KEYFRAMES)].map((m) => m[0]),
  ];
}

const SOURCE_MOTION_KEY =
  /(?<![\w$])['"]?((?:animation|transition)(?:[A-Z][A-Za-z]*|-[a-z-]+)?)['"]?\s*:/g;
const SOURCE_STYLE_ASSIGN = /\.style\.((?:animation|transition)[A-Za-z]*)\s*=/g;
const SOURCE_STYLE_ATTR = /style\s*=\s*(["'])[^"']*\b(?:animation|transition)[\w-]*\s*:[^"']*\1/g;
const SOURCE_SET_PROPERTY = /setProperty\(\s*(["'])(?:animation|transition)[\w-]*\1/g;
const SOURCE_KEYFRAMES = /@(?:-[a-z]+-)?keyframes\b/gi;

/** Animation or transition properties set from ts/tsx source (inline styles and DOM style). */
export function scanSourceForMotion(source: string): string[] {
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  return [
    ...[...noComments.matchAll(SOURCE_MOTION_KEY)].map((m) => m[1] ?? ''),
    ...[...noComments.matchAll(SOURCE_STYLE_ASSIGN)].map((m) => m[1] ?? ''),
    ...[...noComments.matchAll(SOURCE_STYLE_ATTR)].map((m) => m[0]),
    ...[...noComments.matchAll(SOURCE_SET_PROPERTY)].map((m) => m[0]),
    ...[...noComments.matchAll(SOURCE_KEYFRAMES)].map((m) => m[0]),
  ];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const rel = (p: string): string => relative(webRoot, p);
const codes = (v: Violation[]): string[] => v.map((x) => x.code);

// ---------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------

describe('reduced motion coverage (requirements 15.9, 14.8)', () => {
  describe('checker self-check', () => {
    const GOOD = `
      @keyframes spin { from { opacity: 0; } to { opacity: 1; } }
      .a { animation: spin 1s ease both; }
      .b, .c { transition: color 1s; }
      @media (prefers-reduced-motion: reduce) {
        .a { animation: none; opacity: 1; }
        .b { transition: none; }
        .c { transition: none; }
      }`;

    it('passes a fully covered fixture', () => {
      expect(checkMotionCss(GOOD, { opaqueInReduced: ['.a'] })).toEqual([]);
    });

    it('fails when a selector has no reduced rule', () => {
      const css = GOOD.replace('.b { transition: none; }', '');
      expect(checkMotionCss(css)).toEqual([
        { code: 'MISSING_REDUCED_RULE', detail: '.b transition' },
      ]);
    });

    it('fails when there is no reduced block at all', () => {
      const css = '.a { transition: color 1s; }';
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_REDUCED_RULE']);
    });

    it('fails when the reduced rule covers a different property family', () => {
      const css = `.a { animation: x 1s; } @keyframes x { to { opacity: 1; } }
        @media (prefers-reduced-motion: reduce) { .a { transition: none; } }`;
      expect(checkMotionCss(css)).toEqual([
        { code: 'MISSING_REDUCED_RULE', detail: '.a animation' },
      ]);
    });

    it('fails when the reduced rule does not disable motion', () => {
      const css = `.a { transition: color 1s; }
        @media (prefers-reduced-motion: reduce) { .a { transition: color 1s; } }`;
      expect(codes(checkMotionCss(css))).toEqual(
        expect.arrayContaining(['MISSING_REDUCED_RULE', 'REDUCED_DECLARES_MOTION']),
      );
    });

    it('fails when the disabling rule sits in a media query that is not the reduced one', () => {
      const css = `.a { transition: color 1s; }
        @media (prefers-reduced-motion: no-preference) { .a { transition: none; } }`;
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_REDUCED_RULE']);
    });

    it('fails when the disabling rule precedes the motion rule', () => {
      const css = `@media (prefers-reduced-motion: reduce) { .a { transition: none; } }
        .a { transition: color 1s; }`;
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_REDUCED_RULE']);
    });

    it('fails when only some selectors of a list are covered', () => {
      const css = `.a, .b { transition: color 1s; }
        @media (prefers-reduced-motion: reduce) { .a { transition: none; } }`;
      expect(checkMotionCss(css)).toEqual([
        { code: 'MISSING_REDUCED_RULE', detail: '.b transition' },
      ]);
    });

    it('requires a reduced rule for motion inside another nested @media', () => {
      const css = '@media (min-width: 600px) { .a { transition: color 1s; } }';
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_REDUCED_RULE']);
    });

    it('accepts zero-duration disabling forms', () => {
      const css = `.a { transition: color 1s; } .b { animation-duration: 1s; }
        @media (prefers-reduced-motion: reduce) {
          .a { transition: all 0s; }
          .b { animation-duration: 0ms; }
        }`;
      expect(checkMotionCss(css)).toEqual([]);
    });

    it('rejects a non-zero duration as disabling', () => {
      const css = `.a { transition: color 1s; }
        @media (prefers-reduced-motion: reduce) { .a { transition: all 0.1s; } }`;
      expect(codes(checkMotionCss(css))).toContain('MISSING_REDUCED_RULE');
    });

    it('ignores motion declarations that are written in comments', () => {
      const css = '/* .a { transition: color 1s; } */ .b { margin: 0; }';
      expect(checkMotionCss(css)).toEqual([]);
    });

    it('does not treat a rule that already declares none as motion', () => {
      expect(checkMotionCss('.a { animation: none; transition: none; }')).toEqual([]);
    });

    it('fails when a required selector lacks opacity: 1 in the reduced block', () => {
      const css = `.reveal { animation: none; }
        @media (prefers-reduced-motion: reduce) { .reveal { animation: none; } }`;
      expect(checkMotionCss(css, { opaqueInReduced: ['.reveal'] })).toEqual([
        { code: 'MISSING_OPACITY_ONE', detail: '.reveal' },
      ]);
    });

    it('does not count opacity: 1 declared outside the reduced block', () => {
      const css = '.reveal { opacity: 1; }';
      expect(codes(checkMotionCss(css, { opaqueInReduced: ['.reveal'] }))).toEqual([
        'MISSING_OPACITY_ONE',
      ]);
    });

    it('fails when an animation name has no @keyframes', () => {
      const css = `.a { animation: ghost 1s var(--e) both; }
        @media (prefers-reduced-motion: reduce) { .a { animation: none; } }`;
      expect(checkMotionCss(css)).toEqual([{ code: 'MISSING_KEYFRAMES', detail: 'ghost' }]);
    });

    it('checks animation-name as well as the shorthand', () => {
      const css = `.a { animation-name: ghost; }
        @media (prefers-reduced-motion: reduce) { .a { animation-name: none; } }`;
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_KEYFRAMES']);
    });

    it('does not mistake shorthand keywords or functions for animation names', () => {
      const css = `@keyframes k { to { opacity: 1; } }
        .a { animation: k 1s cubic-bezier(0, 0, 1, 1) 2 alternate-reverse both paused; }
        @media (prefers-reduced-motion: reduce) { .a { animation: none; } }`;
      expect(checkMotionCss(css)).toEqual([]);
    });

    it('parses a semicolon inside url() and a string without losing later rules', () => {
      const css = `.x { background: url(data:image/png;base64,AAAA); content: "};{"; }
        .a { transition: color 1s; }`;
      expect(codes(checkMotionCss(css))).toEqual(['MISSING_REDUCED_RULE']);
    });

    it('does not treat keyframe selectors as rules', () => {
      expect(parse('@keyframes k { from { opacity: 0; } to { opacity: 1; } }').rules).toEqual([]);
    });
  });

  describe('motion scanners self-check', () => {
    it.each([
      ['animation property', 'a { animation: x 1s; }'],
      ['transition property', 'a { color: red; transition: color 1s }'],
      ['longhand', 'a { transition-duration: 1s; }'],
      ['keyframes', '@keyframes x { to { opacity: 1; } }'],
      ['prefixed keyframes', '@-webkit-keyframes x { to { opacity: 1; } }'],
      ['nested in media', '@media (min-width: 1px) { a { animation-name: x; } }'],
    ])('css scanner flags: %s', (_n, css) => {
      expect(scanCssForMotion(css).length).toBeGreaterThan(0);
    });

    it.each([
      ['empty', ''],
      ['comment', '/* animation: x 1s; @keyframes y {} */ a { margin: 0; }'],
      ['custom property with the word', ':root { --transition-x: 1s; --animation-y: 2s; }'],
      ['duration token', ':root { --duration-fast: 120ms; }'],
      ['selector containing the word', '.animation-box { margin: 0; }'],
    ])('css scanner ignores: %s', (_n, css) => {
      expect(scanCssForMotion(css)).toEqual([]);
    });

    it.each([
      ['camelCase key', `<p style={{ animation: 'x 1s' }} />`],
      ['camelCase longhand', `<p style={{ transitionDuration: '1s' }} />`],
      ['quoted kebab key', `<p style={{ 'transition-property': 'all' }} />`],
      ['style attribute string', `<p style="transition: all 1s" />`],
      ['dom style assignment', `el.style.animation = 'x 1s';`],
      ['setProperty', `el.style.setProperty('transition', 'none');`],
    ])('source scanner flags: %s', (_n, src) => {
      expect(scanSourceForMotion(src).length).toBeGreaterThan(0);
    });

    it.each([
      ['empty', ''],
      ['comment', `// animation: none\n/* transition: none */ const a = 1;`],
      ['unrelated style', `<p style={{ margin: 0 }} />`],
      ['class name use', `<p className="reveal stamp" />`],
    ])('source scanner ignores: %s', (_n, src) => {
      expect(scanSourceForMotion(src)).toEqual([]);
    });
  });

  describe('packages/web/src/theme/motion.css', () => {
    const css = readFileSync(motionPath, 'utf8');
    const { rules, keyframes } = parse(css);

    it('declares at least one motion rule and one @keyframes, so the checks are not vacuous', () => {
      const motionRules = rules.filter((r) => !r.reduced && r.decls.some((d) => familyOf(d.prop)));
      expect(motionRules.length).toBeGreaterThan(0);
      expect(rules.some((r) => r.reduced)).toBe(true);
      expect(keyframes.size).toBeGreaterThan(0);
    });

    it('has a disabling rule in the reduced block for every selector that declares motion', () => {
      const missing = checkMotionCss(css).filter((v) => v.code === 'MISSING_REDUCED_RULE');
      expect(missing).toEqual([]);
    });

    it('declares no motion of its own inside the reduced block', () => {
      expect(checkMotionCss(css).filter((v) => v.code === 'REDUCED_DECLARES_MOTION')).toEqual([]);
    });

    it('sets opacity: 1 for .reveal and .stamp in the reduced block', () => {
      const result = checkMotionCss(css, { opaqueInReduced: ['.reveal', '.stamp'] });
      expect(result.filter((v) => v.code === 'MISSING_OPACITY_ONE')).toEqual([]);
    });

    it('has a matching @keyframes for every animation name used', () => {
      expect(checkMotionCss(css).filter((v) => v.code === 'MISSING_KEYFRAMES')).toEqual([]);
    });

    it('is clean under every check together', () => {
      expect(checkMotionCss(css, { opaqueInReduced: ['.reveal', '.stamp'] })).toEqual([]);
    });
  });

  describe('motion lives only in motion.css', () => {
    const all = walk(srcRoot);

    it('finds no animation, transition or @keyframes in any other css file', () => {
      const report = all
        .filter((p) => p.endsWith('.css') && p !== motionPath)
        .flatMap((p) => scanCssForMotion(readFileSync(p, 'utf8')).map((f) => `${rel(p)}: ${f}`));
      expect(report).toEqual([]);
    });

    it('finds no inline animation or transition style in ts or tsx source', () => {
      const report = all
        .filter((p) => /\.tsx?$/.test(p))
        .flatMap((p) => scanSourceForMotion(readFileSync(p, 'utf8')).map((f) => `${rel(p)}: ${f}`));
      expect(report).toEqual([]);
    });
  });
});
