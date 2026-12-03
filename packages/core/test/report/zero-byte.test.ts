import { describe, expect, it } from 'vitest';
import { exhumeDbf } from '../../src/exhume.js';

describe('zero-byte input', () => {
  it('zero-byte-input: empty buffer is unreadable with a truncated-header diagnostic', () => {
    // Validates: Requirement 16.5
    const result = exhumeDbf(new Uint8Array(0));

    expect(result.ok).toBe(false);
    expect(result.table).toBeNull();
    expect(result.report.outcome).toBe('UNREADABLE');
    expect(result.report.columns).toEqual([]);
    expect(result.report.rows.returned).toBe(0);
    expect(result.report.diagnostics.map((d) => d.code)).toContain('DBF_HEADER_TRUNCATED');
  });
});
