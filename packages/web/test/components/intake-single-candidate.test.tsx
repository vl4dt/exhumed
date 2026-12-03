// Single-candidate rejection message for the IntakeTray (Requirement 2.3).
//
// Contract (design.md, "IntakeTray contract"): more than one file offered for the Input_File
// slot, by change or drop, shows strings.intake.multipleFiles in the role="status" region.
// Nothing else changes and onChange is not called. The next valid single selection replaces
// the message (the tray clears the notice when a file is accepted).
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import { strings } from '../../src/strings.js';
import {
  arbAccessDescriptor,
  arbDbfDescriptor,
  arbMemoFile,
  buildFile,
  fireFileChange,
  fireFileDrop,
  type FileDescriptor,
} from './arbitraries.js';

afterEach(cleanup);

const SEED = 220007;
const sampleOne = (arb: fc.Arbitrary<FileDescriptor>, offset: number): FileDescriptor => {
  const [value] = fc.sample(arb, { seed: SEED + offset, numRuns: 1 });
  if (value === undefined) throw new Error('fixture generation produced no value');
  return value;
};

const table = { ...sampleOne(arbDbfDescriptor, 1), name: 'clients.dbf' };
const otherTable = { ...sampleOne(arbDbfDescriptor, 2), name: 'ledger.dbf' };
const memo = { ...sampleOne(arbMemoFile, 3), name: 'clients.dbt' };
const access = { ...sampleOne(arbAccessDescriptor, 4), name: 'books.mdb' };

const pickInput = () => screen.getByLabelText(strings.a11y.intakeFile);
const status = () => screen.getByRole('status');

async function selectSingle(descriptor: FileDescriptor, format: 'DBF' | 'ACCESS') {
  fireFileChange(pickInput(), [buildFile(descriptor)]);
  await waitFor(() => {
    expect(
      screen.queryByText(strings.intake.selectedFile(descriptor.name, descriptor.size, format)),
    ).not.toBeNull();
  });
}

describe('IntakeTray single-candidate rejection', () => {
  it('two files dropped: message shown in the status region and onChange not called', () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    fireFileDrop(screen.getByText(strings.intake.dropHint), [
      buildFile(table),
      buildFile(otherTable),
    ]);
    expect(within(status()).getByText(strings.intake.multipleFiles)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Selected: /)).toBeNull();
  });

  it('two files chosen in the picker: message shown and onChange not called', () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    fireFileChange(pickInput(), [buildFile(table), buildFile(otherTable)]);
    expect(within(status()).getByText(strings.intake.multipleFiles)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('table plus memo dropped together: rejected, no memo field appears', () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    fireFileDrop(screen.getByText(strings.intake.dropHint), [buildFile(table), buildFile(memo)]);
    expect(within(status()).getByText(strings.intake.multipleFiles)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(strings.a11y.intakeMemo)).toBeNull();
    expect(screen.queryByText(/^Selected: /)).toBeNull();
  });

  it('three files dropped: rejected', () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    fireFileDrop(screen.getByText(strings.intake.dropHint), [
      buildFile(table),
      buildFile(memo),
      buildFile(access),
    ]);
    expect(within(status()).getByText(strings.intake.multipleFiles)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rejected attempt over an existing selection keeps the previous file and memo field', async () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    await selectSingle(table, 'DBF');
    onChange.mockClear();

    fireFileDrop(screen.getByText(strings.intake.dropHint), [
      buildFile(access),
      buildFile(otherTable),
    ]);

    expect(within(status()).getByText(strings.intake.multipleFiles)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(
      screen.queryByText(strings.intake.selectedFile(table.name, table.size, 'DBF')),
    ).not.toBeNull();
    expect(screen.queryByLabelText(strings.a11y.intakeMemo)).not.toBeNull();
  });

  it('next valid single selection clears the message and reports the new selection', async () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    fireFileChange(pickInput(), [buildFile(table), buildFile(otherTable)]);
    expect(screen.queryByText(strings.intake.multipleFiles)).not.toBeNull();

    await selectSingle(otherTable, 'DBF');

    expect(screen.queryByText(strings.intake.multipleFiles)).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ format: 'DBF', memoFile: null });
    expect(onChange.mock.calls[0]?.[0].file.name).toBe(otherTable.name);
  });

  it('repeated rejected attempts show the message once and never call onChange', () => {
    const onChange = vi.fn();
    render(<IntakeTray onChange={onChange} />);
    for (let i = 0; i < 2; i += 1) {
      fireFileChange(pickInput(), [buildFile(table), buildFile(memo)]);
    }
    expect(screen.getAllByText(strings.intake.multipleFiles)).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});
