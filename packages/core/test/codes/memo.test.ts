import { describe, it } from 'vitest';
import { ascii, asciiPointer, memoFile, u32be, u32le } from '../memo/helpers.js';
import { covers, parse, single } from './covers.js';

// Memo codes: one triggering test per code. dBASE III tables use a .dbt sidecar with a
// 10-byte ASCII pointer. VFP tables use an .fpt sidecar with a 4-byte little-endian pointer.
const III = (pointer: string): Uint8Array => single('M', Array.from(asciiPointer(pointer)));
const VFP = (pointer: number): Uint8Array =>
  single('M', u32le(pointer), { version: 0x30, backlink: new Array<number>(263).fill(0) });
const fpt = (size: number, blockSize: number, blocks: Array<[number, number[]]> = []): Uint8Array =>
  memoFile(size, [[6, [(blockSize >> 8) & 0xff, blockSize & 0xff]], ...blocks]);

describe('triggers: memo', () => {
  it('MEMO_FILE_MISSING: memo column and no memo file', () => {
    covers('MEMO_FILE_MISSING', parse(III('1')));
  });
  it('MEMO_FILE_UNUSED: memo file for a table without memo columns', () => {
    covers('MEMO_FILE_UNUSED', parse(single('C', ascii('a')), new Uint8Array(512)));
  });
  it('MEMO_POINTER_INVALID: pointer text is not digits', () => {
    covers('MEMO_POINTER_INVALID', parse(III('abc'), new Uint8Array(1024)));
  });
  it('MEMO_HEADER_TRUNCATED: .dbt shorter than its 512-byte header', () => {
    covers('MEMO_HEADER_TRUNCATED', parse(III('1'), new Uint8Array(10)));
  });
  it('MEMO_TERMINATOR_MISSING: .dbt block with no 0x1A 0x1A pair', () => {
    covers('MEMO_TERMINATOR_MISSING', parse(III('1'), memoFile(1024, [[512, ascii('abc')]])));
  });
  it('MEMO_LENGTH_INVALID: dBASE IV block length below 8', () => {
    const memo = memoFile(1024, [[512, [0xff, 0xff, 0x08, 0x00, ...u32le(4)]]]);
    covers('MEMO_LENGTH_INVALID', parse(III('1'), memo));
  });
  it('MEMO_POINTER_OUT_OF_RANGE: block 99 in a 1024-byte .dbt', () => {
    covers('MEMO_POINTER_OUT_OF_RANGE', parse(III('99'), new Uint8Array(1024)));
  });
  it('MEMO_BLOCK_SIZE_INVALID: .fpt block size 0', () => {
    covers('MEMO_BLOCK_SIZE_INVALID', parse(VFP(1), fpt(64, 0)));
  });
  it('MEMO_BLOCK_NOT_TEXT: .fpt block of type 0', () => {
    const memo = fpt(256, 64, [[64, [...u32be(0), ...u32be(3), 1, 2, 3]]]);
    covers('MEMO_BLOCK_NOT_TEXT', parse(VFP(1), memo));
  });
  it('MEMO_BLOCK_TRUNCATED: .fpt block declares 1000 bytes', () => {
    const memo = fpt(128, 64, [[64, [...u32be(1), ...u32be(1000), ...ascii('abc')]]]);
    covers('MEMO_BLOCK_TRUNCATED', parse(VFP(1), memo));
  });
  it('MEMO_CODEPAGE_UNMAPPABLE_BYTE: byte 0x81 in memo text under CP1252', () => {
    const memo = memoFile(1024, [[512, [0x61, 0x81, 0x1a, 0x1a]]]);
    covers('MEMO_CODEPAGE_UNMAPPABLE_BYTE', parse(III('1'), memo));
  });
});
