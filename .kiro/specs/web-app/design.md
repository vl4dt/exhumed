# Design Document: `web-app`

Source of truth: `requirements.md` (Requirements 1-18, Glossary, Decisions, Assumptions
1-7). Constraints: `.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`,
`product.md`). Precedent: `.kiro/specs/access-surfaces/design.md` (shared pure logic in
Core, parallel per-surface writers), `.kiro/specs/cli/design.md` (Output_Set shape).

## Overview

`packages/web` is a static single-page app: Vite + React + TypeScript `strict`, no
server code. A bookkeeper picks or drops one `.dbf`/`.mdb`/`.accdb` file (and, for a
`.dbf` file, an optional memo file), the app classifies and parses it inside a Web
Worker using `@exhumed/core`, and shows the verification report, a row preview, and
download controls for the same Output_Set the CLI writes.

Two moves keep the web app from duplicating or drifting from the CLI:

1. **The Output_Set definition moves into Core.** `tableToCsv`, `encodeRawToken`/
   `decodeRawToken` move from `packages/cli/src/csv/` into `packages/core/src/`
   unchanged. A new pure function, `buildOutputSet`, becomes the single place that
   decides Output_File names, order, and content for both a dBase and an Access
   exhumation. The CLI is refactored to call it; its own behavior and tests are
   unchanged (Requirement 6). The web app calls the same function inside its worker.
2. **Everything else is additive to Core, new to web.** `classifyInput`,
   `slugifyTableNames`, `renderAccessFileReportOutput`, and `explanationFor` (newly
   exported) are reused as-is. No `Report`/`AccessFileReport` schema changes.

The visual language ("a records office after hours") lives entirely in CSS custom
properties, two CSS files (`tokens.css`, `motion.css`), vendored OFL fonts, and a
hand-authored STORE-only ZIP writer. No icon font, animation library, or CSS
framework. Every user-visible string is centralized in `src/strings.ts` so the banned
-term test can see all of them at once, per `product.md`.

## Architecture

```mermaid
flowchart TD
    subgraph CoreNew["packages/core (additive + moved)"]
        BuildSet["buildOutputSet(stem, input): OutputFile[] | Failure"]
        Stem["outputStem(fileName): string"]
        Csv["tableToCsv / encodeRawToken / decodeRawToken (moved)"]
        Explain["explanationFor / Explanation (newly exported)"]
        Classify["classifyInput (reused)"]
        Slug["slugifyTableNames (reused)"]
        AccessOut["renderAccessFileReportOutput (reused)"]
    end
    subgraph CLIChanged["packages/cli (refactored only)"]
        CliWrite["write.ts / access-write.ts call buildOutputSet"]
    end
    subgraph Web["packages/web/src"]
        UI["App, IntakeTray, ReportView, TableList, DownloadPanel (React)"]
        Strings["strings.ts (all UI text)"]
        Tokens["theme/tokens.css, theme/motion.css"]
        WorkerMain["worker/client.ts (main-thread proxy)"]
        Zip["zip/writer.ts (STORE-only)"]
        Contrast["theme/contrast.ts (pure ratio function)"]
    end
    subgraph Worker["packages/web/src/worker/exhume.worker.ts"]
        Dispatch["classify -> exhumeDbf | exhumeAccess"]
        Build["buildOutputSet"]
        Preview["table preview slicer"]
    end
    UI --> WorkerMain --> Worker
    Worker --> Dispatch --> Classify
    Worker --> Build --> BuildSet
    Build --> Slug
    Build --> AccessOut
    Build --> Csv
    UI --> Explain
    UI --> Zip
    UI --> Contrast
    CliWrite --> BuildSet
```

Module boundaries (tech.md, Requirement 18): `packages/web` imports only
`@exhumed/core`, `react`, `react-dom`, relative paths, and its own assets. It never
imports `packages/cli` or `packages/mcp`. `packages/core` keeps an empty
`dependencies`; the moved CSV code already has zero dependencies, so the move adds
none.

### Why the Output_Set logic moves into Core, not into a shared non-core package

Three options were considered: (a) web imports the CLI's writer code directly, (b) a
new `packages/shared` package holds the writer, (c) the writer moves into
`packages/core`. (a) is forbidden by tech.md's dependency direction and would also
pull `node:*`-importing CLI code into a browser bundle. (b) adds a fourth package and
a fourth set of module-boundary rules for one function. (c) fits tech.md's existing
exception for pure, I/O-free logic (the same reasoning `access-surfaces` design.md used
to place `slugifyTableNames` in core): `buildOutputSet` takes an `Exhumation` or
`AccessExhumation` value and a stem string, and returns strings; it does no file I/O
and needs no browser or Node global. Placing it beside `renderReportText` and
`renderAccessFileReportOutput`, which already assemble report output, is also the
shape of the existing `report/access-output.ts` module. Chosen: (c).

### Why a Web Worker, not an async main-thread call

`exhumeDbf`/`exhumeAccess` are synchronous, CPU-bound functions over potentially large
buffers (format-archaeology.md: truncation and large files are the normal case, not
the exception). Running them on the main thread would freeze scrolling, input, and the
cancel button for the duration of the parse. A dedicated Worker (`new Worker(new
URL('./worker/exhume.worker.ts', import.meta.url), { type: 'module' })`, Vite's
supported Worker import form) keeps the UI thread free to render a status message and
respond to Cancel (`worker.terminate()`). Input bytes are transferred
(`postMessage(msg, [buffer])`), not copied, satisfying Requirement 4.1 without adding a
dependency.

### Why ZIP: build, not buy

`fflate` and `jszip` were considered. Exhumed's own CSV writer already hand-rolls a
base64url-ish codec (`raw-token.ts`) rather than reaching for a dependency, and
tech.md requires asking before any new runtime dependency. The Output_Set is always
small text files (reports and CSV), so DEFLATE's main benefit, smaller archives, is
not worth a new dependency; STORE (no compression) keeps the writer under 150 lines
with no bit-level Huffman/LZ77 code to get wrong. `packages/web/src/zip/writer.ts` is
therefore a new, zero-dependency module, parallel to `csv/raw-token.ts`'s own
precedent of writing a small, fully-tested binary codec in-house. Recommendation:
build it; do not add a ZIP dependency.

### Why fonts are vendored, not installed via `@fontsource/*`

`@fontsource/*` packages are a clean install experience but are still a new runtime
(or at least new source-tree) dependency per font, and tech.md's "web: ask before
adding any dependency" applies. Vendoring the `.woff2` files directly under
`packages/web/src/assets/fonts/` with the OFL `LICENSE.txt`/`OFL.txt` text committed
alongside them (matching how `samples/licenses/` already commits third-party license
text next to the assets it covers) needs no dependency approval, pins the exact glyph
set and font-hinting the design signed off on, and keeps the "no CDN, bundle
everything" rule (Requirement 1.5) trivially true: there is no package registry
fetch at build time beyond npm install, and no network fetch at run time. Chosen:
vendor.

Candidate fonts (both OFL-1.1, both in Google Fonts' OFL-licensed catalog, both
supporting Latin + common diacritics needed for table/column names):

- **Headings (serif):** [Spectral](https://fonts.google.com/specimen/Spectral) —
  weights 500 (heading) and 600 (stamp/emphasis). A text serif designed for long-form
  reading, not a display face, so it stays legible at report-heading sizes without
  feeling decorative.
- **Data/code (monospace/typewriter):** [Space Mono](https://fonts.google.com/specimen/Space+Mono)
  — weights 400 and 700. A typewriter-styled monospace (not a coding-ligature face
  like Fira Code) that reads as "filed record" rather than "IDE", matching the archive
  motif.

Both ship two static weights each (four `.woff2` files total, roughly 60-90 KB
combined), subset to Latin + Latin Extended at build time with `pyftsubset` or
left unsubset if the size is acceptable; either choice is a build-step detail, not a
spec requirement. `OFL.txt` for each family is committed at
`packages/web/src/assets/fonts/spectral/OFL.txt` and
`packages/web/src/assets/fonts/space-mono/OFL.txt`.

## Components and Interfaces

### 1. `packages/core/src/csv/` (moved, unchanged behavior)

`write-csv.ts` and `raw-token.ts` move from `packages/cli/src/csv/` to
`packages/core/src/csv/` verbatim (`smart_relocate`-style move; import paths updated).
`CsvTable`, `tableToCsv`, `encodeRawToken`, `decodeRawToken` are exported from
`packages/core/src/index.ts`. The CLI re-imports them from `@exhumed/core` and deletes
its local copies; `packages/cli/test/csv/` moves with them to
`packages/core/test/csv/` (core tests must use no `Buffer`/`node:*`, which these files
already satisfy — they use only `Uint8Array` and string operations). The MCP server's
separate `packages/mcp/src/csv.ts` is explicitly out of scope for this spec
(Introduction); it keeps its own copy for now.

### 2. `packages/core/src/output-set.ts` (new)

```ts
export type OutputFileKind = 'CSV' | 'REPORT_JSON' | 'REPORT_TEXT';

export interface OutputFile {
  name: string;
  kind: OutputFileKind;
  /** Table index for an Access per-table file; null for a dBase file or an Access file-level file. */
  tableIndex: number | null;
  text: string;
}

export type OutputSetInput =
  | { format: 'DBF'; exhumation: Exhumation }
  | { format: 'ACCESS'; exhumation: AccessExhumation };

export type OutputSetResult =
  | { ok: true; files: OutputFile[] }
  | { ok: false; reason: string };

/**
 * Removes only the final extension from a file name, by the same rule
 * node:path's extname applies (last '.' after the last path separator;
 * a name with no '.', or one that starts with '.', keeps its name).
 * Pure string arithmetic; does not import node:path.
 */
export function outputStem(fileName: string): string;

/**
 * Builds the ordered Output_Set for one exhumation. dBase order: report JSON,
 * report text, then CSV (only when exhumation.ok). Access order: file-level
 * report JSON, file-level report text, then for each table in order: report
 * JSON, report text, CSV. Returns `{ ok: false }` when an Access exhumation's
 * database.tables.length differs from tableReports.length. Never throws;
 * does not mutate its input.
 */
export function buildOutputSet(stem: string, input: OutputSetInput): OutputSetResult;
```

`buildOutputSet`'s dBase branch is lifted, unchanged in behavior, from
`packages/cli/src/write.ts`'s existing plan array (`JSON.stringify(exhumation.report)`,
`renderReportText(exhumation.report)`, `tableToCsv(table)`). Its Access branch is
lifted from `access-write.ts`: it calls `slugifyTableNames` on `fileReport.tables`
names, then `renderAccessFileReportOutput(fileReport, naming, csvNames)` for the
file-level pair (where `csvNames[i]` is `` `${stem}.${naming[i].slug}.csv` ``), then
for each table `JSON.stringify(tableReports[i])`, `renderReportText(tableReports[i])`,
`tableToCsv(database.tables[i])`. File names are computed directly from `stem` and
each table's slug, inlining what `packages/cli/src/outputs.ts`/`access-outputs.ts`
currently do with `node:path.join` — `buildOutputSet` returns bare file names (no
directory), since only the CLI has a directory to join into; the CLI's own
`computeOutputPaths`/`computeAccessOutputPaths` keep doing the directory `join`, now
starting from `buildOutputSet`'s returned names instead of hand-listing them.

### 3. `packages/core/src/report/explanations.ts` (additive export only)

`explanationFor` and the `Explanation` type are already defined in this file
(`packages/core/src/report/explanations.ts:7,512`) but not re-exported from
`packages/core/src/index.ts`. This spec adds that export line; no behavior change.

### 4. `packages/core/src/index.ts` (additive exports)

Adds: `outputStem`, `buildOutputSet`, `OutputFile`, `OutputFileKind`, `OutputSetInput`,
`OutputSetResult`, `CsvTable`, `tableToCsv`, `encodeRawToken`, `decodeRawToken`,
`explanationFor`, `Explanation`. `classifyInput`, `slugifyTableNames`,
`renderAccessFileReportOutput` are already exported (access-surfaces spec); unchanged.

### 5. `packages/cli/src/write.ts`, `access-write.ts`, `outputs.ts`, `access-outputs.ts` (refactored)

`write.ts`'s `writeOutputSet` and `access-write.ts`'s `writeAccessOutputSet` call
`buildOutputSet` once, join each returned `OutputFile.name` with the directory from
`computeOutputPaths`/`computeAccessOutputPaths` (now simplified to stem+slug-based
name lists rather than full path records, or left as-is and matched by `tableIndex` —
implementation detail for the task, not a new rule), and write `file.text`. Every
existing CLI property and unit test (`write-report-json.property.test.ts`,
`write-fileset.property.test.ts`, `access-write-completeness.property.test.ts`, and
siblings) keeps passing unmodified, since `buildOutputSet`'s output is byte-identical
to what those tests already assert the CLI produces (Requirement 6.9).

### 6. `packages/web/src/strings.ts` (new)

```ts
export const strings = {
  intake: { dropHint: '...', pickButton: '...', /* ... */ },
  format: { dbf: 'dBase file', access: 'Access file', mismatch: (ext, detected) => `...` },
  verdict: { RECOVERED: 'RECOVERED', RECOVERED_WITH_WARNINGS: 'RECOVERED WITH WARNINGS', UNREADABLE: 'UNREADABLE' },
  errors: { readFailed: (name, reason) => `...`, workerStopped: (name, size) => `...`, /* ... */ },
  footer: { localOnly: 'Files are processed in this browser. Nothing is uploaded.' },
  // ...
} as const;
```

One object tree, every leaf a string or a pure function returning a string built only
from its arguments (file names, sizes, codes — never a thrown error's message or
stack, matching the MCP `errors.ts` precedent). No JSX file defines a string literal
for user-facing text other than importing from here; file-derived text (table names,
diagnostic `message`/`expected`/`found`) and Core-derived text (the report
`statement`, `explanationFor` results) are displayed as-is and are exempt, the same
exemption `BANNED_TERMS` already carries for text copied from an input file.

### 7. `packages/web/src/theme/tokens.css`, `motion.css`, `contrast.ts`

`tokens.css` defines every color, font-family, spacing step, radius, shadow, and
duration as a `:root { --name: value; }` custom property. No other `.css` file in the
package contains a color literal (hex, `rgb()`, `hsl()`) or a `@font-face` `font-family`
string outside this file; a static test enforces this (Requirement 15.1). `motion.css`
defines every `@keyframes`, `animation`, and `transition` declaration used anywhere in
the app, and repeats each property name inside one
`@media (prefers-reduced-motion: reduce) { ... }` block that sets it to `none`/`0s`.
`contrast.ts` is a pure function with no import:

```ts
export function contrastRatio(hexA: string, hexB: string): number;
export interface TokenPair { fg: string; bg: string; minRatio: number; kind: 'text' | 'ui' | 'decorative'; context: string }
export const TOKEN_PAIRS: readonly TokenPair[]; // read by both the contrast test and this design doc's table below
```
`contrastRatio` returns `NaN`, and never throws, when either argument is not a `#rrggbb` string; `fg` and `bg` in `TOKEN_PAIRS` are CSS custom property names (for example `--color-text`), not hex values.

### 8. `packages/web/src/worker/exhume.worker.ts` (new, runs in the Worker)

```ts
export type WorkerRequest =
  | { kind: 'run'; runId: number; format: 'DBF' | 'ACCESS' | null; bytes: ArrayBuffer; memoBytes: ArrayBuffer | null; stem: string }
  | { kind: 'preview'; runId: number; tableIndex: number };

export type WorkerResponse =
  | { kind: 'result'; runId: number; format: 'DBF' | 'ACCESS'; outputSet: OutputSetResult;
      reports: { file: Report | AccessFileReport; tables: Report[] }; naming: TableNamingEntry[];
      preview: TablePreview }
  | { kind: 'preview'; runId: number; preview: TablePreview }
  | { kind: 'error'; runId: number; message: string };
```

On `'run'`, the worker calls `classifyInput(bytes)` (ignoring any main-thread hint —
Requirement 3.2 classifies from full bytes independently), then `exhumeDbf(bytes,
memoBytes ?? undefined)` or `exhumeAccess(bytes)` exactly once, then `buildOutputSet`,
then slices the first table (or the requested one, for `'preview'`) to at most
`PREVIEW_LIMIT` rows. The worker module is the only place in `packages/web/src` that
calls `exhumeDbf`/`exhumeAccess`; `src/worker/client.ts` on the main thread only
constructs the `Worker`, posts messages, and listens, never importing `exhumeDbf`/
`exhumeAccess` itself (enforced by the same kind of static import test core/cli/mcp
already run, scoped to `src/` outside `worker/exhume.worker.ts`).

**Test seam (added with task 18.1).** The worker logic lives in `src/worker/handler.ts` as `createHandler(deps: { exhumeDbf(bytes, memo?): Exhumation; exhumeAccess(bytes): AccessExhumation }): (msg: WorkerRequest) => WorkerResponse`, which keeps the last run so `'preview'` can slice it; `handler.ts` also owns `WorkerRequest`/`WorkerResponse`, imports `classifyInput` and `buildOutputSet` directly (pure), and receives the two parsers only through `deps`, never by import. `exhume.worker.ts` imports the real `exhumeDbf`/`exhumeAccess`, calls `createHandler`, and only wires `self.onmessage`/`postMessage`, so it remains the one file the static test allows to import them. Tests (18.2 to 18.6) pass the counting fake from `test/worker/arbitraries.ts` as `deps`.

### 9. `packages/web/src/worker/client.ts` (new, runs on the main thread)

```ts
export interface WorkerClient {
  run(input: { format: InputFormat | null; bytes: ArrayBuffer; memoBytes: ArrayBuffer | null; stem: string }): number; // returns runId
  requestPreview(tableIndex: number): void;
  cancel(): void;
}
export function createWorkerClient(onMessage: (msg: WorkerResponse) => void): WorkerClient;
```

Owns the `Worker` instance, a monotonically increasing `runId` counter, and
`cancel()` → `worker.terminate()` + constructing a fresh `Worker` for the next run (a
terminated Worker cannot be reused). The `App` component ignores any message whose
`runId` does not match its current run id (Requirement 4.5), so a late message from a
just-cancelled run is a no-op rather than a special case in the worker.

### 10. React components (`packages/web/src/components/`)

| Component | Responsibility |
|---|---|
| `App.tsx` | Top-level state machine: `idle → selecting → running → done \| failed`, plus `Start Over`. Holds the current `runId`, selected files, and worker client. |
| `IntakeTray.tsx` | File input + drop target (Requirement 2); shows selected file facts and the extension-mismatch note (Requirement 3.5). |
| `SizeAdvisory.tsx` | The size note/refusal of Requirement 4.8/4.9. |
| `RunStatus.tsx` | Running/cancel UI (Requirement 4.3/4.4), the live region (Requirement 14.4). |
| `Stamp.tsx` | The archival stamp (Requirement 15.5) plus the plain-text Verdict (Requirement 10.1). |
| `ReportView.tsx` | Statement, source, rows, checks, columns, diagnostics (paged), per Requirement 10. Pure presentational component taking a `Report` or `AccessFileReport`. |
| `DiagnosticList.tsx` | Paged diagnostic rendering (Requirement 10.5/10.7), using `explanationFor`. |
| `RowPreview.tsx` | The bounded table preview (Requirement 11). |
| `TableList.tsx` | Access table picker (Requirement 12). |
| `DownloadPanel.tsx` | Per-Output_Group download controls plus the ZIP control (Requirements 7, 8, 9). |
| `Footer.tsx` | The local-only notice (Requirement 1.6). |

#### App done-phase view

When the run state is `done`, `App` renders, in order: the `Stamp` with `deriveVerdict` over
the result's reports; `ReportView` for the main report (the per-table `Report` for dBase, the
`AccessFileReport` for Access); for Access, `TableList` over `fileReport.tables` with the
result's naming and `outputStem(file.name)`, then `ReportView` for the selected table's report
when `reports.tables` holds it; `RowPreview` for the current preview, or
`strings.download.noTable` when no table was produced (Requirement 11.8); `DownloadPanel` over
the Output_Set files, or `strings.errors.outputSetFailed` when `buildOutputSet` failed
(Requirement 17.5); and Start Over. Selecting a table calls `client.requestPreview(index)`.
The selection and any `'preview'` response are stored with their run id and used only while
that run id is the done run, so a preview from an earlier run is never shown. The failed
phase shows its message through `RunStatus`. `test/run/app-done.test.tsx` covers this with
results produced by `createHandler` over the real parsers on `samples/` files.

#### DownloadPanel contract

`DownloadPanel` is a named export with props `{ files: readonly OutputFile[]; stem: string }`.
It renders one `<section>` per Output_Group: the file-level group (`tableIndex` null) first,
labelled `strings.download.fileLevelGroup`, then one per table index in ascending order. Within
a group the order is `REPORT_JSON`, `REPORT_TEXT`, `CSV`. A CSV whose group lacks either report
is neither offered nor zipped; `strings.download.csvWithheld(name)` names it. The ZIP control
passes every offered file, in group order, to `buildZip`; a refusal shows
`strings.errors.zipFailed(reason)` in a `role="alert"` region and starts no download. A
`createObjectURL` or click failure shows `strings.errors.downloadFailed(name)`.

#### IntakeTray contract

`IntakeTray` is a named export and is uncontrolled. It owns the Input_File and Memo_File
selection and classifies by running core's `classifyInput` on `file.slice(0, 19)`.

- Props: `onChange?: (sel: { file: File | null; memoFile: File | null; format: 'DBF' | 'ACCESS' | null }) => void`,
  called after classification completes, and `disabled?: boolean`. `App` owns the run
  and resets the tray by remounting it with a new `key`.
- Labels: the Input_File input has the accessible name `strings.a11y.intakeFile` and the
  memo input `strings.a11y.intakeMemo`. Each input sits inside a `<label>` whose visible
  text is `strings.intake.pickButton` / `strings.intake.memoPickButton`.
- Selected file: `strings.intake.selectedFile(name, size, format)` is the full text of one element.
  A selected memo is shown with `strings.intake.selectedMemo(name, size)`.
- Mismatch: `strings.format.mismatch(ext, detected)`, with `ext` as written in the name and
  without the dot. Shown when `dbf` names an Access file, or `mdb`/`accdb` names a dBase file.
  The comparison ignores case.
- Memo field: present only when the format is `DBF`. For `ACCESS` the tray shows
  `strings.intake.accessNoMemo` and no memo input.
- More than one file (change or drop): `strings.intake.multipleFiles` appears in the
  `role="status"` region. Nothing else changes and `onChange` is not called.
- A drop uses the same path as the input. The hint text is `strings.intake.dropHint`.
  The tray carries `.intake-tray`, plus `.intake-tray--dragover` while a drag is over it.
- Replacing the file with one of a different format discards the memo (2.7). The tray
  shows `strings.intake.memoDiscarded(memoName)` and `onChange` reports `memoFile: null`.
- A file whose first bytes cannot be read keeps the previous selection and shows
  `strings.errors.readFailed(name)`.
- A memo change with more than one file is ignored. An empty memo change clears the memo.
- Accessibility: the pick control is the native input, laid over its visible button, so it
  is reachable by keyboard. The focus ring shows on the button. The notes region is
  `role="status"` with `aria-live="polite"`.
- Styles are in `components/IntakeTray.css` (tokens only). Transitions and the drag-over
  glow stay in `theme/motion.css`.

#### ReportView contract

`ReportView` is a named export with props `{ report: Report | AccessFileReport }`, told apart
by `schemaVersion` (1 or 2). It renders the statement, then sections headed by
`strings.report.*Heading`, with `DiagnosticList` for diagnostics. Every `<table>` has a caption,
`th scope="col"` headers and `th scope="row"` row headers. Escaping rule: file-derived text
goes through `printable`, which is core's `escapeControlAndSurrogates` (exported from the core
root) followed by a web-only step that writes the bidirectional controls in the same
`\u{XXXX}` notation, so web and text reports escape control characters identically.
Styles are in `components/ReportView.css` (tokens only, paper surface and `--shadow-paper`);
the reveal motion is added later in `theme/motion.css`.

`ReportView`, `DiagnosticList`, `RowPreview`, `TableList`, `DownloadPanel`, `Stamp` are
pure functions of props (a `Report`/`AccessFileReport`/`OutputFile[]`/`TablePreview`),
so component tests render them directly with generated data without needing a real
Worker — only the end-to-end Playwright test exercises the real worker and a real
file.

### 11. `packages/web/src/zip/writer.ts` (new)

```ts
export interface ZipEntryInput { name: string; bytes: Uint8Array }
export type ZipResult = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

/** STORE-only (uncompressed) ZIP, UTF-8 names, fixed 1980-01-01 DOS timestamp. Never throws. */
export function buildZip(entries: readonly ZipEntryInput[]): ZipResult;
```

Local file header + central directory + end-of-central-directory, per the ZIP format
(PKWARE APPNOTE.TXT); CRC-32 computed with a small table-based implementation (no
dependency, same style as `raw-token.ts`'s hand-rolled base64url table). General
purpose bit flag 11 (0x0800, UTF-8 names) is always set, since Output_File names may
contain non-ASCII table names. Entry count is capped at 65 535 (ZIP's non-ZIP64 limit)
and total/entry size at 4 294 967 295 bytes; `buildZip` returns `{ ok: false }` rather
than silently writing a wrapping/truncated ZIP64-shaped value it does not implement.

Limit checking is a separate pure export, called by `buildZip` before it allocates anything:

```ts
export type ZipLimitReason =
  | 'TOO_MANY_ENTRIES' | 'INVALID_SIZE' | 'UNSAFE_NAME'
  | 'DUPLICATE_NAME' | 'ENTRY_TOO_LARGE' | 'ARCHIVE_TOO_LARGE';
export function checkZipLimits(
  descriptors: readonly { name: string; size: number }[],
): { ok: true } | { ok: false; reason: ZipLimitReason };
```

`ZipResult`'s `reason` is a `ZipLimitReason` and equals the code `checkZipLimits` returns for the same
entries. Neither function throws, for any input. Checks run in this order and the first failure
is reported: more than 65 535 entries (`TOO_MANY_ENTRIES`); a size that is not a non-negative
integer, including NaN and Infinity (`INVALID_SIZE`); a name that is empty, `.`, `..`, contains
`/`, `\` or NUL, or exceeds 65 535 bytes once UTF-8 encoded (`UNSAFE_NAME`); two names equal after
UTF-8 encoding (`DUPLICATE_NAME`); an entry over 4 294 967 295 bytes (`ENTRY_TOO_LARGE`); an
archive over 4 294 967 295 bytes (`ARCHIVE_TOO_LARGE`). The archive size is computed exactly as
22 (end-of-central-directory) plus, per entry, 30 + name bytes (local header) + size + 46 + name
bytes (central header), so the central-directory offset and every header offset also fit in 32 bits.
An entry of exactly 4 294 967 295 bytes therefore reports `ARCHIVE_TOO_LARGE`, because the headers
push the archive over the same limit.

### 12. `packages/web/vite.config.ts`, `index.html`, `index.tsx`

Standard Vite + React setup. `index.html` carries the CSP `<meta>` tag (Requirement
1.2/1.3) and the single `<div id="root">`; Vite's build inlines no remote URL.
`vite.config.ts` sets `base: './'` (relative asset paths, so the built `dist/` can be
opened from `file://` or served from any path) and configures the Worker as
`type: 'module'` (Vite's default ESM worker format).

## Data Models

No new Core report schema. New plain types, all already shown above:
`OutputFile`/`OutputFileKind`/`OutputSetInput`/`OutputSetResult` (core),
`WorkerRequest`/`WorkerResponse` (web, worker protocol), `TokenPair` (web, theme),
`ZipEntryInput`/`ZipResult` (web, zip).

The type, `PREVIEW_LIMIT` (50), and the shared row-slicing helper `sliceTablePreview` live in `packages/web/src/model/table-preview.ts`.
```ts
// packages/web/src/model/table-preview.ts
export interface TablePreview {
  tableIndex: number | null; // null for a dBase table
  columns: readonly { name: string }[];
  rows: readonly { deleted: boolean; values: readonly DbfValue[] }[];
  totalRowCount: number;
  truncated: boolean; // true when totalRowCount > rows.length
}

// packages/web/src/model/run-state.ts
export type RunState =
  | { phase: 'idle' }
  | { phase: 'selecting'; file: File; memoFile: File | null; detected: InputFormat; mismatchNote: string | null }
  | { phase: 'running'; runId: number; file: File }
  | { phase: 'done'; runId: number; format: InputFormat; outputSet: OutputFile[]; fileReport: Report | AccessFileReport;
      tableReports: Report[]; naming: TableNamingEntry[]; selectedTableIndex: number | null; preview: TablePreview }
  | { phase: 'failed'; runId: number; message: string; detail: string | null };
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid
executions of a system — essentially, a formal statement about what the system should
do. Properties serve as the bridge between human-readable specifications and
machine-verifiable correctness guarantees.*

### Property 1: Stem derivation matches the CLI's rule

*For any* file name string, `outputStem(name)` equals the stem the CLI's
`computeOutputPaths`/`computeAccessOutputPaths` derive from the same name
(`basename` with its final `extname` removed).

**Validates: Requirements 5.2, 6.2**

### Property 2: `buildOutputSet` names match the CLI's naming rule

*For any* stem and any dBase or Access exhumation (varying outcome, table count, and
table names, including names that collide after slugifying), the file names
`buildOutputSet` returns equal, in the same order, the file names
`computeOutputPaths`/`computeAccessOutputPaths` would compute for the same stem and
table names.

**Validates: Requirements 5.1, 5.7, 6.4**

### Property 3: `buildOutputSet` content equals direct calls to the underlying functions

*For any* dBase exhumation, the report-JSON, report-text, and CSV entries
`buildOutputSet` returns equal, respectively, `JSON.stringify(exhumation.report)`,
`renderReportText(exhumation.report)`, and `tableToCsv(exhumation.table)`. *For any*
Access exhumation, the file-level pair equals
`renderAccessFileReportOutput(fileReport, naming, csvNames)`'s `json`/`text` fields,
and each table's trio equals the same three direct calls on that table's report and
database table.

**Validates: Requirements 6.5, 6.6**

### Property 4: The web Output_Set is byte-for-byte identical to the CLI's Output_Set

*For any* generated dBase or Access input (and for every file in `samples/`), the
`OutputFile` list `buildOutputSet` returns, serialized as UTF-8 with no BOM, is
byte-for-byte identical to the files the CLI writes to disk for the same input bytes,
compared by matching file name.

**Validates: Requirements 5.3, 6.9**

### Property 5: A table/report-count mismatch fails closed; otherwise `buildOutputSet` succeeds

*For any* Access exhumation, `buildOutputSet` returns `{ ok: false }` when
`database.tables.length` differs from `tableReports.length`, and returns `{ ok: true }`
with one trio per table otherwise. *For any* `ok: false` dBase or Access exhumation,
the returned file list contains no `'CSV'` entry.

**Validates: Requirements 6.3, 6.7**

### Property 6: `outputStem` and `buildOutputSet` are total and non-mutating

*For any* input, including arbitrary strings and malformed exhumation-shaped objects,
`outputStem` and `buildOutputSet` return without throwing and leave their input
arguments structurally unchanged (deep-equal to a clone taken before the call).

**Validates: Requirements 6.10**

### Property 7: Unsafe stem characters are replaced consistently and reported

*For any* file name containing `/`, `\`, `:`, NUL, or another C0/C1 control character,
the Web_App's Safe_Stem has every such character replaced with `_`, every Output_File
name is built from that Safe_Stem, and the shown note contains both the original stem
and the Safe_Stem.

**Validates: Requirements 5.4**

### Property 8: Output text round-trips as UTF-8 with no BOM

*For any* Output_File text (including non-ASCII table names and diagnostic text), the
UTF-8-encoded bytes do not begin with the BOM sequence `EF BB BF`, and decoding those
bytes as UTF-8 reproduces the original text exactly.

**Validates: Requirements 5.5**

### Property 9: Classification agrees between the 19-byte prefix and the full buffer

*For any* byte sequence, `classifyInput` of its first 19 bytes (or of the whole
sequence when shorter) equals `classifyInput` of the whole sequence, and the worker's
dispatch (`exhumeAccess` vs. `exhumeDbf`) matches that classification exactly once per
run.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 10: An extension/content mismatch is reported with both facts

*For any* file name extension and any byte buffer whose detected format differs from
what that extension would suggest, the shown note's text contains the extension, the
detected format, and states that the file contents were used.

**Validates: Requirements 3.5**

### Property 11: Memo bytes reach only `exhumeDbf`, and only for a Dbf_Input

*For any* combination of detected format and memo-file presence, the worker passes
memo bytes as `exhumeDbf`'s second argument if and only if the format is `DBF` and a
memo file was supplied, and never passes a memo argument to `exhumeAccess`.

**Validates: Requirements 3.6**

### Property 12: Selecting a file reflects its name, size, and detected format exactly

*For any* file name, size, and byte content, after selection the Web_App displays that
exact name, that exact size, and the format `classifyInput` returns for that content.

**Validates: Requirements 2.4**

### Property 13: The memo field's presence follows classification alone

*For any* byte content, the Memo_File field is shown if and only if `classifyInput`
of that content is `DBF`; when it is `ACCESS`, the field is absent and the no-memo
note is shown.

**Validates: Requirements 2.5, 2.6**

### Property 14: Selecting more than one file for the Input_File slot changes nothing

*For any* list of two or more candidate files offered to the Intake_Tray at once, the
selection state after the attempt equals the selection state before it, and the
one-file/one-memo-field message is shown.

**Validates: Requirements 2.3**

### Property 15: Start Over always returns to the same empty state

*For any* sequence of actions that reaches the running, done, or failed phase with any
selected files, activating Start Over yields a state deep-equal to the app's initial
state, with focus on the Intake_Tray.

**Validates: Requirements 2.9**

### Property 16: `exhumeDbf`/`exhumeAccess` run exactly once per run, only in the worker

*For any* run, the injected call-counting exhumation functions are called exactly
once in total for that run id, and never from a main-thread-side import.

**Validates: Requirements 4.2**

### Property 17: Cancel restores the pre-run state and terminates the worker

*For any* selected file (and optional memo file) and any point during a run, activating
Cancel terminates the active worker exactly once and returns the UI to the selecting
state with the same file and memo file still selected.

**Validates: Requirements 4.4**

### Property 18: A stale run id's result is always discarded

*For any* sequence of run ids where a response arrives tagged with an id that is not
the current run id, the displayed state is unchanged by that response.

**Validates: Requirements 4.5**

### Property 19: A table preview request returns at most the preview limit, matching that table

*For any* Access exhumation with N tables and any requested index in range, the
returned preview has at most `PREVIEW_LIMIT` rows, its column list equals that table's
columns, and its rows equal that table's first rows in order.

**Validates: Requirements 4.7, 11.1**

### Property 20: The size advisory and refusal thresholds are mutually exclusive and correct

*For any* file size, the advisory note is shown if and only if the size is strictly
greater than `Size_Advisory_Threshold` and at most `Size_Limit`; the run is refused if
and only if the size (of the input file or the memo file) is strictly greater than
`Size_Limit`; refusal always states the size found and the limit.

**Validates: Requirements 4.8, 4.9**

### Property 21: The Verdict is a total, three-way function of outcome and warning counts

*For any* dBase report or Access file report plus table reports, the Verdict is
`UNREADABLE` when the relevant outcome is `UNREADABLE`; otherwise
`RECOVERED WITH WARNINGS` when the file report's or any table report's warning count
is greater than 0; otherwise `RECOVERED`. The Stamp and the plain Verdict text always
show the same one of exactly these three values.

Signature (`packages/web/src/model/verdict.ts`): `deriveVerdict(input: { format: 'DBF'; report: Report } | { format: 'ACCESS'; fileReport: AccessFileReport; tableReports: readonly Report[] }): Verdict`.

**Validates: Requirements 10.1, 10.2, 13.6**

### Property 22: The Report_View shows every stated fact of a report

*For any* `Report` or `AccessFileReport` value, including hostile text and edge-case
diagnostic codes, the rendered view's text contains: the statement field verbatim;
every listed source, row, and check fact; for each column, its index, name, source
type, normalized type, length, decimals, lossy state and reasons, and checksum; and
for every diagnostic, its code, severity word, decimal and hexadecimal offset, record
number when present, message, expected text, found text, and the meaning/effect/action
from `explanationFor` — with every such character sequence escaped so that a control
character, an unpaired surrogate, or a bidirectional override character appears as a
visible `\uXXXX` form rather than raw.

**Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.8, 10.10**

### Property 23: Diagnostic paging always reaches every diagnostic, with an accurate count

*For any* diagnostics array of any length, repeatedly activating the "show more"
control eventually displays all entries, and at every step the shown "Showing N of M"
count is accurate.

**Validates: Requirements 10.7, 10.11**

### Property 24: Hostile report text is never parsed as markup

*For any* report field containing characters that look like HTML (`<`, `&`, a tag-like
substring), the rendered DOM's text content equals that field's string value exactly,
and no additional element is created from it.

**Validates: Requirements 10.9**

### Property 25: The row preview distinguishes `null`, `0`, `""`, bytes, and booleans

*For any* generated row of `DbfValue`/`AccessValue`s (including `null`, `0`, `-0`,
`""`, arbitrary `Uint8Array`s, and both booleans), the preview shows `null` as a
distinct `NULL` marker, `0` and `-0` as `0`, `""` as `""` (distinct from both), a
`Uint8Array` as `encodeRawToken` of its bytes, and a boolean as `true`/`false`; a
deleted row's first cell states `deleted` and a non-deleted row's does not.

**Validates: Requirements 11.2, 11.3, 11.4**

### Property 26: Long preview cells are truncated with an accurate remainder count

*For any* string value longer than `Cell_Display_Limit` Unicode code points (including
strings built from surrogate pairs), the preview shows exactly the first
`Cell_Display_Limit` code points followed by a marker stating the exact number of
remaining code points.

**Validates: Requirements 11.5**

### Property 27: The Access table list shows every table's five facts in order

*For any* list of Access tables with their naming entries (varying count, including
zero, and including names that collide after slugifying), the rendered table list
shows, in table order, each table's index, name, slug, row count, and diagnostic
count, and the slug is shown adjacent to the CSV file name it names.

**Validates: Requirements 12.1, 12.5**

### Property 28: Choosing a table shows that table alone as selected

*For any* table list and any index chosen from it, after choosing, exactly that
entry is marked selected and the shown report and preview are that table's; on run
completion with at least one table and no explicit choice yet, the first table is
selected.

**Validates: Requirements 12.2, 12.3**

### Property 29: Every interactive control has a correct, non-empty accessible name

*For any* rendered state with a generated number of downloadable files and/or tables
(including hostile/long file and table names), every interactive control's computed
accessible name is non-empty and is derived from the corresponding file or table name
where one applies.

**Validates: Requirements 14.2**

### Property 30: Tab order reaches every interactive control regardless of count

*For any* generated number of Output_Files and/or Access tables, repeatedly pressing
Tab from the top of the document eventually focuses every interactive control exactly
once per forward pass, and Enter or Space activates the focused control.

**Validates: Requirements 14.1**

### Property 31: Rendered data tables carry a caption and scoped header cells

*For any* generated preview table or Access table list (varying column and row
counts), every header cell has a `scope` attribute and the table has a non-empty
caption.

**Validates: Requirements 14.6**

### Property 32: The contrast-ratio function is bounded and symmetric

*For any* two valid sRGB hex colors, `contrastRatio` returns a number in `[1, 21]`,
and `contrastRatio(a, b)` equals `contrastRatio(b, a)`.

**Validates: Requirements 16.1, 16.2**

### Property 33: A CSV is never offered, and never zipped, without both of its reports

*For any* generated Output_Set (varying outcome and table count), every rendered
download group that contains a `'CSV'` entry also contains that same table's
`'REPORT_JSON'` and `'REPORT_TEXT'` entries, listed before the CSV; the ZIP's entry
list is exactly the Output_Set's entry list, so the same containment holds for it.
When the exhumation is `ok: false`, no group contains a `'CSV'` entry and the Web_App
states that no table was produced.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 34: A download control is correctly labelled, typed, triggered, and cleaned up

*For any* generated `OutputFile` (varying name and content, including hostile text),
its download control's accessible label contains the file name and its byte length;
activating it creates exactly one object URL over exactly that file's bytes, sets the
anchor's `download` attribute to the file's name, triggers exactly one click, uses the
media type fixed by the file's kind (`text/csv;charset=utf-8`,
`application/json`, `text/plain;charset=utf-8`), and revokes the created object URL
exactly once afterward.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4**

### Property 35: The ZIP control downloads a correctly named archive

*For any* Safe_Stem, activating the ZIP control triggers exactly one download named
`` `${safeStem}.exhumed.zip` ``.

**Validates: Requirements 9.1**

### Property 36: ZIP round trip — every entry's name and bytes are recovered

*For any* list of entries (varying names, including non-ASCII names, and varying
byte content, including empty content), a conformant ZIP reader applied to
`buildZip(entries)`'s output recovers every entry's exact name, in the same order,
and every entry's exact bytes, and the per-entry CRC-32 stored in the archive matches
an independently computed CRC-32 of those bytes.

**Validates: Requirements 9.2, 9.3, 9.4**

### Property 37: Calling `buildZip` twice on equal input produces identical bytes

*For any* list of entries, calling `buildZip` twice on deeply equal input produces
byte-identical output (no wall-clock timestamp, no random content, no Map/Set
iteration-order dependency).

**Validates: Requirements 9.3**

### Property 38: `buildZip` fails closed over its stated limits, without throwing

*For any* entry-count or declared-size value at or beyond the ZIP_Writer's stated
limits (65 535 entries; 4 294 967 295 bytes per entry or in total), `buildZip` returns
`{ ok: false }` naming the exceeded limit rather than throwing or producing a
malformed archive; for any input at all, including entries with empty names or empty
content, `buildZip` returns without throwing.

**Validates: Requirements 9.5, 9.7**

### Property 39: A file-read failure is reported with the file's name and the browser's reason, and starts no run

*For any* file name and any simulated read-rejection reason, the shown message
contains both, and no run begins.

**Validates: Requirements 17.2**

### Property 40: A worker failure is reported with the file's name and size, and offers recovery

*For any* file name and size and any simulated worker error or malformed message
(including a simulated allocation failure), the shown message contains the file name
and size and offers Start Over; the allocation-failure case additionally states that
the command-line program can process larger files.

**Validates: Requirements 17.3, 17.4**

### Property 41: A download-creation failure names the file and the reason, without crashing the app

*For any* file name and any simulated `createObjectURL`/anchor-click failure reason,
the shown message contains both, and the app remains in a state where other controls
still work.

**Validates: Requirements 17.6**

### Property 42: Raw exception detail never appears outside an opened detail control

*For any* generated Error-like object (varying message and stack text, including
hostile text), the always-visible message text does not contain the raw stack text,
and the stack text appears only inside a detail element that starts closed.

**Validates: Requirements 17.7**

## Property Reflection

Initial prework identified roughly 70 candidate acceptance criteria as property
-testable; after merging, 42 properties remain.

- Requirement 5.1 (naming matches the CLI) and 5.7/6.4 (distinct names, fixed order)
  all concern "what names and how many entries does `buildOutputSet` produce," so they
  are one property (Property 2) over a shared `OutputFile`-list generator, rather than
  three properties that would each re-derive the same expected-name computation.
- Requirement 6.5 and 6.6 (dBase content equals direct calls; Access content equals
  direct calls) stay as one property (Property 3) with two input branches, since both
  assert the same kind of fact — equality with a named existing function — and a
  shared assertion helper keeps a future failure's cause (which branch, which function)
  visible in one place rather than two near-duplicate properties.
- Requirement 5.3 ("byte for byte... except as 5.4 states") and 6.9 ("CLI keeps every
  existing behavior") are the same underlying fact viewed from two directions (the web
  output equals the CLI output; the CLI's refactor changes nothing) and are tested
  together in Property 4 by comparing both surfaces' output to the same
  `buildOutputSet` call.
- Requirement 11.1, 11.6, and 11.7 (preview row count, the "N of M" statement, and the
  zero-rows statement) are one property (folded into Property 19) over a row-count
  generator that already includes 0 and values both above and below the limit, rather
  than three properties that would each need the same table generator.
- Requirement 7.1, 7.2, and 7.3 (CSV requires its reports; reports listed first; ZIP
  mirrors the same containment) are one property (Property 33) because all three are
  consequences of a single grouping invariant on the `OutputFile` list that
  `DownloadPanel` and the ZIP control both read; testing them separately would
  construct the same `OutputFile` generator three times to check three views of one
  invariant.
- Requirement 6.3 ("table/report count mismatch fails") and 6.7 ("`ok:false` ⇒ no CSV")
  are two distinct failure modes of the same function and are kept as two assertions
  inside Property 5 rather than split further, since both read directly off
  `buildOutputSet`'s result without needing separate generators.
- Requirement 9.2 (entries at root, in order) and 9.4 (round trip) were merged into
  Property 36: a reader that recovers every name in order and every entry's bytes
  already proves both facts; checking order separately from content would duplicate
  the reader harness for no added assurance.
- Requirement 10.1/10.2/13.6 (Stamp shows the Verdict; the three-way derivation rule;
  exactly three Verdict strings exist) are one property (Property 21), mirroring how
  `access-surfaces`' Property 12 merged its three exit-code rows into one lookup-table
  property.
- Requirement 10.3, 10.4, 10.5, 10.6, 10.8, 10.10 (every report fact appears; column
  facts; diagnostic fields and explanations; severity as a word; escaping; the
  statement's wording) are one property (Property 22) because they are all instances
  of "the rendered text contains fact X derived from field Y," checked with one
  render-and-scan helper over one large `Report`/`AccessFileReport` generator; one
  property keeps the "never hide a fact" guarantee auditable as a single list of
  fields rather than six generators that could drift out of sync with the report
  shape.
- Requirement 17.1 and 17.5 (an `ok:false` exhumation is shown as `UNREADABLE` with
  its reports, not as an app error; a `buildOutputSet` failure shows its reason and
  withholds downloads) are already fully covered by Property 5 (no CSV on failure),
  Property 21 (Verdict derivation), and Property 33 (download grouping); no separate
  property was written for either, since a dedicated property would re-assert facts
  already pinned down by those three.
- Requirement 18's static/structural criteria (import boundaries, dependency lists,
  build output location, strict compiler options) have no "for all inputs" form; they
  are checked once each by example/static tests (Testing Strategy), the same way
  core/cli/mcp already check their own module boundaries.
- Requirement 15's visual/asset criteria (token file structure, vendored font
  presence, motion.css completeness, no-framework dependency absence) are either
  one-time structural facts (checked by static tests) or already subsumed by Property
  22's "never softens the facts" guarantee (15.10) and Property 32/the token-pair data
  -driven test (contrast, 15.2/15.4's AA requirement via Requirement 16); no additional
  properties were written for them.

No further merges were made: each remaining property exercises a distinct function or
a distinct user-observable invariant (for instance, Properties 16-18 all concern the
worker/run lifecycle but check three independent failure/race conditions — call count,
cancellation, and stale results — that one property could not state without
conflating unrelated causes of a wrong displayed state).

## Visual Direction

"A records office after hours": the product is dry and factual; the screen looks like
a records office that stayed open past closing, lit by one desk lamp. Every visual
device points at the facts (the stamp, the paper surface, the grain) rather than
decorating over them, so Requirement 15.10's "never softens the information" rule is a
design constraint, not an afterthought.

### Palette and contrast table

All colors are defined once in `tokens.css`. Ratios below are computed by
`contrastRatio` (Property 32) and are also asserted by the data-driven token-pair test
(Requirement 16.3); `✓ AA` marks a ratio meeting the 4.5:1 (normal text) or 3:1 (large
text / UI boundary) WCAG 2.1 AA threshold for that use.

| Token | Hex | Role |
|---|---|---|
| `--color-ink` | `#14110f` | Page background (deep ink) |
| `--color-panel` | `#1d1916` | Card/panel surface |
| `--color-raised` | `#26201b` | Raised surface (buttons, inputs) |
| `--color-text` | `#ebe3d3` | Primary text on ink/panel/raised |
| `--color-muted` | `#b8ad98` | Secondary text on ink/panel/raised |
| `--color-amber` | `#e3a53a` | Warm lantern accent (links, focus text, active state) |
| `--color-cold` | `#86b9cf` | Cold accent (informational, secondary accent) |
| `--color-border` | `#6b5f4f` | Borders/dividers on dark surfaces (non-text; large-scale use) |
| `--color-paper` | `#e9dcc0` | Report "document" surface (aged paper) |
| `--color-paper-ink` | `#2a2118` | Primary text on paper |
| `--color-paper-muted` | `#5a4932` | Secondary text on paper |
| `--color-paper-null` | `#5f5340` | `NULL`/`""` marker text on paper |
| `--color-stamp-ok` | `#2c5a3a` | `RECOVERED` stamp ink on paper |
| `--color-stamp-warn` | `#7a4600` | `RECOVERED WITH WARNINGS` stamp ink on paper |
| `--color-stamp-bad` | `#8c2a1c` | `UNREADABLE` stamp ink on paper |
| `--color-focus-dark` | `#f4c95d` | Focus ring on ink/panel/raised |
| `--color-focus-paper` | `#1b4f66` | Focus ring on paper |
| `--color-btn-text` | `#14110f` | Text on an amber-filled button |

| Token_Pair (fg on bg) | Ratio | Minimum | AA use |
|---|---|---|---|
| text / ink | 14.74 | 4.5:1 | body text |
| text / panel | 13.68 | 4.5:1 | body text |
| text / raised | 12.62 | 4.5:1 | body text |
| muted / ink | 8.48 | 4.5:1 | secondary text |
| muted / panel | 7.87 | 4.5:1 | secondary text |
| muted / raised | 7.26 | 4.5:1 | secondary text |
| amber / ink | 8.69 | 4.5:1 | links, active labels |
| amber / panel | 8.07 | 4.5:1 | links, active labels |
| cold / ink | 8.82 | 4.5:1 | informational text |
| cold / panel | 8.19 | 4.5:1 | informational text |
| btn-text / amber | 8.69 | 4.5:1 | primary button label |
| focus-dark / ink | 11.96 | 3:1 | focus ring (UI boundary) |
| focus-dark / panel | 11.11 | 3:1 | focus ring (UI boundary) |
| paper-ink / paper | 11.63 | 4.5:1 | report body text |
| paper-muted / paper | 6.35 | 4.5:1 | report secondary text |
| paper-null / paper | 5.53 | 4.5:1 | `NULL`/`""` marker |
| stamp-ok / paper | 5.88 | 4.5:1 | RECOVERED stamp |
| stamp-warn / paper | 5.72 | 4.5:1 | RECOVERED WITH WARNINGS stamp |
| stamp-bad / paper | 6.28 | 4.5:1 | UNREADABLE stamp |
| focus-paper / paper | 6.56 | 3:1 | focus ring on paper (UI boundary) |
| border / ink | 3.02 | 3:1 | panel border (UI boundary only, never text) |
| border / panel | 2.81* | 3:1 | panel-on-panel border (decorative only; not relied on for a boundary a user must perceive to operate the control, so not AA-scoped) |

`*` `border`/`panel` is used only for a subtle inner divider inside an already
-bordered panel (decoration, not a required perceptual boundary); every control
boundary a user must see to operate the control uses `border`/`ink` (3.02, meets 3:1)
or a stronger pair. This is recorded in `TOKEN_PAIRS` with its true minimum
requirement (0, i.e. not AA-scoped) so the test does not misreport it as a failure.

### Typography

Serif (Spectral) for `h1`-`h3` and the Stamp text; Space Mono for file names, Output_File
names, table/column names, diagnostic codes, byte offsets, and CSV/JSON/report text
shown verbatim. Body prose (status messages, the footer, button labels) uses a
system-font stack (`-apple-system, Segoe UI, Roboto, sans-serif`) to avoid vendoring a
third family purely for UI chrome; this stays within the OFL requirement because no
system font is bundled or redistributed.

### Texture and motion

- **Stamp**: `Stamp.tsx` renders the Verdict text inside a rotated (`rotate(var(--stamp-rotation))`,
  fixed per-Verdict value in `[-3deg, 3deg]`), double-outlined `<div>` with a halftone
  -speckled border image (an inline SVG `<filter>` turbulence pattern baked to a small
  PNG at build time, bundled as an asset — not generated at run time, so it costs no
  CPU and needs no library), colored by `--color-stamp-ok/-warn/-bad`. The Verdict text
  itself (Property 21) is always present as a sibling plain-text element with full
  contrast, never only as the stamp graphic.
- **Intake tray**: a dashed `--color-border` boundary, corner "ticket" marks (CSS
  `::before`/`::after`), and a `--color-amber` glow (`box-shadow`, a token, not a
  literal) on `dragover`.
- **Grain/vignette**: one small (≤20 KB) tileable PNG noise texture, applied via
  `background-image` at low opacity (`--grain-opacity`, token) over `--color-ink`
  panels only, never over text; a radial `box-shadow`/`background` vignette darkens
  panel corners. Both are static CSS, no canvas, no run-time generation.
  **Grain and vignette contrast (Requirement 15.8)**: `texture.css` paints both layers
  as `::before`/`::after` pseudo-elements behind the content (`z-index: -1` in an isolated
  stacking context), and `grain.png` is black with alpha, so it can only darken. On
  the ink panels, darkening raises the contrast of the light text. On the paper surface
  the worst case is the paper token darkened by the maximum grain alpha (0.06 × 252/255 =
  0.0593) plus the vignette scaled by `--vignette-paper-strength` (0.05 × 40% = 2%),
  a total darkening of 0.0781, measured with `contrastRatio` against every paper pair in
  `TOKEN_PAIRS`: paper-ink 9.83 (undarkened 11.63), paper-muted 5.37 (6.35), paper-null 4.67
  (5.53), stamp-ok 4.97, stamp-warn 4.83, stamp-bad 5.31. All stay at or above 4.5:1. The
  full-strength vignette (40%) would drop paper-null to 1.82:1 in the corner, which is why
  the paper uses the scaled strength.
- **Unearthing reveal**: on transition to the `done` phase, `ReportView`'s root
  animates `opacity` and `clip-path` (a rising "soil line" `inset()` sweep) over
  ≤900 ms, defined in `motion.css`, fully disabled (the element appears at its final
  state immediately) under `prefers-reduced-motion: reduce`.
- All motion lives only in `motion.css` (Requirement 15.9); nothing elsewhere sets
  `animation`, `transition`, or `@keyframes`.

### Open questions for the user

1. Confirm the two candidate fonts (Spectral, Space Mono) or name a substitute; both
   are OFL and already on Google Fonts.
2. Confirm the `Size_Advisory_Threshold` (32 MiB) and `Size_Limit` (512 MiB) constants,
   or supply different ones; they are not derived from a measured browser limit, only
   a conservative guess.
3. Confirm the ZIP file name suffix `.exhumed.zip` (versus, for example, just `.zip`).

## Error Handling

- `outputStem`, `buildOutputSet`, `tableToCsv`, `encodeRawToken`, `decodeRawToken`,
  `classifyInput`, `slugifyTableNames`, `renderAccessFileReportOutput`, `explanationFor`
  never throw (existing rule for the reused functions; new rule, enforced by Property
  6, for `outputStem`/`buildOutputSet`). `buildOutputSet`'s only failure mode is the
  returned `{ ok: false, reason }` for a table/report-count mismatch (Property 5).
- `buildZip` never throws; every failure (entry/size limits) is a returned
  `{ ok: false, reason }` (Property 38).
- The `exhume.worker.ts` module wraps its `classifyInput`/`exhumeDbf`/`exhumeAccess`/
  `buildOutputSet` call in one try/catch; an unexpected throw becomes a `'error'`
  response naming no stack, only a fixed message, to the main thread (Requirement
  17.7, Property 42). A worker-level `onerror`/uncaught-rejection handler on the main
  thread's `Worker` instance covers a crash that prevents even that response (Property
  40).
- File reads (`File.arrayBuffer()`) are awaited inside a try/catch on the main thread
  before any bytes are transferred to the worker; a rejection becomes the Requirement
  17.2 message and starts no run (Property 39).
- `URL.createObjectURL`/anchor-click/`URL.revokeObjectURL` calls in `DownloadPanel`
  are wrapped so a failure (for example, a disabled Blob URL policy) becomes the
  Requirement 17.6 message rather than an uncaught exception (Property 41).
- React's top-level error boundary (one, around `<App />`) is a last-resort guard,
  matching the CLI's outer try/catch pattern; it is not expected to fire given the
  per-layer handling above, and when it does, it shows the same no-stack-trace message
  style with a togglable detail (Property 42).

## Testing Strategy

Per `testing.md`, property tests are written first; example tests cover named,
specific quirks.

**Property tests** (`fast-check` + `vitest`, minimum 100 iterations each, tagged `//
Feature: web-app, Property N: <title>`) implement Properties 1-42.

Generators:

- `packages/core/test/output-set/arbitraries.ts` (new): reuses
  `packages/core/test/writer/` (dBase) and `packages/core/test/access-writer/` (Access)
  to build *valid* files, then calls `exhumeDbf`/`exhumeAccess` on them to get real
  `Exhumation`/`AccessExhumation` values for Properties 1-6 — per testing.md, the test
  -only writer builds valid files; the exhumation is the real parser's real output, not
  a hand-built fixture, so Property 4's byte-parity check is comparing the CLI and the
  web app against the *same* parser output, not against each other's assumptions.
  Hostile/malformed `Exhumation`-shaped values (for Property 6's totality check) extend
  the existing `report/arbitraries.ts` hostile-value generators.
- `packages/web/test/arbitraries.ts` (new): wraps the above with web-specific shapes —
  generated `File`-like descriptors (name, size, content), generated diagnostics/report
  values (reusing `report/arbitraries.ts`'s hostile-text generators for Properties 22,
  24, 29), generated `OutputFile[]` lists (for Properties 33-35), and a fake
  `WorkerClient`/fake `Worker` capable of simulating a chosen failure, a chosen delay
  (for stale-run races), and a chosen declared memory ceiling, mirroring the
  `access-surfaces` design's fake-`FsAccess`/fake-`ServerDeps` precedent.
- `packages/web/test/zip-arbitraries.ts` (new): entry-name and byte-content generators
  for Properties 36-38, including a size-descriptor mode that asserts the limit check
  without allocating gigabytes.

**Component tests** (`vitest` + `jsdom` + `@testing-library/react` + `@testing-library/dom`,
new dev dependencies listed in requirements.md's Decisions section) render
`ReportView`, `DiagnosticList`, `RowPreview`, `TableList`, `DownloadPanel`, `Stamp`,
`IntakeTray`, and `App` (with the fake `WorkerClient`) directly, driving them with the
generators above for the property tests and with hand-picked fixtures for the example
tests below.

**Example/unit tests** cover named quirks and structural facts, one file per topic,
following the repo's `*.test.ts`/`*.property.test.ts` naming split:

- `csp.test.ts`: the built `dist/index.html` contains the exact CSP directive string
  and none of the forbidden tokens (Requirement 1.2, 1.3).
- `no-network-apis.test.ts`: static scan of `packages/web/src/**/*.ts(x)` for
  `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource`/`sendBeacon` identifiers, outside
  string/comment text (Requirement 1.4, 1.5), mirroring `packages/*/test/static/`.
- `no-storage-writes.test.ts`: spies on `localStorage`/`sessionStorage`/`indexedDB`/
  `document.cookie`/Cache API during a full run and asserts none were called with file
  content (Requirement 1.7).
- `footer-present.test.ts`: one assertion per `RunState` phase that the footer text is
  present (Requirement 1.6).
- `start-control.test.ts`: Start is disabled with no file selected, enabled with one
  (Requirement 2.8).
- `no-module-worker.test.ts`: with `window.Worker` deleted, the app shows the
  unsupported message and starts no run (Requirement 4.10).
- `strings.banned.test.ts`: iterates every string/template-result in `strings.ts`
  (calling each template function with representative arguments) and asserts none
  contains a `BANNED_TERMS` word, the extra theme-word list, an exclamation mark, or an
  emoji/pictographic code point, mirroring `messages.banned.test.ts`/
  `errors.property.test.ts`'s data-driven pattern over a fixed, enumerable string set.
- `imports.static.test.ts`: every `packages/web/src/**/*.ts(x)` file outside
  `worker/exhume.worker.ts` imports only `@exhumed/core`, `react`, `react-dom`,
  relative paths, or a local asset; `worker/exhume.worker.ts` is the only file
  importing `exhumeDbf`/`exhumeAccess` (Requirement 18.1, mirrors
  `packages/*/test/static/imports.test.ts`).
- `deps.static.test.ts`: `packages/web/package.json`'s `dependencies` is exactly
  `{ "@exhumed/core", "react", "react-dom" }`; `packages/core/package.json`'s
  `dependencies` is still `{}` (Requirement 18.3, 18.4).
- `tokens.contrast.test.ts`: reads `TOKEN_PAIRS`, computes each with `contrastRatio`
  against the literal values in `tokens.css`, and fails below each pair's stated
  minimum (Requirement 16.3; the function itself is Property 32).
- `motion.reduced.test.ts`: parses `motion.css` and asserts every `animation`/
  `transition` property name declared outside the reduced-motion block is also set to
  a disabling value inside it (Requirement 15.9, 14.8).
- `fonts.license.test.ts`: asserts `OFL.txt` exists beside each vendored font family's
  files (Requirement 15.4).
- `a11y-controls.test.ts`: testing-library keyboard simulation confirms every control
  in a representative (1-file, multi-table) rendered state is Tab-reachable and
  Enter/Space-activatable (Requirement 14.1's example half) and that heading levels
  don't skip and landmarks are present (Requirement 14.5).
- `build-output.test.ts`: after `vite build`, `packages/web/dist/` contains exactly one
  HTML entry plus JS/CSS/font/image assets, and no file contains a `http://`/`https://`
  URL other than inside a comment crediting a font/data source (Requirement 18.5, 1.5).

**Integration/real-sample tests**: `packages/cli/test/output-set-parity.samples.test.ts`
(Node-only, reads real files) runs `buildOutputSet` against every file in `samples/dbf/`
and `samples/access/` and asserts byte parity with the CLI's actual written output
(Property 4's real-sample half, per the user's explicit requirement). It lives in `cli`
because a core test that imports the CLI would break the rule that core imports nothing
from sibling packages.

**End-to-end smoke test** (`packages/web/e2e/smoke.spec.ts`, Playwright — extending the
core-only allowance in `tech.md` to `packages/web` needs user approval, listed in
requirements.md's Decisions): launches the built `dist/` in Chromium, uploads one real
sample `.dbf` file via the file input, waits for the Stamp to show `RECOVERED`, checks
the preview table, downloads the ZIP and asserts it is non-empty, runs `axe-core`
against the resulting page and asserts no serious/critical violation, and resizes the
viewport to 320px width and asserts no horizontal scrollbar on `document.body`
(Requirement 14.9).

No PBT is used for: the module-boundary/dependency/build-output static checks
(Requirement 18), the token-pair data-driven check (16.3 — the ratio function itself
is Property 32), the banned-string check (13.2/13.3/13.4 — a fixed, enumerable string
set, not a generated input space), the font-license/motion-file structural checks
(15.4, 15.9), and the 320px/axe end-to-end check (14.9) — consistent with the Property
Reflection above and with `access-surfaces` design.md's precedent of leaving fixed
-string hygiene and compile-time checks to data-driven/example tests.
