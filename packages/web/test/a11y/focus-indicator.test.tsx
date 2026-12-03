// Example test: focus-indicator CSS presence on every interactive element (web-app, task 36.6).
// jsdom does not compute :focus-visible styles, so two things are checked: the CSS source
// (every focus rule sets an outline or box-shadow of at least 2px in a focus token, and no
// outline is removed without a replacement), and the rendered DOM (every interactive element
// matches at least one focus rule's subject selector).
// Validates: Requirements 14.3
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', '..', 'src');
const samplesDir = join(here, '..', '..', '..', '..', 'samples');

// ---------------------------------------------------------------------------
// Minimal CSS reader: comments stripped, @media/@supports flattened, rules split.
// ---------------------------------------------------------------------------

interface Rule {
  selector: string;
  declarations: Map<string, string>;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseDeclarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    if (name === '') continue;
    map.set(name, part.slice(colon + 1).trim());
  }
  return map;
}

function parseRules(css: string): Rule[] {
  const rules: Rule[] = [];
  const text = stripComments(css);
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      const ch = text[j];
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      j += 1;
    }
    const body = text.slice(open + 1, depth === 0 ? j - 1 : j);
    if (prelude.startsWith('@')) {
      if (/^@(media|supports)\b/.test(prelude)) rules.push(...parseRules(body));
    } else if (prelude !== '') {
      rules.push({ selector: prelude, declarations: parseDeclarations(body) });
    }
    i = j;
  }
  return rules;
}

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...cssFiles(path));
    else if (name.endsWith('.css')) out.push(path);
  }
  return out;
}

function tokenMap(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rule of parseRules(css)) {
    for (const [name, value] of rule.declarations) {
      if (name.startsWith('--')) map.set(name, value);
    }
  }
  return map;
}

function resolveVars(value: string, tokens: Map<string, string>): string {
  let out = value;
  for (let n = 0; n < 5; n += 1) {
    out = out.replace(
      /var\(\s*(--[\w-]+)\s*\)/g,
      (whole, name: string) => tokens.get(name) ?? whole,
    );
  }
  return out;
}

function toPx(length: string): number | null {
  const m = /^(\d*\.?\d+)(px|rem)$/.exec(length);
  if (m === null) return null;
  const n = Number(m[1]);
  return m[2] === 'rem' ? n * 16 : n;
}

const FOCUS_PSEUDO = /:focus-visible|:focus-within/;

function isRemoved(declarations: Map<string, string>): boolean {
  const outline = declarations.get('outline')?.trim().toLowerCase();
  const style = declarations.get('outline-style')?.trim().toLowerCase();
  const width = declarations.get('outline-width')?.trim().toLowerCase();
  return (
    outline === 'none' ||
    outline === '0' ||
    /^0(px)?\s+/.test(outline ?? '') ||
    outline?.split(/\s+/)[0] === 'none' ||
    style === 'none' ||
    width === '0' ||
    width === '0px'
  );
}

function hasShadow(declarations: Map<string, string>): boolean {
  const shadow = declarations.get('box-shadow');
  return shadow !== undefined && shadow.trim().toLowerCase() !== 'none';
}

/** Problems found in one stylesheet. Empty means the stylesheet passes. */
function checkCss(css: string, tokens: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const rule of parseRules(css)) {
    const focusRule = FOCUS_PSEUDO.test(rule.selector);
    if (!focusRule) {
      if (isRemoved(rule.declarations) && !hasShadow(rule.declarations)) {
        problems.push(`${rule.selector}: outline removed without a replacement`);
      }
      continue;
    }
    const outline = rule.declarations.get('outline');
    const shadow = rule.declarations.get('box-shadow');
    if (outline === undefined && shadow === undefined) {
      problems.push(`${rule.selector}: focus rule sets no outline or box-shadow`);
      continue;
    }
    const value = resolveVars(outline ?? shadow ?? '', tokens);
    const raw = outline ?? shadow ?? '';
    if (!/var\(\s*--color-focus-[\w-]+\s*\)/.test(raw)) {
      problems.push(`${rule.selector}: focus style does not use a --color-focus-* token`);
    }
    const widths = value
      .split(/\s+/)
      .map(toPx)
      .filter((n): n is number => n !== null);
    const thickness = outline !== undefined ? widths[0] : widths[widths.length - 1];
    if (thickness === undefined || thickness < 2) {
      problems.push(`${rule.selector}: focus thickness ${String(thickness)}px is under 2px`);
    }
    if (outline !== undefined && isRemoved(rule.declarations)) {
      problems.push(`${rule.selector}: focus outline is none or zero`);
    }
  }
  return problems;
}

/**
 * For each comma-separated selector of a focus rule, the selector that matches the element
 * receiving focus: the text up to the focus pseudo, with the pseudo and :where() removed.
 */
function focusSubjects(css: string): string[] {
  const subjects: string[] = [];
  for (const rule of parseRules(css)) {
    for (const part of rule.selector.split(',')) {
      const m = FOCUS_PSEUDO.exec(part);
      if (m === null) continue;
      const head = part
        .slice(0, m.index)
        .replace(/:where\(([^)]*)\)/g, '$1')
        .trim();
      if (head !== '') subjects.push(head);
    }
  }
  return subjects;
}

const tokensCss = readFileSync(join(srcDir, 'theme', 'tokens.css'), 'utf8');
const tokens = tokenMap(tokensCss);
const sheets = cssFiles(srcDir).map((path) => ({ path, css: readFileSync(path, 'utf8') }));
const allCss = sheets.map((s) => s.css).join('\n');

// ---------------------------------------------------------------------------
// 1. Static CSS check
// ---------------------------------------------------------------------------

describe('focus-indicator CSS', () => {
  it('finds the stylesheets and resolves the 2px token', () => {
    expect(sheets.length).toBeGreaterThan(5);
    expect(toPx(resolveVars('var(--border-width-heavy)', tokens))).toBeGreaterThanOrEqual(2);
  });

  it.each(sheets.map((s) => [s.path.slice(srcDir.length + 1), s.css] as const))(
    '%s has no removed outline and only focus rules of at least 2px in a focus token',
    (_name, css) => {
      expect(checkCss(css, tokens)).toEqual([]);
    },
  );

  const covered: ReadonlyArray<readonly [string, RegExp]> = [
    ['.btn', /(^|[\s.])btn(?![\w-])/],
    ['.intake-tray__input (native input over button)', /^\.intake-tray__input$/],
    ['.table-list__entry', /^\.table-list__entry$/],
    ['.download-panel__button', /^\.download-panel__button$/],
    ['.row-preview__scroll', /^\.row-preview__scroll$/],
    ['.diagnostic-list__pager button', /^\.diagnostic-list__pager button$/],
  ];
  it.each(covered)('has a focus rule for %s', (_label, pattern) => {
    expect(focusSubjects(allCss).some((s) => pattern.test(s))).toBe(true);
  });
});

describe('focus-indicator CSS checker fixtures', () => {
  it('fails an outline: none rule with no replacement', () => {
    expect(checkCss('.x:focus-visible { outline: none; }', tokens)).not.toEqual([]);
    expect(checkCss('.x { outline: none; }', tokens)).not.toEqual([]);
    expect(checkCss('.x { outline: 0; }', tokens)).not.toEqual([]);
  });
  it('accepts an outline: none rule that carries a box-shadow replacement', () => {
    const css =
      '.x { outline: none; box-shadow: 0 0 0 var(--border-width-heavy) var(--color-focus-dark); }';
    expect(checkCss(css, tokens)).toEqual([]);
  });
  it('fails a focus rule that is too thin or uses a raw colour', () => {
    expect(
      checkCss('.x:focus-visible { outline: 1px solid var(--color-focus-dark); }', tokens),
    ).not.toEqual([]);
    expect(checkCss('.x:focus-visible { outline: 2px solid #fff; }', tokens)).not.toEqual([]);
  });
  it('fails a focus rule that sets nothing visible', () => {
    expect(checkCss('.x:focus-visible { color: red; }', tokens)).not.toEqual([]);
  });
  it('accepts a 2px focus token outline and a focus-within box-shadow', () => {
    expect(
      checkCss(
        '.x:focus-visible { outline: var(--border-width-heavy) solid var(--color-focus-dark); }',
        tokens,
      ),
    ).toEqual([]);
    expect(
      checkCss('.x:focus-within { box-shadow: 0 0 0 2px var(--color-focus-paper); }', tokens),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 2. Render check
// ---------------------------------------------------------------------------

function sampleFile(name: string, ...parts: string[]): File {
  return buildFile({ name, bytes: new Uint8Array(readFileSync(join(samplesDir, ...parts))) });
}

function fakeClient(): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response = handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview(tableIndex) {
      const response = handle({ kind: 'preview', runId, tableIndex });
      queueMicrotask(() => deliver(response));
    },
    cancel: () => undefined,
  };
  return (onMessage) => {
    deliver = onMessage;
    return fake;
  };
}

const INTERACTIVE = 'button, input, select, textarea, a[href], summary, [tabindex]';

function uncovered(container: HTMLElement): string[] {
  const subjects = focusSubjects(allCss);
  const missing: string[] = [];
  for (const el of Array.from(container.querySelectorAll(INTERACTIVE))) {
    if (el.getAttribute('tabindex') === '-1') continue;
    if (!subjects.some((s) => el.matches(s))) {
      missing.push(`<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}">`);
    }
  }
  return missing;
}

async function toDone(file: File): Promise<HTMLElement> {
  const { container } = render(<App createClient={fakeClient()} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
  return container;
}

describe('focus-indicator on rendered controls', () => {
  it('covers every interactive element in the intake phase', () => {
    const { container } = render(<App createClient={fakeClient()} />);
    expect(container.querySelectorAll(INTERACTIVE).length).toBeGreaterThan(0);
    expect(uncovered(container)).toEqual([]);
  });

  it('covers every interactive element in the done phase for a dBase sample', async () => {
    const container = await toDone(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    expect(container.querySelector('.row-preview__scroll')).not.toBeNull();
    expect(container.querySelectorAll('.download-panel__button').length).toBeGreaterThan(0);
    expect(uncovered(container)).toEqual([]);
  });

  it('covers every interactive element in the done phase for an Access sample', async () => {
    const container = await toDone(
      sampleFile('testV2007.accdb', 'access', 'jackcess', 'testV2007.accdb'),
    );
    expect(container.querySelectorAll('.table-list__entry').length).toBeGreaterThan(1);
    expect(container.querySelector('.row-preview__scroll')).not.toBeNull();
    expect(uncovered(container)).toEqual([]);
  });
});
