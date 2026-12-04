// Output verification: ffprobe parsing, stream checks, duration limit, frame extraction.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const execFileAsync = promisify(execFile);

export const DURATION_LIMIT_SEC = 180;

/**
 * Run ffprobe on a file and return the parsed JSON.
 * @param {string} file
 * @returns {Promise<unknown>}
 */
export async function runFfprobe(file) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

/**
 * Convert raw ffprobe JSON into a ProbeResult.
 * @param {unknown} raw
 * @returns {{ durationSec: number, streams: Array<{ codecType: string, codecName: string, width?: number, height?: number }> }}
 */
export function parseProbe(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const format = obj.format && typeof obj.format === 'object' ? obj.format : {};
  const rawStreams = Array.isArray(obj.streams) ? obj.streams : [];
  // ffprobe reports duration as a string. Numbers are accepted; anything else is 0.
  const rawDuration =
    typeof format.duration === 'string'
      ? Number.parseFloat(format.duration)
      : typeof format.duration === 'number'
        ? format.duration
        : 0;
  const durationSec = Number.isFinite(rawDuration) ? rawDuration : 0;
  const text = (v) => (typeof v === 'string' ? v : '');
  const streams = rawStreams.map((s) => {
    const entry = s && typeof s === 'object' ? s : {};
    const out = {
      codecType: text(entry.codec_type),
      codecName: text(entry.codec_name),
    };
    if (typeof entry.width === 'number') out.width = entry.width;
    if (typeof entry.height === 'number') out.height = entry.height;
    return out;
  });
  return { durationSec, streams };
}

/**
 * Pure stream check. Returns names of failed checks; empty means all passed.
 * @param {{ durationSec: number, streams: Array<{ codecType: string, codecName: string, width?: number, height?: number }> }} probe
 * @returns {string[]}
 */
export function checkStreams(probe) {
  const failed = [];
  const video = probe.streams.filter((s) => s.codecType === 'video');
  const audio = probe.streams.filter((s) => s.codecType === 'audio');
  if (!video.some((s) => s.codecName === 'h264')) failed.push('h264-video-stream');
  if (audio.length === 0) failed.push('audio-stream');
  if (!video.some((s) => s.width === 1920 && s.height === 1080))
    failed.push('resolution-1920x1080');
  return failed;
}

/**
 * Duration-limit check. Returns an error message when the limit is reached, otherwise null.
 * @param {number} durationSec
 * @param {number} [limitSec]
 * @returns {string | null}
 */
export function checkDuration(durationSec, limitSec = DURATION_LIMIT_SEC) {
  if (durationSec >= limitSec) {
    return `Video duration ${durationSec.toFixed(1)} s is at or over the ${limitSec}-second limit.`;
  }
  return null;
}

/**
 * Extract a single PNG frame at the given time.
 * @param {string} videoPath
 * @param {number} atSec
 * @param {string} outPngPath
 * @returns {Promise<void>}
 */
export async function extractFrame(videoPath, atSec, outPngPath) {
  await mkdir(dirname(outPngPath), { recursive: true });
  await execFileAsync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-ss',
    String(atSec),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    outPngPath,
  ]);
}

/**
 * Probe the video, print duration/streams/resolution, run checks, and return failures.
 * @param {string} videoPath
 * @returns {Promise<{ probe: ReturnType<typeof parseProbe>, failures: string[] }>}
 */
export async function verifyVideo(videoPath) {
  const probe = parseProbe(await runFfprobe(videoPath));
  console.log(`Duration: ${probe.durationSec.toFixed(2)} s`);
  for (const s of probe.streams) {
    const size = s.width && s.height ? ` ${s.width}x${s.height}` : '';
    console.log(`Stream: ${s.codecType} ${s.codecName}${size}`);
  }
  const failures = checkStreams(probe);
  const durationFailure = checkDuration(probe.durationSec);
  if (durationFailure) failures.push(durationFailure);
  return { probe, failures };
}
