// Paged diagnostic list (requirements 10.5, 10.6, 10.7, 10.8, 10.11, 14.6).
import { useState, type JSX } from 'react';
import { explanationFor } from '@exhumed/core';
import type { Report } from '@exhumed/core';
import { printable } from '../model/printable.js';
import { strings } from '../strings.js';
import './DiagnosticList.css';

type DiagnosticEntry = Report['diagnostics'][number];

export interface DiagnosticListProps {
  diagnostics: readonly DiagnosticEntry[];
}

/** Diagnostic_Page_Size from the requirements Glossary. */
export const DIAGNOSTIC_PAGE_SIZE = 100;

/**
 * Hexadecimal form of a diagnostic offset: `0x` plus uppercase digits, zero-padded to eight
 * (uppercase matches core's byte-value convention; core's text report prints no hex offset).
 * A negative or non-finite offset (written as -1 in the report, R10.5) has no hexadecimal form
 * and is shown with the text report's wording for an unavailable number.
 */
export function formatOffsetHex(offset: number): string {
  if (!Number.isInteger(offset) || offset < 0) return strings.report.notAvailable;
  return `0x${offset.toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Renders one page of diagnostics at a time. Every file-derived string is a React text child
 * passed through `printable`, so nothing is interpreted as markup. `<code>` is used only for
 * diagnostic codes.
 */
export function DiagnosticList({ diagnostics }: DiagnosticListProps): JSX.Element {
  const total = diagnostics.length;
  const pages = Math.max(1, Math.ceil(total / DIAGNOSTIC_PAGE_SIZE));
  const [requested, setRequested] = useState(1);
  const page = Math.min(Math.max(requested, 1), pages);

  if (total === 0) {
    return <p className="diagnostic-list__empty">{strings.report.noDiagnostics}</p>;
  }

  const start = (page - 1) * DIAGNOSTIC_PAGE_SIZE;
  const shown = diagnostics.slice(start, start + DIAGNOSTIC_PAGE_SIZE);

  return (
    <div className="diagnostic-list">
      <div className="diagnostic-list__pager">
        <button type="button" disabled={page <= 1} onClick={() => setRequested(page - 1)}>
          {strings.report.previousPage}
        </button>
        <p className="diagnostic-list__status">{strings.report.pageStatus(page, pages, total)}</p>
        <button type="button" disabled={page >= pages} onClick={() => setRequested(page + 1)}>
          {strings.report.nextPage}
        </button>
      </div>
      <ol className="diagnostic-list__items" start={start + 1}>
        {shown.map((d, i) => {
          const x = explanationFor(d.code);
          return (
            <li className="diagnostic-list__item" key={start + i}>
              <p className="diagnostic-list__head">
                <code className="diagnostic-list__code">{printable(d.code)}</code>{' '}
                <span className="diagnostic-list__severity">
                  {d.severity === 'error'
                    ? strings.report.severityError
                    : strings.report.severityWarning}
                </span>
              </p>
              <p className="diagnostic-list__message">{printable(d.message)}</p>
              <dl className="diagnostic-list__facts">
                <dt>{strings.report.offsetLabel}</dt>
                <dd>{String(d.offset)}</dd>
                <dt>{strings.report.offsetHexLabel}</dt>
                <dd>
                  <span className="diagnostic-list__hex">{formatOffsetHex(d.offset)}</span>
                </dd>
                {typeof d.record === 'number' ? (
                  <>
                    <dt>{strings.report.recordLabel}</dt>
                    <dd>{String(d.record)}</dd>
                  </>
                ) : null}
                <dt>{strings.report.expectedLabel}</dt>
                <dd>{printable(d.expected)}</dd>
                <dt>{strings.report.foundLabel}</dt>
                <dd>{printable(d.found)}</dd>
                <dt>{strings.report.meaningLabel}</dt>
                <dd>{x.meaning}</dd>
                <dt>{strings.report.effectLabel}</dt>
                <dd>{x.effect}</dd>
                <dt>{strings.report.actionLabel}</dt>
                <dd>{x.action}</dd>
              </dl>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
