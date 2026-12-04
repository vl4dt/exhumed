import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SIZE_LIMIT } from '../../src/strings.js';
import {
  arbDownloadFailure,
  arbFileName,
  arbFileSize,
  arbHostileError,
  arbNonErrorThrown,
  arbReadError,
  arbWorkerErrorEvent,
  fileWithRejectingArrayBuffer,
  fileWithRejectingSlice,
  fileWithSize,
  makeThrowingToString,
  READ_ERROR_NAMES,
  stackLeakMarkers,
} from './arbitraries.js';

describe('error arbitraries', () => {
  it('generates names, sizes and read errors of the documented shape', () => {
    fc.assert(
      fc.property(arbFileName, arbFileSize, arbReadError, (name, size, err) => {
        expect(name.length).toBeGreaterThan(0);
        expect(Number.isInteger(size) && size >= 0).toBe(true);
        expect(READ_ERROR_NAMES).toContain(err.name);
      }),
      { numRuns: 100 },
    );
    const sizes = fc.sample(arbFileSize, 500);
    expect(sizes.some((s) => s > SIZE_LIMIT)).toBe(true);
    expect(sizes.some((s) => s === 0)).toBe(true);
  });

  it('generates errors whose stack carries frames', () => {
    fc.assert(
      fc.property(arbHostileError, (err) => {
        expect(stackLeakMarkers(err.stack ?? '').length).toBeGreaterThan(0);
        expect(err.stack).toContain('at App (');
      }),
      { numRuns: 100 },
    );
  });

  it('generates non-Error values, worker events and download failures', () => {
    fc.assert(
      fc.property(arbNonErrorThrown, arbWorkerErrorEvent, arbDownloadFailure, (v, ev, dl) => {
        expect(v instanceof Error).toBe(false);
        expect(typeof ev.message).toBe('string');
        expect(['createObjectURL', 'click']).toContain(dl.stage);
      }),
      { numRuns: 100 },
    );
    expect(() => String(makeThrowingToString())).toThrow();
  });

  it('builds files that reject or report a chosen size', async () => {
    const reason = new DOMException('denied', 'SecurityError');
    await expect(fileWithRejectingArrayBuffer('a.dbf', reason).arrayBuffer()).rejects.toBe(reason);
    const sliced = fileWithRejectingSlice('a.dbf', reason).slice(0, 1) as unknown;
    await expect(sliced).rejects.toBe(reason);
    expect(fileWithSize('a.dbf', SIZE_LIMIT + 1).size).toBe(SIZE_LIMIT + 1);
  });
});
