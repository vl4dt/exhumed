// Test-only memo sidecar writers (design.md 9.1): `.dbt` (dBASE III and dBASE IV forms) and `.fpt`.
//
// Independent of the parser. Nothing here imports from `src/`.
//
// Layout written
// --------------
// .dbt  Block size 512. Block 0 is the header: u32 LE next free block at offset 0, rest zero.
//       Blocks are numbered from 1.
//       dbt3: data, then 0x1A 0x1A, zero-padded to the block boundary.
//       dbt4: FF FF 08 00, u32 LE (data length + 8), data, zero-padded to the block boundary.
// .fpt  Header: u32 BE next free block at 0, u16 BE block size at 6, zero-padded to the first
//       block boundary at or after 512 bytes. Blocks are numbered from the first block after the
//       header. Block: u32 BE type, u32 BE length, data, zero-padded to the block boundary.
//
// A `.dbt` III block cannot carry data that holds `0x1A 0x1A` or ends in `0x1A`, because the
// reader would end the text early. Those specs are rejected, not written.

import type { MemoBuilder, MemoSpec } from './model.js';

const DBT_BLOCK_SIZE = 512;
const MAX_U32 = 0xffffffff;
const MAX_FPT_BLOCK_SIZE = 0xffff;
const SUB = 0x1a;

function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

function containsPair(data: Uint8Array): boolean {
  for (let i = 0; i + 1 < data.length; i++) {
    if (data[i] === SUB && data[i + 1] === SUB) return true;
  }
  return false;
}

function buildDbt(memo: MemoSpec): ReturnType<MemoBuilder> {
  if (memo.blockSize !== DBT_BLOCK_SIZE) {
    return {
      ok: false,
      problem: `.dbt block size is ${DBT_BLOCK_SIZE}, spec has ${memo.blockSize}`,
    };
  }
  const four = memo.format === 'dbt4';
  const sizes: number[] = [];
  for (let i = 0; i < memo.blocks.length; i++) {
    const data = memo.blocks[i]?.data ?? new Uint8Array(0);
    if (four) {
      if (data.length + 8 > MAX_U32) return { ok: false, problem: `memo block ${i}: too long` };
      sizes.push(ceilDiv(data.length + 8, DBT_BLOCK_SIZE));
    } else {
      if (containsPair(data) || data[data.length - 1] === SUB) {
        return {
          ok: false,
          problem: `memo block ${i}: dBASE III data cannot hold 0x1A 0x1A or end in 0x1A`,
        };
      }
      sizes.push(ceilDiv(data.length + 2, DBT_BLOCK_SIZE));
    }
  }
  const blockNumbers: number[] = [];
  let next = 1;
  for (const s of sizes) {
    blockNumbers.push(next);
    next += s;
  }
  const bytes = new Uint8Array(next * DBT_BLOCK_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, next, true);
  memo.blocks.forEach((block, i) => {
    const at = (blockNumbers[i] ?? 0) * DBT_BLOCK_SIZE;
    if (four) {
      bytes.set([0xff, 0xff, 0x08, 0x00], at);
      view.setUint32(at + 4, block.data.length + 8, true);
      bytes.set(block.data, at + 8);
    } else {
      bytes.set(block.data, at);
      bytes[at + block.data.length] = SUB;
      bytes[at + block.data.length + 1] = SUB;
    }
  });
  return { ok: true, bytes, blockNumbers };
}

function buildFpt(memo: MemoSpec): ReturnType<MemoBuilder> {
  const bs = memo.blockSize;
  if (!Number.isInteger(bs) || bs < 1 || bs > MAX_FPT_BLOCK_SIZE) {
    return { ok: false, problem: `.fpt block size must be an integer in [1, 65535], got ${bs}` };
  }
  const first = ceilDiv(512, bs);
  const blockNumbers: number[] = [];
  let next = first;
  for (let i = 0; i < memo.blocks.length; i++) {
    const block = memo.blocks[i];
    if (block === undefined) continue;
    const type = block.fptType ?? 1;
    if (!Number.isInteger(type) || type < 0 || type > MAX_U32) {
      return { ok: false, problem: `memo block ${i}: invalid .fpt type ${type}` };
    }
    if (block.data.length > MAX_U32) return { ok: false, problem: `memo block ${i}: too long` };
    blockNumbers.push(next);
    next += ceilDiv(block.data.length + 8, bs);
  }
  const bytes = new Uint8Array(next * bs);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, next, false);
  view.setUint16(6, bs, false);
  memo.blocks.forEach((block, i) => {
    const at = (blockNumbers[i] ?? 0) * bs;
    view.setUint32(at, block.fptType ?? 1, false);
    view.setUint32(at + 4, block.data.length, false);
    bytes.set(block.data, at + 8);
  });
  return { ok: true, bytes, blockNumbers };
}

/** Builds the sidecar for a `MemoSpec`. An empty block list still yields a valid header. */
export const buildMemo: MemoBuilder = (memo) => {
  if (memo.format === 'fpt') return buildFpt(memo);
  return buildDbt(memo);
};
