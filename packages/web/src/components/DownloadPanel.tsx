// Download controls (requirements 7.1 to 7.5, 8.1 to 8.5, 9.1).
// One section per Output_Group: the file-level group first, then each table in ascending index.
// Within a group the reports come before the CSV. A CSV whose group lacks either report is not
// offered and not zipped. Every control is a native button, so the keyboard works unaided.
import { useState } from 'react';
import type { JSX } from 'react';
import type { OutputFile, OutputFileKind } from '@exhumed/core';
import { describeThrown, thrownReason } from '../model/describe-thrown.js';
import { printable } from '../model/printable.js';
import { strings } from '../strings.js';
import { buildZip } from '../zip/writer.js';
import { ErrorDetail } from './ErrorDetail.js';
import './DownloadPanel.css';

export interface DownloadPanelProps {
  files: readonly OutputFile[];
  /** Safe file name stem. The archive is named `{stem}.exhumed.zip`. */
  stem: string;
}

const MEDIA_TYPE: Readonly<Record<OutputFileKind, string>> = {
  CSV: 'text/csv;charset=utf-8',
  REPORT_JSON: 'application/json',
  REPORT_TEXT: 'text/plain;charset=utf-8',
};

const KIND_RANK: Readonly<Record<OutputFileKind, number>> = {
  REPORT_JSON: 0,
  REPORT_TEXT: 1,
  CSV: 2,
};

const ZIP_MEDIA_TYPE = 'application/zip';

interface Group {
  tableIndex: number | null;
  offered: readonly OutputFile[];
  withheld: readonly OutputFile[];
}

/** Splits the list into Output_Groups, in order, and withholds each CSV without both reports. */
function buildGroups(files: readonly OutputFile[]): Group[] {
  const keys = Array.from(new Set(files.map((f) => f.tableIndex)));
  keys.sort((a, b) => (a ?? -1) - (b ?? -1));
  return keys.map((tableIndex) => {
    const inGroup = files
      .filter((f) => f.tableIndex === tableIndex)
      .map((file, order) => ({ file, order }))
      .sort((a, b) => KIND_RANK[a.file.kind] - KIND_RANK[b.file.kind] || a.order - b.order)
      .map((e) => e.file);
    const complete =
      inGroup.some((f) => f.kind === 'REPORT_JSON') &&
      inGroup.some((f) => f.kind === 'REPORT_TEXT');
    return {
      tableIndex,
      offered: inGroup.filter((f) => f.kind !== 'CSV' || complete),
      withheld: inGroup.filter((f) => f.kind === 'CSV' && !complete),
    };
  });
}

/** Starts a browser download of `bytes`. Revokes the object URL once the click is done. */
function startDownload(bytes: Uint8Array, mediaType: string, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mediaType }));
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  } finally {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Nothing further to release.
      }
    }, 0);
  }
}

export function DownloadPanel({ files, stem }: DownloadPanelProps): JSX.Element {
  const [message, setMessage] = useState<{ text: string; detail: string | null } | null>(null);
  const encoder = new TextEncoder();
  const groups = buildGroups(files);
  const offered = groups.flatMap((g) => g.offered);
  const archiveName = `${stem}.exhumed.zip`;

  function reportFailure(name: string, thrown: unknown): void {
    setMessage({
      text: `${strings.errors.downloadFailed(printable(name))} ${strings.errors.downloadReason(printable(thrownReason(thrown)))}`,
      detail: describeThrown(thrown),
    });
  }

  function downloadFile(file: OutputFile): void {
    setMessage(null);
    try {
      startDownload(encoder.encode(file.text), MEDIA_TYPE[file.kind], file.name);
    } catch (thrown) {
      reportFailure(file.name, thrown);
    }
  }

  function downloadZip(): void {
    setMessage(null);
    const built = buildZip(offered.map((f) => ({ name: f.name, bytes: encoder.encode(f.text) })));
    if (!built.ok) {
      setMessage({ text: strings.errors.zipFailed(built.reason), detail: null });
      return;
    }
    try {
      startDownload(built.bytes, ZIP_MEDIA_TYPE, archiveName);
    } catch (thrown) {
      reportFailure(archiveName, thrown);
    }
  }

  return (
    <div className="download-panel">
      <h2>{strings.download.heading}</h2>
      {groups.map((group, g) => {
        const label =
          group.tableIndex === null
            ? strings.download.fileLevelGroup
            : strings.download.group(strings.download.tableGroupLabel(group.tableIndex));
        return (
          <section key={g} className="download-panel__group" aria-label={label}>
            <h3 className="download-panel__group-heading">{label}</h3>
            <ul className="download-panel__list">
              {group.offered.map((file, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className="download-panel__button btn"
                    onClick={() => {
                      downloadFile(file);
                    }}
                  >
                    {strings.download.fileLabel(file.name, encoder.encode(file.text).length)}
                  </button>
                </li>
              ))}
            </ul>
            {group.withheld.map((file, i) => (
              <p key={i} className="download-panel__note">
                {strings.download.csvWithheld(file.name)}
              </p>
            ))}
          </section>
        );
      })}
      {offered.length === 0 ? null : (
        <button
          type="button"
          className="download-panel__button download-panel__button--zip btn"
          onClick={downloadZip}
        >
          {strings.download.zipLabel(archiveName, offered.length)}
        </button>
      )}
      {message === null ? null : (
        <div role="alert" className="download-panel__alert">
          <p>{message.text}</p>
          {message.detail === null ? null : <ErrorDetail detail={message.detail} />}
        </div>
      )}
    </div>
  );
}
