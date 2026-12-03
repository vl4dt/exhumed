import { describe, expect, it } from 'vitest';
import * as root from '../../src/index.js';

describe('package root export surface', () => {
  it('exports exhumeDbf, buildReport and renderReportText as functions', () => {
    expect(typeof root.exhumeDbf).toBe('function');
    expect(typeof root.buildReport).toBe('function');
    expect(typeof root.renderReportText).toBe('function');
  });

  it('does not export parseDbf', () => {
    expect(Object.prototype.hasOwnProperty.call(root, 'parseDbf')).toBe(false);
    expect('parseDbf' in root).toBe(false);
  });
});
