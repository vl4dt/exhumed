# Requirements Document

## Introduction

Exhumed produces two outputs for every recovered file: a normalized table and a verification report. This spec defines the report, the function that builds it, the single entry point that returns table and report together, and a plain-text rendering of the report. All of it lives in `packages/core`, is pure, and performs no I/O.

The report states what was checked and what passed. It does not state that a conversion is correct. A failed parse (`ok: false`) still yields a report.

Constraints inherited from the workspace rules: `Uint8Array` and `DataView` only, no `Buffer`, no `node:*`, no DOM globals, zero runtime dependencies, no `throw` outside a guard that converts the failure, `strict` TypeScript with no `any`. Tone is dry and archival: no exclamation marks, emoji, or marketing words.

The first consumer is the DBF parser (`parseDbf`, spec `dbf-parser`). The Access parser will reuse the report schema later, so the schema avoids DBF-only concepts where a neutral form exists.

### Assumptions

These are decisions taken without asking. Each can be reversed in review.

1. **Checksum algorithm: SHA-256**, implemented in pure TypeScript, over a documented canonical byte encoding (Requirement 7, Requirement 8). Reasons: (a) an auditor can reproduce a column checksum with a standard `sha256sum` from the documented byte stream, which fits a product that sells proof; (b) at 256 bits, the property "any single value change changes the checksum" holds without a probability caveat, which CRC-32 and 32-bit FNV cannot give; (c) Web Crypto is asynchronous and unavailable in some contexts, and `node:crypto` is excluded by the tech rule. Cost: about 100 lines of core code and lower throughput than CRC-32. Speed is a stated non-goal.
2. **`parseDbf` leaves the package root exports.** Today `index.ts` exports `parseDbf`, which returns a table with no report. To satisfy "never emit a table without a report", the package root exports `exhumeDbf` and does not export any function that returns a `DbfTable` without a report. `parseDbf` stays importable by core's own tests through a relative path. This amends the dbf-parser spec's public surface only. Parser behavior is unchanged.
3. **Diagnostics are not attributed to columns.** `Diagnostic` carries a byte offset and no column. Hidden fields (`_NullFlags`) and the memo buffer make offset-to-column mapping unreliable. The report attributes a diagnostic to a record number only, and derives column-level loss flags from the column's type and values.
4. **The table is the existing `DbfTable`.** The report does not change the normalized table shape.
5. **Source checksums are optional input.** `buildReport` receives byte lengths as specified. It also accepts optional SHA-256 digests of the original input. `exhumeDbf` always supplies them.

## Glossary

- **Report**: The JSON-serializable value defined by the Interface section. One Report describes one input.
- **Report_Builder**: The pure function `buildReport` that turns a Parse_Result and Report_Input into a Report.
- **Exhumer**: The core function `exhumeDbf` that parses bytes and returns the table and the Report as one value.
- **Report_Renderer**: The pure function `renderReportText` that turns a Report into a plain-text string.
- **Parse_Result**: A `ParseResult<DbfTable>` as defined in `result.ts`.
- **Report_Input**: The object `{ dbfByteLength, memoByteLength?, dbfSha256?, memoSha256? }`. Lengths are the original byte lengths of the inputs. `memoByteLength` is absent when no memo sidecar was supplied.
- **Table**: The `DbfTable` value inside an `ok: true` Parse_Result.
- **Returned_Row**: An element of `table.rows`. Deleted rows are Returned_Rows.
- **Normalized_Value**: A `DbfValue` as it appears in `table.rows[i].values[j]`.
- **Column_Checksum**: The lowercase hexadecimal SHA-256 digest of the canonical encoding (Requirement 7) of one column's Normalized_Values over all Returned_Rows, in row order.
- **Canonical_Encoding**: The byte stream defined in Requirement 7. It is the input to SHA-256 and is documented so that a third party can reproduce a Column_Checksum.
- **Checksum_Engine**: The pure TypeScript SHA-256 implementation and the Canonical_Encoding writer in core.
- **Diagnostic_Entry**: One element of the Report's `diagnostics` list, derived from one `Diagnostic`.
- **Explanation_Registry**: The table in core keyed by every `DiagnosticCode`, holding a plain-language explanation for each code.
- **Check**: A named test the Report_Builder performs on the Parse_Result and reports as `passed`, `failed`, or `not_run`.
- **Loss_Reason**: A stable identifier stating why a column's normalized values may differ from the source (Requirement 5).
- **Registered_Code**: A key of `CODES` in `codes.ts`.
- **Statement**: The fixed sentence in every Report: "This report lists the checks performed and their results. It does not state that the conversion is correct."
- **Banned_Terms**: The word list for tone checks: `correct` and its derivatives other than inside the Statement, `accurate`, `perfect`, `guaranteed`, `lossless`, `magic`, `seamless`, `effortless`, `haunted`, `grave`, `necromancy`, `ghost`, `spooky`.

## Requirements

### Requirement 1: Build a report from any parse result

**User Story:** As a bookkeeper migrating client data, I want a report for every file I process, including files that could not be read, so that I always know what was found.

#### Acceptance Criteria

1. WHEN the Report_Builder receives a Parse_Result with `ok: true`, THE Report_Builder SHALL return a Report whose `outcome` is `RECOVERED`.
2. WHEN the Report_Builder receives a Parse_Result with `ok: false`, THE Report_Builder SHALL return a Report whose `outcome` is `UNREADABLE`, whose `columns` list is empty, and whose `diagnostics` list contains the error Diagnostic followed by every warning.
3. WHEN the Parse_Result has `ok: false`, THE Report_Builder SHALL set `source.version`, `source.codepage`, and every count in `rows` other than `returned` to `null`, and SHALL set `rows.returned` to 0.
4. THE Report_Builder SHALL be a pure function: its result depends only on its arguments, and it performs no I/O and reads no clock, locale, or random source.
5. THE Report_Builder SHALL return a Report for every Parse_Result and Report_Input, including a Parse_Result whose fields are mutually inconsistent.
6. IF the Report_Builder encounters an internal defect, THEN THE Report_Builder SHALL return a Report with `outcome` `UNREADABLE`, the Parse_Result's diagnostics, and one Check with id `REPORT_CONSTRUCTION` and outcome `failed`.
7. THE Report_Builder SHALL leave its arguments unmodified.
8. THE Report_Builder SHALL use no `Buffer`, no `node:*` module, and no DOM global, and core's `dependencies` SHALL remain empty.

### Requirement 2: Schema version, serializability, and stability

**User Story:** As a developer of the CLI, MCP server, and web app, I want one stable report schema, so that all three surfaces show the same facts.

#### Acceptance Criteria

1. THE Report SHALL contain a `schemaVersion` field holding the integer 1.
2. THE Report SHALL contain only JSON-representable values: strings, finite numbers, booleans, `null`, arrays, and plain objects.
3. THE Report SHALL contain no `undefined`, `NaN`, `Infinity`, `BigInt`, `Uint8Array`, `Map`, `Set`, `Date`, or function value.
4. THE Report_Builder SHALL emit object keys in a fixed order, so that `JSON.stringify` of equal inputs yields identical strings.
5. WHEN the Report_Builder is called twice with deeply equal arguments, THE Report_Builder SHALL return Reports whose `JSON.stringify` strings are identical.
6. THE Report SHALL contain no timestamp, random identifier, host name, path, locale, or runtime version.
7. THE Report SHALL be deeply equal to `JSON.parse(JSON.stringify(report))`.
8. WHEN a later change adds a field to the Report, THE schema SHALL keep `schemaVersion` unchanged. WHEN a later change removes, renames, or changes the meaning of a field, THE schema SHALL increase `schemaVersion`.
9. THE Report SHALL contain the Statement in a `statement` field.

### Requirement 3: Source summary

**User Story:** As an accountant, I want to see which format, version, and character encoding the tool found, and how it decided, so that I can judge whether the text was read correctly.

#### Acceptance Criteria

1. THE Report SHALL contain `source.format` holding `DBF` for a Parse_Result from the DBF parser.
2. THE Report SHALL contain `source.inputs.dbf.byteLength` equal to `Report_Input.dbfByteLength`, and `source.inputs.memo` equal to `null` when `memoByteLength` is absent, or an object holding `byteLength` when it is present.
3. WHERE a SHA-256 digest of an input is supplied in the Report_Input, THE Report SHALL contain that digest in the matching `sha256` field. WHERE it is not supplied, THE Report SHALL set that `sha256` field to `null`.
4. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `source.version` with the raw version byte as a two-digit uppercase hexadecimal string and the family name from `table.version.family`.
5. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `source.codepage.name` equal to `table.header.codepage` and `source.codepage.languageDriverByte` equal to `table.header.languageDriver`.
6. WHEN the language driver byte is 0x01, 0x02, 0x03, 0x64, or 0x65, THE Report SHALL set `source.codepage.selection` to `LANGUAGE_DRIVER`.
7. WHEN the language driver byte is 0x00, THE Report SHALL set `source.codepage.selection` to `DEFAULT_DRIVER_ABSENT`.
8. WHEN the language driver byte is any other value, THE Report SHALL set `source.codepage.selection` to `DEFAULT_DRIVER_UNSUPPORTED`.
9. WHEN `source.codepage.selection` is `DEFAULT_DRIVER_ABSENT` or `DEFAULT_DRIVER_UNSUPPORTED`, THE Report SHALL state in `source.codepage.note` that the code page was assumed and not read from the file.
10. WHEN the family is `UNKNOWN`, THE Report SHALL state in `source.version.note` that the version byte was not recognized.

### Requirement 4: Row counts

**User Story:** As an accountant, I want declared, computed, and returned row counts side by side, with deleted rows counted and not dropped, so that I can reconcile against what the client believed was in the file.

#### Acceptance Criteria

1. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `rows.declared` equal to `table.header.declared.recordCount`.
2. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `rows.computed` equal to `table.header.computed.recordCount`.
3. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `rows.returned` equal to `table.rows.length`.
4. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `rows.deleted` equal to the number of Returned_Rows with `deleted: true`, and `rows.live` equal to `rows.returned` minus `rows.deleted`.
5. WHEN the Parse_Result has `ok: true`, THE Report SHALL contain `rows.deletionFlagsChecksum`, a SHA-256 digest over a stream that begins with the ASCII text `exhumed.deleted.v1:` followed by the decimal returned count and a line feed, then one byte per Returned_Row in row order: 0x01 when deleted, 0x00 otherwise.
6. WHEN `rows.declared` differs from `rows.computed`, THE Report SHALL set `rows.declaredMatchesComputed` to `false` and SHALL state both numbers in the `detail` of the Check `ROWS_DECLARED_EQUALS_COMPUTED`.
7. WHEN `rows.declared` equals `rows.computed`, THE Report SHALL set `rows.declaredMatchesComputed` to `true`.
8. THE Report_Builder SHALL leave every deleted Returned_Row counted in `rows.returned` and in every column count and Column_Checksum.
9. WHERE the source format has no deletion flag, THE Report SHALL allow `rows.deleted`, `rows.live`, and `rows.deletionFlagsChecksum` to be `null`.

### Requirement 5: Per-column type mappings and loss flags

**User Story:** As an accountant, I want to see how each source column type was mapped and where information could differ from the source, so that lossy conversion is never silent.

#### Acceptance Criteria

1. THE Report SHALL contain one entry in `columns` for each element of `table.columns`, in order, with `index`, `name`, `sourceType`, `normalizedType`, `length`, and `decimals` copied from the Table's column.
2. THE Report SHALL set `lossy` for each column to `true` when the column's `lossReasons` list is non-empty, and to `false` otherwise.
3. WHEN a column has normalized type `unknown`, THE Report SHALL add the Loss_Reason `UNINTERPRETED_BYTES` to that column.
4. WHEN a column has source type `N` or `F` and `length - (decimals > 0 ? 1 : 0)` is greater than 15, THE Report SHALL add the Loss_Reason `POSSIBLE_NUMERIC_PRECISION_LOSS` to that column.
5. WHEN a column has normalized type `string` or `memo` and at least one of its Normalized_Values is a string containing U+FFFD, THE Report SHALL add the Loss_Reason `REPLACEMENT_CHARACTERS_PRESENT` to that column and SHALL report the number of such values in `replacementCharacterValues`.
6. WHEN a column has normalized type `memo` and at least one of its Normalized_Values is a `Uint8Array`, THE Report SHALL add the Loss_Reason `MEMO_RETURNED_AS_BYTES` to that column.
7. WHEN a column has normalized type `memo` and `source.inputs.memo` is `null`, THE Report SHALL add the Loss_Reason `MEMO_NOT_PROVIDED` to that column.
8. THE Report SHALL list Loss_Reasons within a column in the fixed order in which this requirement introduces them.
9. THE Report SHALL set `lossyColumnCount` to the number of columns whose `lossy` is `true`.
10. THE Report SHALL define each Loss_Reason with a stable identifier and a plain-language explanation in the Explanation_Registry's companion table, and a test SHALL fail when an identifier lacks an explanation.

### Requirement 6: Null and empty counts per column

**User Story:** As an accountant, I want to know how many values in each column are missing, empty, or present, so that blank is never mistaken for zero.

#### Acceptance Criteria

1. THE Report SHALL contain for each column `valueCount` equal to the number of Returned_Rows.
2. THE Report SHALL contain for each column `nullCount` equal to the number of Normalized_Values equal to `null`.
3. THE Report SHALL contain for each column `emptyCount` equal to the number of Normalized_Values that are the empty string or a zero-length `Uint8Array`.
4. THE Report SHALL contain for each column `presentCount` equal to `valueCount` minus `nullCount`.
5. THE Report SHALL count `0`, `false`, and `""` as present, and SHALL count `""` and zero-length `Uint8Array` additionally in `emptyCount`.
6. THE Report SHALL count each Normalized_Value exactly once in `nullCount` or `presentCount`.

### Requirement 7: Column checksums and canonical encoding

**User Story:** As an accountant, I want a fingerprint of each column that I or an auditor can recompute, so that any later change to a value is detectable.

#### Acceptance Criteria

1. THE Report SHALL contain for each column `checksum.algorithm` equal to `SHA-256/exhumed-column-v1` and `checksum.value` equal to the Column_Checksum, formatted as 64 lowercase hexadecimal characters.
2. THE Checksum_Engine SHALL build the Canonical_Encoding of a column as: the ASCII text `exhumed.column.v1:` followed by the column's normalized type, a colon, the decimal Returned_Row count, and a line feed; then one encoded record per Normalized_Value in row order.
3. THE Checksum_Engine SHALL encode `null` as the single byte 0x00.
4. THE Checksum_Engine SHALL encode a boolean as the byte 0x01 followed by 0x01 for `true` or 0x00 for `false`.
5. THE Checksum_Engine SHALL encode a number as the byte 0x02 followed by its IEEE 754 binary64 form in 8 bytes, big-endian, with `-0` encoded as `+0` and every NaN encoded as `7FF8000000000000`.
6. THE Checksum_Engine SHALL encode a string as the byte 0x03, a 4-byte big-endian count of UTF-8 bytes, then the UTF-8 bytes.
7. THE Checksum_Engine SHALL encode each unpaired UTF-16 surrogate in a string as its 3-byte generalized UTF-8 form, and SHALL NOT replace it with U+FFFD.
8. THE Checksum_Engine SHALL encode a `Uint8Array` as the byte 0x04, a 4-byte big-endian byte count, then the bytes.
9. THE Checksum_Engine SHALL exclude the column name, source type, and row deletion flag from the Canonical_Encoding.
10. WHEN a column has zero Returned_Rows, THE Checksum_Engine SHALL compute the digest over the header line of criterion 2 alone.
11. FOR ALL tables and for ANY single Normalized_Value changed to a different value, including a change between `null`, `0`, `""`, and `false`, THE Column_Checksum of that column SHALL differ.
12. FOR ALL tables, THE Column_Checksum of a column SHALL depend only on that column's normalized type, row count, and Normalized_Values.
13. FOR ALL tables, swapping the Normalized_Values of two Returned_Rows in a column whose two values differ SHALL change that column's Column_Checksum.
14. THE Report SHALL document the Canonical_Encoding in a `checksum.encodingNote` field reproduced from a single constant, so that the text in the Report and in the renderer cannot diverge.

### Requirement 8: Pure TypeScript SHA-256

**User Story:** As a maintainer, I want the hash to run unchanged in browsers, Node, and edge runtimes without dependencies, so that one report means the same thing on every surface.

#### Acceptance Criteria

1. THE Checksum_Engine SHALL implement SHA-256 as specified in FIPS 180-4 in TypeScript, using 32-bit integer arithmetic.
2. THE Checksum_Engine SHALL use no `crypto` global, no `node:*` module, no `Buffer`, and no `TextEncoder`.
3. THE Checksum_Engine SHALL accept input incrementally, so that a column's byte stream need not be held in memory in full.
4. WHEN given the NIST test inputs (the empty message, `abc`, the 448-bit message `abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq`, and one million repetitions of `a`), THE Checksum_Engine SHALL return the published digests.
5. FOR ALL byte arrays and ANY split of that array into consecutive chunks, THE Checksum_Engine SHALL return the same digest for the chunked input as for the whole input.
6. FOR ALL byte arrays, THE Checksum_Engine SHALL leave the input array unmodified and SHALL return the same digest on repeated calls.
7. WHERE the test environment provides `node:crypto` in a test-only module, THE test suite SHALL compare the Checksum_Engine against it over generated byte arrays. Core source SHALL NOT import it.

### Requirement 9: Consistency checks

**User Story:** As an accountant, I want to see which internal consistency checks ran and which passed, so that I know what the report rests on.

#### Acceptance Criteria

1. THE Report SHALL contain a `checks` list in a fixed order. Each element SHALL have a stable `id`, a plain-language `description`, an `outcome` of `passed`, `failed`, or `not_run`, and a `detail` string.
2. THE Report_Builder SHALL perform the check `ROWS_RETURNED_EQUALS_COMPUTED`, which passes WHEN `rows.returned` equals `rows.computed`.
3. THE Report_Builder SHALL perform the check `ROWS_DECLARED_EQUALS_COMPUTED`, which passes WHEN `rows.declared` equals `rows.computed`.
4. THE Report_Builder SHALL perform the check `EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN`, which passes WHEN every Returned_Row has exactly `table.columns.length` values.
5. THE Report_Builder SHALL perform the check `VALUES_MATCH_NORMALIZED_TYPE`, which passes WHEN every non-null Normalized_Value has a JavaScript type permitted for its column's normalized type by the dbf-parser spec, section R4.
6. THE Report_Builder SHALL perform the check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER`, which passes WHEN every diagnostic's offset is between 0 and the byte length of the buffer that `CODES[code].buffer` names, taken from the Report_Input.
7. THE Report_Builder SHALL perform the check `DIAGNOSTIC_CODES_REGISTERED`, which passes WHEN every diagnostic code is a Registered_Code.
8. THE Report_Builder SHALL perform the check `DELETED_ROWS_RETAINED`, which passes WHEN `rows.deleted` plus `rows.live` equals `rows.returned`.
9. IF a Check cannot be performed because the Parse_Result has `ok: false`, THEN THE Report_Builder SHALL set that Check's outcome to `not_run` and SHALL state the reason in `detail`, except `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` and `DIAGNOSTIC_CODES_REGISTERED`, which SHALL still run.
10. IF a Check fails, THEN THE Report_Builder SHALL record the outcome `failed`, SHALL state the expected and found values in `detail`, and SHALL continue building the Report.
11. THE Report SHALL contain `summary` with `checksPassed`, `checksFailed`, `checksNotRun`, `errorCount`, and `warningCount`, each equal to the number of matching elements in `checks` or `diagnostics`.
12. THE Report SHALL contain no field whose value asserts that the conversion is correct, complete, or lossless.

### Requirement 10: Diagnostics with severity

**User Story:** As an accountant, I want every problem the tool raised, with its location and importance, so that nothing is hidden.

#### Acceptance Criteria

1. THE Report SHALL contain one Diagnostic_Entry for every Diagnostic in the Parse_Result, with no omission, no deduplication, and no cap on count.
2. THE Report SHALL order Diagnostic_Entries as the Parse_Result orders them: the error Diagnostic first when `ok` is `false`, then the warnings in their original order.
3. THE Report SHALL set `severity` of each Diagnostic_Entry to `severityOf(code)`.
4. THE Report SHALL set `buffer` of each Diagnostic_Entry to `CODES[code].buffer` for a Registered_Code, and to `unknown` otherwise.
5. THE Report SHALL copy `code`, `message`, `expected`, and `found` of each Diagnostic without change into the Diagnostic_Entry. THE Report SHALL copy `offset` without change WHEN the offset is finite. IF the offset is non-finite (`NaN`, `Infinity`, or `-Infinity`), THEN THE Report SHALL write `-1` as the `offset` of the Diagnostic_Entry, because the Report must be JSON-representable (Requirement 2.2). THE Check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` SHALL evaluate the original Diagnostic offset, so a non-finite offset yields the outcome `failed`.
6. WHEN a Diagnostic has `buffer` `dbf`, a Parse_Result with `ok: true`, and an offset at or after `table.header.computed.headerLength` and before `headerLength + rows * recordLength`, THE Report SHALL set `record` to the 1-based record number `floor((offset - headerLength) / recordLength) + 1`. Otherwise THE Report SHALL set `record` to `null`.
7. WHEN a Diagnostic has an unregistered code, THE Report SHALL set `severity` to `error` and SHALL set `registered` to `false`.
8. THE Report SHALL contain `diagnosticSummary`, one element per distinct code present, sorted by code in ascending ASCII order, each holding `code`, `severity`, `count`, and the explanation of Requirement 11.
9. THE Report SHALL set each element's `count` in `diagnosticSummary` so that the counts sum to the length of `diagnostics`.

### Requirement 11: Plain-language explanation per code

**User Story:** As a bookkeeper who cannot read source code, I want every diagnostic explained in plain words with a next step, so that I can act without a developer.

#### Acceptance Criteria

1. THE Explanation_Registry SHALL contain exactly one entry for each Registered_Code, keyed by code.
2. THE Explanation_Registry SHALL be typed so that adding a code to `CODES` without an entry causes a TypeScript compile error.
3. THE Explanation_Registry SHALL give each entry three non-empty strings: `meaning` (what was found in the file), `effect` (what the output contains as a result), and `action` (what the reader can do next).
4. THE Explanation_Registry SHALL write each string in the dry archival tone: no exclamation mark, no emoji, no Banned_Term, no source-code identifier other than the diagnostic code itself, and no unexplained abbreviation.
5. THE Explanation_Registry SHALL state the effect of each code on the data in terms of the output: values set to empty, values kept with a warning, rows not returned, or table not produced.
6. WHEN a Diagnostic has a Registered_Code, THE Report SHALL include that code's `meaning`, `effect`, and `action` in its `diagnosticSummary` entry.
7. WHEN a Diagnostic has an unregistered code, THE Report SHALL include in `diagnosticSummary` a fixed explanation stating that the code is not recognized by this version of the tool.
8. FOR ALL Registered_Codes, a test SHALL fail WHEN the registry's key set differs from the key set of `CODES`. At the time of writing `CODES` has 39 keys. The test SHALL compare key sets and SHALL NOT hard-code the number.
9. THE Explanation_Registry SHALL NOT change the wording of an existing entry in a way that changes its meaning without an increase in `schemaVersion`.

### Requirement 12: Report makes no claim of correctness

**User Story:** As the product owner, I want the report to state only what was checked, so that Exhumed never asserts more than it verified.

#### Acceptance Criteria

1. THE Report SHALL contain `statement` equal to the Statement.
2. THE Report SHALL name each check performed, each check outcome, each lossy column, and each diagnostic, so that the reader can see what was and was not verified.
3. THE Report's `outcome` SHALL take one of two values only: `RECOVERED` and `UNREADABLE`.
4. WHEN the Report has `outcome` `RECOVERED` and `diagnostics` is empty, THE Report SHALL still contain the Statement and SHALL NOT contain any text asserting correctness.
5. THE Report_Builder and Report_Renderer SHALL produce fixed text free of Banned_Terms, exclamation marks, and emoji, outside the Statement and outside strings copied from the input file.
6. WHERE a string in the Report is copied from the input file (column names, `found`, `expected`, `message` from the parser), THE Report SHALL carry it unchanged and THE Report_Renderer SHALL escape it (Requirement 14).

### Requirement 13: One entry point returns table and report together

**User Story:** As a developer of any surface, I want a single function that returns the table and its report as one value, so that no code path can emit a table without a report.

#### Acceptance Criteria

1. THE Exhumer SHALL expose `exhumeDbf(bytes: Uint8Array, memo?: Uint8Array)` returning one value of type `Exhumation`.
2. THE Exhumation type SHALL be a discriminated union: `{ ok: true; table: DbfTable; report: Report }` and `{ ok: false; table: null; report: Report }`.
3. THE Exhumer SHALL parse the bytes, compute the SHA-256 digests of `bytes` and of `memo` when present, and build the Report with `Report_Input` fields set from the lengths and digests.
4. THE Exhumer SHALL return `ok: true` WHEN the parse returned `ok: true`, and `ok: false` WHEN the parse returned `ok: false`.
5. THE Exhumer SHALL return a Report for every input, including empty, truncated, and arbitrary bytes.
6. THE Exhumer SHALL never throw.
7. THE package root export of `packages/core` SHALL NOT include any function whose return type contains `DbfTable` without a `Report`.
8. THE package root export of `packages/core` SHALL include `exhumeDbf`, `buildReport`, `renderReportText`, the `Report` type, the `Exhumation` type, and the `Diagnostic`, `ParseResult`, and `DiagnosticCode` types.
9. THE packages `cli`, `mcp`, and `web` SHALL import from the core package root only. A static check SHALL fail WHEN a sibling package imports a core path other than the root.
10. FOR ALL inputs, `exhumeDbf(bytes, memo).report` SHALL equal `buildReport(parseDbf(bytes, memo), inputOf(bytes, memo))` where `inputOf` supplies lengths and SHA-256 digests.
11. FOR ALL inputs, THE Exhumer's `table` SHALL deeply equal the `value` of `parseDbf(bytes, memo)` WHEN that result has `ok: true`.

### Requirement 14: Plain-text rendering

**User Story:** As a bookkeeper, I want the report as readable text, so that I can read it, print it, or send it to a colleague.

#### Acceptance Criteria

1. THE Report_Renderer SHALL expose `renderReportText(report: Report): string`, a pure function with no I/O.
2. THE Report_Renderer SHALL render sections in this fixed order: statement and outcome, source, row counts, columns, checks, diagnostic summary, diagnostics.
3. THE Report_Renderer SHALL use LF line endings, no ANSI escape sequences, no tab characters, no timestamps, and only the characters of the Report and printable ASCII for fixed text.
4. THE Report_Renderer SHALL write for each column its name, source type, normalized type, length, decimals, loss flag with Loss_Reasons, null, empty, and present counts, and Column_Checksum.
5. THE Report_Renderer SHALL write for each check its id, outcome, and detail.
6. THE Report_Renderer SHALL write for each element of `diagnosticSummary` the code, severity, count, and the `meaning`, `effect`, and `action` strings.
7. THE Report_Renderer SHALL write, for each diagnostic code, at most `maxPerCode` Diagnostic_Entries with offset, record number when present, `expected`, and `found`. THE default of `maxPerCode` SHALL be 20, and the caller MAY supply another value through an options argument.
8. WHEN the Report_Renderer omits Diagnostic_Entries under criterion 7, THE Report_Renderer SHALL write the number omitted for that code and SHALL state that the JSON report lists all of them.
9. THE Report_Renderer SHALL write each string copied from the input file with every C0 control character including LF, DEL, and every C1 control character replaced by the escape `\u{XX}` in uppercase hexadecimal, and each unpaired surrogate replaced by the same form.
10. WHEN a Report has `outcome` `UNREADABLE`, THE Report_Renderer SHALL write the outcome and the error diagnostic's explanation before any other section after the statement.
11. FOR ALL Reports, `renderReportText` called twice SHALL return identical strings.
12. FOR ALL Reports, THE rendered text SHALL contain every diagnostic code, every check id, and every Column_Checksum present in the Report.
13. FOR ALL Reports with file-derived strings drawn from a safe alphabet, THE rendered text outside the Statement SHALL contain no exclamation mark, no emoji, and no Banned_Term.
14. FOR ALL Reports, THE rendered text SHALL contain no character in the C0 range other than LF, and no character in the C1 range.

### Requirement 15: Format-agnostic schema

**User Story:** As a maintainer planning Access support, I want the report schema to avoid DBF-only fields, so that the Access parser can produce the same Report without a schema change.

#### Acceptance Criteria

1. THE Report SHALL use the neutral field names `source`, `rows`, `columns`, `checks`, `diagnostics`, and `diagnosticSummary`, and SHALL place format-specific facts only under `source.version`, `source.codepage`, and `source.format`.
2. THE Report SHALL type `source.format` as a string union that a later spec extends with `ACCESS` without changing `schemaVersion`.
3. THE Report SHALL type `sourceType` and `normalizedType` of a column as strings.
4. THE Report_Builder's counting, checksum, checks, and diagnostic functions SHALL accept an input shaped as a generic table (`columns` with `normalizedType`, rows of values) so that the DBF adapter is the only DBF-specific function.
5. WHERE a count or flag has no meaning for a format, THE Report SHALL allow `null` for that field, as stated in Requirement 4.
6. THE Report SHALL set `source.format` to `DBF` for DBF input, and no later format SHALL reuse that value.

### Requirement 16: Robustness on arbitrary and damaged input

**User Story:** As a bookkeeper working with files damaged by floppies and FTP, I want a report even when the file is badly damaged, so that I can see how far the recovery got.

#### Acceptance Criteria

1. FOR ALL byte arrays, including random bytes, valid-header-plus-random-body bytes, and valid files cut at any point, `exhumeDbf` SHALL return a Report and SHALL NOT throw.
2. FOR ALL valid files and ANY cut point `n` that leaves the header and descriptors intact, THE Report for the first `n` bytes SHALL have the same `columns` identity fields and, for the first `rows.returned` rows, a Column_Checksum equal to one computed over those same rows of the full parse.
3. FOR ALL byte arrays, WHEN any Diagnostic_Entry has an `offset` outside 0 to the byte length of the buffer its `buffer` names, THE Check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` SHALL have the outcome `failed`. OTHERWISE it SHALL have the outcome `passed`.
4. FOR ALL byte arrays, `exhumeDbf` SHALL leave the input arrays unmodified.
5. WHEN the input is 0 bytes long, THE Exhumer SHALL return a Report with `outcome` `UNREADABLE` and a Diagnostic_Entry with code `DBF_HEADER_TRUNCATED`.
6. FOR ALL generated tables written by the test-only writer, THE Report's `rows.returned`, `rows.deleted`, per-column `nullCount`, and per-column `emptyCount` SHALL equal the values computed independently from the table specification.

### Requirement 17: Totals consistent with the table

**User Story:** As a maintainer, I want the report's numbers to agree with the table they describe, so that a reader can trust the totals arithmetically.

#### Acceptance Criteria

1. FOR ALL Parse_Results with `ok: true`, `rows.returned` SHALL equal `table.rows.length`.
2. FOR ALL Parse_Results with `ok: true`, `rows.live` plus `rows.deleted` SHALL equal `rows.returned`.
3. FOR ALL Parse_Results with `ok: true`, THE Report SHALL contain `table.columns.length` column entries, and each entry's `valueCount` SHALL equal `rows.returned`.
4. FOR ALL Parse_Results, THE sum of `diagnosticSummary[*].count` SHALL equal `diagnostics.length`, and `diagnostics.length` SHALL equal `warnings.length` plus 1 WHEN `ok` is `false`, or `warnings.length` WHEN `ok` is `true`.
5. FOR ALL Parse_Results, `summary.errorCount` plus `summary.warningCount` SHALL equal `diagnostics.length`.
6. FOR ALL Parse_Results, `summary.checksPassed` plus `summary.checksFailed` plus `summary.checksNotRun` SHALL equal `checks.length`.

## Interface

Normative shape. Field order is the emission order (Requirement 2.4).

```ts
interface Report {
  schemaVersion: 1;
  statement: string;                       // fixed, Requirement 12.1
  outcome: 'RECOVERED' | 'UNREADABLE';
  source: {
    format: 'DBF';                         // union extended later (R15.2)
    inputs: {
      dbf: { byteLength: number; sha256: string | null };
      memo: { byteLength: number; sha256: string | null } | null;
    };
    version: { byte: string; family: string; note: string | null } | null;
    codepage: {
      name: string; languageDriverByte: number;
      selection: 'LANGUAGE_DRIVER' | 'DEFAULT_DRIVER_ABSENT' | 'DEFAULT_DRIVER_UNSUPPORTED';
      note: string | null;
    } | null;
  };
  rows: {
    declared: number | null; computed: number | null; returned: number;
    deleted: number | null; live: number | null;
    declaredMatchesComputed: boolean | null;
    deletionFlagsChecksum: string | null;
  };
  columns: {
    index: number; name: string; sourceType: string; normalizedType: string;
    length: number; decimals: number;
    lossy: boolean; lossReasons: string[]; replacementCharacterValues: number;
    valueCount: number; nullCount: number; emptyCount: number; presentCount: number;
    checksum: { algorithm: 'SHA-256/exhumed-column-v1'; value: string; encodingNote: string };
  }[];
  lossyColumnCount: number;
  checks: { id: string; description: string; outcome: 'passed' | 'failed' | 'not_run'; detail: string }[];
  diagnosticSummary: {
    code: string; severity: 'error' | 'warning'; count: number;
    meaning: string; effect: string; action: string;
  }[];
  diagnostics: {
    code: string; registered: boolean; severity: 'error' | 'warning';
    buffer: 'dbf' | 'memo' | 'unknown'; offset: number; record: number | null;
    message: string; expected: string; found: string;
  }[];
  summary: { checksPassed: number; checksFailed: number; checksNotRun: number; errorCount: number; warningCount: number };
}

type Exhumation =
  | { ok: true; table: DbfTable; report: Report }
  | { ok: false; table: null; report: Report };

function buildReport(result: ParseResult<DbfTable>, input: ReportInput): Report;
function exhumeDbf(bytes: Uint8Array, memo?: Uint8Array): Exhumation;
function renderReportText(report: Report, options?: { maxPerCode?: number }): string;
```

## Property test derivation

Per the testing rule, property tests come first. Example tests are limited to named quirks.

| Invariant | Properties | Criteria |
|---|---|---|
| Determinism and idempotence | Same inputs give identical report and identical `JSON.stringify`; input bytes unmodified; render twice is identical | 2.4, 2.5, 1.7, 8.6, 14.11, 16.4 |
| Checksum sensitivity | Any single value change, including between `null`, `0`, `""`, `false`, changes that column's checksum; row swap changes it; other columns unchanged | 7.11, 7.12, 7.13 |
| Hash correctness | Chunked equals whole; matches `node:crypto` in a test-only module; NIST vectors as named examples | 8.4, 8.5, 8.7 |
| Totals consistent with table | Row, deleted, per-column, diagnostic, and check totals agree with the table | 4.1-4.4, 6.1-6.6, 17.1-17.6 |
| Never throws, report always built | Random bytes, valid-header-plus-random-body, cut files, empty input | 1.5, 13.5, 13.6, 16.1, 16.5 |
| Bounds safety | Every diagnostic offset within its buffer, or the check fails | 9.6, 16.3 |
| JSON stability | `JSON.parse(JSON.stringify(r))` deep-equals `r`; no forbidden value types | 2.2, 2.3, 2.7 |
| Truncation safety | Report for any prefix is well formed and its row-level figures equal those of the full parse over the same rows | 16.2 |
| Explanation coverage | Registry key set equals `CODES` key set; every string non-empty and tone-clean | 11.1, 11.3, 11.4, 11.8 |
| Tone and no-claim | Rendered text free of Banned_Terms, exclamation marks, emoji; contains Statement | 12.1, 12.5, 14.13 |
| Escape safety | Rendered text has no C0 (except LF) or C1 characters for hostile column names and `found` text | 14.9, 14.14 |
| Entry-point coupling | `exhumeDbf` report equals `buildReport` over `parseDbf`; `table` equals parse value | 13.10, 13.11 |
| Round-trip fidelity | Writer-generated table: report counts equal counts computed from the spec, including `null` vs `0` vs `""` and deleted flags | 16.6, 6.5 |

Checks that are not properties:

- Root export list contains `exhumeDbf`, `buildReport`, `renderReportText` and excludes `parseDbf` (R13.7, R13.8).
- No sibling package imports a core path other than the root (R13.9).
- No `Buffer`, `node:*`, `TextEncoder`, `TextDecoder`, or `crypto` global in `packages/core/src` (R1.8, R8.2).
- `dependencies` of `packages/core/package.json` is empty.
- Each Loss_Reason identifier has an explanation (R5.10).
- NIST SHA-256 vectors and one hand-computed canonical-encoding vector (a three-row column) as fixed named tests (R7, R8.4).
- Golden report text for one small synthetic table, identical in Node, browser, and edge runtimes (golden-file CI).

## Non-goals

- CLI, MCP, and web surfaces, and any file output.
- CSV, JSON, or other export of the table.
- Access (`.mdb`, `.accdb`) parsing. Only the schema is kept reusable.
- Per-column attribution of diagnostics (Assumption 3).
- Cryptographic signing of the report. SHA-256 here detects change. It does not prove who produced the report.
- Throughput targets.
