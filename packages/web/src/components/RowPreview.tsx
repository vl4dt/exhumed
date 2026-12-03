// The bounded table preview (requirements 11.1 to 11.7, 14.6).
// Every file-derived string is a React text child passed through `printable`, so nothing is
// parsed as markup. Null, the empty string, booleans and bytes each have their own form.
import type { JSX } from 'react';
import { encodeRawToken } from '@exhumed/core';
import type { DbfValue } from '@exhumed/core';
import { printable } from '../model/printable.js';
import type { TablePreview } from '../model/table-preview.js';
import { strings } from '../strings.js';
import './RowPreview.css';

/** Cell_Display_Limit: most code points of a string shown in one cell (requirement 11.5). */
export const CELL_DISPLAY_LIMIT = 200;

export interface RowPreviewProps {
  preview: TablePreview;
  tableName?: string;
}

/** The first `limit` code points of `s` and the number of code points left out. */
function cutCodePoints(s: string, limit: number): { head: string; remaining: number } {
  // Units are at least as many as code points, so a short string cannot exceed the limit.
  if (s.length <= limit) return { head: s, remaining: 0 };
  let end = 0;
  let count = 0;
  while (end < s.length && count < limit) {
    const point = s.codePointAt(end) ?? 0;
    end += point > 0xffff ? 2 : 1;
    count += 1;
  }
  let remaining = 0;
  for (let i = end; i < s.length;) {
    const point = s.codePointAt(i) ?? 0;
    i += point > 0xffff ? 2 : 1;
    remaining += 1;
  }
  return { head: s.slice(0, end), remaining };
}

function ValueCell({ value }: { value: DbfValue }): JSX.Element {
  if (value === null) return <td className="cell--null">{strings.preview.nullValue}</td>;
  if (typeof value === 'boolean') {
    return (
      <td className="cell--boolean">
        {value ? strings.preview.trueValue : strings.preview.falseValue}
      </td>
    );
  }
  if (typeof value === 'number') {
    return <td>{Object.is(value, -0) ? '0' : String(value)}</td>;
  }
  if (value instanceof Uint8Array) return <td>{encodeRawToken(value)}</td>;
  if (value === '') return <td className="cell--empty">{strings.preview.emptyString}</td>;
  const { head, remaining } = cutCodePoints(value, CELL_DISPLAY_LIMIT);
  return (
    <td>
      {printable(head)}
      {remaining > 0 ? (
        <span className="row-preview__more">{strings.preview.truncatedCell(remaining)}</span>
      ) : null}
    </td>
  );
}

export function RowPreview({ preview, tableName }: RowPreviewProps): JSX.Element {
  const counted = strings.preview.caption(preview.rows.length, preview.totalRowCount);
  const caption =
    tableName === undefined
      ? counted
      : `${strings.a11y.tableCaption(printable(tableName))}. ${counted}`;
  return (
    <div className="row-preview">
      <div
        className="row-preview__scroll"
        role="region"
        aria-label={strings.preview.heading}
        tabIndex={0}
      >
        <table className="row-preview__table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">{strings.preview.deletedColumn}</th>
              {preview.columns.map((column, i) => (
                <th key={i} scope="col">
                  {printable(column.name)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row, r) => (
              <tr key={r}>
                <td className="row-preview__deleted">
                  {row.deleted ? strings.preview.deletedRow : ''}
                </td>
                {row.values.map((value, c) => (
                  <ValueCell key={c} value={value} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {preview.rows.length === 0 ? (
        <p className="row-preview__note">{strings.preview.noRows}</p>
      ) : null}
    </div>
  );
}
