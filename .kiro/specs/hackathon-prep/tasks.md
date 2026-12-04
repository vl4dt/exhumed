# Implementation Plan: hackathon-prep

## Overview

Documentation and cleanup only. Not property-tested (see design.md). Three tasks plus a final check.

## Tasks

- [x] 1. Correct README.md claims
  - Replace the intro paragraphs with a dry statement of what Exhumed reads, what it produces (normalized table plus verification report with row counts, per-column checksums, type mappings and every diagnostic), and that processing is local with no upload.
  - Replace "Status: Early development" with the current state: web app, CLI and MCP server produce the same output files; test suites including end-to-end; link to `docs/DEMO.md`.
  - Fix the Scope table: remove "CSV / TSV" and "In-memory SQLite materialization"; list supported and unsupported items per requirements 1.3 and 1.4.
  - Change "Every `.dbf` conversion produces" to cover Access too.
  - In `samples/README.md`, replace the sentence "The Exhumed Access parser is not implemented yet…".
  - Run prettier on both files.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 4.1_

- [x] 2. Remove the stray untracked folder `tmp=packages/`
  - Confirm it is untracked and holds only a stale `schemas.ts` copy.
  - Delete it with `rm -rf` (the file may be read-only).
  - Confirm `git status` is unaffected except for the removal.
  - _Requirements: 2.1, 2.2_

- [x] 3. Write `docs/DEMO.md`
  - Read `README.md`, `packages/web/src/strings.ts`, `packages/cli/src/messages.ts`, `samples/README.md`, and the Node version source before writing.
  - Sections: setup; web walkthroughs; CLI; MCP in Kiro; manual checklist; demo and video preparation; presentation outline; submission checklist.
  - Use exact UI labels; no invented text; no exclamation marks or emoji.
  - Run prettier on it.
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.1_

- [x] 4. Final check
  - Run `npx prettier --check README.md samples/README.md docs/DEMO.md`.
  - Confirm `git status` shows only the intended changes.
  - _Requirements: 4.1, 4.2_

## Notes

- No tasks are optional; no property tests apply.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3"] },
    { "id": 2, "tasks": ["4"] }
  ]
}
```
