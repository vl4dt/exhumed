import { fireEvent } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyInput } from '@exhumed/core';
import {
  arbFile,
  arbFileDescriptor,
  arbMemoCandidate,
  arbMismatch,
  arbMultiFileSelection,
  buildFile,
  fireFileChange,
  fireFileDrop,
  makeFileList,
} from './arbitraries.js';

describe('component arbitraries', () => {
  it('builds real Files whose name, size, and bytes match the descriptor', async () => {
    await fc.assert(
      fc.asyncProperty(arbFileDescriptor, async (d) => {
        const file = buildFile(d);
        expect(file.name).toBe(d.name);
        expect(file.size).toBe(d.size);
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(d.bytes);
        const head = new Uint8Array(await file.slice(0, 19).arrayBuffer());
        expect(head).toEqual(d.bytes.slice(0, 19));
      }),
    );
  });

  it('produces Files directly', () => {
    fc.assert(fc.property(arbFile, (f) => f instanceof File));
  });

  it('mismatch cases carry bytes of the stated format and a disagreeing extension', () => {
    fc.assert(
      fc.property(arbMismatch, (m) => {
        expect(classifyInput(m.descriptor.bytes)).toBe(m.detected);
        expect(m.descriptor.name.endsWith(`.${m.extension}`)).toBe(true);
        const suggestsAccess = /^(mdb|accdb)$/i.test(m.extension);
        expect(suggestsAccess).toBe(m.detected === 'DBF');
      }),
    );
  });

  it('memo candidates flag their extension correctly', () => {
    fc.assert(
      fc.property(arbMemoCandidate, (c) => {
        expect(/\.(dbt|fpt)$/i.test(c.descriptor.name)).toBe(c.acceptedExtension);
      }),
    );
  });

  it('multi-file selections hold at least two files', () => {
    fc.assert(
      fc.property(arbMultiFileSelection, (list) => {
        const fl = makeFileList(list.map(buildFile));
        expect(fl.length).toBeGreaterThanOrEqual(2);
        expect(fl.item(0)).toBeInstanceOf(File);
        expect(fl.item(fl.length)).toBeNull();
        expect([...fl]).toHaveLength(fl.length);
      }),
    );
  });

  it('delivers files through change and drop events', () => {
    const files = [buildFile({ name: 'a.dbf', bytes: new Uint8Array([1]) })];
    const input = document.createElement('input');
    input.type = 'file';
    const seenChange: number[] = [];
    input.addEventListener('change', () => seenChange.push(input.files?.length ?? -1));
    fireFileChange(input, files);
    expect(seenChange).toEqual([1]);

    const zone = document.createElement('div');
    const seenDrop: Array<{ n: number; first: string | undefined }> = [];
    zone.addEventListener('drop', (e) => {
      const files = (e as DragEvent).dataTransfer?.files;
      seenDrop.push({ n: files?.length ?? -1, first: files?.item(0)?.name });
    });
    fireFileDrop(zone, files);
    expect(seenDrop).toEqual([{ n: 1, first: 'a.dbf' }]);
    expect(fireEvent).toBeTypeOf('function');
  });
});
