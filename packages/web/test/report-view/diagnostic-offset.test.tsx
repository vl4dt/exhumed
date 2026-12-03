// Validates: Requirements 10.5.
// Fixed cases for the decimal and hexadecimal offset and the optional record number.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Report } from '@exhumed/core';
import { DiagnosticList } from '../../src/components/DiagnosticList.js';
import { strings } from '../../src/strings.js';

afterEach(cleanup);

type Entry = Report['diagnostics'][number];

function entry(offset: number, record: number | null): Entry {
  return {
    code: 'DBF_HEADER_TRUNCATED',
    registered: true,
    buffer: 'dbf',
    severity: 'warning',
    message: 'm',
    offset,
    expected: 'e',
    found: 'f',
    record,
  };
}

function facts(offset: number, record: number | null): Map<string, string> {
  const { container } = render(<DiagnosticList diagnostics={[entry(offset, record)]} />);
  const map = new Map<string, string>();
  for (const dt of Array.from(container.querySelectorAll('dt'))) {
    map.set(dt.textContent ?? '', dt.nextElementSibling?.textContent ?? '');
  }
  return map;
}

describe('diagnostic offset display', () => {
  it.each([
    [0, '0', '0x00000000'],
    [255, '255', '0x000000FF'],
    [2 ** 32 - 1, '4294967295', '0xFFFFFFFF'],
    [-1, '-1', strings.report.notAvailable],
  ])('offset %i', (offset, decimal, hex) => {
    const f = facts(offset, null);
    expect(f.get(strings.report.offsetLabel)).toBe(decimal);
    expect(f.get(strings.report.offsetHexLabel)).toBe(hex);
  });

  it('shows the record number when present', () => {
    expect(facts(255, 3).get(strings.report.recordLabel)).toBe('3');
  });

  it('omits the record row when there is no record number', () => {
    expect(facts(255, null).has(strings.report.recordLabel)).toBe(false);
  });
});
