# Corpus

Small, synthetic damaged files. Each is run by `corpus.test.ts` through the P3 bounds
assertions and a P1 sweep of every cut point. No client data.

## Format

`<name>.hex.json`:

```json
{ "note": "one line describing the damage", "dbf": "<lowercase hex>", "memo": "<hex, optional>" }
```

The task text names `*.bin` files with `*.txt` notes. Core tests may not import `node:*` or
read files, so the bytes are stored as hex in a JSON module and imported by the runner, the
same as `test/writer/fixtures`. The `note` field replaces the `.txt` file.

## Access entries

`access-*.hex.json` hold an Access file instead of a DBF, run by `access-catalog-slots.test.ts`:

```json
{ "note": "one line describing the case", "access": "<lowercase hex>", "tableSlots": [0] }
```

`tableSlots` lists the empty deleted slots written into each user table. They are seeds from the
catalog deleted-slot property, written with the test-only Access writer. They are larger than
the DBF entries because Access pages are 2048 bytes or more.

## Adding an entry

1. Create `<name>.hex.json`. A failing seed from a property test is added the same way.
2. Import it in `corpus.test.ts` and add it to `entries`.
