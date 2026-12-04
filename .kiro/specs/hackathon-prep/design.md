# Design Document

## Overview

Three documentation and cleanup changes. No source code changes. The language detected in the workspace is TypeScript, but no code is written.

Property-based testing does not apply: the work is documentation and file cleanup, and the property-test rules in testing.md cover parsers. Verification is by prettier check, `git status`, and reading the documents against the code.

## Components and Interfaces

- `README.md`: intro, status, scope table and report sentence rewritten from product.md and the actual code.
- `samples/README.md`: stale Access sentence replaced.
- `tmp=packages/`: deleted with `rm -rf` after listing contents and confirming it is untracked (`git status --porcelain`).
- `docs/DEMO.md`: new guide, sections a to h. Sources: `README.md`, `packages/web/src/strings.ts` (UI labels), `packages/cli/src/messages.ts` (CLI text), `samples/README.md`, `package.json` engines or `.nvmrc` (Node version), `packages/mcp/src` (allowed root is `process.cwd()`).

## Architecture

No runtime architecture. The only constraints are the rules below.

- Tone per product.md: dry, no exclamation marks, no emoji, no marketing adjectives, no unsourced numbers.
- Every UI label and sample path is copied from the code or checked on disk.
- No claim that a conversion is correct; reports state what was checked.

## Error Handling

- IF `tmp=packages/` contains tracked files, THEN stop and report instead of deleting.
- IF a UI label or sample is not found in the code or on disk, THEN omit the step and report it.

## Testing Strategy

Not property-tested (documentation and cleanup). Checks: `npx prettier --check README.md samples/README.md docs/DEMO.md` and `git status`.

## Data Models

None. No data structures are added or changed.
