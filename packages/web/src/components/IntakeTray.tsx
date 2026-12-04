// Intake tray (requirements 2.1, 2.2, 2.4 to 2.7, 3.4, 3.5, 15.6).
// Uncontrolled: the tray owns the Input_File and Memo_File selection, classifies the
// Input_File from its first 19 bytes, and reports each completed change through onChange.
// The extension is used only for the mismatch note (3.4). Contract: design.md, section
// "IntakeTray contract".
import { classifyInput } from '@exhumed/core';
import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { describeThrown, thrownName } from '../model/describe-thrown.js';
import { printable } from '../model/printable.js';
import { strings } from '../strings.js';
import type { DetectedFormat } from '../strings.js';
import { ErrorDetail } from './ErrorDetail.js';
import './IntakeTray.css';

export interface IntakeSelection {
  file: File | null;
  memoFile: File | null;
  format: DetectedFormat | null;
}

export interface IntakeTrayProps {
  /** Called after classification completes, with the selection now shown. */
  onChange?: (selection: IntakeSelection) => void;
  disabled?: boolean;
}

/** Bytes read for classification (requirement 3.1). */
const CLASSIFY_BYTES = 19;
const EMPTY: IntakeSelection = { file: null, memoFile: null, format: null };

type Notice = 'multiple' | null;

/** The extension as written, without the dot. Empty when the name has no dot. */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1);
}

/** The extension names a format other than the detected one (requirement 3.5). */
function mismatches(extension: string, format: DetectedFormat): boolean {
  const lower = extension.toLowerCase();
  if (format === 'ACCESS') return lower === 'dbf';
  return lower === 'mdb' || lower === 'accdb';
}

export function IntakeTray({ onChange, disabled = false }: IntakeTrayProps) {
  const [selection, setSelection] = useState<IntakeSelection>(EMPTY);
  const [notice, setNotice] = useState<Notice>(null);
  const [readFailure, setReadFailure] = useState<{ text: string; detail: string } | null>(null);
  const [discardedMemo, setDiscardedMemo] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const current = useRef<IntakeSelection>(EMPTY);
  const sequence = useRef(0);

  function commit(next: IntakeSelection): void {
    current.current = next;
    setSelection(next);
    onChange?.(next);
  }

  async function selectFile(files: readonly File[]): Promise<void> {
    if (files.length === 0) return;
    const file = files[0];
    if (file === undefined) return;
    if (files.length > 1) {
      // Requirement 2.3: select none, keep the previous state.
      setNotice('multiple');
      return;
    }
    const ticket = ++sequence.current;
    let format: DetectedFormat;
    try {
      const head = new Uint8Array(await file.slice(0, CLASSIFY_BYTES).arrayBuffer());
      format = classifyInput(head);
    } catch (thrown) {
      if (ticket !== sequence.current) return;
      setNotice(null);
      setReadFailure({
        text: strings.errors.readFailedWithReason(
          printable(file.name),
          printable(strings.errors.readReason(thrownName(thrown))),
        ),
        detail: describeThrown(thrown),
      });
      return;
    }
    setReadFailure(null);
    if (ticket !== sequence.current) return;
    const previous = current.current;
    const discard = previous.memoFile !== null && format === 'ACCESS';
    setNotice(null);
    setDiscardedMemo(discard && previous.memoFile !== null ? previous.memoFile.name : null);
    commit({ file, memoFile: discard ? null : previous.memoFile, format });
  }

  function selectMemo(files: readonly File[]): void {
    if (files.length > 1) return;
    const previous = current.current;
    if (previous.file === null || previous.format !== 'DBF') return;
    setDiscardedMemo(null);
    commit({ ...previous, memoFile: files[0] ?? null });
  }

  function onFileInput(event: ChangeEvent<HTMLInputElement>): void {
    const list = event.target.files;
    void selectFile(list === null ? [] : Array.from(list));
  }

  function onMemoInput(event: ChangeEvent<HTMLInputElement>): void {
    const list = event.target.files;
    selectMemo(list === null ? [] : Array.from(list));
  }

  function onDragOver(event: DragEvent<HTMLDivElement>): void {
    if (disabled) return;
    event.preventDefault();
    setDragOver(true);
  }

  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragOver(false);
    if (disabled) return;
    void selectFile(Array.from(event.dataTransfer.files));
  }

  const { file, memoFile, format } = selection;
  const extension = file === null ? '' : extensionOf(file.name);
  const showMismatch = file !== null && format !== null && mismatches(extension, format);
  const className = dragOver ? 'intake-tray intake-tray--dragover' : 'intake-tray';

  return (
    <div
      className={className}
      role="group"
      aria-label={strings.a11y.dropTarget}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <h2 className="intake-tray__heading">{strings.intake.heading}</h2>
      <p className="intake-tray__hint">{strings.intake.dropHint}</p>
      <label className="intake-tray__pick">
        <input
          className="intake-tray__input"
          type="file"
          aria-label={strings.a11y.intakeFile}
          disabled={disabled}
          onChange={onFileInput}
        />
        <span className="btn intake-tray__button">{strings.intake.pickButton}</span>
      </label>
      {file !== null && format !== null && (
        <p className="intake-tray__facts">
          {strings.intake.selectedFile(file.name, file.size, format)}
        </p>
      )}
      {format === 'DBF' && (
        <div className="intake-tray__memo">
          <h3 className="intake-tray__memo-heading">{strings.intake.memoHeading}</h3>
          <p className="intake-tray__hint">{strings.intake.memoHint}</p>
          <label className="intake-tray__pick">
            <input
              className="intake-tray__input"
              type="file"
              accept=".dbt,.fpt"
              aria-label={strings.a11y.intakeMemo}
              disabled={disabled}
              onChange={onMemoInput}
            />
            <span className="btn intake-tray__button">{strings.intake.memoPickButton}</span>
          </label>
          {memoFile !== null && (
            <p className="intake-tray__facts">
              {strings.intake.selectedMemo(memoFile.name, memoFile.size)}
            </p>
          )}
        </div>
      )}
      {format === 'ACCESS' && <p className="intake-tray__note">{strings.intake.accessNoMemo}</p>}
      <div className="intake-tray__notes" role="status" aria-live="polite">
        {showMismatch && format !== null && (
          <p className="intake-tray__note">{strings.format.mismatch(extension, format)}</p>
        )}
        {discardedMemo !== null && (
          <p className="intake-tray__note">{strings.intake.memoDiscarded(discardedMemo)}</p>
        )}
        {notice === 'multiple' && (
          <p className="intake-tray__note">{strings.intake.multipleFiles}</p>
        )}
      </div>
      {readFailure !== null && (
        <div role="alert" className="intake-tray__note">
          <p>{readFailure.text}</p>
          <ErrorDetail detail={readFailure.detail} />
        </div>
      )}
    </div>
  );
}
