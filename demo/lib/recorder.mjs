// Records the scripted walkthrough of the real web app plus the local card pages as one
// continuous WebM. Never ships; developer tool only.
//
//   record(scenes, durations, options?) -> { webmPath, startOffsets, startOffsetList }
//
// `scenes`     the parsed demo/narration.json (id, text, actions).
// `durations`  seconds of narration per scene, as an array in scene order, an object keyed by
//              scene id, or an array of { id, durationSec }.
// `startOffsets` maps scene id to the start of the scene in seconds from the start of the video.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildCards, CARD_DIR } from './cards/build-cards.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const webDir = join(root, 'packages/web');
const VIDEO_DIR = join(root, 'demo/.scratch/video');
const PORT = 4173;
const APP_URL = `http://127.0.0.1:${PORT}/`;
const ELEMENT_TIMEOUT_MS = 60_000;
const PAD_MS = 400;
const WORKER_ROUTE = /exhume\.worker[^/]*\.js(\?.*)?$/;
const WORKER_DELAY_MS = 6000;
const VIEWPORT = { width: 1920, height: 1080 };

const SAMPLES = {
  'testV2007.accdb': ['samples/access/jackcess/testV2007.accdb'],
  'SHOWDATA.DBF': ['samples/dbf/codebase/SHOWDATA.DBF'],
  'PEOPLE.DBF': ['samples/dbf/codebase/PEOPLE.DBF', 'samples/dbf/codebase/PEOPLE.FPT'],
  'ne_110m_admin_0_countries.dbf': ['samples/dbf/natural-earth/ne_110m_admin_0_countries.dbf'],
};

const CARD_FILES = {
  title: 'title.html',
  cli: 'cli.html',
  mcp: 'mcp.html',
  'kiro-tree': 'kiro-story.html',
  closing: 'closing.html',
};

// Texts come from the web app's own strings so the selectors follow the product.
const UI = {
  intakeFile: 'Choose file: input table',
  intakeMemo: 'Choose memo file: .dbt or .fpt',
  start: 'Start',
  startOver: 'Start over',
  cancel: 'Cancel',
  pick: 'Choose file',
  memoPick: 'Choose memo file',
  cancelledPrefix: 'Run cancelled for',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Preview server

function portOpen() {
  return new Promise((res) => {
    const s = createConnection({ port: PORT, host: '127.0.0.1' });
    s.once('connect', () => {
      s.destroy();
      res(true);
    });
    s.once('error', () => res(false));
  });
}

function run(cmd, args, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.once('error', rej);
    p.once('close', (code) =>
      code === 0 ? res() : rej(new Error(`${cmd} ${args.join(' ')} exited ${code}\n${out}`)),
    );
  });
}

async function startPreview() {
  if (await portOpen()) throw new Error(`Port ${PORT} is already in use. Stop that process first.`);
  await run('npm', ['run', 'build', '-w', '@exhumed/web'], root);
  const child = spawn(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: webDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  let exited = false;
  child.once('exit', () => (exited = true));
  const stop = () => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  };
  const deadline = Date.now() + 30_000;
  while (!(await portOpen())) {
    if (exited) throw new Error(`vite preview exited early:\n${log}`);
    if (Date.now() > deadline) {
      stop();
      throw new Error(`vite preview did not answer on port ${PORT} within 30 s:\n${log}`);
    }
    await sleep(200);
  }
  return stop;
}

// ---------------------------------------------------------------------------
// Overlay injected into every page: cursor dot and click mark. Styled through CSSOM so the
// app's Content-Security-Policy does not block it.

function overlayScript() {
  const install = () => {
    if (document.getElementById('demo-cursor')) return;
    const dot = document.createElement('div');
    dot.id = 'demo-cursor';
    dot.style.cssText =
      'position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;' +
      'background:rgba(214,64,40,0.85);border:3px solid #fff;box-shadow:0 0 0 2px #222,0 2px 8px rgba(0,0,0,.5);' +
      'z-index:2147483647;pointer-events:none;display:none';
    document.documentElement.appendChild(dot);
    const move = (e) => {
      dot.style.display = 'block';
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener(
      'mousedown',
      (e) => {
        move(e);
        const ring = document.createElement('div');
        ring.style.cssText =
          `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:20px;height:20px;margin:-10px 0 0 -10px;` +
          'border-radius:50%;border:4px solid #d64028;z-index:2147483646;pointer-events:none;' +
          'transition:transform .6s ease-out,opacity .6s ease-out;opacity:1;transform:scale(1)';
        document.documentElement.appendChild(ring);
        requestAnimationFrame(() => {
          ring.style.transform = 'scale(4)';
          ring.style.opacity = '0';
        });
        setTimeout(() => ring.remove(), 700);
      },
      true,
    );
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
}

// ---------------------------------------------------------------------------
// Durations

function durationFor(durations, scene, index) {
  let d;
  if (Array.isArray(durations)) {
    const e = durations[index];
    d = typeof e === 'number' ? e : e?.durationSec;
  } else d = durations?.[scene.id];
  if (typeof d === 'object' && d !== null) d = d.durationSec;
  if (typeof d !== 'number' || !Number.isFinite(d) || d < 0)
    throw new Error(`No narration duration for scene "${scene.id}".`);
  return d;
}

// ---------------------------------------------------------------------------

/**
 * @param {Array<{id:string,text:string,actions:string[]}>} scenes
 * @param {number[]|Record<string,number>|Array<{id:string,durationSec:number}>} durations
 * @param {{ headless?: boolean }} [options]
 * @returns {Promise<{webmPath:string, startOffsets:Record<string,number>, startOffsetList:Array<{id:string,startSec:number}>}>}
 */
export async function record(scenes, durations, options = {}) {
  rmSync(VIDEO_DIR, { recursive: true, force: true });
  mkdirSync(VIDEO_DIR, { recursive: true });
  buildCards();

  let stopPreview = null;
  let browser = null;
  const onSignal = () => {
    stopPreview?.();
    process.exit(130);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    stopPreview = await startPreview();
    browser = await chromium.launch({ headless: options.headless ?? true });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      acceptDownloads: true,
      recordVideo: { dir: VIDEO_DIR, size: VIEWPORT },
    });
    context.setDefaultTimeout(ELEMENT_TIMEOUT_MS);
    await context.addInitScript(overlayScript);
    const page = await context.newPage();
    // Playwright's video starts when the page is created.
    const t0 = performance.now();
    const now = () => (performance.now() - t0) / 1000;

    const requests = [];
    page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), status: null }));
    page.on('response', (res) => {
      const entry = requests.find(
        (q) => q.status === null && q.url === res.url() && q.method === res.request().method(),
      );
      if (entry !== undefined) entry.status = res.status();
    });
    const mouse = { x: 960, y: 540 };
    let currentCard = null;

    const startOffsets = {};
    const startOffsetList = [];
    let sceneId = '';
    let actionName = '';

    const guard = async (fn) => {
      try {
        return await fn();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`Scene "${sceneId}", action "${actionName}": ${msg}`, { cause: e });
      }
    };

    const glide = async (locator) => {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (box === null) throw new Error('element has no bounding box');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y, { steps: 30 });
      mouse.x = x;
      mouse.y = y;
      await sleep(350);
    };
    const clickOn = async (locator) => {
      await locator.waitFor({ state: 'visible' });
      await glide(locator);
      await page.mouse.down();
      await sleep(80);
      await page.mouse.up();
      await sleep(300);
    };
    const smoothScrollTo = async (locator) => {
      await locator.waitFor({ state: 'attached' });
      await locator.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await sleep(1500);
    };

    const showCard = async (name) => {
      if (currentCard === name) return;
      const file = CARD_FILES[name];
      if (file === undefined) throw new Error(`unknown card "${name}"`);
      const path = join(CARD_DIR, file);
      if (!existsSync(path)) throw new Error(`card page missing: ${path}`);
      await page.goto(`file://${path}`);
      await page.evaluate(() => document.fonts.ready);
      // The cursor dot stays hidden on cards: it appears only after a pointer move.
      currentCard = name;
    };

    const gotoApp = async () => {
      if (currentCard === 'app') return;
      // The request list covers the app page only, not the earlier card pages.
      requests.length = 0;
      await page.goto(APP_URL);
      await page.locator('h1').first().waitFor();
      await page.mouse.move(mouse.x, mouse.y);
      currentCard = 'app';
    };

    const selectFile = async (name) => {
      const paths = SAMPLES[name];
      if (paths === undefined) throw new Error(`no sample registered for "${name}"`);
      await gotoApp();
      const startOver = page.getByRole('button', { name: UI.startOver, exact: true });
      if (await startOver.isVisible()) await clickOn(startOver);
      await glide(page.locator('.intake-tray__button').first());
      await page.getByLabel(UI.intakeFile, { exact: true }).setInputFiles(join(root, paths[0]));
      if (paths[1] !== undefined) {
        const memo = page.getByLabel(UI.intakeMemo, { exact: true });
        await memo.waitFor({ state: 'attached' });
        await glide(page.locator('.intake-tray__button').nth(1));
        await memo.setInputFiles(join(root, paths[1]));
      }
      await sleep(900);
    };

    const showNetwork = async () => {
      const shown = requests.filter((q) => !q.url.startsWith('data:'));
      const external = shown.filter(
        (q) => !q.url.startsWith(APP_URL) && !q.url.startsWith('blob:'),
      );
      await page.evaluate(
        ({ rows, ext }) => {
          const p = document.createElement('div');
          p.id = 'demo-network';
          p.style.cssText =
            'position:fixed;left:0;right:0;bottom:0;height:340px;background:#f6f1e7;color:#222;' +
            'font:22px/1.5 Georgia,serif;padding:16px 28px;z-index:2147483000;' +
            'border-top:4px solid #222;overflow:hidden';
          const h = document.createElement('div');
          h.style.cssText = 'font-weight:700;margin-bottom:4px';
          h.textContent = 'Requests made by this page, recorded by the test browser';
          p.appendChild(h);
          const s = document.createElement('div');
          s.style.cssText = 'margin-bottom:8px';
          s.textContent = `${rows.length} requests recorded, ${ext} to another address`;
          p.appendChild(s);
          for (const q of rows.slice(0, 7)) {
            const r = document.createElement('div');
            r.style.cssText = 'font-family:ui-monospace,Menlo,monospace;font-size:20px';
            r.textContent = `${q.method} ${q.url}${q.status === null ? '' : ` (status ${q.status})`}`;
            p.appendChild(r);
          }
          document.body.appendChild(p);
        },
        { rows: shown, ext: external.length },
      );
    };
    const hideNetwork = () =>
      page.evaluate(() => document.getElementById('demo-network')?.remove());

    const perform = async (action) => {
      const [kind, arg] = action.split(/:(.*)/s);
      switch (`${kind}`) {
        case 'card':
          return showCard(arg);
        case 'goto':
          if (arg !== 'app') throw new Error(`unknown target "${arg}"`);
          return gotoApp();
        case 'devtools':
          await sleep(600);
          return showNetwork();
        case 'select':
          return selectFile(arg);
        case 'click':
          if (arg === 'start')
            return clickOn(page.getByRole('button', { name: UI.start, exact: true }));
          if (arg === 'cancel')
            return clickOn(page.getByRole('button', { name: UI.cancel, exact: true }));
          throw new Error(`unknown button "${arg}"`);
        case 'wait':
          if (arg === 'stamp') {
            await page.locator('.stamp-verdict').waitFor({ state: 'visible' });
            return smoothScrollTo(page.locator('.stamp-block'));
          }
          if (arg === 'cancelled-status') {
            const status = page
              .locator('.run-status__text')
              .filter({ hasText: UI.cancelledPrefix });
            await status.waitFor({ state: 'visible' });
            return smoothScrollTo(status);
          }
          throw new Error(`unknown wait "${arg}"`);
        case 'scroll':
          if (arg !== 'diagnostics') throw new Error(`unknown scroll "${arg}"`);
          await sleep(1200);
          // Prefer a report that lists diagnostics over one that states none were raised.
          await page
            .locator('.diagnostic-list, .diagnostic-list__empty')
            .first()
            .waitFor({ state: 'attached' });
          if ((await page.locator('.diagnostic-list__item').count()) > 0)
            return smoothScrollTo(page.locator('.diagnostic-list').first());
          return smoothScrollTo(page.locator('.diagnostic-list__empty').first());
        case 'show': {
          if (arg !== 'zip') throw new Error(`unknown show "${arg}"`);
          const zip = page.locator('.download-panel__button--zip');
          await zip.waitFor({ state: 'visible' });
          await smoothScrollTo(zip);
          await glide(zip);
          await sleep(500);
          const dl = page.waitForEvent('download', { timeout: ELEMENT_TIMEOUT_MS });
          await clickOn(zip);
          await dl;
          return sleep(800);
        }
        default:
          throw new Error(`unknown action "${action}"`);
      }
    };

    for (let i = 0; i < scenes.length; i += 1) {
      const scene = scenes[i];
      const durationSec = durationFor(durations, scene, i);
      sceneId = scene.id;
      const start = now();
      startOffsets[scene.id] = start;
      startOffsetList.push({ id: scene.id, startSec: start });
      // Cancel must be clickable. The worker script is held back for a few seconds so the run
      // is still in progress when the pointer arrives. The product code is untouched.
      const delayWorker = scene.actions.includes('click:cancel');
      if (delayWorker) {
        await page.route(WORKER_ROUTE, async (route) => {
          await sleep(WORKER_DELAY_MS);
          await route.continue().catch(() => {});
        });
      }
      // The app reuses its worker between runs, so load the page afresh for the delay to apply.
      if (delayWorker) currentCard = null;
      for (const action of scene.actions) {
        actionName = action;
        await guard(() => perform(action));
      }
      if (delayWorker) await page.unroute(WORKER_ROUTE);
      actionName = 'hold';
      const holdUntil = start + durationSec + PAD_MS / 1000;
      const remaining = holdUntil - now();
      if (remaining > 0) await sleep(remaining * 1000);
      if (scene.actions.includes('devtools:network')) await hideNetwork();
    }

    const video = page.video();
    await context.close();
    const saved = video === null ? null : await video.path();
    const files = readdirSync(VIDEO_DIR).filter((f) => f.endsWith('.webm'));
    const found = saved ?? (files[0] === undefined ? null : join(VIDEO_DIR, files[0]));
    if (found === null) throw new Error('Chromium wrote no video file.');
    const webmPath = join(VIDEO_DIR, 'recording.webm');
    if (found !== webmPath) renameSync(found, webmPath);
    return { webmPath, startOffsets, startOffsetList };
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    if (browser !== null) await browser.close().catch(() => {});
    stopPreview?.();
  }
}
