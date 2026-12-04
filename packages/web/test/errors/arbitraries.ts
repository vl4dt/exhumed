// Generators for the error-handling tests (web-app, task 40.1).
//
// Covers file names, sizes, browser read failures, thrown values with hostile message and stack
// text, worker error events and download-creation failures (requirements 17.2, 17.3, 17.4, 17.6
// and 17.7). Built from fast-check combinators only, so shrinking works.

import fc from 'fast-check';
import { SIZE_ADVISORY_THRESHOLD, SIZE_LIMIT } from '../../src/strings.js';
import { arbHostileText, arbVeryLongText } from '../report-view/arbitraries.js';

// ---- File names and sizes --------------------------------------------------------------------

const UNICODE_NAMES: readonly string[] = [
  'ÄÖÜ-Rechnung.dbf',
  'клиенты.DBF',
  '顧客.mdb',
  'عملاء.accdb',
  'résumé 1993.dbf',
  'emoji-\u{1f4c1}.dbf',
  'e\u0301.dbf',
  'with space.dbf',
];

const MARKUP_NAMES: readonly string[] = [
  '<script>alert(1)</script>.dbf',
  '<img src=x onerror=alert(1)>.mdb',
  '"><b>bold</b>.dbf',
  '&amp;&lt;.dbf',
  '`${1+1}`.dbf',
  'a\u202eb.dbf',
];

/** Ordinary plain file names. */
const arbPlainName: fc.Arbitrary<string> = fc
  .tuple(
    fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/),
    fc.constantFrom('.dbf', '.DBF', '.mdb', '.accdb', '.dbt', '.fpt', ''),
  )
  .map(([stem, ext]) => `${stem}${ext}`);

/** File names with unicode, very long names and markup-looking text. Never empty. */
export const arbFileName: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbPlainName },
  { weight: 2, arbitrary: fc.constantFrom(...UNICODE_NAMES) },
  { weight: 2, arbitrary: fc.constantFrom(...MARKUP_NAMES) },
  { weight: 3, arbitrary: arbHostileText.map((s) => `${s}.dbf`) },
  { weight: 1, arbitrary: arbVeryLongText.map((s) => `${s}.dbf`) },
);

/** Sizes from 0 up to beyond SIZE_LIMIT, with the band edges over-represented. */
export const arbFileSize: fc.Arbitrary<number> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      0,
      1,
      SIZE_ADVISORY_THRESHOLD - 1,
      SIZE_ADVISORY_THRESHOLD,
      SIZE_ADVISORY_THRESHOLD + 1,
      SIZE_LIMIT - 1,
      SIZE_LIMIT,
      SIZE_LIMIT + 1,
    ),
  },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 100_000 }) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: SIZE_LIMIT }) },
  { weight: 2, arbitrary: fc.integer({ min: SIZE_LIMIT + 1, max: 2 ** 40 }) },
);

// ---- Failure reasons -------------------------------------------------------------------------

/** Failure-reason strings as a browser or runtime might word them, plus hostile text. */
export const arbFailureReason: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      'The requested file could not be read, typically due to permission problems.',
      'A requested file or directory could not be found at the time an operation was processed.',
      'The operation failed for an operation-specific reason',
      'Array buffer allocation failed',
      'The operation was aborted.',
      'Failed to execute createObjectURL',
    ),
  },
  { weight: 4, arbitrary: arbHostileText },
  { weight: 1, arbitrary: arbVeryLongText },
);

// ---- Error-like values -----------------------------------------------------------------------

/** The DOMException names a File read can fail with. */
export const READ_ERROR_NAMES = [
  'NotReadableError',
  'NotFoundError',
  'SecurityError',
  'AbortError',
] as const;
export type ReadErrorName = (typeof READ_ERROR_NAMES)[number];

/** DOMException read errors, each with a hostile message. */
export const arbReadError: fc.Arbitrary<DOMException> = fc
  .tuple(fc.constantFrom(...READ_ERROR_NAMES), arbFailureReason)
  .map(([name, message]) => new DOMException(message, name));

const STACK_PATHS: readonly string[] = [
  '/Users/ricardo/Projects/exhumed/packages/web/src/App.tsx',
  'C:\\Users\\bookkeeper\\exhumed\\assets\\index-3fa9c1.js',
  'https://localhost:5173/src/App.tsx?t=1700000000',
  'file:///home/client/secret/ledger.dbf',
  '<anonymous>',
];

/** Stack text with file paths, `at App (...)` frames and markup. */
export const arbStackText: fc.Arbitrary<string> = fc
  .tuple(
    arbHostileText,
    fc.array(
      fc.tuple(
        fc.constantFrom('App', 'readFile', 'Object.onerror', 'async run', '<script>x</script>'),
        fc.constantFrom(...STACK_PATHS),
        fc.integer({ min: 1, max: 9999 }),
        fc.integer({ min: 1, max: 200 }),
      ),
      { minLength: 1, maxLength: 6 },
    ),
  )
  .map(([head, frames]) => {
    const lines = frames.map(([fn, path, line, col]) => `    at ${fn} (${path}:${line}:${col})`);
    return [
      `Error: ${head}`,
      '    at App (/Users/ricardo/Projects/exhumed/packages/web/src/App.tsx:42:7)',
      ...lines,
      '    at <img src=x onerror=alert(1)>',
    ].join('\n');
  });

/** Distinct, searchable markers that a stack carries, for the no-raw-stack property. */
export function stackLeakMarkers(stack: string): string[] {
  const out: string[] = [];
  for (const line of stack.split('\n')) {
    const m = /^\s*at\s+(.*)$/.exec(line);
    if (m !== null && m[1] !== undefined && m[1] !== '') out.push(m[1]);
  }
  return out;
}

/** An Error whose `message` and `stack` are hostile. */
export const arbHostileError: fc.Arbitrary<Error> = fc
  .tuple(
    fc.constantFrom<ErrorConstructor | TypeErrorConstructor | RangeErrorConstructor>(
      Error,
      TypeError,
      RangeError,
    ),
    arbFailureReason,
    arbStackText,
  )
  .map(([Ctor, message, stack]) => {
    const err = new Ctor(message);
    Object.defineProperty(err, 'stack', { value: stack, configurable: true, writable: true });
    return err;
  });

/** An object whose `toString` throws. */
export function makeThrowingToString(): object {
  return {
    toString(): string {
      throw new Error('toString is not available');
    },
  };
}

/** Non-Error thrown values: strings, numbers, null, and objects with a throwing toString. */
export const arbNonErrorThrown: fc.Arbitrary<unknown> = fc.oneof(
  arbFailureReason,
  fc.oneof(fc.integer(), fc.double(), fc.constantFrom(NaN, Infinity, -0)),
  fc.constant(null),
  fc.constant(undefined),
  fc.constant(makeThrowingToString()),
  fc.record({ message: arbFailureReason }),
);

/** Anything a catch clause may receive. */
export const arbThrown: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: arbReadError },
  { weight: 3, arbitrary: arbHostileError },
  { weight: 2, arbitrary: arbNonErrorThrown },
);

// ---- Worker error events ---------------------------------------------------------------------

export interface WorkerErrorEventLike {
  message: string;
  filename: string;
  lineno: number;
  colno: number;
}

/** ErrorEvent-like objects as a Worker `onerror` handler receives them. */
export const arbWorkerErrorEvent: fc.Arbitrary<WorkerErrorEventLike> = fc.record({
  message: arbFailureReason,
  filename: fc.oneof(fc.constantFrom(...STACK_PATHS), arbHostileText),
  lineno: fc.integer({ min: 0, max: 100_000 }),
  colno: fc.integer({ min: 0, max: 5000 }),
});

// ---- Download failures -----------------------------------------------------------------------

export type DownloadFailureStage = 'createObjectURL' | 'click';

export interface DownloadFailure {
  stage: DownloadFailureStage;
  thrown: unknown;
}

/** URL.createObjectURL throwing, or the anchor click throwing, with any thrown value. */
export const arbDownloadFailure: fc.Arbitrary<DownloadFailure> = fc.record({
  stage: fc.constantFrom<DownloadFailureStage>('createObjectURL', 'click'),
  thrown: arbThrown,
});

/**
 * Makes the given stage throw `failure.thrown`. Returns a function that restores the originals.
 * Needs `URL` and, for the click stage, `HTMLAnchorElement` (the jsdom projects).
 */
export function installDownloadFailure(failure: DownloadFailure): () => void {
  const originalCreate = URL.createObjectURL;
  const anchorProto: { click: () => void } | undefined =
    typeof HTMLAnchorElement === 'undefined' ? undefined : HTMLAnchorElement.prototype;
  const originalClick = anchorProto?.click;
  if (failure.stage === 'createObjectURL') {
    URL.createObjectURL = (): string => {
      throw failure.thrown;
    };
  } else if (anchorProto !== undefined) {
    anchorProto.click = (): void => {
      throw failure.thrown;
    };
  }
  return (): void => {
    URL.createObjectURL = originalCreate;
    if (anchorProto !== undefined && originalClick !== undefined) anchorProto.click = originalClick;
  };
}

// ---- File helpers ----------------------------------------------------------------------------

/** A File of real, small content. */
export function makeFile(name: string, bytes: Uint8Array = new Uint8Array(4)): File {
  return new File([bytes as BlobPart], name);
}

/** A File whose `arrayBuffer()` rejects with `error`. */
export function fileWithRejectingArrayBuffer(name: string, error: unknown): File {
  const file = makeFile(name);
  Object.defineProperty(file, 'arrayBuffer', {
    value: (): Promise<ArrayBuffer> => Promise.reject(error),
    configurable: true,
  });
  return file;
}

/** A File whose `slice()` rejects (a thenable result that rejects) with `error`. */
export function fileWithRejectingSlice(name: string, error: unknown): File {
  const file = makeFile(name);
  Object.defineProperty(file, 'slice', {
    value: (): Promise<Blob> => Promise.reject(error),
    configurable: true,
  });
  return file;
}

/** A File that reports `size` without holding that many bytes. */
export function fileWithSize(name: string, size: number): File {
  const file = makeFile(name);
  Object.defineProperty(file, 'size', { value: size, configurable: true });
  return file;
}
