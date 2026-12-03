import type { AccessDatabase, AccessExhumation, AccessTable } from '@exhumed/core';
import { describe, expect, it, vi } from 'vitest';

import { containsBannedTermOrPunctuation } from '../src/errors.js';
import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import { ACCESS_NOTE_TEXTS, handleExhumeAccess } from '../src/tools/exhume-access.js';
import { createFakeDeps } from './fake-deps.js';

// Requirements 6.x and 7.x are silent on `table` together with `outputDir`. Decision: the whole
// Output_Set is written, `table` is neither validated nor an error, and a note says so.

const core = vi.hoisted(() => ({ next: undefined as unknown }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return { ...actual, exhumeAccess: (): unknown => core.next };
});

const ROOT = '/root';
const OUT_DIR = `${ROOT}/out`;
const FILE = `${ROOT}/client.mdb`;

function accessBytes(): Uint8Array {
  const bytes = new Uint8Array(64);
  const name = 'Standard Jet DB';
  for (let i = 0; i < name.length; i++) bytes[4 + i] = name.charCodeAt(i);
  return bytes;
}

function tableNamed(name: string): AccessTable {
  return {
    name,
    tableDefPage: 2,
    columns: [
      {
        index: 0,
        name: 'c0',
        sourceType: 0x0a,
        type: 'string',
        length: 0,
        decimals: 0,
        nullable: true,
      },
    ],
    rows: [{ deleted: false, values: ['a'] }],
    header: { declared: { recordCount: 1 }, computed: { recordCount: 1 } },
    diagnostics: [],
  };
}

describe('table selector together with outputDir', () => {
  it('writes every table, does not validate the selector, and adds the note', async () => {
    const tables = [tableNamed('Alpha'), tableNamed('Beta'), tableNamed('Gamma')];
    const database: AccessDatabase = {
      version: { formatByte: 0x01, subVersionByte: 0, engine: 'JET4' },
      pageSize: 4096,
      encoding: { codepage: null, textEncoding: 'UCS2' },
      encrypted: false,
      tables,
      skippedObjects: [],
    };
    const fileReport = {
      schemaVersion: 2 as const,
      statement: 'Fixture statement.',
      outcome: 'RECOVERED' as const,
      source: {
        format: 'ACCESS' as const,
        engine: 'JET4' as const,
        formatByte: '01',
        pageSize: 4096 as const,
        encrypted: false,
        input: { byteLength: 64, sha256: null },
      },
      encoding: { codepage: null, textEncoding: 'UCS2' },
      tables: tables.map((t, index) => ({
        index,
        name: t.name,
        tableDefPage: 2,
        rowCount: 1,
        diagnosticCount: 0,
      })),
      skippedObjects: [],
      diagnostics: [],
      summary: { tableCount: 3, skippedObjectCount: 0, errorCount: 0, warningCount: 0 },
    };
    const exhumation: AccessExhumation = { ok: true, database, fileReport, tableReports: [] };
    // Per-table reports are not needed by name here; reuse the file-level count of tables.
    const { exhumeDbf } = await vi.importActual<typeof import('@exhumed/core')>('@exhumed/core');
    const { buildDbf, SMALL_SPEC } = await import('./dbf-fixtures.js');
    const report = exhumeDbf(buildDbf(SMALL_SPEC).dbf).report;
    core.next = { ...exhumation, tableReports: tables.map(() => report) };

    const fake = createFakeDeps(
      { [FILE]: accessBytes() },
      { allowedRoot: ROOT, directories: [OUT_DIR] },
    );
    const result = await handleExhumeAccess(fake.deps, {
      path: FILE,
      table: 'No such table',
      outputDir: OUT_DIR,
    });

    expect(result.isError).not.toBe(true);
    const parsed = ExhumeAccessOutputSchema.parse(
      JSON.parse(JSON.stringify(result.structuredContent)),
    );
    expect(parsed.notes).toContain(ACCESS_NOTE_TEXTS.tableSelectorIgnored);
    expect(containsBannedTermOrPunctuation(ACCESS_NOTE_TEXTS.tableSelectorIgnored)).toBe(false);
    expect(parsed.preview).toBeNull();
    expect(fake.writes).toHaveLength(2 + 3 * tables.length);
    expect(parsed.writtenFiles?.count).toBe(2 + 3 * tables.length);
  });
});
