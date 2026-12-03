// Property 4 over the real samples: the Output_Set a browser would build from core equals the
// Output_Set the CLI writes, name for name and byte for byte. Node-only: reads samples/ from disk.
// The CLI runs against an in-memory FsAccess, so nothing is written to disk.
//
// The CLI builds its set with buildOutputSet, so equality alone does not exercise the content path.
// The last block therefore compares one DBF and one Access sample with values computed by calling
// the renderers directly.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildOutputSet,
  classifyInput,
  exhumeAccess,
  exhumeDbf,
  outputStem,
  renderAccessFileReportOutput,
  renderReportText,
  slugifyTableNames,
  tableToCsv,
} from '@exhumed/core';
import type { OutputSetInput } from '@exhumed/core';
import { run } from '../src/cli.js';
import { createNodeFsAccess } from '../src/fs-access.js';
import type { FsAccess } from '../src/fs-access.js';
import { locateInputs } from '../src/locate.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SIDECAR = /\.(dbt|fpt)$/iu;
const encoder = new TextEncoder();

function listFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...listFiles(path));
    else found.push(path);
  }
  return found;
}

const sampleFiles = [
  ...listFiles(join(repoRoot, 'samples', 'dbf')),
  ...listFiles(join(repoRoot, 'samples', 'access')),
].filter((path) => !SIDECAR.test(path));

/** Memo sidecars are paired by locateInputs, which reads the real directory and nothing else. */
const nodeFs = createNodeFsAccess();

function webSet(path: string): Map<string, Uint8Array> {
  const located = locateInputs(path, nodeFs);
  if (!located.ok) throw new Error(located.reason);
  const { dbfBytes, memoBytes } = located.value;
  const input: OutputSetInput =
    classifyInput(dbfBytes) === 'ACCESS'
      ? { format: 'ACCESS', exhumation: exhumeAccess(dbfBytes) }
      : {
          format: 'DBF',
          exhumation:
            memoBytes === undefined ? exhumeDbf(dbfBytes) : exhumeDbf(dbfBytes, memoBytes),
        };
  const built = buildOutputSet(outputStem(basename(path)), input);
  if (!built.ok) throw new Error(built.reason);
  return new Map(built.files.map((file) => [file.name, encoder.encode(file.text)]));
}

function cliSet(path: string): Map<string, Uint8Array> {
  const dir = dirname(path);
  const virtual = new Map<string, Uint8Array>();
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isFile()) virtual.set(full, new Uint8Array(readFileSync(full)));
  }
  const inputs = new Set(virtual.keys());
  const fs: FsAccess = {
    readFile(p) {
      const data = virtual.get(p);
      return data === undefined ? { error: `not found: ${p}` } : data;
    },
    readDir: (p) => [...virtual.keys()].filter((k) => dirname(k) === p).map((k) => basename(k)),
    exists: (p) => virtual.has(p),
    writeFile(p, data) {
      virtual.set(p, typeof data === 'string' ? encoder.encode(data) : data);
      return undefined;
    },
    mkdir: () => undefined,
  };
  run([path], { stdout: () => undefined, stderr: () => undefined, fs });
  const written = new Map<string, Uint8Array>();
  for (const [p, data] of virtual) {
    if (!inputs.has(p)) written.set(basename(p), data);
  }
  return written;
}

describe('Output_Set parity: web (buildOutputSet) against the CLI run(), every sample', () => {
  it('finds samples to compare', () => {
    expect(sampleFiles.length).toBeGreaterThan(0);
  });

  for (const path of sampleFiles) {
    it(relative(join(repoRoot, 'samples'), path), () => {
      const web = webSet(path);
      const cli = cliSet(path);
      expect([...cli.keys()].sort()).toEqual([...web.keys()].sort());
      for (const [name, bytes] of web) {
        expect(Buffer.compare(bytes, cli.get(name) ?? new Uint8Array(0)), name).toBe(0);
      }
    });
  }
});

describe('Output_Set content against directly rendered values', () => {
  it('DBF with memo sidecar: codebase/PEOPLE.DBF', () => {
    const path = join(repoRoot, 'samples', 'dbf', 'codebase', 'PEOPLE.DBF');
    const dbf = new Uint8Array(readFileSync(path));
    const memo = new Uint8Array(readFileSync(join(dirname(path), 'PEOPLE.FPT')));
    const exhumation = exhumeDbf(dbf, memo);
    expect(exhumation.ok).toBe(true);
    if (!exhumation.ok) return;

    const expected = new Map<string, Uint8Array>([
      ['PEOPLE.report.json', encoder.encode(JSON.stringify(exhumation.report))],
      ['PEOPLE.report.txt', encoder.encode(renderReportText(exhumation.report))],
      ['PEOPLE.csv', encoder.encode(tableToCsv(exhumation.table))],
    ]);
    const web = webSet(path);
    const cli = cliSet(path);
    for (const actual of [web, cli]) {
      expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
      for (const [name, bytes] of expected) {
        expect(Buffer.compare(actual.get(name) ?? new Uint8Array(0), bytes), name).toBe(0);
      }
    }
  });

  it('Access: jackcess/testV2007.accdb', () => {
    const path = join(repoRoot, 'samples', 'access', 'jackcess', 'testV2007.accdb');
    const exhumation = exhumeAccess(new Uint8Array(readFileSync(path)));
    expect(exhumation.ok).toBe(true);
    if (!exhumation.ok) return;

    const stem = 'testV2007';
    const naming = slugifyTableNames(exhumation.fileReport.tables.map((t) => t.name));
    const fileLevel = renderAccessFileReportOutput(
      exhumation.fileReport,
      naming,
      naming.map((n) => `${stem}.${n.slug}.csv`),
    );
    const expected = new Map<string, Uint8Array>([
      [`${stem}.report.json`, encoder.encode(fileLevel.json)],
      [`${stem}.report.txt`, encoder.encode(fileLevel.text)],
    ]);
    exhumation.database.tables.forEach((table, i) => {
      const report = exhumation.tableReports[i];
      const slug = naming[i]?.slug;
      if (report === undefined || slug === undefined) throw new Error(`table ${i} unnamed`);
      expected.set(`${stem}.${slug}.report.json`, encoder.encode(JSON.stringify(report)));
      expected.set(`${stem}.${slug}.report.txt`, encoder.encode(renderReportText(report)));
      expected.set(`${stem}.${slug}.csv`, encoder.encode(tableToCsv(table)));
    });

    const web = webSet(path);
    const cli = cliSet(path);
    for (const actual of [web, cli]) {
      expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
      for (const [name, bytes] of expected) {
        expect(Buffer.compare(actual.get(name) ?? new Uint8Array(0), bytes), name).toBe(0);
      }
    }
  });
});
