// The report as a document (requirements 10.3, 10.4, 10.9, 10.10, 14.6).
// Every file-derived string is a React text child passed through `printable`, so nothing is
// parsed as markup. Tables carry a caption, `th scope="col"` headers and `th scope="row"` row
// headers.
import { useId, type JSX, type ReactNode } from 'react';
import type { AccessFileReport, Report } from '@exhumed/core';
import { printable } from '../model/printable.js';
import { formatCount, formatSize, strings } from '../strings.js';
import { DiagnosticList } from './DiagnosticList.js';
import './ReportView.css';

export interface ReportViewProps {
  report: Report | AccessFileReport;
  /**
   * Plays the unearthing reveal (motion.css `.reveal`) when the element mounts. Set only on the
   * run's main report, which mounts once on the transition to done; the selected-table report
   * leaves it off so a table selection does not replay the reveal.
   */
  reveal?: boolean;
}

interface FactProps {
  label: string;
  children: ReactNode;
}

function Fact({ label, children }: FactProps): JSX.Element {
  return (
    <div className="report-view__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

interface SectionProps {
  heading: string;
  children: ReactNode;
}

function Section({ heading, children }: SectionProps): JSX.Element {
  const id = useId();
  // role="group": the file report and the selected-table report repeat these headings, and
  // repeated region names fail axe landmark-unique. Requirement 14.5 asks for landmarks only
  // for the header, main content and footer.
  return (
    <section className="report-view__section" role="group" aria-labelledby={id}>
      <h4 id={id} className="report-view__heading">
        {heading}
      </h4>
      {children}
    </section>
  );
}

function count(n: number | null): string {
  return n === null ? strings.report.notRecorded : formatCount(n);
}

function hexByte(byte: number): string {
  return `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}

/** Distinct non-empty sentences in first-seen order; a repeated sentence appears once. */
function distinct(items: readonly (string | null)[]): string[] {
  const seen = new Set<string>();
  for (const item of items) if (item !== null && item.trim() !== '') seen.add(item);
  return [...seen];
}
function digest(sha256: string | null): string {
  return sha256 === null ? strings.report.notRecorded : printable(sha256);
}

function Counts({ errors, warnings }: { errors: number; warnings: number }): JSX.Element {
  return (
    <dl className="report-view__facts">
      <Fact label={strings.report.errorsLabel}>{formatCount(errors)}</Fact>
      <Fact label={strings.report.warningsLabel}>{formatCount(warnings)}</Fact>
    </dl>
  );
}

function TableReportView({ report }: { report: Report }): JSX.Element {
  const { source, rows, summary } = report;
  const memo = source.inputs.memo;
  const formatName = source.format === 'DBF' ? strings.format.dbf : strings.format.access;
  return (
    <>
      <Section heading={strings.report.sourceHeading}>
        <dl className="report-view__facts">
          <Fact label={strings.report.formatLabel}>{formatName}</Fact>
          <Fact label={strings.report.sizeLabel}>{formatSize(source.inputs.dbf.byteLength)}</Fact>
          <Fact label={strings.report.sha256Label}>
            <span className="report-view__mono">{digest(source.inputs.dbf.sha256)}</span>
          </Fact>
          {memo !== null ? (
            <>
              <Fact label={strings.report.memoSizeLabel}>{formatSize(memo.byteLength)}</Fact>
              <Fact label={strings.report.memoSha256Label}>
                <span className="report-view__mono">{digest(memo.sha256)}</span>
              </Fact>
            </>
          ) : null}
          <Fact label={strings.report.versionLabel}>
            {source.version === null ? (
              strings.report.notRecorded
            ) : (
              <>
                <span>{printable(source.version.family)}</span>
                <span className="report-view__note">
                  {' '}
                  {strings.report.versionByteLabel} {printable(source.version.byte)}
                </span>
                {source.version.note !== null ? (
                  <span className="report-view__note"> {printable(source.version.note)}</span>
                ) : null}
              </>
            )}
          </Fact>
          <Fact label={strings.report.codepageLabel}>
            {source.codepage === null ? (
              strings.report.notRecorded
            ) : (
              <>
                <span>{printable(source.codepage.name)}</span>
                <span className="report-view__note">
                  {' '}
                  {distinct([
                    strings.report.selection[source.codepage.selection],
                    source.codepage.languageDriverByte !== null
                      ? `${strings.report.languageDriverLabel} ${hexByte(source.codepage.languageDriverByte)}`
                      : null,
                    source.codepage.note !== null ? printable(source.codepage.note) : null,
                  ]).join(' ')}
                </span>
              </>
            )}
          </Fact>
        </dl>
      </Section>

      <Section heading={strings.report.rowsHeading}>
        <dl className="report-view__facts">
          <Fact label={strings.report.rowsDeclared}>{count(rows.declared)}</Fact>
          <Fact label={strings.report.rowsComputed}>{count(rows.computed)}</Fact>
          <Fact label={strings.report.rowsReturned}>{formatCount(rows.returned)}</Fact>
          <Fact label={strings.report.rowsDeleted}>{count(rows.deleted)}</Fact>
          <Fact label={strings.report.rowsLive}>{count(rows.live)}</Fact>
        </dl>
      </Section>

      <Section heading={strings.report.checksHeading}>
        <dl className="report-view__facts">
          <Fact label={strings.report.failedChecksLabel}>{formatCount(summary.checksFailed)}</Fact>
        </dl>
        <table className="report-view__table">
          <caption>{strings.report.checksCaption}</caption>
          <thead>
            <tr>
              <th scope="col">{strings.report.checkId}</th>
              <th scope="col">{strings.report.checkResult}</th>
              <th scope="col">{strings.report.checkDescription}</th>
              <th scope="col">{strings.report.checkDetail}</th>
            </tr>
          </thead>
          <tbody>
            {report.checks.map((c, i) => (
              <tr key={i}>
                <th scope="row">{printable(c.id)}</th>
                <td>{strings.report.outcome[c.outcome]}</td>
                <td>{printable(c.description)}</td>
                <td>{printable(c.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section heading={strings.report.columnsHeading}>
        <table className="report-view__table">
          <caption>{strings.report.columnsCaption}</caption>
          <thead>
            <tr>
              <th scope="col">{strings.report.columnPosition}</th>
              <th scope="col">{strings.report.columnName}</th>
              <th scope="col">{strings.report.columnSourceType}</th>
              <th scope="col">{strings.report.columnNormalizedType}</th>
              <th scope="col">{strings.report.columnLength}</th>
              <th scope="col">{strings.report.columnConversion}</th>
              <th scope="col">{strings.report.columnChecksum}</th>
            </tr>
          </thead>
          <tbody>
            {report.columns.map((c, i) => (
              <tr key={i}>
                <td>{formatCount(c.index + 1)}</td>
                <th scope="row">{printable(c.name)}</th>
                <td>{printable(c.sourceType)}</td>
                <td>{printable(c.normalizedType)}</td>
                <td>{formatCount(c.length)}</td>
                <td>
                  {c.lossy ? strings.report.lossy : strings.report.notLossy}
                  {c.lossReasons.length > 0 ? (
                    <ul className="report-view__reasons">
                      {c.lossReasons.map((reason, j) => (
                        <li key={j}>{printable(reason)}</li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td>
                  <span className="report-view__mono report-view__checksum">
                    {printable(c.checksum.algorithm)} {printable(c.checksum.value)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {report.columns.length === 0 ? null : (
          <p className="report-view__note">
            {distinct(report.columns.map((c) => printable(c.checksum.encodingNote))).join(' ')}
          </p>
        )}
      </Section>

      <Section heading={strings.report.diagnosticsHeading}>
        <Counts errors={summary.errorCount} warnings={summary.warningCount} />
        <DiagnosticList diagnostics={report.diagnostics} />
      </Section>
    </>
  );
}

function AccessReportView({ report }: { report: AccessFileReport }): JSX.Element {
  const { source, encoding, summary } = report;
  return (
    <>
      <Section heading={strings.report.sourceHeading}>
        <dl className="report-view__facts">
          <Fact label={strings.report.formatLabel}>{strings.format.access}</Fact>
          <Fact label={strings.report.sizeLabel}>{formatSize(source.input.byteLength)}</Fact>
          <Fact label={strings.report.sha256Label}>
            <span className="report-view__mono">{digest(source.input.sha256)}</span>
          </Fact>
          <Fact label={strings.report.engineLabel}>{printable(source.engine)}</Fact>
          <Fact label={strings.report.formatByteLabel}>
            {source.formatByte === null ? strings.report.notRecorded : printable(source.formatByte)}
          </Fact>
          <Fact label={strings.report.pageSizeLabel}>{count(source.pageSize)}</Fact>
          <Fact label={strings.report.encryptedLabel}>
            {source.encrypted === null
              ? strings.report.notRecorded
              : source.encrypted
                ? strings.report.yes
                : strings.report.no}
          </Fact>
          <Fact label={strings.report.encodingLabel}>
            {encoding === null ? (
              strings.report.notRecorded
            ) : (
              <>
                <span>{printable(encoding.textEncoding)}</span>
                {encoding.codepage !== null ? (
                  <span className="report-view__note">
                    {' '}
                    {strings.report.codepageNumberLabel} {formatCount(encoding.codepage)}
                  </span>
                ) : null}
              </>
            )}
          </Fact>
        </dl>
      </Section>

      <Section heading={strings.report.tablesHeading}>
        <table className="report-view__table">
          <caption>{strings.report.tablesCaption}</caption>
          <thead>
            <tr>
              <th scope="col">{strings.report.tableName}</th>
              <th scope="col">{strings.report.tableRows}</th>
              <th scope="col">{strings.report.tableDefPage}</th>
              <th scope="col">{strings.report.tableDiagnostics}</th>
            </tr>
          </thead>
          <tbody>
            {report.tables.map((t, i) => (
              <tr key={i}>
                <th scope="row">{printable(t.name)}</th>
                <td>{formatCount(t.rowCount)}</td>
                <td>{formatCount(t.tableDefPage)}</td>
                <td>{formatCount(t.diagnosticCount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section heading={strings.report.skippedHeading}>
        <table className="report-view__table">
          <caption>{strings.report.skippedCaption}</caption>
          <thead>
            <tr>
              <th scope="col">{strings.report.skippedName}</th>
              <th scope="col">{strings.report.skippedType}</th>
            </tr>
          </thead>
          <tbody>
            {report.skippedObjects.map((s, i) => (
              <tr key={i}>
                <th scope="row">{printable(s.name)}</th>
                <td>{strings.report.skippedKind[s.type]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section heading={strings.report.diagnosticsHeading}>
        <Counts errors={summary.errorCount} warnings={summary.warningCount} />
        <DiagnosticList diagnostics={report.diagnostics} />
      </Section>
    </>
  );
}

/**
 * The report as a document: statement first, in the words of the report's own statement field
 * (requirement 10.10), then the sections. Pure function of its props.
 */
export function ReportView({ report, reveal = false }: ReportViewProps): JSX.Element {
  return (
    <article className={reveal ? 'report-view reveal' : 'report-view'}>
      <h3 className="report-view__title">{strings.report.heading}</h3>
      <p className="report-view__statement">{printable(report.statement)}</p>
      {report.schemaVersion === 1 ? (
        <TableReportView report={report} />
      ) : (
        <AccessReportView report={report} />
      )}
    </article>
  );
}
