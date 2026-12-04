// End-to-end smoke test against the built dist (requirements 14.9, 9.1, 10.1, 11.1).
// Real Chromium, real worker, real downloads. Runs under vitest; see vitest.e2e.config.ts.
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOutputSet, classifyInput, exhumeAccess, exhumeDbf } from '@exhumed/core';
import { baseURL, launchOptions } from '../playwright.config';
import { strings } from '../src/strings';
import { readZip } from '../test/zip/zip-reader';

const here = dirname(fileURLToPath(import.meta.url));
const samples = resolve(here, '../../../samples');
const PEOPLE_DBF = join(samples, 'dbf/codebase/PEOPLE.DBF');
const PEOPLE_FPT = join(samples, 'dbf/codebase/PEOPLE.FPT');
const ACCESS_FILE = join(samples, 'access/jackcess/testV2007.accdb');
const origin = new URL(baseURL).origin;

interface Probe {
  requests: string[];
  consoleErrors: string[];
  violations: string[];
}

/** Opens the app in a fresh page with request, console and CSP-violation recording. */
async function openApp(context: BrowserContext): Promise<{ page: Page; probe: Probe }> {
  const page = await context.newPage();
  const probe: Probe = { requests: [], consoleErrors: [], violations: [] };
  page.on('request', (r) => probe.requests.push(r.url()));
  page.on('console', (m) => {
    if (m.type() === 'error') probe.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => probe.consoleErrors.push(String(e)));
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  await page.goto(baseURL);
  await page.locator('h1').first().waitFor();
  return { page, probe };
}

async function collectViolations(page: Page, probe: Probe): Promise<void> {
  const found = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  probe.violations.push(...found);
}

async function startDbfRun(page: Page): Promise<void> {
  await page.getByLabel(strings.a11y.intakeFile, { exact: true }).setInputFiles(PEOPLE_DBF);
  const memo = page.getByLabel(strings.a11y.intakeMemo, { exact: true });
  await memo.waitFor({ state: 'attached' });
  await memo.setInputFiles(PEOPLE_FPT);
  await page.getByRole('button', { name: strings.intake.startButton, exact: true }).click();
  await page.locator('.stamp-verdict').waitFor({ timeout: 60_000 });
}

function expectedPeopleSet(): Map<string, Uint8Array> {
  const dbf = new Uint8Array(readFileSync(PEOPLE_DBF));
  const memo = new Uint8Array(readFileSync(PEOPLE_FPT));
  expect(classifyInput(dbf)).toBe('DBF');
  const built = buildOutputSet('PEOPLE', { format: 'DBF', exhumation: exhumeDbf(dbf, memo) });
  if (!built.ok) throw new Error(built.reason);
  const enc = new TextEncoder();
  return new Map(built.files.map((f) => [f.name, enc.encode(f.text)]));
}

describe('web app smoke', () => {
  let browser: Browser;
  let context: BrowserContext;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'exhumed-e2e-'));
    browser = await chromium.launch(launchOptions);
    context = await browser.newContext({ acceptDownloads: true });
  });

  afterAll(async () => {
    await context.close();
    await browser.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('recovers PEOPLE.DBF with its memo, previews rows, downloads the ZIP and one file', async () => {
    const { page, probe } = await openApp(context);
    try {
      await startDbfRun(page);

      // PEOPLE carries warnings, so its verdict is RECOVERED WITH WARNINGS.
      const verdict = await page.locator('.stamp-verdict').textContent();
      expect(verdict).toBe(strings.a11y.stamp('RECOVERED_WITH_WARNINGS'));
      expect(verdict).toContain('RECOVERED');
      expect(await page.locator('.stamp').textContent()).toBe(
        strings.verdict.RECOVERED_WITH_WARNINGS,
      );

      const table = page.locator('.row-preview__table');
      expect(await table.locator('caption').textContent()).toBe(strings.preview.caption(2, 2));
      const body = (await table.locator('tbody').textContent()) ?? '';
      expect(body).toContain('Sarah');
      expect(body).toContain('John');

      const expected = expectedPeopleSet();

      // ZIP.
      const zipButton = page.locator('.download-panel__button--zip');
      const [zipDownload] = await Promise.all([page.waitForEvent('download'), zipButton.click()]);
      expect(zipDownload.suggestedFilename()).toBe('PEOPLE.exhumed.zip');
      const zipPath = join(tempDir, 'PEOPLE.exhumed.zip');
      await zipDownload.saveAs(zipPath);
      expect(statSync(zipPath).size).toBeGreaterThan(0);
      const zipBytes = new Uint8Array(readFileSync(zipPath));
      expect(Array.from(zipBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
      const read = readZip(zipBytes);
      expect(read.errors).toEqual([]);
      expect(read.entries).toHaveLength(3);
      expect(read.entries.map((e) => e.name).sort()).toEqual([...expected.keys()].sort());

      // One single file, byte-equal to what the CLI path produces.
      const reportButton = page.getByRole('button', { name: /^Download PEOPLE\.report\.txt/ });
      const [fileDownload] = await Promise.all([
        page.waitForEvent('download'),
        reportButton.click(),
      ]);
      expect(fileDownload.suggestedFilename()).toBe('PEOPLE.report.txt');
      const reportPath = join(tempDir, 'PEOPLE.report.txt');
      await fileDownload.saveAs(reportPath);
      const got = new Uint8Array(readFileSync(reportPath));
      const want = expected.get('PEOPLE.report.txt');
      expect(want).toBeDefined();
      expect(Buffer.compare(got, want ?? new Uint8Array())).toBe(0);

      await collectViolations(page, probe);
      expect(probe.requests.filter((u) => !u.startsWith(origin) && !u.startsWith('blob:'))).toEqual(
        [],
      );
      expect(probe.consoleErrors).toEqual([]);
      expect(probe.violations).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('selects a second Access table with the keyboard alone', async () => {
    const { page, probe } = await openApp(context);
    try {
      await page.getByLabel(strings.a11y.intakeFile, { exact: true }).setInputFiles(ACCESS_FILE);
      await page.getByRole('button', { name: strings.intake.startButton, exact: true }).click();
      await page.locator('.stamp-verdict').waitFor({ timeout: 60_000 });

      const entries = page.locator('.table-list__entry');
      expect(await entries.count()).toBeGreaterThan(1);
      const first = entries.nth(0);
      const second = entries.nth(1);
      expect(await first.getAttribute('aria-pressed')).toBe('true');
      const before = await page.locator('.row-preview__table caption').textContent();
      const beforeHtml = await page.locator('.row-preview__table').innerHTML();

      await first.focus();
      await page.keyboard.press('Tab');
      expect(await second.evaluate((el) => el === document.activeElement)).toBe(true);
      await page.keyboard.press('Enter');

      await page.waitForFunction(
        () =>
          document.querySelectorAll('.table-list__entry')[1]?.getAttribute('aria-pressed') ===
          'true',
      );
      expect(await first.getAttribute('aria-pressed')).toBe('false');
      await page.waitForFunction(
        (html) => document.querySelector('.row-preview__table')?.innerHTML !== html,
        beforeHtml,
      );
      const after = await page.locator('.row-preview__table caption').textContent();
      expect(after).toBeTruthy();
      // The caption reports row counts; the table content differs even when the counts match.
      if (before === after)
        expect(await page.locator('.row-preview__table').innerHTML()).not.toBe(beforeHtml);
      else expect(after).not.toBe(before);

      await collectViolations(page, probe);
      expect(probe.consoleErrors).toEqual([]);
      expect(probe.violations).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('has no serious or critical axe violation, and reflows at 320 px', async () => {
    // The page CSP (script-src 'self') blocks injected inline scripts, so axe runs in a context
    // that bypasses it. The other tests keep the CSP in force and assert no violation.
    const axeContext = await browser.newContext({ bypassCSP: true });
    const { page } = await openApp(axeContext);
    try {
      await startDbfRun(page);

      const axePath = createRequire(import.meta.url).resolve('axe-core');
      await page.addScriptTag({
        content: readFileSync(join(dirname(axePath), 'axe.min.js'), 'utf8'),
      });
      const violations = await page.evaluate(async () => {
        const axe = (
          window as unknown as {
            axe: {
              run: () => Promise<{
                violations: Array<{
                  id: string;
                  impact?: string | null;
                  nodes: Array<{ target: unknown; any: Array<{ message: string }> }>;
                }>;
              }>;
            };
          }
        ).axe;
        const result = await axe.run();
        return result.violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => ({
            id: v.id,
            impact: v.impact,
            nodes: v.nodes.map((n) => ({
              target: JSON.stringify(n.target),
              message: n.any.map((a) => a.message).join('; '),
            })),
          }));
      });
      expect(violations).toEqual([]);

      await page.setViewportSize({ width: 320, height: 800 });
      const widths = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(widths.inner).toBe(320);
      expect(widths.doc).toBeLessThanOrEqual(320);
      expect(widths.body).toBeLessThanOrEqual(320);
    } finally {
      await page.close();
      await axeContext.close();
    }
  });
});
