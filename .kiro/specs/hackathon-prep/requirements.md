# Requirements Document

## Introduction

Documentation and cleanup before the hackathon submission: correct the README claims, remove a stray folder, and add a hands-on demo guide for the project owner. No product code changes.

## Glossary

- **README**: The files `README.md` and `samples/README.md`.
- **Demo_Guide**: The file `docs/DEMO.md`.
- **Stray_Folder**: The untracked directory `tmp=packages/` at the repository root.
- **Repository**: The git repository at the workspace root.

## Requirements

### Requirement 1: README claims match the code

**User Story:** As a prospective user, I want the README to state only what the code does, so that I can trust its claims.

#### Acceptance Criteria

1. THE README SHALL describe what Exhumed reads, what it produces (a normalized table and a verification report with row counts, per-column checksums, type mappings and every diagnostic), and that processing is local with no upload.
2. THE README SHALL state the current status: the web app, CLI and MCP server produce the same output files, test suites including end-to-end exist, and a link to `docs/DEMO.md`.
3. THE README SHALL list as supported: `.dbf` with `.dbt` or `.fpt` memo; `.mdb` and `.accdb` tables (read-only, unencrypted); CSV output with JSON and text reports; a ZIP of all output files (web).
4. THE README SHALL list as not supported: `.nsf`, Paradox, `.xls`, fixed-width copybooks, encrypted Access, writing `.dbf`, `.mdb` or `.accdb`, and Access forms, reports, queries, macros and VBA.
5. THE README SHALL contain no claim of CSV or TSV input, in-memory SQLite materialization, competitor pricing, or marketing adjectives.
6. THE README SHALL state that every `.dbf` or Access conversion produces a verification report.
7. THE `samples/README.md` file SHALL not state that the Access parser is unimplemented.

### Requirement 2: Stray folder removed

**User Story:** As the repository owner, I want the stray folder removed, so that the repository contains only intended files.

#### Acceptance Criteria

1. WHEN the cleanup runs, THE Repository SHALL no longer contain Stray_Folder.
2. WHEN the cleanup runs, THE Repository SHALL show no other change in `git status` caused by the removal.

### Requirement 3: Demo guide

**User Story:** As the project owner, I want a hands-on guide, so that I can try Exhumed as a user and prepare the demo, video and presentation.

#### Acceptance Criteria

1. THE Demo_Guide SHALL contain sections for setup, web walkthroughs, CLI, MCP in Kiro, a manual test checklist, demo and video preparation, a presentation outline, and a submission checklist.
2. THE Demo_Guide SHALL use UI labels copied from `packages/web/src/strings.ts` and command output text consistent with `packages/cli/src/messages.ts`.
3. THE Demo_Guide SHALL reference only sample files that exist under `samples/`.
4. THE Demo_Guide SHALL state the limits of the product plainly: read-only, no encrypted Access, reports state checks performed and do not claim correctness.
5. THE Demo_Guide SHALL contain no exclamation marks and no emoji.
6. THE Demo_Guide SHALL direct the reader to verify submission items against https://kiroween.devpost.com/rules.

### Requirement 4: Formatting and final state

**User Story:** As the repository owner, I want the edited documents formatted, so that the repository checks pass.

#### Acceptance Criteria

1. WHEN the final check runs, THE Repository SHALL pass `npx prettier --check README.md samples/README.md docs/DEMO.md`.
2. WHEN the final check runs, THE Repository SHALL show in `git status` only the README edits, `docs/DEMO.md`, and `.kiro/specs/hackathon-prep/`.
