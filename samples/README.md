# Sample files

Third-party sample databases for verification and demonstrations.
These files are not client data. Their licenses are listed in
`licenses/`. The project AGPL-3.0 license does not apply to them.

Synthetic fixtures used by the test suite stay in `packages/*/test/`.
Files here are real-world or published test data, so tests that read them are
kept separate from the fast synthetic suite.

## DBF

`dbf/codebase/` and `dbf/standalone/` come from the CodeBase-for-DBF project,
https://github.com/MPSystemsServices/CodeBase-for-DBF at commit
`ff8ec8ba13d27dc329e70f76979a136bb58987b7`. The upstream repository declares
LGPL-3.0. The files are sample tables shipped with that project and were also
catalogued by vl4dt/dbfs-project at commit
`72ade52060f4ceaa5e476952b62878b1bb26394c`.

The set covers dBASE III, FoxPro 2.x and Visual FoxPro version bytes, numeric
and text fields, and FoxPro memo sidecars (`.FPT`). Index files (`.CDX`) were
not copied because Exhumed does not read indexes. `SHOWDATA.DBF` is included
as a damaged-file case: its header and record lengths disagree, and its
reported warnings should remain visible.

`dbf/natural-earth/ne_110m_admin_0_countries.dbf` is Natural Earth 110m
cultural data, https://github.com/nvkelso/natural-earth-vector at commit
`ca96624a56bd078437bca8184e78163e5039ad19`. Natural Earth states that its data
is public domain: https://www.naturalearthdata.com/about/terms-of-use/.
The table has 177 rows and 168 columns. It contains names in many languages and
has no language-driver byte. Exhumed therefore assumes CP1252 and reports the
unmappable bytes instead of silently changing the code page.

## Access

`access/access-examples/Access_Example_VBA.accdb` comes from
https://github.com/Access-projects/Access-examples at commit
`d0ffd681d431f38d91c138559763c30df0699c55`, under the MIT license in
`licenses/Access-Examples-MIT.txt`. It is an ACE database with 11 user tables,
including two empty tables, one-row and multi-row tables, memo fields, and a
ribbon XML memo. Exhumed reads tables only; forms, reports, macros, queries,
and VBA are outside scope.

`access/jackcess/` contains selected test databases from
https://github.com/jahlborn/jackcess at commit
`be0a2139b087a227d14cafd4ea231306a5a3a862`, under Apache-2.0. They cover Jet3
(`testV1997.mdb`), Jet4 (`test2V2000.mdb`, `overflowTestV2000.mdb`,
`testTurkishV2003.mdb`), and ACE (`testV2007.accdb`,
`testEmoticonsV2010.accdb`). `unsupportedFieldsTestV2007.accdb` contains column
types the parser must report as unsupported rather than guess.

## Independent validation

Access files were opened with mdbtools 1.0.1 on 2026-12-03. Table names and
row counts were read with `mdb-tables` and `mdb-export` and are recorded below.
The Exhumed Access parser is not implemented yet, so these are independent
readings to check the future parser against, not Exhumed output.

| File                             | Table                 | Rows |
| -------------------------------- | --------------------- | ---: |
| Access_Example_VBA.accdb         | CMD_LINE_TB           |   14 |
| Access_Example_VBA.accdb         | CUM_VAL_TB            |   59 |
| Access_Example_VBA.accdb         | DATABASE_STRUCTURE_TB |   46 |
| Access_Example_VBA.accdb         | DECUM_VAL_TB          |   59 |
| Access_Example_VBA.accdb         | ROULETTE_TB           |   38 |
| Access_Example_VBA.accdb         | TAG_GRP_TB            |   19 |
| Access_Example_VBA.accdb         | TAG_NME_TB            |  933 |
| Access_Example_VBA.accdb         | tblContacts           |    0 |
| Access_Example_VBA.accdb         | tblDefaults           |    1 |
| Access_Example_VBA.accdb         | tblFileList           |    0 |
| Access_Example_VBA.accdb         | USysRibbons           |    2 |
| testV1997.mdb                    | Table1                |    2 |
| testV1997.mdb                    | Table2                |    0 |
| testV1997.mdb                    | Table3                |    0 |
| testV1997.mdb                    | Table4                |    0 |
| test2V2000.mdb                   | MSP_PROJECTS          |    1 |
| overflowTestV2000.mdb            | Table1                |    7 |
| testTurkishV2003.mdb             | İstanbul              |    1 |
| testTurkishV2003.mdb             | Table1                |    1 |
| testV2007.accdb                  | Table1                |    2 |
| testV2007.accdb                  | Table2                |    0 |
| testV2007.accdb                  | Table3                |    0 |
| testV2007.accdb                  | Table4                |    0 |
| testEmoticonsV2010.accdb         | data                  |   80 |
| unsupportedFieldsTestV2007.accdb | Test                  |    3 |

The 18 DBF files passed through Exhumed and produced reports. Row counts match
the published counts. Fourteen files report only the absent language driver.
`DATA3` and `FOXUSER` report no warnings. `SHOWDATA` reports header length,
deletion flag, and truncated record diagnostics. Natural Earth reports the
absent driver and 950 unmappable bytes, documented above.

## Not included

Northwind.mdb, Sample_Database.accdb, the Himalayan Database, and sample files
of unclear provenance were not copied. The clone at `/tmp/dbfs-project` keeps
those files out of its public repository for the same reason.
