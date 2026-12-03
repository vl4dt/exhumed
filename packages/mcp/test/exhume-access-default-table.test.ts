// Default-table rule of exhume_access (Requirement 6.2), exercised on the real samples/access/ files.
// Omitting `table` previews the table at index 0. The same table is chosen by `table: 0` and by
// `table: <name of table 0>`. The last table is chosen by its index. Sample bytes are read with
// node:fs; the MCP package is Node-only.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { ExhumeAccessInput, ExhumeAccessOutput } from '../src/schemas.js';
import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { createFakeDeps } from './fake-deps.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const samplesDir = join(repoRoot, 'samples', 'access');

const ROOT = '/root';

// Same catalogue as packages/cli/test/access-samples.test.ts.
const sampleFiles: readonly string[] = [
  'access-examples/Access_Example_VBA.accdb',
  'jackcess/testV1997.mdb',
  'jackcess/test2V2000.mdb',
  'jackcess/overflowTestV2000.mdb',
  'jackcess/testTurkishV2003.mdb',
  'jackcess/testV2007.accdb',
  'jackcess/testEmoticonsV2010.accdb',
  'jackcess/unsupportedFieldsTestV2007.accdb',
];

async function exhumeSample(
  file: string,
  table: ExhumeAccessInput['table'],
): Promise<ExhumeAccessOutput> {
  const path = `${ROOT}/sample.bin`;
  const fake = createFakeDeps(
    { [path]: new Uint8Array(readFileSync(join(samplesDir, file))) },
    { allowedRoot: ROOT },
  );
  const result = await handleExhumeAccess(fake.deps, {
    path,
    ...(table !== undefined ? { table } : {}),
  });
  expect(result.isError).not.toBe(true);
  expect(fake.writes).toHaveLength(0);
  return ExhumeAccessOutputSchema.parse(result.structuredContent);
}

describe('exhume_access default table against real samples', () => {
  for (const file of sampleFiles) {
    describe(file, () => {
      it('previews table 0 when `table` is omitted', async () => {
        const output = await exhumeSample(file, undefined);

        expect(output.outcome).not.toBe('unreadable');
        expect(output.fileReport.tables.length).toBeGreaterThanOrEqual(1);
        expect(output.naming.length).toBe(output.fileReport.tables.length);
        expect(output.naming[0]?.index).toBe(0);
        expect(output.naming[0]?.name).toBe(output.fileReport.tables[0]?.name);
        expect(output.writtenFiles).toBeNull();

        const preview = output.preview;
        expect(preview).not.toBeNull();
        expect(preview?.totalRows).toBe(output.fileReport.tables[0]?.rowCount);

        // Pin the choice to table 0 itself: an explicit selector gives the same preview.
        expect(preview).toEqual((await exhumeSample(file, 0)).preview);
      });

      it('gives the same preview for `table: 0` and for the name of table 0', async () => {
        const omitted = await exhumeSample(file, undefined);
        const firstName = omitted.fileReport.tables[0]?.name;
        if (firstName === undefined) throw new Error('sample has no tables');

        const byIndex = await exhumeSample(file, 0);
        const byName = await exhumeSample(file, firstName);

        expect(byIndex.preview).not.toBeNull();
        expect(byIndex.preview).toEqual(omitted.preview);
        expect(byName.preview).toEqual(omitted.preview);
        expect(byName.naming).toEqual(omitted.naming);
        expect(byName.fileReport.tables.map((t) => t.name)).toEqual(
          omitted.fileReport.tables.map((t) => t.name),
        );
      });

      it('previews the last table when given its index', async () => {
        const omitted = await exhumeSample(file, undefined);
        const last = omitted.fileReport.tables.length - 1;
        const lastTable = omitted.fileReport.tables[last];
        if (lastTable === undefined) throw new Error('sample has no tables');

        const byIndex = await exhumeSample(file, last);
        expect(byIndex.preview).not.toBeNull();
        expect(byIndex.preview?.totalRows).toBe(lastTable.rowCount);

        const byName = await exhumeSample(file, lastTable.name);
        expect(byName.preview).toEqual(byIndex.preview);
      });
    });
  }
});
