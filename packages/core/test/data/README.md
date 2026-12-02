# Codepage reference data

Independent reference tables for the codepage tests. Each file is a JSON array
of 256 entries indexed by byte value. An entry is the Unicode string for that
byte, or `null` where the codepage leaves the byte undefined.

These files are transcribed from the published Unicode Consortium mapping
files. They are not derived from anything in `src/`.

| File          | Source                                                                |
| ------------- | --------------------------------------------------------------------- |
| `cp437.json`  | https://unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP437.TXT       |
| `cp850.json`  | https://unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP850.TXT       |
| `cp852.json`  | https://unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP852.TXT       |
| `cp866.json`  | https://unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP866.TXT       |
| `cp1252.json` | https://unicode.org/Public/MAPPINGS/VENDORS/MICSFT/WINDOWS/CP1252.TXT |

Retrieved: 2026-12-02.

Notes:

- Bytes `0x00`-`0x1F` and `0x7F` map to the corresponding C0 control
  characters and DEL, as listed in the PC mapping files.
- CP437, CP850, CP852 and CP866 define all 256 bytes.
- CP1252 leaves `0x81`, `0x8D`, `0x8F`, `0x90` and `0x9D` undefined (`null`).
- The JSON was generated once by a script kept outside the repository.
