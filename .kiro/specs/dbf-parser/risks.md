# DBF parser: risk register

Companion to `requirements.md`. This is not steering, so it is not injected into every
request. Read it before design, and before changing any criterion named in a risk.

Fields: **Where** is the criterion or code involved. **Signal** is what the parser reports
today. **Later** is the work that would remove or reduce the risk. Status is `open`,
`accepted` (we chose to live with it), or `mitigated`.

## Correctness risks (wrong data, no hard failure)

### RK1. Computed stride garbles rows when the declared record length is right
- Status: accepted. Where: R6.2, R6.5.
- If the declared record length is correct and a descriptor is wrong, or a writer padded
  records, every row is misaligned. Output looks plausible.
- Signal: `DBF_RECORD_LENGTH_MISMATCH` only.
- Later: when lengths disagree, test whether the data area divides evenly by each candidate
  and report which one fits as a diagnostic detail. Validate against real files (RK9).

### RK2. Clipper extended `C` length misreads junk in the decimals byte
- Status: open. Where: R3.4.
- Some non-Clipper writers leave non-zero garbage in descriptor byte 17 of `C` fields. The
  guard only helps when the declared record length matches the plain interpretation.
- Signal: `DBF_FIELD_LENGTH_EXTENDED`, plus a record length mismatch.
- Later: restrict the rule to `C` fields where the extended length is plausible (for example
  record length fits in the file), and gather real Clipper samples.

### RK3. Junk after the EOF marker becomes rows
- Status: accepted. Where: R6.3, R6.8.
- Count is `floor` of the remaining bytes. If a file has `0x1A` followed by enough junk to
  fill whole records, the junk is parsed as rows.
- Signal: `DBF_RECORD_COUNT_MISMATCH`, and `DBF_DELETION_FLAG_INVALID` on junk rows.
- Later: when declared count is smaller and `0x1A` sits exactly at the declared end, cut there
  and report the rest as `DBF_TRAILING_BYTES`. Needs a decision, since it contradicts
  "always computed".

### RK4. dBASE 7 files parse as dBASE IV
- Status: open. Where: R1.2, R3.1.
- Version byte `0x04` is used by dBASE IV without memo and by dBASE Level 7. Level 7 uses
  48-byte descriptors and a different header. A Level 7 file would produce garbled columns.
  The `O`, `@`, `+` types in our table come from Level 7.
- Signal: probably `DBF_FIELD_DESCRIPTORS_UNTERMINATED` or length mismatches, not a clear
  "this is dBASE 7" message.
- Later: detect Level 7 (descriptor terminator position, language driver name at offset 32)
  and either support the layout or return a specific `DBF_VERSION_UNSUPPORTED`.

### RK5. Numbers returned as JS `number` lose exactness for money
- Status: open. Where: R4, R5.3, R5.5.
- `N` and `F` decode to binary floating point. `12.34` is stored as the nearest double. Over
  15 digits the value is wrong, and sums of such values drift. The product is accountants'
  data and proof of fidelity.
- Signal: `DBF_NUMERIC_PRECISION_LOSS` only above 15 digits.
- Later: expose the exact decimal text beside, or instead of, the number (a `decimal` string
  type like `currency`). Decide before the report and checksum design, since checksums
  should hash the source text, not a float.

### RK6. Unsupported field types return raw bytes
- Status: accepted. Where: R3.7, R3.8, R3.10.
- VFP9 `V` (varchar), `Q` (varbinary), `W` (blob), and `G`, `P` are common in real VFP files.
  Their values come back as `Uint8Array`. A table with them also loses null-flag handling.
- Signal: `DBF_FIELD_TYPE_UNKNOWN`, `DBF_NULLFLAGS_UNRELIABLE`.
- Later: implement `V`/`Q` (one extra null-flag bit and a length byte) and `W`.

### RK7. Codepage coverage is five code pages
- Status: accepted. Where: R9.
- Other language drivers (CP1250, CP850 variants, Mac, East Asian) decode as CP1252 with a
  warning. Text will be wrong, and it looks like valid text.
- Signal: `DBF_LANGUAGE_DRIVER_UNSUPPORTED` with the byte.
- Later: add tables by demand, ordered by what real client files use. Each table needs the
  codepage-stability property (R9.5).

### RK8. `.dbt` memo edge cases
- Status: accepted. Where: R10.6, R10.7.
- Block size is fixed at 512, so dBASE IV files declaring another size misread. When no
  `0x1A 0x1A` pair exists, text runs to the end of the memo and can include other memos.
- Signal: `MEMO_BLOCK_TRUNCATED`, `MEMO_TERMINATOR_MISSING`, sometimes nothing.
- Later: read the dBASE IV block size from the memo header and bound text by the next block.

## Evidence and tooling risks

### RK9. No real-world files yet
- Status: open.
- Tests use a writer that we wrote from the same understanding as the parser. Round-trip can
  pass while both are wrong in the same way.
- Later: collect a corpus of real files with permissive licences (other open-source DBF
  libraries ship test files, record the licence of each), and compare output against
  LibreOffice and an independent library. Keep client files out of the repo.

### RK10. Clipper cannot be identified
- Status: accepted. Where: R1.1.
- Clipper uses the dBASE III version bytes. The `family` field cannot say "Clipper", and
  Clipper-specific behaviour (RK2) is inferred, not detected.
- Later: none likely. Report it in the verification report text as "dBASE III compatible".

### RK11. `Diagnostic` has no source field
- Status: open. Where: R10.14, `tech.md`.
- A `MEMO_` offset points into the memo buffer, a `DBF_` offset into the DBF. The convention
  is by code prefix, and the one exception is `MEMO_POINTER_INVALID`.
- Later: add `source: 'primary' | 'memo'`. This changes `tech.md` and needs your approval.

## Fit risks

### RK12. VFP header length depends on the declared value
- Status: accepted. Where: R6.1.
- For VFP the declared header length picks between terminator offset and offset plus 263.
  A VFP file with a corrupt declared value takes the +263 path even if it has no backlink.
- Signal: `DBF_HEADER_LENGTH_MISMATCH`.
- Later: pick by which candidate leaves a data area that divides evenly by the record length.

### RK13. Whole file in memory, eager rows
- Status: accepted. Where: interface.
- `parseDbf` takes a full `Uint8Array` and returns all rows. Files of several hundred MB may
  exhaust browser memory. Typical bookkeeping files are far smaller.
- Later: an iterator API over rows, once the eager path is proven.

### RK14. Datetimes carry no time zone
- Status: accepted. Where: R4.3.
- VFP stores local time with no zone. Output is a zone-less ISO string. A consumer that
  assumes UTC will shift values.
- Later: state this in the verification report and the web and CLI output.

## Review triggers

Re-read this file when you:
- change R1, R3.4, R6, R9, or R10 in `requirements.md`;
- add a field type or a codepage;
- receive the first real client or sample file (RK1, RK2, RK4, RK9);
- design the verification report and checksums (RK5).
