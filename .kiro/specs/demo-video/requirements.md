# Requirements Document

## Introduction

The demo video generator is a developer tool in the repository folder `demo/`. One command, `npm run demo:video`, records the real Exhumed web app in headless Chromium, renders narration with the macOS `say` command, and assembles an MP4 with captions for the Kiroween 2026 hackathon submission. The project owner cannot record narration or edit video, so the whole process is automated. Nothing in `demo/` ships in any package. The narration follows `docs/DEMO.md` section f and the tone rules in `.kiro/steering/product.md`.

## Glossary

- **Demo_Tool**: The scripts in `demo/` that run when `npm run demo:video` is invoked.
- **Scene**: One entry of `demo/narration.json` with an `id`, a narration `text` and a list of `actions`.
- **Narration_File**: `demo/narration.json`, the ordered list of Scenes.
- **Voice_Checker**: The part of the Demo_Tool that confirms the narration voice is installed.
- **Narrator**: The part of the Demo_Tool that renders each Scene's text to an audio file with `say`.
- **Recorder**: The part of the Demo_Tool that drives Chromium through Playwright and records video.
- **Timeline**: The computed list of Scenes with a start time and a duration each, in seconds from the start of the video.
- **Assembler**: The part of the Demo_Tool that runs `ffmpeg` to produce the MP4.
- **Caption_Writer**: The part of the Demo_Tool that writes the SRT file.
- **Verifier**: The part of the Demo_Tool that inspects the output with `ffprobe` and extracts frames.
- **Narration_Linter**: The part of the Demo_Tool that checks Narration_File text against the tone rules.
- **Web_App**: The built Exhumed web app served by `vite preview` on port 4173.
- **Output_Dir**: `demo/out/`.
- **Video_File**: `demo/out/exhumed-demo.mp4`.
- **Caption_File**: `demo/out/exhumed-demo.srt`.
- **Frames_Dir**: `demo/out/frames/`.
- **Banned_Terms**: The words and phrases haunted, necromancy, magic, seamless, "rise from the grave", and the phrase "is correct".

## Requirements

### Requirement 1: One-command video output

**User Story:** As the project owner, I want one command that produces the demo video, so that I can submit it without recording or editing anything.

#### Acceptance Criteria

1. WHEN `npm run demo:video` is run at the repository root, THE Demo_Tool SHALL write the Video_File and the Caption_File to the Output_Dir.
2. THE Video_File SHALL have a resolution of 1920 by 1080 pixels, an H.264 video stream with pixel format yuv420p, and an AAC audio stream.
3. THE Demo_Tool SHALL target a Video_File duration between 150 and 170 seconds.
4. IF the Video_File duration is 180 seconds or more, THEN THE Demo_Tool SHALL exit with a non-zero code and a message that states the measured duration and the 180-second limit.
5. THE Demo_Tool SHALL run without new npm packages, using only `playwright`, `vite`, Node built-ins, `ffmpeg`, `ffprobe` and `say`.
6. THE Demo_Tool SHALL keep `demo/out/` and its scratch directories out of version control through `.gitignore` entries.

### Requirement 2: Narration voice selection and failure

**User Story:** As the project owner, I want a high-quality narration voice and a clear failure when it is missing, so that the video never uses a robotic voice by accident.

#### Acceptance Criteria

1. THE Voice_Checker SHALL read the voice name from the environment variable `DEMO_VOICE`, with the default "Ava (Premium)".
2. WHEN the voice named by `DEMO_VOICE` is absent from the output of `say -v '?'` and the voice is not set by `DEMO_VOICE`, THE Voice_Checker SHALL use the voice "Zoe (Premium)" if installed.
3. IF neither the requested voice nor the fallback voice is installed, THEN THE Demo_Tool SHALL exit with a non-zero code before starting any browser, server or render, and print the names tried and the path System Settings > Accessibility > Spoken Content > System voice > Manage Voices.
4. IF `DEMO_VOICE` names a voice that is not installed, THEN THE Demo_Tool SHALL exit with a non-zero code and SHALL NOT use another voice.
5. THE Narrator SHALL render each Scene's text to its own audio file in a scratch directory under `demo/`.
6. THE Narrator SHALL measure the duration of each audio file with `ffprobe`.

### Requirement 3: Narration content and tone

**User Story:** As a viewer, I want the narration to match the product tone and the facts in the demo guide, so that the video makes no claim the product does not make.

#### Acceptance Criteria

1. THE Narration_File SHALL list Scenes in order, each with an `id`, a `text` and an `actions` list.
2. THE Narration_File SHALL cover, in order, an opening title, the problem, privacy, the Access walkthrough, the damaged-file warnings, cancel, the command line, the MCP server, the Kiro story and a closing card, following `docs/DEMO.md` section f.
3. THE Narration_File SHALL spell out terms that speech synthesis mispronounces, including "D-B-F", "dot accdb", "M-C-P" and "C-L-I".
4. WHEN the Narration_Linter reads a Scene text, THE Narration_Linter SHALL report each exclamation mark and each Banned_Term found, with the Scene `id`.
5. IF the Narration_Linter reports any finding, THEN THE Demo_Tool SHALL exit with a non-zero code before rendering audio.

### Requirement 4: Real application recording

**User Story:** As a viewer, I want to see the real application working, so that the video is evidence and not a mock-up.

#### Acceptance Criteria

1. WHEN the Recorder starts, THE Recorder SHALL build the Web_App, serve it with `vite preview` on port 4173, and stop the server when the Recorder finishes or fails.
2. THE Recorder SHALL record video at 1920 by 1080 pixels with a device scale factor of 1.
3. THE Recorder SHALL select the sample files with `setInputFiles`, using `samples/dbf/codebase/PEOPLE.DBF` with `PEOPLE.FPT`, `samples/access/jackcess/testV2007.accdb` and `samples/dbf/codebase/SHOWDATA.DBF`.
4. THE Recorder SHALL press Start, wait for the stamp, open the verification report, scroll to the diagnostics, and show the ZIP download button of each shown result.
5. THE Recorder SHALL show the Cancel button during a run and the status line "Run cancelled for" followed by the file name.
6. THE Recorder SHALL display a cursor dot overlay that follows the pointer and a visible mark on each click.
7. THE Recorder SHALL hold each Scene on screen for at least the duration of its audio clip plus a pad of 400 milliseconds.
8. THE Recorder SHALL record the start time of each Scene in seconds relative to the start of the video.
9. IF an expected element does not appear within 60 seconds, THEN THE Recorder SHALL stop and report the Scene `id` and the missing element.

### Requirement 5: Title cards and CLI/MCP segments

**User Story:** As a viewer, I want the title cards and the command-line and MCP segments in the same video, so that all surfaces are shown in under three minutes.

#### Acceptance Criteria

1. THE Recorder SHALL show an opening card with the name "Exhumed", a one-line pitch and the date 2026-10-13 of the Access 2021 retirement.
2. THE Recorder SHALL show a closing card with the address github.com/vl4dt/exhumed, the licence AGPL-3.0 and the line "Built with Kiro: specs, steering, property-based tests".
3. THE Recorder SHALL show a terminal-styled page with the command `node packages/cli/dist/bin.js` run on `testV2007.accdb` and the output captured from that real run.
4. THE Recorder SHALL show a card with the Kiro MCP configuration for the Exhumed server and the three tool names.
5. THE Recorder SHALL render the cards as local HTML pages using the web app's fonts and colour palette.

### Requirement 6: Audio/video sync and captions

**User Story:** As the project owner, I want audio and picture in sync with captions, so that the video can be submitted without editing.

#### Acceptance Criteria

1. THE Timeline SHALL give each Scene a start time and a duration, with the start of each Scene at or after the end of the previous Scene.
2. THE Assembler SHALL place each Scene's audio at the Scene's recorded start time.
3. THE Assembler SHALL convert the recorded WebM to H.264 with `-movflags +faststart`, mux AAC audio, and normalize loudness to -16 LUFS.
4. THE Caption_Writer SHALL write one SRT cue per caption line, with timestamps in the form `HH:MM:SS,mmm`, and SHALL split a Scene text longer than 42 characters per line across several cues within that Scene's time span.
5. THE Caption_Writer SHALL give every cue a start time earlier than its end time, and no cue SHALL overlap the next cue.

### Requirement 7: Automated output verification

**User Story:** As the project owner, I want to check the result without watching it, so that I can find problems quickly.

#### Acceptance Criteria

1. WHEN the Assembler finishes, THE Verifier SHALL read the Video_File with `ffprobe` and print its duration, stream list and resolution.
2. IF the Video_File lacks a video stream, an audio stream, or has a resolution other than 1920 by 1080, THEN THE Verifier SHALL exit with a non-zero code and name the failed check.
3. THE Verifier SHALL extract one PNG frame per Scene into the Frames_Dir, taken inside the Scene's time span and named with the Scene `id`.

### Requirement 8: Tests and documentation

**User Story:** As a maintainer, I want the demo tool tested and documented in proportion to its size, so that it stays reliable without becoming a product.

#### Acceptance Criteria

1. THE Demo_Tool SHALL include vitest tests for SRT formatting, Timeline computation and the Narration_Linter.
2. THE Demo_Tool SHALL include fast-check property tests for SRT timestamp formatting and Timeline non-overlap.
3. THE Demo_Tool SHALL include a unit test of the voice-list parser using sample `say -v '?'` output.
4. THE `docs/DEMO.md` section f SHALL contain a subsection "Automated demo video" with the command, the voice prerequisite and the output paths.
5. THE Demo_Tool SHALL keep the mp4 and audio files out of version control and SHALL commit the scripts and `demo/narration.json`.
