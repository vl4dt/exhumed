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
