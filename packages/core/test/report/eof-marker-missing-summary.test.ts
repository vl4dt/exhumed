import { describe, expect, it } from 'vitest';
import { exhumeDbf } from '../../src/exhume.js';
import { explanationFor } from '../../src/report/explanations.js';
import { ascii, descriptor, table } from '../quirks/helpers.js';

describe('diagnosticSummary for a removed EOF marker', () => {
  it('eof-marker-removed: summary lists DBF_EOF_MARKER_MISSING once with its registered explanation', () => {
    // Validates: Requirement 2.6
    const bytes = table({
      version: 0x03,
      count: 1,
      recordLength: 4,
      descriptors: [descriptor('ID', 'C', 3, 0)],
      body: [0x20, ...ascii('abc')],
    });

    const { report } = exhumeDbf(bytes);

    const entry = report.diagnosticSummary.find((e) => e.code === 'DBF_EOF_MARKER_MISSING');
    const registered = explanationFor('DBF_EOF_MARKER_MISSING');
    expect(entry).toBeDefined();
    expect(entry?.severity).toBe('warning');
    expect(entry?.count).toBe(1);
    expect(entry?.meaning).toBe(registered.meaning);
    expect(entry?.effect).toBe(registered.effect);
    expect(entry?.action).toBe(registered.action);
  });
});
