import { describe, expect, it } from 'vitest';
import * as root from '../../src/index.js';

describe('package root export surface', () => {
  it('exports exhumeDbf, buildReport and renderReportText as functions', () => {
    expect(typeof root.exhumeDbf).toBe('function');
    expect(typeof root.buildReport).toBe('function');
    expect(typeof root.renderReportText).toBe('function');
  });

  it('exports exhumeAccess as a function', () => {
    expect(typeof root.exhumeAccess).toBe('function');
  });

  it('exports classifyInput as a function', () => {
    expect(typeof root.classifyInput).toBe('function');
  });

  it('exports slugifyTableNames as a function', () => {
    expect(typeof root.slugifyTableNames).toBe('function');
  });

  it('exports renderAccessFileReportText as a function', () => {
    expect(typeof root.renderAccessFileReportText).toBe('function');
  });

  it('exports tableToCsv, encodeRawToken and decodeRawToken as functions', () => {
    expect(typeof root.tableToCsv).toBe('function');
    expect(typeof root.encodeRawToken).toBe('function');
    expect(typeof root.decodeRawToken).toBe('function');
  });

  it('exports outputStem as a function', () => {
    expect(typeof root.outputStem).toBe('function');
    expect(root.outputStem('CLIENTS.DBF')).toBe('CLIENTS');
  });

  it('exports buildOutputSet as a function returning an OutputSetResult', () => {
    expect(typeof root.buildOutputSet).toBe('function');
    const input: root.OutputSetInput = {
      format: 'DBF',
      exhumation: root.exhumeDbf(new Uint8Array(0)),
    };
    const result: root.OutputSetResult = root.buildOutputSet('EMPTY', input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const kinds: root.OutputFileKind[] = result.files.map((f: root.OutputFile) => f.kind);
      expect(kinds).toEqual(['REPORT_JSON', 'REPORT_TEXT']);
    }
  });

  it('exports explanationFor as a function returning an Explanation', () => {
    expect(typeof root.explanationFor).toBe('function');
    const x: root.Explanation = root.explanationFor('DBF_HEADER_TRUNCATED');
    expect(typeof x.meaning).toBe('string');
    expect(typeof x.effect).toBe('string');
    expect(typeof x.action).toBe('string');
  });

  it('exports escapeControlAndSurrogates as a function', () => {
    expect(typeof root.escapeControlAndSurrogates).toBe('function');
    expect(root.escapeControlAndSurrogates('a\u0001b')).toBe('a\\u{01}b');
  });
  it('does not export parseAccess', () => {
    expect(Object.prototype.hasOwnProperty.call(root, 'parseAccess')).toBe(false);
    expect('parseAccess' in root).toBe(false);
  });

  it('exports BANNED_TERMS as a frozen array of strings', () => {
    expect(Array.isArray(root.BANNED_TERMS)).toBe(true);
    expect(Object.isFrozen(root.BANNED_TERMS)).toBe(true);
    expect(root.BANNED_TERMS.length).toBeGreaterThan(0);
    expect(root.BANNED_TERMS.every((t) => typeof t === 'string')).toBe(true);
  });

  it('does not export parseDbf', () => {
    expect(Object.prototype.hasOwnProperty.call(root, 'parseDbf')).toBe(false);
    expect('parseDbf' in root).toBe(false);
  });
});
