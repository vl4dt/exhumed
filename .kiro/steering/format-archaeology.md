# Format archaeology

Rules for parsing abandoned binary formats. The files were written by
software of varying quality, copied through floppies and FTP, and are often
damaged. Assume the buffer is wrong until checked.

## Trust nothing from the file

- Never trust a length, count, or offset field. Validate it against the actual
  buffer size before use: header size, record length, record count, field
  offsets, memo block pointers.
- Check `offset + length <= bytes.length` before every slice or read.
- Header record counts are often stale. Derive the real count from buffer size
  and record length. If they disagree, warn with both numbers and use the
  value the buffer supports.
- Never allocate based on a file-declared size without capping it by the
  remaining buffer.
- Bound loops by the buffer, never by a declared count alone.
- Unknown version bytes, flags, and reserved values: warn with the offset and
  the value found. Do not crash and do not guess.

## Reads

- Name the endianness at every multi-byte read. Use `getUint16(o, true)` via
  a helper such as `readU16LE`. Never rely on a default. dBase is
  little-endian. Access mixes orders; check each field.
- Use `DataView`. No `Buffer` methods, no typed-array views at unaligned
  offsets.
- Every read goes through a bounds-checked helper that returns a Diagnostic on
  overrun. No raw indexing past a checked boundary.

## Values

- Empty is not zero. A blank numeric field, a null, and `0` are three
  different values. Preserve the distinction as `null` vs `0`.
- ASCII-numeric fields (dBase `N`, `F`, `D`) are space-padded, sometimes
  NUL-padded, and may hold only spaces or `*` overflow markers. Trim, then
  decide: empty is `null`; unparseable is `null` plus a warning that carries
  the raw text.
- Dates of `00000000`, spaces, or invalid calendar values are `null` with a
  warning. Never coerce to an epoch date.
- Text has a codepage. Never assume UTF-8 or Latin-1. Read the language driver
  byte, map it explicitly, and report which codepage was used. If it is
  unknown, say so in a diagnostic. No silent fallback.
- Deleted-record flags are data. Report deleted records; never drop them
  silently.
- Preserve raw bytes for any value that cannot be decoded.

## Truncation is normal

- A cut-short file is the expected case. Return every record that is fully
  present, plus a warning with the offset where data ended, the size expected,
  and the size found.
- A missing EOF marker (`0x1A`), a partial final record, and a memo file
  shorter than its pointers all yield warnings, not errors.
- Return `ok: false` only when nothing usable can be produced, such as an
  unreadable header.
- Missing or short memo sidecar: keep the main table, set affected memo values
  to `null`, and warn per field.
