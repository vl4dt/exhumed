// Renders one scene's narration to a WAV file with `say`, then measures it with `ffprobe`.
// Arguments are always passed as arrays; the text travels through a temp file (`say -f`).
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { parseInstalledVoices } from './voice.mjs';

const run = promisify(execFile);

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Reads the optional speaking rate (words per minute) from DEMO_RATE.
 * Returns undefined when unset, so the voice keeps its natural rate.
 */
export function readRate(env = process.env) {
  const raw = env.DEMO_RATE;
  if (raw === undefined || raw.trim() === '') return undefined;
  const rate = Number(raw);
  if (!Number.isInteger(rate) || rate < 1 || rate > 1000) {
    throw new Error(
      `DEMO_RATE must be an integer from 1 to 1000 words per minute; found "${raw}".`,
    );
  }
  return rate;
}

/**
 * @param {{ id: string, text: string }} scene
 * @param {string} voice
 * @param {string} outDir
 * @returns {Promise<{ id: string, path: string, durationSec: number }>}
 */
export async function renderScene(scene, voice, outDir) {
  if (!SAFE_ID.test(scene.id)) {
    throw new Error(`Scene id "${scene.id}" is not usable as a file name.`);
  }
  if (typeof scene.text !== 'string' || scene.text.trim() === '') {
    throw new Error(`Scene "${scene.id}" has empty narration text.`);
  }
  const rate = readRate();

  // `say -v <unknown>` silently uses the default system voice, so check first.
  let listing = '';
  try {
    listing = (await run('say', ['-v', '?'])).stdout;
  } catch (err) {
    throw new Error(`Could not list installed voices: ${errorText(err)}`);
  }
  if (!parseInstalledVoices(listing).includes(voice)) {
    throw new Error(
      `Voice "${voice}" is not installed; refusing to render scene "${scene.id}" with another voice.`,
    );
  }

  await mkdir(outDir, { recursive: true });
  const path = join(outDir, `${scene.id}.wav`);
  const workDir = await mkdtemp(join(tmpdir(), 'exhumed-say-'));
  try {
    const textFile = join(workDir, 'text.txt');
    await writeFile(textFile, scene.text, 'utf8');

    const args = ['-v', voice];
    if (rate !== undefined) args.push('-r', String(rate));
    args.push('-f', textFile, '-o', path, '--file-format=WAVE', '--data-format=LEI16@48000');
    try {
      await run('say', args);
    } catch (err) {
      throw new Error(
        `say failed for scene "${scene.id}" with voice "${voice}": ${errorText(err)}`,
      );
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }

  let size = 0;
  try {
    size = (await stat(path)).size;
  } catch {
    // reported below
  }
  if (size === 0) {
    throw new Error(`say produced no audio file for scene "${scene.id}" at ${path}.`);
  }

  let durationSec = Number.NaN;
  try {
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      path,
    ]);
    durationSec = Number.parseFloat(JSON.parse(stdout)?.format?.duration);
  } catch (err) {
    throw new Error(`ffprobe failed for scene "${scene.id}" at ${path}: ${errorText(err)}`);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(
      `Audio for scene "${scene.id}" at ${path} has no measurable duration (found ${durationSec}).`,
    );
  }

  return { id: scene.id, path, durationSec };
}

function errorText(err) {
  if (err && typeof err === 'object') {
    const stderr = 'stderr' in err && typeof err.stderr === 'string' ? err.stderr.trim() : '';
    if (stderr) return stderr;
    if ('message' in err && typeof err.message === 'string') return err.message;
  }
  return String(err);
}
