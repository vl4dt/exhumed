// Assembles the final MP4: delays each narration clip to its timeline start,
// mixes, normalizes loudness, transcodes the recorded WebM and muxes.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Pure. One adelay filter per timeline entry, in timeline order.
 * Delay in milliseconds is Math.round(startSec * 1000), applied to all channels.
 * @param {Array<{id: string, startSec: number, durationSec: number}>} timeline
 * @returns {string[]}
 */
export function buildAdelayArgs(timeline) {
  return timeline.map((entry) => `adelay=${Math.round(entry.startSec * 1000)}:all=1`);
}

/**
 * Pure. Builds the ffmpeg argument array. Input 0 is the WebM; inputs 1..n are
 * the narration clips in timeline order.
 * @param {string} webmPath
 * @param {Array<{id: string, startSec: number, durationSec: number}>} timeline
 * @param {Map<string, string>} audioPaths
 * @param {string} outPath
 * @returns {string[]}
 */
export function buildFfmpegArgs(webmPath, timeline, audioPaths, outPath) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', webmPath];
  for (const entry of timeline) {
    const path = audioPaths.get(entry.id);
    if (path === undefined) {
      throw new Error(`No audio file for scene "${entry.id}".`);
    }
    args.push('-i', path);
  }
  const delays = buildAdelayArgs(timeline);
  const n = timeline.length;
  const filters = ['[0:v]fps=30,scale=1920:1080,setsar=1,format=yuv420p[v]'];
  if (n === 0) {
    filters.push('anullsrc=r=48000:cl=stereo,apad[a]');
  } else {
    delays.forEach((delay, i) => filters.push(`[${i + 1}:a]${delay}[d${i}]`));
    const labels = delays.map((_, i) => `[d${i}]`).join('');
    filters.push(
      `${labels}amix=inputs=${n}:normalize=0:duration=longest,` +
        `loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad[a]`,
    );
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[v]',
    '-map',
    '[a]',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-shortest',
  );
  const end = endSec(timeline);
  if (end !== null) args.push('-t', end.toFixed(3));
  args.push('-movflags', '+faststart', outPath);
  return args;
}

/** Seconds of tail kept after the last narration clip ends. */
export const TAIL_SEC = 2.5;

/**
 * Pure. Output length: last scene start + its narration + the tail. Null for an empty timeline.
 * @param {Array<{startSec: number, durationSec: number}>} timeline
 * @returns {number | null}
 */
export function endSec(timeline) {
  const last = timeline[timeline.length - 1];
  return last === undefined ? null : last.startSec + last.durationSec + TAIL_SEC;
}

/**
 * @param {string} webmPath
 * @param {Array<{id: string, startSec: number, durationSec: number}>} timeline
 * @param {Map<string, string>} audioPaths scene id -> audio file
 * @param {string} outPath
 * @returns {Promise<void>}
 */
export async function assemble(webmPath, timeline, audioPaths, outPath) {
  const args = buildFfmpegArgs(webmPath, timeline, audioPaths, outPath);
  mkdirSync(dirname(outPath), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(undefined);
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });
}
