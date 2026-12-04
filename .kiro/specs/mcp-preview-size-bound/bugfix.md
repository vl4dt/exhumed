# Bugfix Requirements Document

## Introduction

The MCP server promises that a tool response stays within 1 MiB (1,048,576 bytes). The
access-surfaces spec, Requirement 6.4, states that the whole `exhume_access` response
(file report, naming manifest, notes and preview together) stays within that bound. The
mcp spec records the same 1 MiB cap for `exhume_dbf` responses.

Property 14 ("previews the selected table only, within 50 rows and 1 MiB") fails
intermittently. Five recorded fast-check seeds produce `exhume_access` responses of
1,048,577 to 1,103,503 bytes. The same response construction is used by `exhume_dbf`,
which has no whole-response size test, and a hand-built `exhume_dbf` case produces a
1,114,758-byte response.

A response above the cap can be rejected or cut by an MCP client or transport, so the
bookkeeper's agent receives no verification report at all, or a damaged one. The tool
currently reports nothing about the overrun.

Terms used below:

- **Response_Size**: the UTF-8 byte length of `JSON.stringify` of the complete
  `CallToolResult` a tool handler returns, including the text content block and
  `structuredContent`. This is the exact `result` member the MCP SDK serializes.
- **Response_Limit**: 1,048,576 bytes (`DEFAULT_PREVIEW_BYTE_LIMIT`).
- **Escape-heavy content**: text whose JSON form contains many `"` or `\` characters,
  such as text with NUL or other control characters, double quotes, backslashes or lone
  surrogates.
- **Report_Content**: the `fileReport` (Access) or `report` (DBF), the naming manifest
  and the notes of a response.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN `exhume_access` is called without `outputDir` and the selected table's preview
rows hold Escape-heavy content (for example strings of 36,000 to 40,000 NUL characters,
recorded seeds -1853175839, -1442318398, -937205191, 2043759261 and 995824522 with path
0:19724:1) THEN the system returns a response whose Response_Size exceeds the
Response_Limit (1,048,577 to 1,103,503 bytes after shrinking; up to 1,272,700 bytes
before shrinking)

1.2 WHEN `exhume_dbf` is called without `outputPath` and the preview rows hold
Escape-heavy content (for example 50 rows whose single value is 3,400 NUL characters)
THEN the system returns a response whose Response_Size exceeds the Response_Limit
(1,114,758 bytes)

1.3 WHEN either exhume tool is called without an output location and the Report_Content
alone is so large that a response with zero preview rows exceeds the Response_Limit
THEN the system returns that oversized response with zero preview rows

1.4 WHEN either exhume tool returns a response that carries no preview (a write to
`outputDir` or `outputPath`, an unreadable file, or an Access file with no recovered
table) and the Report_Content makes the Response_Size exceed the Response_Limit THEN the
system returns that oversized response

1.5 WHEN a response exceeds the Response_Limit THEN the system gives the client no
statement that the bound was exceeded

### Expected Behavior (Correct)

2.1 WHEN `exhume_access` is called without `outputDir` and a response with at least one
preview row can fit THEN the system SHALL return a response whose Response_Size, measured
on the exact serialized `CallToolResult`, is at most the Response_Limit, reducing the
preview rows until it fits

2.2 WHEN `exhume_dbf` is called without `outputPath` and a response with at least one
preview row can fit THEN the system SHALL return a response whose Response_Size, measured
on the exact serialized `CallToolResult`, is at most the Response_Limit, reducing the
preview rows until it fits

2.3 WHEN the preview of either exhume tool holds fewer rows than were requested (at most
50) because of the Response_Limit THEN the system SHALL keep the existing notes that state
the reduced row count and, when rows are omitted from the table, that rows were omitted
and how to obtain the full table, and SHALL report `includedRows`, `totalRows` and
`rowsOmitted` truthfully

2.4 WHEN either exhume tool is called without an output location and a response with
zero preview rows still exceeds the Response_Limit THEN the system SHALL return a fixed
Tool_Error, of size within the Response_Limit, stating that the verification report is
larger than the response size limit, that no result was returned and no file was
written, and that the exhumed command-line tool writes the full report to disk; the
system SHALL NOT return a response with part of the Report_Content removed

2.5 WHEN either exhume tool is called with an output location and the response it would
return, with the written-file counts at their largest possible serialized length,
exceeds the Response_Limit THEN the system SHALL return the same fixed Tool_Error before
any file is written, and SHALL NOT write any file

2.6 WHEN either exhume tool returns a response that carries no preview because the file
is unreadable or no table was recovered, and that response exceeds the Response_Limit
THEN the system SHALL return the same fixed Tool_Error

2.7 THE system SHALL produce, for every exhume tool call, either a response whose
Response_Size is at most the Response_Limit or a Tool_Error; no exhume tool call SHALL
produce a response above the Response_Limit

### Unchanged Behavior (Regression Prevention)

3.1 WHEN an exhume tool response with the requested preview rows (at most 50) fits under
the current budget THEN the system SHALL CONTINUE TO return the same response: the same
outcome, Report_Content, naming manifest, notes, preview columns, preview rows,
`includedRows`, `totalRows`, `rowsOmitted` and text content block

3.2 WHEN the current code reduces a preview and its response is within the Response_Limit
THEN the system SHALL CONTINUE TO return a preview whose rows are a prefix of the table's
rows, chosen from the same halving sequence (50, 25, 12, 6, 3, 1, 0), with no fewer rows
than the current code returns

3.3 WHEN an exhume tool returns a response without a preview and that response is within
the Response_Limit (a write to `outputDir` or `outputPath`, an unreadable file, or an
Access file with no recovered table) THEN the system SHALL CONTINUE TO return the same
response and write the same files

3.4 WHEN an exhume tool returns an existing Tool_Error (path outside the allowed root,
path not found, unreadable path, existing output, missing output directory, symbolic-link
output, unwritable output, table not found, not an Access file, internal error) THEN the
system SHALL CONTINUE TO return the same Tool_Error

3.5 THE system SHALL CONTINUE TO call Core's `exhumeAccess` or `exhumeDbf` exactly once per
exhume tool call, and not at all when the call is refused before Core is reached

3.6 THE system SHALL CONTINUE TO return a text content block whose text is
`JSON.stringify(structuredContent)` alongside `structuredContent`, and `structuredContent`
SHALL CONTINUE TO validate against the tool's output schema

3.7 WHEN `buildTablePreview` is called directly with a byte limit THEN the system SHALL
CONTINUE TO return a preview whose serialized size is within that limit or that has zero
rows, as its existing property tests state

3.8 THE `render_report` tool SHALL CONTINUE TO behave as it does now; it is outside this
fix
