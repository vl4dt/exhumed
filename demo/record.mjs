// Entry point for `npm run demo:video`. Developer tool; never shipped.
// Pipeline: voice check, narration lint, audio render, timeline estimate, recording,
// assembly, captions, verification. Exits non-zero with a one-line reason on any failure.

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { assemble } from './lib/assemble.mjs';
import { lintNarration } from './lib/lint.mjs';
import { renderScene } from './lib/narrate.mjs';
import { record } from './lib/recorder.mjs';
import { buildSrt } from './lib/srt.mjs';
import { computeTimeline } from './lib/timeline.mjs';
import { checkDuration, extractFrame, verifyVideo } from './lib/verify.mjs';
import { parseInstalledVoices, resolveVoice, voiceRequestFromEnv } from './lib/voice.mjs';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const OUT_DIR = join(here, 'out');
const FRAMES_DIR = join(OUT_DIR, 'frames');
const AUDIO_DIR = join(here, '.scratch', 'audio');
const VIDEO_PATH = join(OUT_DIR, 'exhumed-demo.mp4');
const CAPTION_PATH = join(OUT_DIR, 'exhumed-demo.srt');

class PipelineError extends Error {}

const rel = (p) => relative(root, p);

async function installedVoices() {
  try {
    const { stdout } = await execFileAsync('say', ['-v', '?']);
    return parseInstalledVoices(stdout);
  } catch (err) {
    throw new PipelineError(
      `Could not list installed voices with "say -v '?'": ${err instanceof Error ? err.message : err}`,
    );
  }
}

async function main() {
  // 1. Voice. Fails before any build, server or render.
  const { requested, fallback } = voiceRequestFromEnv(process.env);
  const resolution = resolveVoice(await installedVoices(), requested, fallback);
  if (!resolution.ok) {
    const tried = resolution.tried.map((v) => `"${v}"`).join(', ');
    throw new PipelineError(
      `Narration voice not installed. Tried: ${tried}.\n` +
        'Install one under System Settings > Accessibility > Spoken Content > System voice > Manage Voices.',
    );
  }
  const voice = resolution.voice;

  // 2. Narration lint. Fails before any audio is rendered.
  const scenes = JSON.parse(readFileSync(join(here, 'narration.json'), 'utf8'));
  const findings = lintNarration(scenes);
  if (findings.length > 0) {
    const lines = findings.map(
      (f) => `  scene "${f.sceneId}", offset ${f.index}: ${f.kind} "${f.text}"`,
    );
    throw new PipelineError(`Narration violates the tone rules:\n${lines.join('\n')}`);
  }

  // 3. Narration audio and durations.
  rmSync(AUDIO_DIR, { recursive: true, force: true });
  mkdirSync(AUDIO_DIR, { recursive: true });
  const rendered = [];
  for (const scene of scenes) {
    console.log(`Rendering narration: ${scene.id}`);
    rendered.push(await renderScene(scene, voice, AUDIO_DIR));
  }
  const audioPaths = new Map(rendered.map((r) => [r.id, r.path]));
  const durations = rendered.map((r) => ({ id: r.id, durationSec: r.durationSec }));

  // 4. Estimate only. The recorder's real offsets decide placement.
  const estimate = computeTimeline(durations);
  const last = estimate[estimate.length - 1];
  const estimateEnd = last === undefined ? 0 : last.startSec + last.durationSec;
  const early = checkDuration(estimateEnd);
  if (early !== null) throw new PipelineError(`${early} (estimated from narration length)`);

  // 5. Recording.
  console.log('Recording the web app.');
  const { webmPath, startOffsetList } = await record(scenes, durations);
  const durationById = new Map(durations.map((d) => [d.id, d.durationSec]));
  const timeline = startOffsetList.map((s) => ({
    id: s.id,
    startSec: s.startSec,
    durationSec: durationById.get(s.id) ?? 0,
  }));

  // 6. Assembly.
  mkdirSync(OUT_DIR, { recursive: true });
  console.log('Assembling the video.');
  await assemble(webmPath, timeline, audioPaths, VIDEO_PATH);

  // 7. Captions, from the same timeline as the audio.
  const textsById = new Map(scenes.map((s) => [s.id, s.text]));
  writeFileSync(CAPTION_PATH, buildSrt(timeline, textsById), 'utf8');

  // 8. Verification and frames.
  const { probe, failures } = await verifyVideo(VIDEO_PATH);
  if (failures.length > 0) {
    throw new PipelineError(`Verification failed: ${failures.join('; ')}`);
  }
  rmSync(FRAMES_DIR, { recursive: true, force: true });
  // Capture near the end of each scene's span, after its actions have run.
  for (const [i, entry] of timeline.entries()) {
    const next = timeline[i + 1];
    const spanEnd = Math.min(
      next === undefined ? probe.durationSec : next.startSec,
      probe.durationSec,
    );
    const at = Math.max(entry.startSec + 0.5, spanEnd - 0.75);
    await extractFrame(VIDEO_PATH, at, join(FRAMES_DIR, `${entry.id}.png`));
  }

  console.log('');
  console.log(`Voice: ${voice}`);
  console.log(`Duration: ${probe.durationSec.toFixed(1)} s`);
  console.log(`Video: ${rel(VIDEO_PATH)}`);
  console.log(`Captions: ${rel(CAPTION_PATH)}`);
  console.log(`Frames: ${rel(FRAMES_DIR)}/ (${timeline.length} files)`);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`demo:video failed. ${message}`);
  process.exit(1);
});
