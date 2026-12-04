# Design Document

## Overview

`demo/` is a standalone developer tool, outside the npm workspaces list in the root `package.json`. It is never built by `npm run build` and never published. `npm run demo:video` at the repository root runs `node demo/record.mjs`, which:

1. Checks the narration voice is installed (fails fast, before any build or server).
2. Lints `demo/narration.json` against the tone rules.
3. Renders each scene's narration with `say`, measuring each clip's duration with `ffprobe`.
4. Builds and serves the web app, launches Chromium through Playwright, and records the scripted walkthrough plus local HTML title/terminal cards, producing a WebM and a list of scene start times.
5. Computes a timeline, assembles narration audio against that timeline, and muxes video and audio into the final MP4 with `ffmpeg`.
6. Writes the SRT caption file from the timeline and narration text.
7. Verifies the MP4 with `ffprobe` and extracts one frame per scene.

Everything is plain Node (v25) ESM (`.mjs`) using only `node:*` built-ins plus the repository's existing `playwright` dev dependency (hoisted to the root `node_modules`, already used by `packages/web`). No package.json in `demo/` and no new dependencies anywhere. `ffmpeg`, `ffprobe` and `say` are invoked as external processes with `node:child_process`.

## Architecture

The pipeline is a single linear script (`demo/record.mjs`) that calls into pure, independently testable modules under `demo/lib/`. No module performs process I/O except `narrate.mjs` (spawns `say`/`ffprobe`), `recorder.mjs` (spawns `vite preview`, drives Playwright), `assemble.mjs` (spawns `ffmpeg`) and `verify.mjs` (spawns `ffprobe`/`ffmpeg`). Every other module — `voice.mjs`'s `resolveVoice`, `lint.mjs`, `timeline.mjs`, `srt.mjs`'s formatting functions, and `assemble.mjs`'s `buildAdelayArgs`, and `verify.mjs`'s `checkStreams` — is a pure function of plain data, which is what the Correctness Properties section tests.

```
record.mjs
  -> voice.mjs        (fails fast if no voice)
  -> lint.mjs          (fails fast if narration violates tone rules)
  -> narrate.mjs        (say + ffprobe per scene -> durations)
  -> timeline.mjs        (durations -> non-overlapping timeline)
  -> recorder.mjs          (build+serve web app, drive Chromium, record WebM + scene start offsets)
  -> assemble.mjs           (timeline + audio + WebM -> MP4)
  -> srt.mjs                 (timeline + narration text -> SRT)
  -> verify.mjs                (MP4 -> ffprobe checks + extracted frames)
```

## Module layout

```
demo/
  record.mjs            entry point, orchestrates the pipeline, exits non-zero on failure
  narration.json         ordered list of scenes: {id, text, actions}
  lib/
    voice.mjs             DEMO_VOICE / fallback resolution, say -v '?' parsing
    lint.mjs               narration tone linter (exclamation marks, banned terms)
    narrate.mjs            say + ffprobe wrapper, renders one aiff per scene
    timeline.mjs            pure timeline computation from scene durations
    srt.mjs                 pure SRT timestamp formatting and cue building
    recorder.mjs           Playwright recording of the web app and HTML cards
    cards/                 local HTML files for title, closing, CLI and MCP cards
    assemble.mjs            ffmpeg invocation building (adelay args, concat, mux, loudnorm)
    verify.mjs               ffprobe result checks and frame extraction
  test/
    timeline.property.test.ts
    srt.property.test.ts
    lint.property.test.ts
    voice.test.ts
    assemble.test.ts
  out/                     generated: exhumed-demo.mp4, exhumed-demo.srt, frames/ (gitignored)
  .scratch/                generated: per-scene aiff/webm files (gitignored)
```

`demo/test/` runs under the root vitest/fast-check dev dependencies (already installed at the workspace root for `packages/web`); no per-package `package.json` is needed since the files are plain `.ts` run via `vitest --run demo/test`.

## Shell execution note for task executors

This note exists because the shell tool used to execute tasks in this environment returns "Exit Code: -1" after roughly 5 to 10 seconds even when the underlying command is still running (builds, Playwright recording, ffmpeg encodes all take longer than that).

Executors MUST use this pattern for any command expected to run longer than a few seconds:

```
mkdir -p tmp
( <cmd> > tmp/x.log 2>&1 ; echo $? > tmp/x.exit ) &
```

Then poll in a loop, waiting between checks, rather than re-running the command:

```
for i in 1 2 3 4; do [ -f tmp/x.exit ] && break; sleep 1; done
```

Repeat the polling loop (it is fine to call it many times) until `tmp/x.exit` appears. Read `tmp/x.log` with the file-read tool to see progress, never with a command that blocks. Never re-launch the command while `tmp/x.exit` is missing — a second launch races the first and corrupts shared files such as the preview server port or `demo/out/`. Heredocs (`<<EOF`) do not work in this shell and must not be used; write multi-line files with the file-write tool instead.

## Components and Interfaces

### `lib/voice.mjs`

```ts
interface VoiceResolution {
  ok: boolean;
  voice: string;          // the resolved voice name, if ok
  tried: string[];        // every voice name attempted, in order
}

function parseInstalledVoices(sayDashVOutput: string): string[];
function resolveVoice(installed: string[], requested: string, fallback: string): VoiceResolution;
```

`resolveVoice` is pure: given the list of installed voice names (from `parseInstalledVoices`), the requested voice (from `DEMO_VOICE` or its default "Ava (Premium)") and the fallback "Zoe (Premium)", it returns the voice to use or `ok: false`. The caller only falls back when the *default* was requested and is missing; if the user explicitly set `DEMO_VOICE` to a voice that is not installed, `resolveVoice` is called with `fallback` equal to `requested` so no substitution happens (Requirement 2.4).

`record.mjs` calls `parseInstalledVoices(execSync("say -v '?'"))` and `resolveVoice`, and exits with code 1 and a message naming every voice tried plus the System Settings path when `ok` is false — before building anything or starting any server.

### `lib/lint.mjs`

```ts
interface LintFinding { sceneId: string; kind: 'exclamation' | 'banned-term'; text: string; index: number; }
const BANNED_TERMS = ['haunted', 'necromancy', 'magic', 'seamless', 'rise from the grave', 'is correct'];
function lintScene(sceneId: string, text: string): LintFinding[];
function lintNarration(scenes: Array<{ id: string; text: string }>): LintFinding[];
```

Matching is case-insensitive substring matching for the banned terms and a literal `!` scan for exclamation marks. `record.mjs` calls `lintNarration` before rendering any audio and exits with code 1, printing every finding, if the list is non-empty.

### `lib/timeline.mjs`

```ts
interface SceneDuration { id: string; durationSec: number; }
interface TimelineEntry { id: string; startSec: number; durationSec: number; }
function computeTimeline(scenes: SceneDuration[], gapSec?: number): TimelineEntry[];
```

`computeTimeline` lays scenes back to back: `startSec[0] = 0`, `startSec[i] = startSec[i-1] + durationSec[i-1] + gapSec` (default `gapSec = 0.4`, the "pad" from Requirement 4.7). Pure function, no I/O.

### `lib/narrate.mjs`

```ts
async function renderScene(scene: { id: string; text: string }, voice: string, outDir: string): Promise<{ id: string; path: string; durationSec: number }>;
```

Runs `say -v "<voice>" -o <outDir>/<id>.aiff --data-format=LEI16@22050 "<text>"`, then `ffprobe -v quiet -print_format json -show_format <path>` and parses `format.duration`. Scene text may contain `[[slnc 300]]`-style embedded pause markers understood natively by `say`.

### `lib/recorder.mjs`

Launches `vite preview` in `packages/web` (port 4173, matching `packages/web/playwright.config.ts`) as a child process, waits for the port to accept connections, then uses `chromium.launch()` / `browser.newContext({ recordVideo: { dir, size: { width: 1920, height: 1080 } } })` with `deviceScaleFactor: 1`. A `page.addInitScript` injects a fixed-position CSS dot that follows `pointermove` and pulses on `pointerdown`, satisfying Requirement 4.6. Each scripted action (`setInputFiles`, `click`, `waitFor`) is wrapped by a per-scene driver function keyed by the scene `id` in `narration.json`'s `actions` field; after driving a scene's actions the driver waits until `performance.now() - recordingStartTime >= timelineEntryForScene.durationSec * 1000`, then records `Date.now() - recordingStart` as that scene's actual start offset for `assemble.mjs`. A `waitFor({ timeout: 60_000 })` guards every expected element (Requirement 4.9); on timeout the driver throws with the scene id and selector, which `record.mjs` reports and exits non-zero. Title, CLI and MCP cards are separate local HTML files under `lib/cards/`, loaded with `page.goto('file://...')` in their own scenes, styled by copying the colour and font variables from `packages/web/src/theme/`. The CLI card's text is produced once before recording by running `node packages/cli/dist/bin.js samples/access/jackcess/testV2007.accdb --out-dir demo/.scratch/cli-out --force` and embedding the real stdout. Always stops the `vite preview` child process in a `finally` block.

### `lib/assemble.mjs`

```ts
function buildAdelayArgs(timeline: TimelineEntry[]): string[]; // ffmpeg filter args, delay_ms = round(startSec * 1000)
async function assemble(webmPath: string, timeline: TimelineEntry[], audioPaths: Map<string,string>, outPath: string): Promise<void>;
```

`buildAdelayArgs` is the pure part: given a timeline, it builds the `adelay=<ms>` filter string per input stream for `ffmpeg`'s `amix`, with `delay_ms` always `Math.round(startSec * 1000)`. `assemble` shells out to `ffmpeg` to: mix the delayed narration tracks into one audio stream, loudness-normalize with `loudnorm` to -16 LUFS, transcode the WebM video to H.264 `yuv420p` with `-movflags +faststart`, and mux the two into `demo/out/exhumed-demo.mp4`.

### `lib/srt.mjs`

```ts
function formatSrtTimestamp(totalSeconds: number): string; // "HH:MM:SS,mmm"
function splitCaptionLines(text: string, maxLineLen?: number): string[]; // default maxLineLen = 42
function buildSrt(timeline: TimelineEntry[], textsById: Map<string,string>): string;
```

`buildSrt` divides each scene's time span evenly across the lines produced by `splitCaptionLines` for that scene's text, so consecutive cues within a scene never overlap and cues across scenes never overlap because scenes themselves do not overlap (see Property 2).

### `lib/verify.mjs`

```ts
interface ProbeResult { durationSec: number; streams: Array<{ codecType: string; codecName: string; width?: number; height?: number }>; }
function checkStreams(probe: ProbeResult): string[]; // list of failed check names, empty = all passed
async function extractFrame(videoPath: string, atSec: number, outPngPath: string): Promise<void>;
```

`record.mjs` runs `ffprobe -print_format json -show_format -show_streams` on the finished MP4, parses it into a `ProbeResult`, and calls `checkStreams`; any non-empty result is printed and causes a non-zero exit. It then calls `extractFrame` once per timeline entry, seeking to each scene's start time plus one second, into `demo/out/frames/<id>.png`.

## Data Models

`demo/narration.json`:

```json
[
  { "id": "title", "text": "...", "actions": ["card:title"] },
  { "id": "problem", "text": "...", "actions": ["card:title"] },
  { "id": "privacy", "text": "...", "actions": ["goto:app", "devtools:network"] },
  { "id": "access-walkthrough", "text": "...", "actions": ["select:testV2007.accdb", "click:start", "wait:stamp", "scroll:diagnostics", "show:zip"] },
  { "id": "damaged-file", "text": "...", "actions": ["select:SHOWDATA.DBF", "click:start", "wait:stamp"] },
  { "id": "cancel", "text": "...", "actions": ["select:PEOPLE.DBF", "click:start", "click:cancel", "wait:cancelled-status"] },
  { "id": "cli", "text": "...", "actions": ["card:cli"] },
  { "id": "mcp", "text": "...", "actions": ["card:mcp"] },
  { "id": "kiro-story", "text": "...", "actions": ["card:kiro-tree"] },
  { "id": "closing", "text": "...", "actions": ["card:closing"] }
]
```

Every scene `id` is referenced by exactly one timeline entry, one audio file and the actions list the Recorder dispatches by name.

## Error handling

- Missing voice: exit 1 before any build/server/render, per Requirement 2.3/2.4.
- Narration lint failure: exit 1 before rendering audio, listing every finding with scene id, per Requirement 3.5.
- Recorder timeout on any expected element: exit non-zero naming the scene id and selector, per Requirement 4.9.
- Final duration >= 180s: exit non-zero stating measured duration and the limit, per Requirement 1.4.
- Verifier check failure (missing stream, wrong resolution): exit non-zero naming the failed check, per Requirement 7.2.
- `vite preview` and any spawned child process are always stopped in a `finally` block, even on failure.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Voice resolution never substitutes an explicit request

For any list of installed voice names, any requested voice name and any fallback voice name, `resolveVoice` returns `ok: true` with the requested voice when the requested voice is in the installed list; returns `ok: true` with the fallback when the requested voice is absent but the fallback is present and the fallback differs from the requested name; and returns `ok: false` listing both names tried when neither is present.

**Validates: Requirements 2.1, 2.2, 2.4**

### Property 2: Timeline entries never overlap and the total stays under the limit

For any non-empty list of positive scene durations, `computeTimeline` returns one entry per input scene, in input order, where each entry's start time equals the sum of all earlier scenes' durations and gaps, no entry's time span `[start, start + duration)` intersects another entry's time span, and the end of the last entry equals the sum of every duration and every gap.

**Validates: Requirements 6.1, 1.3**

### Property 3: SRT timestamps and cues are well-formed for any timeline

For any timeline produced by `computeTimeline` and any non-empty caption text per scene, `buildSrt` produces cues where every timestamp matches the pattern `HH:MM:SS,mmm`, every cue's start time is strictly before its end time, no two cues overlap, every cue line has at most 42 characters, and `formatSrtTimestamp` is monotonically increasing as its numeric input increases.

**Validates: Requirements 6.4, 6.5**

### Property 4: The narration linter finds every exclamation mark and banned term

For any scene id and any text built by inserting a known set of banned terms (from the fixed list in `lib/lint.mjs`) and exclamation marks at arbitrary positions within arbitrary surrounding text, `lintNarration` reports one finding for every inserted occurrence, each finding carries the scene id and the inserted text, and no finding is reported for text built from none of those insertions.

**Validates: Requirements 3.4**

### Property 5: The adelay filter argument always matches the timeline it was built from

For any timeline produced by `computeTimeline`, `buildAdelayArgs` returns one delay value per entry, and each delay value in milliseconds equals the entry's start time in seconds rounded to the nearest millisecond and multiplied by 1000.

**Validates: Requirements 6.2**

### Property 6: Stream checks correctly classify any probe result

For any generated `ProbeResult` with an arbitrary combination of present/absent video and audio streams and an arbitrary resolution, `checkStreams` returns an empty list only when a video stream with codec `h264`, an audio stream, and a resolution of exactly 1920 by 1080 are all present, and otherwise names every one of those three conditions that is not met.

**Validates: Requirements 7.2, 1.2**

## Testing strategy

Unit/example tests cover: `parseInstalledVoices` against a captured sample of real `say -v '?'` output (Requirement 8.3); the narration file's schema and required scene ids/order (Requirement 3.1, 3.2); the presence of spelled-out pronunciations in the narration text (Requirement 3.3); the `.gitignore` entries for `demo/out/` and `demo/.scratch/` (Requirement 1.6, 8.5); the `docs/DEMO.md` "Automated demo video" subsection (Requirement 8.4). These are plain assertions, not property tests, because the inputs are fixed real-world artifacts rather than a space worth randomizing.

Property tests (fast-check, minimum 100 runs each) cover Properties 1 through 6 above, exercising `lib/voice.mjs`, `lib/timeline.mjs`, `lib/srt.mjs`, `lib/lint.mjs`, `lib/assemble.mjs` and `lib/verify.mjs` as pure functions with no process spawning. Recording, narration rendering, ffmpeg assembly and ffprobe/frame extraction are not property-tested; they are exercised once, for real, by the final task that runs `npm run demo:video` end to end.
