// Generators and a browser-download harness for the DownloadPanel tests (web-app, task 34.1).
//
// Output lists come from the real core `buildOutputSet(stem, input)` run on real exhumations of
// files in samples/ (web tests cannot import core test writers), so names, kinds, and order are
// always realistic. Stems come from the real core `outputStem` over hostile file names. Hostile
// lists (duplicate names, a CSV without its reports, empty text) are derived from the real
// lists or generated directly, typed as core `OutputFile`. Built from fast-check combinators
// only, so shrinking works.
//
// The harness replaces `URL.createObjectURL` and `URL.revokeObjectURL` and spies on
// `HTMLAnchorElement.prototype.click`. It must run in a DOM environment (jsdom).
// Validates: Requirements 7.1-7.4, 8.1-8.4, 9.1

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { vi } from 'vitest';
import { buildOutputSet, exhumeAccess, exhumeDbf, outputStem } from '@exhumed/core';
import type { OutputFile, OutputFileKind, OutputSetInput } from '@exhumed/core';

// ---- Real exhumations ------------------------------------------------------------------------

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');

function sample(...parts: string[]): Uint8Array {
  return new Uint8Array(readFileSync(join(samplesDir, ...parts)));
}

/** A few zero bytes: unreadable as DBF and as Access. */
const UNREADABLE_BYTES = new Uint8Array(4);

/** Names of the real inputs. */
export type SampleKey =
  | 'dbf-no-memo'
  | 'dbf-with-memo'
  | 'dbf-unreadable'
  | 'access-one-table'
  | 'access-many-tables'
  | 'access-unreadable';

/** Real exhumations, built once. */
export const realOutputSetInputs: Readonly<Record<SampleKey, OutputSetInput>> = {
  'dbf-no-memo': {
    format: 'DBF',
    exhumation: exhumeDbf(sample('dbf', 'standalone', 'SAMPLE.DBF')),
  },
  'dbf-with-memo': {
    format: 'DBF',
    exhumation: exhumeDbf(
      sample('dbf', 'codebase', 'PEOPLE.DBF'),
      sample('dbf', 'codebase', 'PEOPLE.FPT'),
    ),
  },
  'dbf-unreadable': { format: 'DBF', exhumation: exhumeDbf(UNREADABLE_BYTES) },
  'access-one-table': {
    format: 'ACCESS',
    exhumation: exhumeAccess(sample('access', 'jackcess', 'testV1997.mdb')),
  },
  'access-many-tables': {
    format: 'ACCESS',
    exhumation: exhumeAccess(sample('access', 'jackcess', 'testV2007.accdb')),
  },
  'access-unreadable': { format: 'ACCESS', exhumation: exhumeAccess(UNREADABLE_BYTES) },
};

export const sampleKeys: readonly SampleKey[] = Object.keys(realOutputSetInputs) as SampleKey[];

/** Real `buildOutputSet` output for a sample, or `[]` when core reports no set. */
export function buildRealFiles(stem: string, key: SampleKey): OutputFile[] {
  const result = buildOutputSet(stem, realOutputSetInputs[key]);
  return result.ok ? result.files : [];
}

// ---- Stems -----------------------------------------------------------------------------------

/** File names that stress `outputStem`: separators, dots, spaces, controls, non-ASCII. */
export const HOSTILE_FILE_NAMES: readonly string[] = [
  'CLIENTS.DBF',
  'clients.final.v2.dbf',
  '.dbf',
  'no-extension',
  'C:\\Data\\Ledger 1999.MDB',
  '../../etc/passwd.dbf',
  'dir/sub/ledger.accdb',
  'trailing/',
  'ünïcödé–名前.accdb',
  'a b  c.DBF',
  '  .mdb',
  'quote"and<angle>.dbf',
  'nul\u0000byte.dbf',
  'line\nbreak.dbf',
  '😀.accdb',
];

/** A file name, mostly hostile, run through the real core `outputStem`. */
export const arbHostileFileName: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...HOSTILE_FILE_NAMES) },
  { weight: 2, arbitrary: fc.string({ unit: 'binary', minLength: 0, maxLength: 24 }) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        fc.string({ unit: 'grapheme', minLength: 0, maxLength: 12 }),
        fc.constantFrom('.dbf', '.DBF', '.mdb', '.accdb', '.', ''),
      )
      .map(([base, ext]) => `${base}${ext}`),
  },
);

/** A stem as the real core `outputStem` derives it from a hostile file name. */
export const arbStem: fc.Arbitrary<string> = arbHostileFileName.map(outputStem);

// ---- Real output lists -----------------------------------------------------------------------

/** One generated download case. */
export interface DownloadCase {
  /** Which real input produced the list; `hostile:*` for derived lists. */
  label: string;
  stem: string;
  files: OutputFile[];
}

export const arbSampleKey: fc.Arbitrary<SampleKey> = fc.constantFrom(...sampleKeys);

/** A real `buildOutputSet` list for any sample and any hostile stem. */
export const arbRealDownloadCase: fc.Arbitrary<DownloadCase> = fc
  .tuple(arbSampleKey, arbStem)
  .map(([key, stem]) => ({ label: key, stem, files: buildRealFiles(stem, key) }));

/** Real lists that contain at least one CSV. */
export const arbRealCaseWithCsv: fc.Arbitrary<DownloadCase> = fc
  .tuple(fc.constantFrom<SampleKey>('dbf-no-memo', 'dbf-with-memo', 'access-many-tables'), arbStem)
  .map(([key, stem]) => ({ label: key, stem, files: buildRealFiles(stem, key) }))
  .filter((c) => c.files.some((f) => f.kind === 'CSV'));

/** Real lists from an unreadable input: reports only, no CSV. */
export const arbUnreadableDownloadCase: fc.Arbitrary<DownloadCase> = fc
  .tuple(fc.constantFrom<SampleKey>('dbf-unreadable', 'access-unreadable'), arbStem)
  .map(([key, stem]) => ({ label: key, stem, files: buildRealFiles(stem, key) }));

// ---- Hostile lists ---------------------------------------------------------------------------

/** A real list with one file repeated under the same name. */
export const arbDuplicateNameCase: fc.Arbitrary<DownloadCase> = fc
  .tuple(arbRealCaseWithCsv, fc.nat())
  .map(([c, n]) => {
    const copy = c.files[n % c.files.length];
    return {
      label: `hostile:duplicate-name:${c.label}`,
      stem: c.stem,
      files: copy === undefined ? c.files : [...c.files, { ...copy }],
    };
  });

/** A real list with every report removed: CSVs with no reports. Must never be offered. */
export const arbOrphanCsvCase: fc.Arbitrary<DownloadCase> = arbRealCaseWithCsv.map((c) => ({
  label: `hostile:orphan-csv:${c.label}`,
  stem: c.stem,
  files: c.files.filter((f) => f.kind === 'CSV'),
}));

/** A real list with exactly one report removed from one CSV's group. */
export const arbPartialReportsCase: fc.Arbitrary<DownloadCase> = fc
  .tuple(arbRealCaseWithCsv, fc.constantFrom<OutputFileKind>('REPORT_JSON', 'REPORT_TEXT'))
  .map(([c, drop]) => {
    const csv = c.files.find((f) => f.kind === 'CSV');
    const files = c.files.filter(
      (f) => !(f.kind === drop && csv !== undefined && f.tableIndex === csv.tableIndex),
    );
    return { label: `hostile:missing-${drop}:${c.label}`, stem: c.stem, files };
  });

/** A real list with every file's text emptied. */
export const arbEmptyTextCase: fc.Arbitrary<DownloadCase> = arbRealDownloadCase.map((c) => ({
  label: `hostile:empty-text:${c.label}`,
  stem: c.stem,
  files: c.files.map((f) => ({ ...f, text: '' })),
}));

/** A directly generated `OutputFile`: any kind, any name, any text, any table index. */
export const arbArbitraryOutputFile: fc.Arbitrary<OutputFile> = fc.record({
  name: fc.oneof(
    fc.constantFrom(...HOSTILE_FILE_NAMES),
    fc.string({ unit: 'grapheme', minLength: 0, maxLength: 24 }),
  ),
  kind: fc.constantFrom<OutputFileKind>('CSV', 'REPORT_JSON', 'REPORT_TEXT'),
  tableIndex: fc.option(fc.nat({ max: 5 }), { nil: null }),
  text: fc.oneof(fc.constant(''), fc.string({ unit: 'binary', maxLength: 64 })),
});

/** A short list of directly generated files. */
export const arbSyntheticDownloadCase: fc.Arbitrary<DownloadCase> = fc
  .tuple(arbStem, fc.array(arbArbitraryOutputFile, { maxLength: 8 }))
  .map(([stem, files]) => ({ label: 'hostile:synthetic', stem, files }));

/** Every hostile family. */
export const arbHostileDownloadCase: fc.Arbitrary<DownloadCase> = fc.oneof(
  arbDuplicateNameCase,
  arbOrphanCsvCase,
  arbPartialReportsCase,
  arbEmptyTextCase,
  arbSyntheticDownloadCase,
);

/** Real lists weighted above hostile lists. */
export const arbDownloadCase: fc.Arbitrary<DownloadCase> = fc.oneof(
  { weight: 3, arbitrary: arbRealDownloadCase },
  { weight: 1, arbitrary: arbHostileDownloadCase },
);

// ---- Download harness ------------------------------------------------------------------------

export interface ClickRecord {
  href: string;
  download: string;
}

export interface DownloadHarness {
  /** Blobs passed to `URL.createObjectURL`, in call order. */
  readonly createdBlobs: readonly Blob[];
  /** URLs returned by `URL.createObjectURL`, in call order (`blob:fake/N`). */
  readonly createdUrls: readonly string[];
  /** URLs passed to `URL.revokeObjectURL`, in call order. */
  readonly revokedUrls: readonly string[];
  /** Anchor clicks, in call order. */
  readonly clicks: readonly ClickRecord[];
  /** The Blob recorded for a URL this harness created, or undefined. */
  blobFor(url: string): Blob | undefined;
  /** Clears all records; keeps the fakes installed. */
  reset(): void;
  /** Reinstates the original `URL` functions and anchor click. */
  restore(): void;
}

type UrlStatics = {
  createObjectURL?: (obj: Blob) => string;
  revokeObjectURL?: (url: string) => void;
};

/** Installs the fakes. Call `restore()` in `afterEach`. */
export function installDownloadHarness(): DownloadHarness {
  const urlStatics: UrlStatics = URL;
  const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

  const createdBlobs: Blob[] = [];
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const clicks: ClickRecord[] = [];
  const byUrl = new Map<string, Blob>();
  let counter = 0;

  urlStatics.createObjectURL = (obj: Blob): string => {
    counter += 1;
    const url = `blob:fake/${counter}`;
    createdBlobs.push(obj);
    createdUrls.push(url);
    byUrl.set(url, obj);
    return url;
  };
  urlStatics.revokeObjectURL = (url: string): void => {
    revokedUrls.push(url);
  };

  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ): void {
    clicks.push({ href: this.href, download: this.download });
  });

  return {
    createdBlobs,
    createdUrls,
    revokedUrls,
    clicks,
    blobFor: (url) => byUrl.get(url),
    reset() {
      createdBlobs.length = 0;
      createdUrls.length = 0;
      revokedUrls.length = 0;
      clicks.length = 0;
      byUrl.clear();
      counter = 0;
    },
    restore() {
      clickSpy.mockRestore();
      if (originalCreate === undefined) delete urlStatics.createObjectURL;
      else Object.defineProperty(URL, 'createObjectURL', originalCreate);
      if (originalRevoke === undefined) delete urlStatics.revokeObjectURL;
      else Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
    },
  };
}

function readWithFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result: unknown = reader.result;
      if (result instanceof ArrayBuffer) resolve(result);
      else reject(new Error('FileReader did not return an ArrayBuffer.'));
    };
    reader.onerror = () => reject(new Error('FileReader failed.'));
    reader.readAsArrayBuffer(blob);
  });
}

/** The bytes of a recorded Blob. Falls back to FileReader when `arrayBuffer` is missing. */
export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await readWithFileReader(blob);
  return new Uint8Array(buffer);
}

/** The UTF-8 text of a recorded Blob. Decodes the bytes, so a BOM is kept. */
export async function blobText(blob: Blob): Promise<string> {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blobBytes(blob));
}
