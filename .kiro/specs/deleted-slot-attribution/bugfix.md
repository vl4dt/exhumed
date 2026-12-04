# Bugfix Requirements Document

## Introduction

`MDB_DELETED_SLOT_EMPTY` appears only in the file-level Access report for `samples/access/jackcess/overflowTestV2000.mdb`, `testV2007.accdb` and `unsupportedFieldsTestV2007.accdb`. The per-table reports of those files show 0 warnings. The parser comments and the report explanation describe the warning as "one per table", and the code is registered as a table-level warning.

Investigation shows that the warning on these samples is not raised by a user table. It is raised while decoding `MSysObjects`, the system catalog (the file's internal list of tables and objects). Its offsets fall on catalog data pages, and every user table of the samples reports no such warning. The file-level placement is therefore the correct owner, since no user table owns a catalog slot. Moving the warning into a user table's report would attribute it to the wrong table and would break the fidelity rule.

The defect is that the code, the comments and the explanation give a wrong account of what was found. The warning is registered and explained as a user-table warning, so a reader looking at a file-level entry is told it concerns a table, and a reader of the table reports sees 0 warnings and no pointer to the catalog. The parser also gives the catalog and the user tables the same code, so a report consumer cannot tell them apart.

The fix gives catalog slots their own diagnostic code and an accurate explanation, keeps catalog diagnostics at file level, and keeps the per-table placement for user tables. Exit codes do not change. DBF output does not change.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the system catalog `MSysObjects` holds a deleted slot with no recoverable bytes THEN the system raises `MDB_DELETED_SLOT_EMPTY`, the same code used for user-table slots, so the file-level entry reads as a user-table warning although no user table owns it

1.2 WHEN the system catalog holds deleted slots with no recoverable bytes and the file has user tables THEN the system shows 0 warnings in every per-table report and gives no indication in the report that the warning concerns the system catalog

1.3 WHEN `MDB_DELETED_SLOT_EMPTY` is shown to the reader THEN the system explains it as "One warning is raised per table" and as deleted rows of the data, while the entry on these files concerns the catalog of tables and objects

1.4 WHEN the code comments in `rows.ts`, the registry in `codes.ts` and the access-parser documents describe the warning THEN they state one warning per table, and none states that `decodeTable` also runs for the system catalog

### Expected Behavior (Correct)

2.1 WHEN the system catalog holds a deleted slot with no recoverable bytes THEN the system SHALL raise a distinct registered warning code `MDB_CATALOG_DELETED_SLOT_EMPTY`, with the same offset, expected and found semantics as the user-table warning, and SHALL NOT raise `MDB_DELETED_SLOT_EMPTY` for it

2.2 WHEN the system catalog holds deleted slots with no recoverable bytes THEN the system SHALL list `MDB_CATALOG_DELETED_SLOT_EMPTY` once, in the file-level diagnostics of the Access file report, with its offset inside a catalog data page, and SHALL leave every per-table report free of it

2.3 WHEN a report explains `MDB_CATALOG_DELETED_SLOT_EMPTY` THEN the system SHALL state that the internal list of tables and objects holds deleted entries with no remaining data, that no table data is affected, and that no action is needed; and SHALL explain `MDB_DELETED_SLOT_EMPTY` as a per-table warning about deleted rows of that table

2.4 WHEN a user table holds deleted slots with no recoverable bytes THEN the system SHALL list exactly one `MDB_DELETED_SLOT_EMPTY` in that table's per-table report, with `warningCount`, the diagnostic summary and the offsets check reflecting it, and SHALL NOT list it in the file-level diagnostics

2.5 WHEN the code comments, the code registry and the access-parser documents describe either warning THEN they SHALL state which object the warning concerns (a user table, or the system catalog) and that the parser decodes the catalog with the same row reader

### Unchanged Behavior (Regression Prevention)

3.1 WHEN an Access file raises any warning THEN the system SHALL CONTINUE TO exit with code 1 in the CLI and report `recovered_with_warnings` in MCP, so the three jackcess samples keep exit code 1 and outcome `recovered_with_warnings`

3.2 WHEN a table has no deleted slots with no recoverable bytes THEN the system SHALL CONTINUE TO raise no deleted-slot warning for it, and a deleted slot with recoverable bytes SHALL CONTINUE TO be returned as a deleted row

3.3 WHEN the diagnostics of a user table are reported THEN the system SHALL CONTINUE TO list them in that table's report and exclude them from the file-level list, matched one-for-one by code, offset, message, expected and found

3.4 WHEN a DBF, memo or CSV output is produced THEN the system SHALL CONTINUE TO produce byte-identical output, and every registered code other than the one added SHALL CONTINUE TO keep its name, severity and meaning

3.5 WHEN an Access file has no empty deleted slots in the catalog or in any table THEN the system SHALL CONTINUE TO produce byte-identical file-level and per-table reports, row counts and checksums

3.6 WHEN rows and table CSV files are produced from the three jackcess samples THEN the system SHALL CONTINUE TO produce identical rows, row counts and column checksums, and per-table report files SHALL CONTINUE TO be unchanged in bytes
