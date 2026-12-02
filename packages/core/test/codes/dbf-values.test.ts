import { describe, it } from 'vitest';
import { ascii } from '../quirks/helpers.js';
import { covers, parse, single } from './covers.js';

// Value-level codes: one triggering test per code.
const VFP = { version: 0x30, backlink: new Array<number>(263).fill(0) };

describe('triggers: values', () => {
  it('DBF_NUMERIC_INVALID: N field holding letters', () => {
    covers('DBF_NUMERIC_INVALID', parse(single('N', ascii('abcde'))));
  });
  it('DBF_NUMERIC_PRECISION_LOSS: N field of 18 significant digits', () => {
    covers('DBF_NUMERIC_PRECISION_LOSS', parse(single('N', ascii('123456789012345678'))));
  });
  it('DBF_DATE_INVALID: D field holding letters', () => {
    covers('DBF_DATE_INVALID', parse(single('D', ascii('ABCDEFGH'))));
  });
  it('DBF_LOGICAL_INVALID: L field holding Z', () => {
    covers('DBF_LOGICAL_INVALID', parse(single('L', ascii('Z'))));
  });
  it('DBF_DATETIME_INVALID: Julian day 1 is before the supported range', () => {
    covers('DBF_DATETIME_INVALID', parse(single('T', [1, 0, 0, 0, 0, 0, 0, 0], VFP)));
  });
  it('DBF_DOUBLE_NONFINITE: O field holding positive infinity', () => {
    covers('DBF_DOUBLE_NONFINITE', parse(single('O', [0, 0, 0, 0, 0, 0, 0xf0, 0x7f], VFP)));
  });
});
