// Static check of the Content-Security-Policy meta tag (requirements 1.2, 1.3).
// The source index.html template is checked directly. The built index.html comes from a
// `vite build` run into a temp outDir, so the test never reads a stale dist/. The build
// runs in a child process because web tests may not import vite directly.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const configFile = resolve(webRoot, 'vite.config.ts');
const viteBin = join(
  dirname(createRequire(resolve(webRoot, 'package.json')).resolve('vite/package.json')),
  'bin/vite.js',
);
const DEV_PLUGIN_NAME = 'exhumed:dev-without-csp';

const EXPECTED_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'none'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
];
const EXPECTED_CSP = EXPECTED_DIRECTIVES.join('; ');

function cspMetaTags(html: string): string[] {
  return [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(tag));
}

function cspContent(html: string): string {
  const tags = cspMetaTags(html);
  expect(tags).toHaveLength(1);
  const match = /\bcontent\s*=\s*"([^"]*)"/i.exec(tags[0] ?? '');
  expect(match).not.toBeNull();
  return (match?.[1] ?? '').replace(/\s+/g, ' ').trim();
}

// Values of src and href attributes anywhere in the document.
function urlAttributes(html: string): string[] {
  return [...html.matchAll(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
    (m) => m[1] ?? m[2] ?? '',
  );
}

function assertCspShape(html: string): void {
  const csp = cspContent(html);
  expect(csp).toBe(EXPECTED_CSP);
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).not.toContain('unsafe-eval');
  expect(csp).not.toContain('*');
  expect(csp).not.toMatch(/\bhttps?:/i);
  for (const url of urlAttributes(html)) {
    expect(url).not.toMatch(/^\s*(?:https?:)?\/\//i);
  }
}

describe('index.html template', () => {
  it('carries the exact CSP with no unsafe, wildcard, http: or https: source', async () => {
    assertCspShape(await readFile(resolve(webRoot, 'index.html'), 'utf8'));
  });
});

describe('built index.html', () => {
  let outDir = '';
  let builtHtml = '';

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'exhumed-csp-'));
    await run(
      process.execPath,
      // --bypass-lock: build-output.test.ts builds concurrently; each uses its own outDir.
      [
        viteBin,
        'build',
        '--config',
        configFile,
        '--outDir',
        outDir,
        '--emptyOutDir',
        '--bypass-lock',
      ],
      // Vitest sets NODE_ENV=test; inherited, it would bundle React's development build.
      { cwd: webRoot, env: { ...process.env, NODE_ENV: 'production' } },
    );
    builtHtml = await readFile(join(outDir, 'index.html'), 'utf8');
  }, 120_000);

  afterAll(async () => {
    if (outDir !== '') await rm(outDir, { recursive: true, force: true });
  });

  it('keeps the exact CSP meta tag through the build', () => {
    assertCspShape(builtHtml);
  });

  it('does not run the dev-only CSP-stripping plugin in the build', async () => {
    // The plugin is declared serve-only; the surviving meta tag shows it did not run.
    const config = await readFile(configFile, 'utf8');
    expect(config).toContain(`name: '${DEV_PLUGIN_NAME}'`);
    expect(config).toMatch(/apply:\s*'serve'/);
    expect(cspMetaTags(builtHtml)).toHaveLength(1);
  });
});
