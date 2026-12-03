// Static scan for colour literals outside tokens.css (requirement 15.1).
//
// Every .css file under packages/web/src other than src/theme/tokens.css must be free of
// hex literals, colour functions, named colours and @font-face rules. Inline style objects
// (`style={{ ... }}`) in .tsx files are held to the same rule, because colours come only
// from tokens.
//
// Only declaration values are scanned for hex and named colours. Selector preludes (text
// ending in `{`), comments, string literals and url(...) bodies are ignored, so `#root`,
// `a:hover` and `url(sprite.svg#a)` are not flagged. The self-check below pins this.
// Limit: `style={someVariable}` is not followed; only object literals written inline.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = join(webRoot, 'src');
const tokensPath = join(srcRoot, 'theme', 'tokens.css');

const ALLOWED_KEYWORDS = new Set(['transparent', 'currentcolor', 'inherit', 'initial', 'unset']);

const NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
    'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
    'darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue ' +
    'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey ' +
    'dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray ' +
    'green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush ' +
    'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray ' +
    'lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon ' +
    'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna ' +
    'silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle ' +
    'tomato turquoise violet wheat white whitesmoke yellow yellowgreen ' +
    // CSS system colours.
    'canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field ' +
    'fieldtext highlight highlighttext mark marktext graytext accentcolor accentcolortext'
  ).split(/\s+/),
);

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
const COLOUR_FN = /(?<![\w-])(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\s*\(/i;
const FONT_FACE = /@font-face/i;

interface Finding {
  rule: 'hex' | 'colour-function' | 'named-colour' | 'font-face';
  text: string;
}

/** Remove comments, string literal bodies and url(...) bodies from CSS. */
function cleanCss(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i] ?? '';
    const next = css[i + 1] ?? '';
    if (c === '/' && next === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      out += ' ';
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === '\\' ? 2 : 1;
      out += c + c;
      i = j + 1;
    } else if (/^url\(/i.test(css.slice(i, i + 4))) {
      const end = css.indexOf(')', i + 4);
      out += 'url()';
      i = end === -1 ? css.length : end + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function scanValue(value: string, findings: Finding[]): void {
  const hex = HEX.exec(value);
  if (hex) findings.push({ rule: 'hex', text: hex[0] });
  const fn = COLOUR_FN.exec(value);
  if (fn) findings.push({ rule: 'colour-function', text: fn[0] });
  for (const m of value.matchAll(/(?<![\w-])[A-Za-z][A-Za-z0-9]*(?![\w-])/g)) {
    const word = m[0].toLowerCase();
    if (NAMED_COLOURS.has(word) && !ALLOWED_KEYWORDS.has(word)) {
      findings.push({ rule: 'named-colour', text: m[0] });
    }
  }
}

export function scanCss(css: string): Finding[] {
  const findings: Finding[] = [];
  const clean = cleanCss(css);
  const fontFace = FONT_FACE.exec(clean);
  if (fontFace) findings.push({ rule: 'font-face', text: fontFace[0] });
  // Split into chunks ending in `{` (preludes, ignored) or `;` / `}` (declarations).
  for (const m of clean.matchAll(/[^{};]*[{};]|[^{};]+$/g)) {
    const chunk = m[0];
    const last = chunk[chunk.length - 1];
    if (last === '{') continue;
    const body = last === ';' || last === '}' ? chunk.slice(0, -1) : chunk;
    const colon = body.indexOf(':');
    if (colon === -1) continue;
    scanValue(body.slice(colon + 1), findings);
  }
  return findings;
}

/** Extract the source of each inline `style={{ ... }}` object literal. */
function inlineStyleObjects(tsx: string): string[] {
  const spans: string[] = [];
  const re = /style\s*=\s*\{\s*\{/g;
  for (let m = re.exec(tsx); m; m = re.exec(tsx)) {
    let depth = 2;
    let i = m.index + m[0].length;
    const start = i;
    while (i < tsx.length && depth > 0) {
      const c = tsx[i] ?? '';
      if (c === '"' || c === "'" || c === '`') {
        i += 1;
        while (i < tsx.length && tsx[i] !== c) i += tsx[i] === '\\' ? 2 : 1;
      } else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      i += 1;
    }
    spans.push(tsx.slice(start, i));
  }
  return spans;
}

export function scanTsx(tsx: string): Finding[] {
  const findings: Finding[] = [];
  for (const span of inlineStyleObjects(tsx)) {
    const noComments = span.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
    for (const m of noComments.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      scanValue(m[2] ?? '', findings);
    }
  }
  return findings;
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

describe('no colour literal outside tokens.css (requirement 15.1)', () => {
  describe('self-check', () => {
    const flaggedCss: [string, string, Finding['rule']][] = [
      ['hex3', 'a { color: #fff; }', 'hex'],
      ['hex6', 'a { color: #a1b2c3; }', 'hex'],
      ['hex8', 'a { background: #a1b2c3d4; }', 'hex'],
      ['hex inside shorthand', 'a { border: 1px solid #abc; }', 'hex'],
      ['rgb', 'a { color: rgb(0 0 0); }', 'colour-function'],
      ['rgba', 'a { color: rgba(0,0,0,.5); }', 'colour-function'],
      ['hsl', 'a { color: hsl(10 20% 30%); }', 'colour-function'],
      ['hsla', 'a { color: hsla(10, 20%, 30%, .5); }', 'colour-function'],
      ['hwb', 'a { color: hwb(10 20% 30%); }', 'colour-function'],
      ['lab', 'a { color: lab(50% 10 10); }', 'colour-function'],
      ['lch', 'a { color: lch(50% 10 10); }', 'colour-function'],
      ['oklch', 'a { color: oklch(50% 0.1 10); }', 'colour-function'],
      ['color()', 'a { color: color(srgb 1 0 0); }', 'colour-function'],
      ['named colour', 'a { color: red; }', 'named-colour'],
      ['named colour, mixed case', 'a { color: RebeccaPurple; }', 'named-colour'],
      ['named colour as var fallback', 'a { color: var(--x, white); }', 'named-colour'],
      ['named colour in shorthand', 'a { border: 1px solid black; }', 'named-colour'],
      ['named colour, last declaration without semicolon', 'a { color: tan }', 'named-colour'],
      ['hex in nested rule', '@media (min-width: 1px) { a { color: #000; } }', 'hex'],
      ['font-face', '@font-face { font-family: X; src: url(x.woff2); }', 'font-face'],
    ];
    it.each(flaggedCss)('flags CSS: %s', (_name, css, rule) => {
      expect(scanCss(css).map((f) => f.rule)).toContain(rule);
    });

    const cleanCssFixtures: [string, string][] = [
      ['empty file', ''],
      [
        'allowed keywords',
        'a { color: transparent; border-color: currentColor; x: inherit; y: initial; z: unset; }',
      ],
      ['token reference', 'a { color: var(--ink-1); background: var(--paper); }'],
      [
        'token name containing a colour word',
        'a { color: var(--red); outline: var(--color-red-2); }',
      ],
      ['id selector', '#root { margin: 0; }'],
      ['hex-looking id selector', '#fff, #abc123 { margin: 0; }'],
      ['id selector with pseudo-class', 'a:hover #deadbeef:focus { margin: 0; }'],
      ['url fragment', 'a { background: url(sprite.svg#abc); }'],
      ['quoted url fragment', 'a { background: url("sprite.svg#fff"); }'],
      [
        'hex and colour in a comment',
        '/* color: #fff; rgb(0,0,0); red; @font-face */ a { margin: 0; }',
      ],
      ['colour word in a string', 'a::before { content: "red #fff rgb(1,2,3)"; }'],
      ['colour word in a selector', 'a.red, .tan > b { margin: 0; }'],
      ['colour word inside an identifier', 'a { animation: redshift 1s; transition: tango 1s; }'],
      ['colour word in an attribute selector', 'a[data-tone="red"] { margin: 0; }'],
    ];
    it.each(cleanCssFixtures)('does not flag CSS: %s', (_name, css) => {
      expect(scanCss(css)).toEqual([]);
    });

    const flaggedTsx: [string, string][] = [
      ['hex', `<p style={{ color: '#fff' }} />`],
      ['named colour', `<p style={{ color: "red", margin: 0 }} />`],
      ['rgb', 'const a = <p style={{ background: `rgb(0 0 0)` }} />;'],
      ['multi-line object', `<p\n style={{\n margin: 0,\n borderColor: '#abcdef',\n}} />`],
      ['nested braces before the literal', `<p style={{ width: \`\${a}px\`, color: 'blue' }} />`],
    ];
    it.each(flaggedTsx)('flags TSX: %s', (_name, tsx) => {
      expect(scanTsx(tsx).length).toBeGreaterThan(0);
    });

    const cleanTsx: [string, string][] = [
      ['token reference', `<p style={{ color: 'var(--ink-1)' }} />`],
      ['allowed keyword', `<p style={{ color: 'currentColor' }} />`],
      ['no colour', `<p style={{ margin: 0, width: '10px' }} />`],
      ['hex outside a style object', `const id = '#fff'; <a href="#root" />`],
      ['id selector string outside style', `document.querySelector('#root');`],
      ['comment inside style object', `<p style={{ /* #fff */ margin: 0 }} />`],
    ];
    it.each(cleanTsx)('does not flag TSX: %s', (_name, tsx) => {
      expect(scanTsx(tsx)).toEqual([]);
    });
  });

  describe('files under packages/web/src', () => {
    const all = walk(srcRoot);
    const cssFiles = all.filter((p) => p.endsWith('.css') && p !== tokensPath);
    const tsxFiles = all.filter((p) => p.endsWith('.tsx'));

    it('scans a set of css files that excludes tokens.css', () => {
      expect(cssFiles).not.toContain(tokensPath);
      // At the time of writing only tokens.css exists, so the set may be empty. The
      // self-check above carries the test until index.css and motion.css land.
      expect(cssFiles.length).toBeGreaterThanOrEqual(0);
    });

    it('finds no colour literal, colour keyword or @font-face in css files other than tokens.css', () => {
      const report = cssFiles.flatMap((p) =>
        scanCss(readFileSync(p, 'utf8')).map((f) => `${rel(p)}: ${f.rule} ${f.text}`),
      );
      expect(report).toEqual([]);
    });

    it('finds no colour literal in inline style objects of .tsx files', () => {
      const report = tsxFiles.flatMap((p) =>
        scanTsx(readFileSync(p, 'utf8')).map((f) => `${rel(p)}: ${f.rule} ${f.text}`),
      );
      expect(report).toEqual([]);
    });
  });
});
