/**
 * A memo block as located by a block reader (`dbt.ts`, `fpt.ts`).
 *
 * `data` may be a view into the memo buffer; `resolveMemoValue` copies it before output.
 * `dataOffset` is the absolute offset of `data[0]` in the memo buffer, used for the
 * offset of `MEMO_CODEPAGE_UNMAPPABLE_BYTE`.
 * `text` is true when `data` is to be decoded with the table codepage.
 */
export interface MemoBlock {
  data: Uint8Array;
  dataOffset: number;
  text: boolean;
}
