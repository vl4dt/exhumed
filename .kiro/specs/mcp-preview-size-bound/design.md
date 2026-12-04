# MCP Preview Size Bound Bugfix Design

## Overview

`exhume_access` and `exhume_dbf` can return responses above the 1 MiB cap. Both handlers
size the preview from an estimate: the preview gets half of 1 MiB, minus the serialized
size of the response without a preview, minus a fixed 512-byte reserve. The halving
assumes the text content block costs the same number of bytes as `structuredContent`. It
costs more. The text block carries `JSON.stringify(output)` as a string, and serializing
the `CallToolResult` escapes that string a second time, so every `"` and `\` in the first
serialization adds one more byte. Escape-heavy text (NUL characters, quotes, backslashes,
lone surrogates) makes the text block up to twice the size of `structuredContent`.

The fix replaces the estimate with a measurement. Each handler builds the complete
`CallToolResult` for a candidate row count, measures the UTF-8 length of
`JSON.stringify(result)`, and steps down the existing halving sequence until the response
fits. If a response with zero preview rows does not fit, or a response with no preview
does not fit, the handler returns a fixed Tool_Error and writes nothing. Report content is
never cut.

## Glossary

- **Bug_Condition (C)**: an exhume tool call for which the unfixed handler returns a
  `CallToolResult` whose Response_Size exceeds the Response_Limit.
- **Property (P)**: the response of the fixed handler is within the Response_Limit, or it
  is the fixed `responseTooLarge` Tool_Error and no response with zero preview rows (or,
  where no preview applies, the response itself) fits.
- **Preservation**: for calls outside C, the fixed handler returns what the unfixed handler
  returns, with one allowed difference stated in Expected Behavior.
- **Response_Size**: `utf8.encode(JSON.stringify(result)).length` for the `CallToolResult`
  the handler returns.
- **Response_Limit**: `DEFAULT_PREVIEW_BYTE_LIMIT`, 1,048,576 bytes, in
  `packages/mcp/src/preview.ts`.
- **Halving sequence**: the row counts the current code tries: `n0 = min(clampedMaxRows,
  totalRows)`, then `floor(n/2)` until 0. For 50 rows: 50, 25, 12, 6, 3, 1, 0.
- **Re-escape overhead**: `byteLength(result.content) - byteLength(structuredContent)`;
  the bytes the second JSON serialization of the text block adds.
- **handleExhumeAccess**: the `exhume_access` handler in
  `packages/mcp/src/tools/exhume-access.ts`.
- **handleExhume**: the `exhume_dbf` handler in `packages/mcp/src/tools/exhume.ts`.
- **buildTablePreview**: the bounded preview builder in `packages/mcp/src/preview.ts`.

## Bug Details

### Bug Condition

Both handlers compute

```
limit = floor(DEFAULT_PREVIEW_BYTE_LIMIT / 2) - byteLength(base) - 512
preview = buildTablePreview(table, maxRows, max(0, limit))
```

where `base` is the response with `preview: null`. They then add notes and return
`{ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }`.

The true Response_Size is

```
Response_Size = 33                                   // {"content":, ,"structuredContent":, }
              + 25                                   // [{"type":"text","text":}]
              + byteLength(output) + 2 + E(output)   // the text string, quoted, re-escaped
              + byteLength(output)                   // structuredContent
```

where `E(output)` is the number of `"` and `\` bytes in `JSON.stringify(output)`. The
budget covers `2 × byteLength(output)` and leaves 1,024 bytes of slack (twice the reserve)
for `E(output)`, the 60 bytes of framing, and the notes added after `base` was measured.
Each string preview cell alone contributes 8 quote bytes (`{"kind":"string","value":""}`).
A NUL character contributes one backslash (`\u0000`), a double quote or backslash two, a
lone surrogate one (`\udXXX`). When the preview sits near its budget, an `E(output)` of
a few hundred bytes (964 minus the late notes) pushes the response over the cap. Plain
text can trigger it too: 200 string cells near the budget already carry 1,600 quote bytes.

A second path to C: when `byteLength(base)` exceeds about 523,776 bytes (a file report
with many diagnostics or many tables), `limit` is clamped to 0 and the preview is empty,
but nothing stops the base itself from serializing above 1 MiB. Responses without a
preview (write paths, unreadable files, no table) are never measured at all.

**Formal Specification:**

```
FUNCTION isBugCondition(X)
  INPUT: X = (tool, input, coreResult)  // tool in {exhume_access, exhume_dbf}
  OUTPUT: boolean

  result <- F(X)                        // unfixed handler
  IF result.isError = true THEN RETURN false
  RETURN utf8Length(JSON.stringify(result)) > 1048576
END FUNCTION
```

Equivalent structural form, used to design generators. `output` is the
`structuredContent` F returns:

```
FUNCTION isBugConditionStructural(X)
  output <- F(X).structuredContent
  RETURN 2*byteLength(output) + E(output) + 60 > 1048576
END FUNCTION
```

On the preview path F keeps `2*byteLength(output)` near or below `1048576 - 1024`, so C
holds when `E(output)` (plus late notes) exceeds the unused budget. C also holds when the
response with `preview: null` is already above the cap, because F then returns a zero-row
preview without checking. Generators therefore target escape-heavy cells sized so the
preview lands near its budget, and reports with thousands of diagnostics.

### Evidence

Measured by replaying the recorded seeds against Property 14's arbitrary with
`endOnFailure: true` (first failing case, before shrinking) and the recorded path
`0:19724:1` (shrunk case). Sizes in bytes.

| Seed | Response_Size | structuredContent | text block JSON | Re-escape overhead | fileReport | naming | notes | preview | rows |
|---|---|---|---|---|---|---|---|---|---|
| -1853175839 | 1,071,425 | 478,687 | 592,705 | 114,018 | 636 | 147 | 79 | 477,732 | 50 of 55 |
| -1442318398 | 1,065,939 | 500,085 | 565,821 | 65,736 | 620 | 115 | 79 | 499,178 | 50 of 55 |
| -937205191 | 1,272,700 | 514,928 | 757,739 | 242,811 | 704 | 171 | 79 | 513,881 | 50 of 53 |
| 2043759261 | 1,051,835 | 487,142 | 564,660 | 77,518 | 631 | 139 | 2 | 486,277 | 46 of 46 |
| 995824522, path 0:19724:1 | 1,103,503 | 493,123 | 610,347 | 117,224 | 708 | 175 | 148 | 491,999 | 25 of 52 |

In every case the largest cell was a string of 36,369 to 39,996 NUL characters
(6 serialized bytes each). The JSON-RPC framing outside the `CallToolResult` was not part
of these numbers; the `{"content":…,"structuredContent":…}` framing measured 33 bytes.

Findings:

- `structuredContent` was below half the cap in every case. The overrun is entirely in the
  text block's re-escape overhead.
- fileReport, naming and notes were at most 708, 175 and 148 bytes. They are included in
  `base`. The 55 KB case is not caused by an unbudgeted report; it is the same re-escape
  overhead on a 25-row preview.
- The recorded sizes of 1 to 3 bytes over are shrinking artefacts. fast-check shrinks the
  repeat count of the long string until the response sits just above the cap. There is no
  off-by-one in the comparison.
- UTF-8 versus string length is not a cause: both handlers already measure UTF-8 bytes of
  `JSON.stringify`. `TextEncoder` sees no lone surrogates because `JSON.stringify` already
  escaped them.

`exhume_dbf` is affected. With `exhumeDbf` replaced through the same seam
`exhume-single-call.test.ts` uses, 50 rows of one string of 3,400 NUL characters gave a
Response_Size of 1,114,758 (structuredContent 514,603, text block 600,122, 25 rows
included). No existing `exhume_dbf` test measures the whole response; the
`preview-bytes` properties measure only `buildTablePreview` against its own limit, which
remains correct.

### Examples

- `exhume_access`, seed 995824522 path 0:19724:1: 4 tables, selected table 52 rows of 4
  columns with NUL-string cells. Expected: Response_Size ≤ 1,048,576 with a preview of 12
  or fewer rows and notes stating the reduced count. Actual: 1,103,503 bytes, 25 rows.
- `exhume_access`, seed -1853175839: 50 of 55 rows previewed, Response_Size 1,071,425
  before shrinking, 1,048,579 after. Expected: at most 1,048,576.
- `exhume_dbf`, 50 rows of `"\u0000".repeat(3400)`: Response_Size 1,114,758, 25 rows.
  Expected: at most 1,048,576 with a reduced preview and notes.
- Edge case: an Access file report with enough diagnostics that the response with zero
  preview rows serializes above 1 MiB. Expected: the fixed `responseTooLarge` Tool_Error,
  no report content removed, no file written. Actual: an oversized response with zero rows.
- Edge case: the same report with `outputDir` supplied. Expected: the same Tool_Error
  before any file is written. Actual: files are written and an oversized response returned.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**

- A response whose requested rows (at most 50) fit under the current budget is returned
  byte for byte as now: same outcome, report, naming, notes, preview rows, counts and
  text block.
- A preview the current code reduces, whose response is within the cap, still comes from
  the halving sequence and is a prefix of the table rows. The fixed code may return more
  rows than the current code, never fewer. This is the one allowed difference: the
  current budget rejects some row counts whose real response fits, and the measurement
  accepts them. The notes then state the larger count.
- Responses without a preview that are within the cap, and the files written for them,
  are unchanged.
- Every existing Tool_Error is unchanged, with the same text.
- Core's `exhumeAccess` or `exhumeDbf` is called exactly once per call.
- The text block is `JSON.stringify(structuredContent)` and `structuredContent` validates
  against `ExhumeOutputSchema` or `ExhumeAccessOutputSchema`.
- `buildTablePreview` keeps its signature and behavior.
- `render_report` is not changed.

**Scope:**

All exhume calls whose unfixed response is within 1 MiB, and all calls that end in an
existing Tool_Error, are unaffected apart from the allowed difference above. This
includes:

- Ordinary tables with short or plain text cells
- Previews reduced because of long plain-text cells, where the response fits
- Write calls with `outputDir` or `outputPath` whose response fits
- Path, sidecar, overwrite and table-selector errors

## Hypothesized Root Cause

1. **Text block assumed to cost the same as `structuredContent`** (confirmed by the
   evidence table): the comment "serialized twice ... so the preview gets half" treats
   both copies as equal. The text copy is re-escaped and costs `byteLength(output) + 2 +
   E(output)` plus framing. The 512-byte reserve cannot absorb `E(output)`, which grows
   with the preview content.
   - `exhume-access.ts`: `limit = Math.floor(DEFAULT_PREVIEW_BYTE_LIMIT / 2) -
     byteLength(base) - reserve`
   - `exhume.ts`: the same expression

2. **Notes added after the budget is fixed**: `previewReduced` and `rowsOmitted` are pushed
   after `byteLength(base)` is taken. They are counted only through the reserve. Minor
   contributor (up to 148 bytes of structuredContent in the evidence, about twice that
   in the response).

3. **No floor when the report alone is too big**: `Math.max(0, limit)` turns a negative
   budget into a zero-row preview and returns the response regardless of its size.

4. **Responses without a preview are never measured**: the write paths, the unreadable
   path and the no-table path return `toResult(...)` with no size check.

Ruled out: UTF-8 versus UTF-16 length, lone surrogates as a separate cause (they are one
more case of hypothesis 1), and fileReport or naming being excluded from the budget.

## Correctness Properties

Property 1: Bug Condition - Exhume responses fit the 1 MiB response cap

_For any_ exhume tool call where isBugCondition holds (the unfixed handler returns a
response above 1,048,576 bytes), the fixed handler SHALL return either a response whose
Response_Size, measured as `utf8.encode(JSON.stringify(result)).length`, is at most
1,048,576 bytes, with a preview whose rows are a prefix of the selected table's rows,
whose `includedRows`, `totalRows` and `rowsOmitted` are truthful and whose notes state the
reduced count, or the fixed `responseTooLarge` Tool_Error, and the Tool_Error SHALL occur
only when the response with zero preview rows (or the response without a preview) exceeds
1,048,576 bytes, in which case no file SHALL have been written.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7**

Property 2: Preservation - Responses within the cap are unchanged

_For any_ exhume tool call where isBugCondition does not hold, the fixed handler SHALL
produce the same result as the unfixed handler, preserving the outcome, report, naming,
notes, preview rows and counts, text block, files written and Tool_Errors; the only
permitted difference is that a preview the unfixed handler reduced MAY hold more rows,
chosen from the same halving sequence, with notes that state the count it holds.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `packages/mcp/src/response-size.ts` (new)

**Functions**: `responseBytes`, `fitsResponseLimit`, `previewRowCandidates`

**Specific Changes**:

1. **Exact measurement**: `responseBytes(result: CallToolResult): number` returns
   `new TextEncoder().encode(JSON.stringify(result)).length`. `fitsResponseLimit(result)`
   compares it with `DEFAULT_PREVIEW_BYTE_LIMIT`.
   - Exactness: McpServer returns the handler's result unchanged after output validation
     (`@modelcontextprotocol/sdk` 1.32.2, `dist/esm/server/mcp.js`, the call-tool
     handler). `Protocol` sends `{ result, jsonrpc: '2.0', id }`
     (`dist/esm/shared/protocol.js`) and the stdio transport writes
     `JSON.stringify(message) + '\n'` (`dist/esm/shared/stdio.js`). `JSON.stringify` of a
     nested object produces the same bytes as stringifying it alone, so `responseBytes` is
     exactly the length of the `result` member on the wire. `withErrorBoundary` returns
     the result unchanged.
   - The JSON-RPC frame around `result` (about 30 bytes plus the request id) is outside
     the bound. The id is chosen by the client, so the server cannot bound it. Property 14
     already measures the `CallToolResult`; this design keeps that definition.
2. **Candidate sequence**: `previewRowCandidates(first: number): number[]` returns
   `first, floor(first/2), ..., 0`, the halving sequence the current code walks.

**File**: `packages/mcp/src/errors.ts`

**Specific Changes**:

3. **Fixed oversize error**: add `ERROR_SUMMARIES.responseTooLarge`: "The verification
   report for this file is larger than the 1 MiB response size limit. No result was
   returned and no file was written. Run the exhumed command-line tool on this file to
   write the full report to disk." Add `responseTooLargeError(suppliedPath)` built with
   `toToolError`, carrying the supplied path only.
   - Justification: cutting diagnostics from the report is silent loss, which product.md
     forbids. Pointing the client to `outputDir` does not help, because the `outputDir`
     response also carries the full file report inline and would hit the same cap.
     Returning an oversized response breaks the bound. Writing the report to a location
     the user did not choose is a side effect the tool must not take. The CLI writes the
     report to disk with no size cap, so it is the actionable route for a bookkeeper.
   - The error is fixed text, so its size is constant and far below the cap.

**File**: `packages/mcp/src/tools/exhume-access.ts`

**Function**: `handleExhumeAccess`

**Specific Changes**:

4. **Measured preview loop**: remove `reserve`, `limit` and the local `byteLength`. Build
   the first preview with `buildTablePreview(table, MAX_PREVIEW_ROWS,
   Number.POSITIVE_INFINITY)`; its `includedRows` is `n0`. For each `n` in
   `previewRowCandidates(n0)`: build the preview with `n` rows, build a fresh notes array
   from the notes known so far plus `previewReduced` (when `n < min(50, totalRows)`) and
   `rowsOmitted` (when rows are omitted), build the result with `toResult`, and return it
   if `fitsResponseLimit`. When no candidate fits, return
   `responseTooLargeError(input.path)`.
5. **Write path pre-check**: before `writeAccessOutputSet`, build the response with
   `writtenFiles: { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER }`.
   Both real values are non-negative safe integers, whose JSON form has at most the 16
   digits of `9007199254740991`, so this response is an upper bound on the real one. If it
   does not fit, return `responseTooLargeError(input.path)` without writing.
6. **Unpreviewed responses**: the unreadable and no-table returns go through
   `fitsResponseLimit`; an oversized one becomes `responseTooLargeError(input.path)`.

**File**: `packages/mcp/src/tools/exhume.ts`

**Function**: `handleExhume`

**Specific Changes**:

7. **Measured preview loop**: the same loop as change 4. `n0` comes from
   `buildTablePreview(exhumation.table, input.maxRows, Number.POSITIVE_INFINITY)`, so the
   existing `maxRows` clamping is reused. `previewReduced` keeps its current condition
   (`n < min(requested, totalRows)`).
8. **Write path pre-check**: before `deps.writeFile`, build the response with
   `writtenFile: { path, bytes: Number.MAX_SAFE_INTEGER }` and return
   `responseTooLargeError(input.dbfPath)` without writing if it does not fit. The
   `noFileWritten` branch and the unreadable branch go through `fitsResponseLimit`.

**File**: `packages/mcp/test/errors-templates.test.ts`

9. **Template count**: the enumerated template count changes from 11 to 12 and the new
   builder joins the builder-output list. The existing assertions on tone stay as they
   are and now also cover the new text.

No change to `packages/core`, `buildTablePreview`, the output schemas or `render_report`.
No new dependency.

## Testing Strategy

### Validation Approach

First, surface counterexamples on the unfixed code: replay the recorded seeds and run new
generators for both tools. Then fix, and confirm the same tests pass while the
preservation tests, written and passing against the unfixed code, still pass.

The shared arbitrary from Property 14 (`arbScenario`, `exhumationOf`, `accessBytes`) moves
unchanged into `packages/mcp/test/access-preview-scenario.ts` so the regression test
replays the recorded seeds against the same generator. The move must not change how values
are generated; replaying seed 995824522 with path `0:19724:1` must reproduce 1,103,503
bytes on the unfixed code.

Shrinking a failing case on the unfixed code is slow, because each step serializes a
response near 1 MiB. Exploration runs should use a long test timeout. Seed replays pass
the recorded `path` so they run one case.

### Exploratory Bug Condition Checking

**Goal**: Show the overrun on the unfixed code for both tools and for the report-too-large
case, and confirm the re-escape overhead as the cause.

**Test Plan**: In `packages/mcp/test/response-size-bound.property.test.ts`, with Core
replaced through the existing `vi.mock` seam, assert Property 1 against: the recorded
seeds; new escape-heavy generators for `exhume_access` and `exhume_dbf`; and a generator
of file reports large enough that zero preview rows do not fit. Record Response_Size,
structuredContent size and text block size for each failure.

**Test Cases**:

1. **Recorded seeds**: the five seeds against Property 14's arbitrary (will fail on
   unfixed code).
2. **Access escape-heavy preview**: cells of NUL, `"`, `\` or lone surrogates sized so the
   preview lands near its budget (will fail on unfixed code).
3. **DBF escape-heavy preview**: the same for `handleExhume` (will fail on unfixed code).
4. **Report too large**: a file report or DBF report with thousands of diagnostics, on the
   preview path, the write path and the unreadable path (will fail on unfixed code: an
   oversized response, and for the write path, files written).

**Expected Counterexamples**:

- Response_Size above 1,048,576 while structuredContent is below 524,288
- Text block JSON larger than structuredContent by tens of kilobytes
- Possible causes: re-escape overhead not budgeted, notes added after the budget, no
  check on the zero-row or unpreviewed response

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed handler satisfies
Property 1.

**Pseudocode:**

```
FOR ALL X WHERE isBugCondition(X) DO
  result := handler_fixed(X)
  IF result.isError THEN
    ASSERT result = responseTooLargeError(X.path)
    ASSERT responseBytes(zeroRowOrUnpreviewedResponse(X)) > 1048576
    ASSERT no file written
  ELSE
    ASSERT responseBytes(result) <= 1048576
    ASSERT preview.rows = prefix of table rows, length in halving sequence
    ASSERT includedRows, totalRows, rowsOmitted truthful; notes state the count
    ASSERT structuredContent validates; text = JSON.stringify(structuredContent)
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does not hold, the fixed handler returns
what the unfixed handler returns, with the allowed difference.

**Pseudocode:**

```
FOR ALL X WHERE NOT isBugCondition(X) DO
  nOld := legacyRowCount(X)      // the unfixed budget rule, kept in a test-only helper
  result := handler_fixed(X)
  IF nOld = min(requested, totalRows) THEN
    ASSERT result deep-equals the response built from nOld rows and the current notes
  ELSE
    ASSERT result.preview.includedRows >= nOld AND in halving sequence
END FOR
```

**Testing Approach**: Property-based testing is used because preservation is a claim
about every ordinary input. Generators cover table shapes, value kinds, `maxRows`,
selectors, sidecars and write paths far beyond what example tests reach.

**Test Plan**: Before the fix, write `packages/mcp/test/preview-budget-legacy.ts`, a
test-only copy of the unfixed row-count rule (`buildTablePreview(table, maxRows,
max(0, floor(LIMIT/2) - byteLength(base) - 512))`). Observe on the unfixed code that the
handler's `includedRows` always equals the legacy count and that the response equals one
rebuilt from that count. Then write the properties.

**Test Cases**:

1. **Unreduced previews**: ordinary Access scenarios and `arbDbfFixture` tables; the
   response deep-equals the rebuilt response from the legacy count.
2. **Reduced previews within the cap**: long plain-text cells; `includedRows` at least the
   legacy count and in the halving sequence.
3. **Unpreviewed responses**: write paths, unreadable files and empty Access files within
   the cap; the response and the writes are unchanged.
4. **Existing suites**: every existing test in `packages/mcp/test` passes unchanged,
   except the template count in `errors-templates.test.ts`.

### Unit Tests

- `responseBytes` equals the UTF-8 length of `JSON.stringify` for results holding NUL,
  quotes, backslashes, lone surrogates and non-ASCII text
- `previewRowCandidates` for 0, 1, 50 and 46
- `responseTooLargeError` text passes the banned-term, exclamation and emoji checks and
  carries the supplied path

### Property-Based Tests

- Property 1 over escape-heavy and report-too-large generators for both tools, and the
  recorded seeds
- Property 2 over ordinary generators for both tools
- Property 14 unchanged, run at 100 iterations in the suite and once at 1,000 iterations
  in the verification task

### Integration Tests

- Through `createServer` and `InMemoryTransport`, capture the JSON-RPC response the
  server sends for an escape-heavy Access preview and a DBF preview. Assert that
  `JSON.stringify(message.result)` has the same length as `responseBytes` of the handler
  result, and is at most 1,048,576 bytes.
- Through the same transport, an oversized file report returns the `responseTooLarge`
  Tool_Error and the fake file system records no writes.
