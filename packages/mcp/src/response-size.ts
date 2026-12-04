import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DEFAULT_PREVIEW_BYTE_LIMIT } from './preview.js';

const utf8 = new TextEncoder();

/** UTF-8 length of `JSON.stringify(result)`, the size of the result as sent. */
export function responseBytes(result: CallToolResult): number {
  return utf8.encode(JSON.stringify(result)).length;
}

/** True when the serialized result is within the response limit. */
export function fitsResponseLimit(result: CallToolResult): boolean {
  return responseBytes(result) <= DEFAULT_PREVIEW_BYTE_LIMIT;
}

/** Row counts to try, largest first: `first`, then halved down to 0. */
export function previewRowCandidates(first: number): number[] {
  const candidates: number[] = [];
  let n = Math.max(0, Math.floor(first));
  while (n > 0) {
    candidates.push(n);
    n = Math.floor(n / 2);
  }
  candidates.push(0);
  return candidates;
}
