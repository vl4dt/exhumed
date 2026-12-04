// Smoke test for the download panel generators and harness (web-app, task 34.1).
// Validates: Requirements 7.1, 7.2, 7.3, 7.4, 8.1, 8.2, 8.3, 8.4, 9.1
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  arbDownloadCase,
  arbOrphanCsvCase,
  arbRealDownloadCase,
  arbUnreadableDownloadCase,
  blobBytes,
  blobText,
  buildRealFiles,
  installDownloadHarness,
  realOutputSetInputs,
  type DownloadHarness,
} from './arbitraries.js';

describe('download-panel arbitraries', () => {
  it('builds real lists: many Access tables give several CSVs, unreadable gives reports only', () => {
    const many = buildRealFiles('stem', 'access-many-tables');
    expect(many.filter((f) => f.kind === 'CSV').length).toBeGreaterThan(1);
    expect(buildRealFiles('stem', 'dbf-with-memo').map((f) => f.kind)).toEqual([
      'REPORT_JSON',
      'REPORT_TEXT',
      'CSV',
    ]);
    for (const key of ['dbf-unreadable', 'access-unreadable'] as const) {
      expect(realOutputSetInputs[key].exhumation.ok).toBe(false);
      const files = buildRealFiles('stem', key);
      expect(files.length).toBeGreaterThan(0);
      expect(files.some((f) => f.kind === 'CSV')).toBe(false);
    }
  });

  it('generates varied lists, and orphan CSV lists hold no report', () => {
    const labels = new Set(fc.sample(arbDownloadCase, 200).map((c) => c.label.split(':')[0]));
    expect(labels.has('hostile')).toBe(true);
    expect(labels.size).toBeGreaterThan(3);
    fc.assert(
      fc.property(arbOrphanCsvCase, (c) => {
        expect(c.files.length).toBeGreaterThan(0);
        expect(c.files.every((f) => f.kind === 'CSV')).toBe(true);
      }),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(arbUnreadableDownloadCase, (c) => {
        expect(c.files.some((f) => f.kind === 'CSV')).toBe(false);
      }),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(arbRealDownloadCase, (c) => {
        for (const f of c.files) expect(f.name.startsWith(c.stem)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});

describe('download harness', () => {
  let harness: DownloadHarness | undefined;
  afterEach(() => {
    harness?.restore();
    harness = undefined;
  });

  it('records blobs, unique fake URLs, revocations, and anchor clicks', async () => {
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate: unknown = URL.createObjectURL;
    const originalRevoke: unknown = URL.revokeObjectURL;
    harness = installDownloadHarness();
    const a = URL.createObjectURL(new Blob(['a,b\n'], { type: 'text/csv;charset=utf-8' }));
    const b = URL.createObjectURL(new Blob([new Uint8Array([0, 255, 7])]));
    expect(a).toBe('blob:fake/1');
    expect(b).toBe('blob:fake/2');

    const anchor = document.createElement('a');
    anchor.href = a;
    anchor.download = 'x.csv';
    anchor.click();
    URL.revokeObjectURL(a);

    expect(harness.clicks).toEqual([{ href: a, download: 'x.csv' }]);
    expect(harness.revokedUrls).toEqual([a]);
    const blobA = harness.blobFor(a);
    expect(blobA?.type).toBe('text/csv;charset=utf-8');
    expect(blobA === undefined ? '' : await blobText(blobA)).toBe('a,b\n');
    const blobB = harness.blobFor(b);
    expect(blobB === undefined ? [] : Array.from(await blobBytes(blobB))).toEqual([0, 255, 7]);

    harness.restore();
    harness = undefined;
    expect(HTMLAnchorElement.prototype.click).toBe(originalClick);
    expect(URL.createObjectURL).toBe(originalCreate);
    expect(URL.revokeObjectURL).toBe(originalRevoke);
  });
});
