// Unit test for requirement 2.7: the Memo_File is discarded when a Dbf_Input is replaced
// by an Access_Input.
// Validates: Requirements 2.7.
import { cleanup, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntakeTray, type IntakeSelection } from '../../src/components/IntakeTray.js';
import { strings } from '../../src/strings.js';
import {
  arbAccessDescriptor,
  arbDbfDescriptor,
  arbMemoFile,
  buildFile,
  fireFileChange,
  type FileDescriptor,
} from './arbitraries.js';

afterEach(cleanup);

function sample(arb: fc.Arbitrary<FileDescriptor>, seed: number): FileDescriptor {
  const [value] = fc.sample(arb, { numRuns: 1, seed });
  if (value === undefined) throw new Error('arbitrary produced no value');
  return value;
}

function setup() {
  const onChange = vi.fn<(selection: IntakeSelection) => void>();
  const view = render(<IntakeTray onChange={onChange} />);
  const text = () => view.container.textContent ?? '';
  const lastChange = (): IntakeSelection => {
    const call = onChange.mock.calls.at(-1);
    if (call === undefined) throw new Error('onChange was not called');
    return call[0];
  };
  async function selectFile(descriptor: FileDescriptor): Promise<File> {
    const file = buildFile(descriptor);
    const before = onChange.mock.calls.length;
    fireFileChange(view.getByLabelText(strings.a11y.intakeFile), [file]);
    await waitFor(() => expect(onChange.mock.calls.length).toBe(before + 1));
    return file;
  }
  function selectMemo(descriptor: FileDescriptor): File {
    const file = buildFile(descriptor);
    fireFileChange(view.getByLabelText(strings.a11y.intakeMemo), [file]);
    return file;
  }
  return { view, text, lastChange, selectFile, selectMemo };
}

describe('discarding the memo file on format replacement (requirement 2.7)', () => {
  it('discards the memo when a DBF is replaced by an Access file', async () => {
    const dbf = sample(arbDbfDescriptor, 1);
    const access = sample(arbAccessDescriptor, 2);
    const memo = sample(arbMemoFile, 3);
    const tray = setup();

    await tray.selectFile(dbf);
    const memoFile = tray.selectMemo(memo);
    await waitFor(() => expect(tray.lastChange().memoFile).toBe(memoFile));
    expect(tray.text()).toContain(strings.intake.selectedMemo(memo.name, memo.size));

    const accessFile = await tray.selectFile(access);

    expect(tray.lastChange()).toEqual({ file: accessFile, memoFile: null, format: 'ACCESS' });
    expect(tray.view.queryByLabelText(strings.a11y.intakeMemo)).toBeNull();
    expect(tray.text()).toContain(strings.intake.memoDiscarded(memo.name));
    expect(tray.text()).toContain(strings.intake.accessNoMemo);
  });

  it('keeps the memo when a DBF is replaced by another DBF', async () => {
    // Requirement 2.7 names only the replacement of a Dbf_Input by an Access_Input and is
    // silent on DBF to DBF. design.md section 10 (IntakeTray contract) says: "Replacing the
    // file with one of a different format discards the memo (2.7)." The format does not
    // change here, so the design's choice is that the memo stays selected.
    const first = sample(arbDbfDescriptor, 4);
    const second = sample(arbDbfDescriptor, 5);
    const memo = sample(arbMemoFile, 6);
    const tray = setup();

    await tray.selectFile(first);
    const memoFile = tray.selectMemo(memo);
    await waitFor(() => expect(tray.lastChange().memoFile).toBe(memoFile));

    const secondFile = await tray.selectFile(second);

    expect(tray.lastChange()).toEqual({ file: secondFile, memoFile, format: 'DBF' });
    expect(tray.view.queryByLabelText(strings.a11y.intakeMemo)).not.toBeNull();
    expect(tray.text()).toContain(strings.intake.selectedMemo(memo.name, memo.size));
    expect(tray.text()).not.toContain(strings.intake.memoDiscarded(memo.name));
  });

  it('shows an empty memo field when an Access file is replaced by a DBF', async () => {
    const access = sample(arbAccessDescriptor, 7);
    const dbf = sample(arbDbfDescriptor, 8);
    const tray = setup();

    await tray.selectFile(access);
    expect(tray.view.queryByLabelText(strings.a11y.intakeMemo)).toBeNull();

    const dbfFile = await tray.selectFile(dbf);

    expect(tray.lastChange()).toEqual({ file: dbfFile, memoFile: null, format: 'DBF' });
    expect(tray.view.queryByLabelText(strings.a11y.intakeMemo)).not.toBeNull();
    expect(tray.text()).not.toContain(strings.intake.accessNoMemo);
    expect(tray.text()).not.toContain(strings.intake.memoDiscarded(''));
  });
});
