// Builds the card pages into demo/.scratch/cards/ (gitignored).
// Runs the built CLI once and embeds its real stdout in the CLI card.
// Usage: node demo/lib/cards/build-cards.mjs [--png]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
export const CARD_DIR = join(root, 'demo/.scratch/cards');
const CLI_OUT_DIR = 'demo/.scratch/cli-out';
const SAMPLE = 'samples/access/jackcess/testV2007.accdb';
const COMMAND = `node packages/cli/dist/bin.js ${SAMPLE} --out-dir ${CLI_OUT_DIR} --force`;

export function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Run the CLI and return its stdout and exit code. Never invents output. */
export function captureCli() {
  const bin = join(root, 'packages/cli/dist/bin.js');
  if (!existsSync(bin)) {
    const b = spawnSync('npm', ['run', 'build', '-w', 'exhumed'], { cwd: root, encoding: 'utf8' });
    if (b.status !== 0) throw new Error(`CLI build failed:\n${b.stderr}`);
  }
  mkdirSync(join(root, CLI_OUT_DIR), { recursive: true });
  const r = spawnSync(
    'node',
    ['packages/cli/dist/bin.js', SAMPLE, '--out-dir', CLI_OUT_DIR, '--force'],
    { cwd: root, encoding: 'utf8' },
  );
  if (r.error) throw r.error;
  return { stdout: r.stdout.trim(), stderr: r.stderr.trim(), status: r.status };
}

/** Exit code meanings, read from the CLI's own help text (packages/cli/src/messages.ts). */
export function exitCodeMeanings() {
  const src = readFileSync(join(root, 'packages/cli/src/messages.ts'), 'utf8');
  const meanings = new Map();
  const start = src.indexOf("'Exit codes");
  if (start < 0) return meanings;
  for (const m of src.slice(start).matchAll(/^\s*'\s+(\d+)\s+(.+?)',?$/gm)) {
    meanings.set(Number(m[1]), m[2].trim());
  }
  return meanings;
}

/**
 * Lay the single-line summary out as lines. Text is only split, never changed:
 * the summary sentences, then one written path per line, then the trailing note.
 */
export function layoutCliOutput({ stdout, stderr, status }) {
  const text = [stdout, stderr].filter(Boolean).join('\n');
  const m = /^(.*?Files written: \d+\.)\s+(.*?)(\s+\d+ further paths omitted\.)?$/s.exec(text);
  let lines;
  if (m) {
    lines = [m[1]];
    const paths = m[2].split(/,\s+/).map((p) => p.replace(/\.$/, ''));
    const shown = paths.slice(0, 6);
    lines.push(...shown.map((p) => `  ${p}`));
    const hidden = paths.length - shown.length;
    const omitted = /(\d+) further paths omitted/.exec(m[3] ?? '');
    const extra = hidden + (omitted ? Number(omitted[1]) : 0);
    if (extra > 0) lines.push(`  ${extra} further paths not shown`);
  } else {
    lines = text.split('\n');
  }
  const meaning = exitCodeMeanings().get(status);
  lines.push(meaning === undefined ? `exit code ${status}` : `exit code ${status} (${meaning})`);
  return lines.map(escapeHtml).join('\n');
}

function walk(dir, hits) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, hits);
    else if (/\.test\.tsx?$/.test(e.name) && readFileSync(p, 'utf8').includes('fast-check'))
      hits.push(p);
  }
}

export function kiroFacts() {
  const specs = readdirSync(join(root, '.kiro/specs'), { withFileTypes: true }).filter((e) =>
    e.isDirectory(),
  );
  const steering = readdirSync(join(root, '.kiro/steering')).filter((f) => f.endsWith('.md'));
  const hits = [];
  walk(join(root, 'packages'), hits);
  return {
    specCount: specs.length,
    steeringCount: steering.length,
    steeringNames: steering.map((f) => f.replace(/\.md$/, '')).join(', '),
    pbtCount: hits.length,
  };
}

export function buildCards() {
  mkdirSync(CARD_DIR, { recursive: true });
  const fonts = '../../../packages/web/src/assets/fonts';
  const css = readFileSync(join(here, 'cards.css'), 'utf8').replaceAll('__FONTS__', fonts);
  const facts = kiroFacts();
  const cli = layoutCliOutput(captureCli());
  const values = {
    '{{COMMAND}}': escapeHtml(COMMAND).replace(` ${SAMPLE} `, ` ${SAMPLE} \\\n    `),
    '{{OUTPUT}}': cli,
    '{{SPEC_COUNT}}': String(facts.specCount),
    '{{STEERING_COUNT}}': String(facts.steeringCount),
    '{{STEERING_NAMES}}': escapeHtml(facts.steeringNames),
    '{{PBT_COUNT}}': String(facts.pbtCount),
  };
  const names = ['title', 'closing', 'cli', 'mcp', 'kiro-story'];
  for (const n of names) {
    let html = readFileSync(join(here, `${n}.html`), 'utf8').replace('/*CSS*/', () => css);
    for (const [k, v] of Object.entries(values)) html = html.replaceAll(k, () => v);
    writeFileSync(join(CARD_DIR, `${n}.html`), html);
  }
  return names.map((n) => join(CARD_DIR, `${n}.html`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = buildCards();
  if (process.argv.includes('--png')) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
      });
      for (const f of files) {
        await page.goto(`file://${f}`);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: f.replace(/\.html$/, '.png') });
      }
    } finally {
      await browser.close();
    }
  }
  console.log(files.join('\n'));
}
