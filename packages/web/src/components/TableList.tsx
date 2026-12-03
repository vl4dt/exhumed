// The Access table picker (requirements 12.1 to 12.6, 14.6).
// Controlled: the parent owns the selection. Each entry is a native button, so Tab, Enter and
// Space work without extra handlers. Every file-derived string passes through `printable`.
import type { JSX } from 'react';
import type { AccessFileReport, TableNamingEntry } from '@exhumed/core';
import { printable } from '../model/printable.js';
import { formatCount, strings } from '../strings.js';
import './TableList.css';

/** One table of an Access file report. */
export type TableListTable = AccessFileReport['tables'][number];

export interface TableListProps {
  tables: readonly TableListTable[];
  naming: readonly TableNamingEntry[];
  selectedIndex: number | null;
  onSelect: (index: number) => void;
  /** Safe file name stem. When given, each entry shows the CSV file name its slug names. */
  stem?: string;
}

export function TableList({
  tables,
  naming,
  selectedIndex,
  onSelect,
  stem,
}: TableListProps): JSX.Element {
  if (tables.length === 0) {
    return <p className="table-list__empty">{strings.tableList.noTables}</p>;
  }
  const t = strings.tableList;
  return (
    <ol className="table-list" aria-label={strings.preview.tablePicker}>
      {tables.map((table, i) => {
        const slug = printable(naming[i]?.slug ?? '');
        const selected = i === selectedIndex;
        return (
          <li key={i} className="table-list__item">
            <button
              type="button"
              className={
                selected ? 'table-list__entry table-list__entry--selected' : 'table-list__entry'
              }
              aria-pressed={selected}
              onClick={() => {
                onSelect(i);
              }}
            >
              <span className="table-list__fact">
                <span className="table-list__label">{t.numberLabel}</span>{' '}
                <span className="table-list__value">{formatCount(table.index)}</span>
              </span>
              <span className="table-list__fact">
                <span className="table-list__label">{t.nameLabel}</span>{' '}
                <span className="table-list__value">{printable(table.name)}</span>
              </span>
              <span className="table-list__fact">
                <span className="table-list__label">{t.slugLabel}</span>{' '}
                <span className="table-list__value">{slug}</span>
                {stem === undefined ? null : (
                  <>
                    {' '}
                    <span className="table-list__label">{t.csvLabel}</span>{' '}
                    <span className="table-list__value">
                      {t.csvFileName(printable(stem), slug)}
                    </span>
                  </>
                )}
              </span>
              <span className="table-list__fact">
                <span className="table-list__label">{t.rowsLabel}</span>{' '}
                <span className="table-list__value">{formatCount(table.rowCount)}</span>
              </span>
              <span className="table-list__fact">
                <span className="table-list__label">{t.diagnosticsLabel}</span>{' '}
                <span className="table-list__value">{formatCount(table.diagnosticCount)}</span>
              </span>
              {selected ? <span className="table-list__marker">{t.selected}</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
