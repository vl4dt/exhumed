# Implementation Plan: Automated demo video

## Overview

Build `demo/` as a standalone Node script pipeline that narrates, records, assembles and verifies the hackathon demo video. Pure logic (voice resolution, timeline, SRT, lint, ffmpeg argument building, stream checks) is implemented and property-tested first; the I/O-heavy parts (narration rendering, Playwright recording, ffmpeg assembly, ffprobe verification) are wired on top and exercised once end to end in the final task.

## Tasks

- [x] 1. Set up the `demo/` folder, narration data and gitignore entries
  - Create `demo/narration.json` with the ten ordered scenes (title, problem, privacy, access-walkthrough, damaged-file, cancel, cli, mcp, kiro-story, closing), each with `id`, `text` and `actions`, following `docs/DEMO.md` section f's script and the product tone rules; spell out "D-B-F", "dot accdb", "M-C-P" and "C-L-I" where spoken
  - Add `demo/out/` and `demo/.scratch/` to the root `.gitignore`
  - Add the root script `"demo:video": "node demo/record.mjs"` to `package.json`
  - _Requirements: 1.5, 1.6, 3.1, 3.2, 3.3, 8.5_

- [x] 2. Implement voice resolution
  - [x] 2.1 Write `demo/lib/voice.mjs` with `parseInstalledVoices` and `resolveVoice`, reading `DEMO_VOICE` with default "Ava (Premium)" and fallback "Zoe (Premium)", substituting the fallback only when the default (not an explicit `DEMO_VOICE`) is missing
    - _Requirements: 2.1, 2.2, 2.4_
  - [x]* 2.2 Write property test for voice resolution
    - **Property 1: Voice resolution never substitutes an explicit request**
    - **Validates: Requirements 2.1, 2.2, 2.4**
  - [x]* 2.3 Write unit test of `parseInstalledVoices` against a captured sample of real `say -v '?'` output
    - _Requirements: 8.3_

- [x] 3. Implement the narration linter
  - [x] 3.1 Write `demo/lib/lint.mjs` with the banned-term list and `lintScene`/`lintNarration`
    - _Requirements: 3.4_
  - [x]* 3.2 Write property test for the linter
    - **Property 4: The narration linter finds every exclamation mark and banned term**
    - **Validates: Requirements 3.4**
  - [x]* 3.3 Write unit tests checking the narration file's scene ids/order and the spelled-out pronunciations
    - _Requirements: 3.1, 3.2, 3.3_

- [x] 4. Implement timeline computation
  - [x] 4.1 Write `demo/lib/timeline.mjs` with `computeTimeline`
    - _Requirements: 6.1, 1.3_
  - [x]* 4.2 Write property test for timeline non-overlap
    - **Property 2: Timeline entries never overlap and the total stays under the limit**
    - **Validates: Requirements 6.1, 1.3**

- [x] 5. Implement SRT generation
  - [x] 5.1 Write `demo/lib/srt.mjs` with `formatSrtTimestamp`, `splitCaptionLines` and `buildSrt`
    - _Requirements: 6.4, 6.5_
  - [x]* 5.2 Write property test for SRT timestamps and cues
    - **Property 3: SRT timestamps and cues are well-formed for any timeline**
    - **Validates: Requirements 6.4, 6.5**

- [x] 6. Checkpoint - ensure pure-module tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Implement ffmpeg argument building and the stream-check verifier
  - [x] 7.1 Write `demo/lib/assemble.mjs`'s `buildAdelayArgs` (pure) plus the `assemble` function that shells out to `ffmpeg` to mix, normalize, transcode and mux
    - _Requirements: 6.2, 6.3_
  - [x] 7.2 Write `demo/lib/verify.mjs`'s `checkStreams` (pure) plus `extractFrame`, and the duration-limit check used by `record.mjs`
    - _Requirements: 1.4, 7.1, 7.2, 7.3_
  - [x]* 7.3 Write property test for the adelay filter argument
    - **Property 5: The adelay filter argument always matches the timeline it was built from**
    - **Validates: Requirements 6.2**
  - [x]* 7.4 Write property test for stream checks
    - **Property 6: Stream checks correctly classify any probe result**
    - **Validates: Requirements 7.2, 1.2**

- [x] 8. Implement narration rendering and the recorder
  - [x] 8.1 Write `demo/lib/narrate.mjs`'s `renderScene`, spawning `say` and `ffprobe` per scene
    - _Requirements: 2.5, 2.6_
  - [x] 8.2 Write the local HTML cards under `demo/lib/cards/` (title, closing, cli, mcp, kiro-story), styled from `packages/web/src/theme/`, and the script that captures real CLI output for the CLI card by running the built `packages/cli/dist/bin.js` against `samples/access/jackcess/testV2007.accdb`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_
  - [x] 8.3 Write `demo/lib/recorder.mjs`: build and serve the web app with `vite preview`, launch Chromium with `recordVideo` at 1920x1080 (device scale factor 1), inject the cursor-dot overlay, drive each scene's `actions` (file selection via `setInputFiles` for PEOPLE.DBF/FPT, testV2007.accdb and SHOWDATA.DBF, Start, the verification report scroll, the ZIP download, Cancel and its status text), wait at least each scene's narration duration plus a 400 ms pad, record each scene's actual start offset, enforce a 60-second timeout per expected element, and always stop the preview server
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9_

- [x] 9. Checkpoint - ensure all unit and property tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Wire the end-to-end pipeline in `demo/record.mjs`
  - Resolve the voice and fail fast if missing; lint narration and fail fast if it fails; render narration audio and measure durations; compute the timeline; run the recorder to produce the WebM and real scene start offsets; assemble the MP4; write the SRT; verify the MP4 and extract frames; exit non-zero with a clear message on any failure path from Requirements 1.4, 2.3, 2.4, 3.5, 4.9, 7.2
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.3, 3.5_

- [x] 11. Document the automated demo video in `docs/DEMO.md`
  - Add an "Automated demo video" subsection under section f with the `npm run demo:video` command, the `DEMO_VOICE` prerequisite and how to install the voice, and the output paths `demo/out/exhumed-demo.mp4`, `demo/out/exhumed-demo.srt` and `demo/out/frames/`
  - _Requirements: 8.4_

- [x] 12. Run `npm run demo:video` end to end
  - If the configured voice (or its fallback) is not installed, report that fact and stop; do not substitute a different voice
  - If the voice is installed, run the full pipeline once and confirm `demo/out/exhumed-demo.mp4` and `demo/out/exhumed-demo.srt` are produced, the duration is under 180 seconds, and the extracted frames in `demo/out/frames/` look correct
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster pass, but this project treats tests as not optional in proportion to the tool's size; skip only with the user's agreement.
- Recording, narration rendering, ffmpeg assembly and ffprobe/frame extraction are exercised for real in task 12, not through property tests, per the design document's testing strategy.
- See `design.md`'s "Shell execution note for task executors" before running any long command (build, recording, ffmpeg) during these tasks.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "4.1", "5.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "3.3", "4.2", "5.2"] },
    { "id": 3, "tasks": ["6"] },
    { "id": 4, "tasks": ["7.1", "7.2"] },
    { "id": 5, "tasks": ["7.3", "7.4"] },
    { "id": 6, "tasks": ["8.1", "8.2"] },
    { "id": 7, "tasks": ["8.3"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12"] }
  ]
}
```
