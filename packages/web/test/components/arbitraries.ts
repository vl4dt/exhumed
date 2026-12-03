// Generators and DOM helpers for the IntakeTray component tests
// (Requirements 2.3, 2.4, 2.5, 2.6, 3.5). Test-only; runs under jsdom.
//
// Byte generators come from test/worker/arbitraries.ts and are not duplicated here.
// jsdom cannot construct a FileList, so selections are FileList-like objects.
import { fireEvent } from '@testing-library/react';
import fc from 'fast-check';
import { arbAccessLike, arbBytes, arbDbfInput, toArrayBuffer } from '../worker/arbitraries.js';

export type Format = 'DBF' | 'ACCESS';

// ---------------------------------------------------------------------------------------
// File descriptors and real File objects
// ---------------------------------------------------------------------------------------

export interface FileDescriptor {
  name: string;
  /** Content bytes. `size` of the built File equals `bytes.length`. */
  bytes: Uint8Array;
  size: number;
}

/** Builds a real File (jsdom's, or Node's) so that arrayBuffer() and slice() work. */
export function buildFile(descriptor: { name: string; bytes: Uint8Array }): File {
  return new File([toArrayBuffer(descriptor.bytes)], descriptor.name, {
    type: 'application/octet-stream',
  });
}

const NAME_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_- ()'.split('');

/** A file stem with no dot and no leading or trailing space. */
export const arbStem: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
    fc.array(fc.constantFrom(...NAME_CHARS), { minLength: 0, maxLength: 20 }),
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  )
  .map(([first, middle, last]) => first + middle.join('') + last);

const withCase = (ext: string): fc.Arbitrary<string> =>
  fc.constantFrom(ext, ext.toUpperCase(), ext[0]?.toUpperCase() + ext.slice(1));

/** Extensions that suggest a dBase table. */
export const arbDbfExtension: fc.Arbitrary<string> = withCase('dbf');
/** Extensions that suggest an Access database. */
export const arbAccessExtension: fc.Arbitrary<string> = fc.oneof(
  withCase('mdb'),
  withCase('accdb'),
);
/** Extensions that suggest no supported format; the picker imposes no restriction (2.2). */
export const arbNeutralExtension: fc.Arbitrary<string> = fc.constantFrom(
  'dat',
  'bin',
  'txt',
  'bak',
  'DAT',
  '',
);

const joinName = (stem: string, ext: string): string => (ext === '' ? stem : `${stem}.${ext}`);

/** Name from any extension family. */
export const arbFileName: fc.Arbitrary<string> = fc
  .tuple(arbStem, fc.oneof(arbDbfExtension, arbAccessExtension, arbNeutralExtension))
  .map(([stem, ext]) => joinName(stem, ext));

/** Content: real dBase bytes, header-valid Jet/ACE bytes, or arbitrary bytes (any may be short). */
export const arbContent: fc.Arbitrary<{ bytes: Uint8Array; hint: Format | 'ANY' }> = fc.oneof(
  arbDbfInput.map((input) => ({ bytes: input.bytes, hint: 'DBF' as const })),
  arbAccessLike.map((bytes) => ({ bytes, hint: 'ACCESS' as const })),
  arbBytes(128).map((bytes) => ({ bytes, hint: 'ANY' as const })),
);

/** Name, size, and content for any file. Classification is left to `classifyInput`. */
export const arbFileDescriptor: fc.Arbitrary<FileDescriptor> = fc
  .tuple(arbFileName, arbContent)
  .map(([name, { bytes }]) => ({ name, bytes, size: bytes.length }));

/** Descriptor whose bytes are a dBase table. */
export const arbDbfDescriptor: fc.Arbitrary<FileDescriptor> = fc
  .tuple(fc.oneof(arbDbfExtension, arbNeutralExtension), arbStem, arbDbfInput)
  .map(([ext, stem, input]) => ({
    name: joinName(stem, ext),
    bytes: input.bytes,
    size: input.bytes.length,
  }));

/** Descriptor whose bytes carry a Jet or ACE engine name at 0x04. */
export const arbAccessDescriptor: fc.Arbitrary<FileDescriptor> = fc
  .tuple(fc.oneof(arbAccessExtension, arbNeutralExtension), arbStem, arbAccessLike)
  .map(([ext, stem, bytes]) => ({ name: joinName(stem, ext), bytes, size: bytes.length }));

/** A real File built from a generated descriptor. */
export const arbFile: fc.Arbitrary<File> = arbFileDescriptor.map(buildFile);

// ---------------------------------------------------------------------------------------
// Extension and content disagree (Requirement 3.5)
// ---------------------------------------------------------------------------------------

export interface MismatchCase {
  descriptor: FileDescriptor;
  /** The extension as written in the name, without the dot. */
  extension: string;
  /** The format the bytes really are. */
  detected: Format;
}

/** An .mdb or .accdb name over dBase bytes. */
export const arbAccessNameDbfBytes: fc.Arbitrary<MismatchCase> = fc
  .tuple(arbAccessExtension, arbStem, arbDbfInput)
  .map(([extension, stem, input]) => ({
    descriptor: {
      name: joinName(stem, extension),
      bytes: input.bytes,
      size: input.bytes.length,
    },
    extension,
    detected: 'DBF' as const,
  }));

/** A .dbf name over Jet or ACE bytes. */
export const arbDbfNameAccessBytes: fc.Arbitrary<MismatchCase> = fc
  .tuple(arbDbfExtension, arbStem, arbAccessLike)
  .map(([extension, stem, bytes]) => ({
    descriptor: { name: joinName(stem, extension), bytes, size: bytes.length },
    extension,
    detected: 'ACCESS' as const,
  }));

export const arbMismatch: fc.Arbitrary<MismatchCase> = fc.oneof(
  arbAccessNameDbfBytes,
  arbDbfNameAccessBytes,
);

// ---------------------------------------------------------------------------------------
// Memo-file candidates
// ---------------------------------------------------------------------------------------

export interface MemoCandidate {
  descriptor: FileDescriptor;
  /** True when the name ends in .dbt or .fpt (any case). */
  acceptedExtension: boolean;
}

const arbMemoExtension: fc.Arbitrary<string> = fc.oneof(withCase('dbt'), withCase('fpt'));
const arbWrongMemoExtension: fc.Arbitrary<string> = fc.constantFrom(
  'dbf',
  'mdb',
  'accdb',
  'txt',
  'fp',
  'dbtx',
  '',
);

export const arbMemoCandidate: fc.Arbitrary<MemoCandidate> = fc
  .tuple(
    fc.oneof(
      arbMemoExtension.map((ext) => ({ ext, acceptedExtension: true })),
      arbWrongMemoExtension.map((ext) => ({ ext, acceptedExtension: false })),
    ),
    arbStem,
    arbBytes(1024),
  )
  .map(([{ ext, acceptedExtension }, stem, bytes]) => ({
    descriptor: { name: joinName(stem, ext), bytes, size: bytes.length },
    acceptedExtension,
  }));

/** Memo candidate with an accepted extension only. */
export const arbMemoFile: fc.Arbitrary<FileDescriptor> = fc
  .tuple(arbMemoExtension, arbStem, arbBytes(1024))
  .map(([ext, stem, bytes]) => ({ name: joinName(stem, ext), bytes, size: bytes.length }));

// ---------------------------------------------------------------------------------------
// Multi-file selection attempts (Requirement 2.3)
// ---------------------------------------------------------------------------------------

/** Two to five descriptors offered at once. Each may be any kind of file, memo files included. */
export const arbMultiFileSelection: fc.Arbitrary<FileDescriptor[]> = fc.array(
  fc.oneof(arbFileDescriptor, arbMemoFile),
  { minLength: 2, maxLength: 5 },
);

// ---------------------------------------------------------------------------------------
// FileList-like value and event helpers
// ---------------------------------------------------------------------------------------

/** Shape of a FileList that jsdom cannot construct. */
export interface FileListLike extends Iterable<File> {
  readonly length: number;
  item(index: number): File | null;
  readonly [index: number]: File;
}

/** Builds a FileList-like object: indexed, with `length`, `item()`, and an iterator. */
export function makeFileList(files: readonly File[]): FileListLike {
  const list: Record<number, File> & {
    length: number;
    item(index: number): File | null;
    [Symbol.iterator](): Iterator<File>;
  } = {
    length: files.length,
    item: (index: number) => files[index] ?? null,
    [Symbol.iterator]: () => files[Symbol.iterator](),
  };
  files.forEach((file, i) => {
    list[i] = file;
  });
  return list;
}

/** Fires a change event on a file input with the given files as `input.files`. */
export function fireFileChange(input: HTMLElement, files: readonly File[]): void {
  fireEvent.change(input, { target: { files: makeFileList(files) } });
}

/** Fires dragOver and drop on a target, with a DataTransfer-like value holding the files. */
export function fireFileDrop(target: HTMLElement, files: readonly File[]): void {
  const dataTransfer = {
    files: makeFileList(files),
    types: ['Files'],
    items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
    dropEffect: 'none',
  };
  fireEvent.dragEnter(target, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
}
