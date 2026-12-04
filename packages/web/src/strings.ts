// Every user-visible string and string template of the web app (requirement 13.1).
// Each leaf is a string or a pure function of typed arguments that returns a string.
// Templates use only their arguments: file names, sizes, codes. Never an error message.
// Text copied from an input file and text produced by core are shown as-is elsewhere.
import type { AccessFileReport, Report } from '@exhumed/core';
import type { ZipLimitReason } from './zip/writer.js';

/** Notes a size above this many bytes (32 MiB) before the run (requirement 4.8). */
export const SIZE_ADVISORY_THRESHOLD = 33_554_432;
/** Refuses a file above this many bytes (512 MiB) (requirement 4.9). */
export const SIZE_LIMIT = 536_870_912;

export type Verdict = 'RECOVERED' | 'RECOVERED_WITH_WARNINGS' | 'UNREADABLE';
export type DetectedFormat = 'DBF' | 'ACCESS';
type CheckOutcome = Report['checks'][number]['outcome'];
type CodepageSelection = NonNullable<Report['source']['codepage']>['selection'];
type SkippedType = AccessFileReport['skippedObjects'][number]['type'];

const CHECK_OUTCOMES: Readonly<Record<CheckOutcome, string>> = {
  passed: 'passed',
  failed: 'failed',
  not_run: 'not run',
};
const SELECTIONS: Readonly<Record<CodepageSelection, string>> = {
  LANGUAGE_DRIVER: 'Chosen from the language driver byte.',
  DEFAULT_DRIVER_ABSENT: 'Default codepage used. The file carries no language driver byte.',
  DEFAULT_DRIVER_UNSUPPORTED:
    'Default codepage used. The language driver byte is not a supported value.',
  ACCESS_HEADER: 'Read from the Access file header.',
  ACCESS_UCS2: 'Text is stored as UCS-2. No codepage applies.',
};
const SKIPPED_TYPES: Readonly<Record<SkippedType, string>> = {
  QUERY: 'Query',
  LINKED_TABLE: 'Linked table',
  LINKED_ODBC_TABLE: 'Linked ODBC table',
  SYSTEM_TABLE: 'System table',
  OTHER: 'Other object',
};

const UNITS: readonly string[] = ['bytes', 'KiB', 'MiB', 'GiB', 'TiB'];

/** Integer with comma thousands separators. Independent of locale. */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.trunc(Math.abs(n)));
  let out = '';
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ',';
    out += digits.charAt(i);
  }
  return sign + out;
}

/** Size with a binary unit and the exact byte count, e.g. `32.0 MiB (33,554,432 bytes)`. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return `${String(bytes)} bytes`;
  const exact = `${formatCount(bytes)} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024) return exact;
  let unit = 1;
  let tenths = Math.round((bytes * 10) / 1024);
  // Step up while the rounded value would read 1024.0 or more.
  while (tenths >= 10240 && unit < UNITS.length - 1) {
    unit += 1;
    tenths = Math.round((bytes * 10) / 1024 ** unit);
  }
  const whole = Math.floor(tenths / 10);
  return `${formatCount(whole)}.${String(tenths % 10)} ${UNITS[unit] ?? 'bytes'} (${exact})`;
}

const FORMAT_NAMES: Readonly<Record<DetectedFormat, string>> = {
  DBF: 'dBase file',
  ACCESS: 'Access file',
};

const VERDICT_LABELS: Readonly<Record<Verdict, string>> = {
  RECOVERED: 'RECOVERED',
  RECOVERED_WITH_WARNINGS: 'RECOVERED WITH WARNINGS',
  UNREADABLE: 'UNREADABLE',
};

const ZIP_REASONS: Readonly<Record<ZipLimitReason, string>> = {
  TOO_MANY_ENTRIES:
    'The archive would hold more than 65,535 files, the limit of the ZIP format used.',
  INVALID_SIZE: 'An output file has a size that is not a whole number of bytes of zero or more.',
  UNSAFE_NAME:
    'An output file name is empty, is a relative path marker, contains a path separator or a NUL character, or is longer than 65,535 bytes.',
  DUPLICATE_NAME: 'Two output files have the same name, so they cannot share one archive.',
  ENTRY_TOO_LARGE:
    'One output file is larger than 4,294,967,295 bytes, the limit of the ZIP format used.',
  ARCHIVE_TOO_LARGE:
    'The archive would be larger than 4,294,967,295 bytes, the limit of the ZIP format used.',
};

export const strings = {
  app: {
    title: 'Exhumed',
    tagline: 'Recovers dBase, FoxPro, Clipper and Access tables and reports what was checked.',
  },
  intake: {
    heading: 'Select a file',
    dropHint: 'Drop one .dbf, .mdb or .accdb file here, or use the button.',
    pickButton: 'Choose file',
    memoHeading: 'Memo file (optional)',
    memoHint: 'Accepted extensions: .dbt and .fpt.',
    memoPickButton: 'Choose memo file',
    accessNoMemo: 'Access files have no memo file.',
    memoDiscarded: (memoName: string): string =>
      `The memo file ${memoName} was discarded because the selected file is an Access file.`,
    startButton: 'Start',
    startOverButton: 'Start over',
    cancelButton: 'Cancel',
    multipleFiles:
      'One file at a time is accepted. No file was selected. Add the memo file in its own field.',
    selectedFile: (name: string, size: number, format: DetectedFormat): string =>
      `Selected: ${name}. Size: ${formatSize(size)}. Detected from contents: ${FORMAT_NAMES[format]}.`,
    selectedMemo: (name: string, size: number): string =>
      `Memo file: ${name}. Size: ${formatSize(size)}.`,
    unknownFormat: (name: string): string =>
      `The contents of ${name} match neither a dBase file nor an Access file. It will be reported as unreadable.`,
    safeStemNote: (original: string, safe: string): string =>
      `The file name ${original} contains characters that are not allowed in output file names. Output files use ${safe} instead.`,
  },
  format: {
    dbf: FORMAT_NAMES.DBF,
    access: FORMAT_NAMES.ACCESS,
    mismatch: (extension: string, detected: DetectedFormat): string =>
      `The file name extension is ${extension}, which names a different format. The file contents are those of a ${FORMAT_NAMES[detected]}. The contents were used.`,
    accessMemoIgnored: (memoName: string): string =>
      `The memo file ${memoName} was ignored. Access files carry no memo file.`,
  },
  size: {
    advisory: (name: string, size: number): string =>
      `${name} is ${formatSize(size)}. The note threshold is ${formatSize(SIZE_ADVISORY_THRESHOLD)}. Large files use more memory, and processing may take several minutes. The run is still permitted.`,
    refusal: (name: string, size: number): string =>
      `${name} is ${formatSize(size)}. The limit in the browser is ${formatSize(SIZE_LIMIT)}. The run was not started. The command-line program has no such limit.`,
  },
  run: {
    idle: 'No file selected. No run is in progress.',
    selecting: 'File selected. The run has not started.',
    unnamedFile: 'the selected file',
    running: (name: string, size: number): string => `Processing ${name} (${formatSize(size)}).`,
    started: (name: string): string => `Run started for ${name}.`,
    completed: (name: string): string => `Run completed for ${name}.`,
    failed: (name: string): string => `Run failed for ${name}.`,
    cancelled: (name: string): string => `Run cancelled for ${name}. The selected files were kept.`,
    noWorkerSupport:
      'Processing requires Web Worker support. This browser does not provide module Web Workers. No run was started.',
  },
  verdict: {
    RECOVERED: VERDICT_LABELS.RECOVERED,
    RECOVERED_WITH_WARNINGS: VERDICT_LABELS.RECOVERED_WITH_WARNINGS,
    UNREADABLE: VERDICT_LABELS.UNREADABLE,
    explanation: (verdict: Verdict, warnings: number, errors: number): string => {
      if (verdict === 'UNREADABLE') {
        return `No usable table was produced. Errors found: ${formatCount(errors)}. The reports are available for download.`;
      }
      if (verdict === 'RECOVERED_WITH_WARNINGS') {
        return `A table was produced. Warnings found: ${formatCount(warnings)}. Review the diagnostics before the output is used.`;
      }
      return 'A table was produced. No warnings were raised. The report lists the checks performed and their results.';
    },
    noTable: 'No table was produced. Only the reports are offered for download.',
  },
  report: {
    heading: 'Verification report',
    sourceHeading: 'Source',
    rowsHeading: 'Rows',
    checksHeading: 'Checks',
    columnsHeading: 'Columns',
    diagnosticsHeading: 'Diagnostics',
    noDiagnostics: 'No diagnostics were raised.',
    pageStatus: (page: number, pages: number, total: number): string =>
      `Diagnostics page ${formatCount(page)} of ${formatCount(pages)}. Total: ${formatCount(total)}.`,
    previousPage: 'Previous page',
    nextPage: 'Next page',
    severityError: 'Error',
    severityWarning: 'Warning',
    offsetLabel: 'Offset',
    offsetHexLabel: 'Offset (hexadecimal)',
    recordLabel: 'Record',
    notAvailable: 'not available',
    meaningLabel: 'Meaning',
    effectLabel: 'Effect',
    actionLabel: 'Action',
    expectedLabel: 'Expected',
    foundLabel: 'Found',
    notRecorded: 'Not recorded',
    none: 'None',
    sizeLabel: 'Input size',
    memoSizeLabel: 'Memo file size',
    sha256Label: 'SHA-256',
    memoSha256Label: 'Memo file SHA-256',
    formatLabel: 'Format',
    versionLabel: 'Version',
    versionByteLabel: 'Version byte',
    codepageLabel: 'Text encoding',
    selectionLabel: 'Encoding selection',
    selection: SELECTIONS,
    languageDriverLabel: 'Language driver byte',
    engineLabel: 'Engine',
    formatByteLabel: 'Format byte',
    pageSizeLabel: 'Page size',
    encryptedLabel: 'Encrypted',
    yes: 'Yes',
    no: 'No',
    encodingLabel: 'Text encoding',
    codepageNumberLabel: 'Codepage number',
    rowsDeclared: 'Declared',
    rowsComputed: 'Computed',
    rowsReturned: 'Returned',
    rowsDeleted: 'Deleted',
    rowsLive: 'Live',
    errorsLabel: 'Errors',
    warningsLabel: 'Warnings',
    failedChecksLabel: 'Checks failed',
    checksCaption: 'Checks run and their results',
    checkId: 'Check',
    checkResult: 'Result',
    checkDescription: 'Description',
    checkDetail: 'Detail',
    outcome: CHECK_OUTCOMES,
    columnsCaption: 'Columns of the table and how each was converted',
    columnPosition: 'Position',
    columnName: 'Name',
    columnSourceType: 'Source type',
    columnNormalizedType: 'Normalized type',
    columnLength: 'Length',
    columnConversion: 'Conversion',
    columnChecksum: 'Checksum',
    lossy: 'Loss reported',
    notLossy: 'No loss reported',
    tablesHeading: 'Tables',
    tablesCaption: 'Tables found in the file',
    tableName: 'Name',
    tableRows: 'Rows',
    tableDefPage: 'Definition page',
    tableDiagnostics: 'Diagnostics',
    skippedHeading: 'Skipped objects',
    skippedCaption: 'Objects in the file that were not recovered',
    skippedName: 'Name',
    skippedType: 'Type',
    skippedKind: SKIPPED_TYPES,
  },
  preview: {
    heading: 'Table preview',
    caption: (shown: number, total: number): string =>
      `First ${formatCount(shown)} of ${formatCount(total)} rows returned.`,
    truncatedCell: (remaining: number): string =>
      `[${formatCount(remaining)} more characters not shown]`,
    deletedRow: 'Deleted',
    deletedColumn: 'Record status',
    nullValue: '[null]',
    emptyString: '[empty text]',
    trueValue: 'true',
    falseValue: 'false',
    noRows: 'The table holds no rows.',
    tablePicker: 'Tables in this file',
  },
  tableList: {
    noTables: 'The file holds no tables. The file-level report is shown.',
    numberLabel: 'Table number',
    nameLabel: 'Name',
    slugLabel: 'Slug',
    csvLabel: 'CSV file',
    rowsLabel: 'Rows',
    diagnosticsLabel: 'Diagnostics',
    selected: 'Selected',
    csvFileName: (stem: string, slug: string): string => `${stem}.${slug}.csv`,
  },
  download: {
    heading: 'Downloads',
    group: (label: string): string => `Files for ${label}`,
    fileLabel: (name: string, size: number): string => `Download ${name} (${formatSize(size)})`,
    zipLabel: (name: string, count: number): string =>
      `Download ${name}, ${formatCount(count)} ${count === 1 ? 'file' : 'files'} in one archive`,
    fileLevelGroup: 'File report',
    tableGroupLabel: (index: number): string => `table ${formatCount(index)}`,
    csvWithheld: (name: string): string =>
      `${name} is not offered. The report files for the same table are missing, and a table is released only with both of its reports.`,
    noTable: 'No table was produced. No table preview is available. Only the reports are offered.',
  },
  errors: {
    workerFailed: 'The file could not be processed. The background worker stopped.',
    workerMessageUnreadable: 'The background worker returned a message that could not be read.',
    workerPostFailed: 'The file could not be sent to the background worker.',
    runFailed: 'The file could not be processed. No result was produced.',
    previewUnavailable: 'No table is available for that preview request.',
    /** `name` and `reason` arrive already passed through printable. */
    readFailedWithReason: (name: string, reason: string): string =>
      `${name} could not be read. ${reason} No run was started. Select the file again.`,
    /** Dry sentence for a DOMException name. Unknown names get a generic sentence. */
    readReason: (errorName: string): string => {
      switch (errorName) {
        case 'NotReadableError':
          return 'The browser reported that the file is not readable. It may be locked by another program or stored on a drive that is no longer connected.';
        case 'NotFoundError':
          return 'The browser reported that the file was not found. It may have been moved, renamed or deleted after it was selected.';
        case 'SecurityError':
          return 'The browser reported a security restriction on the file.';
        case 'AbortError':
          return 'The browser reported that the read was cancelled before it finished.';
        default:
          return 'The browser gave a reason that is not recognised. The technical detail lists it.';
      }
    },
    technicalDetail: 'Technical detail',
    unknownReason: 'No reason could be read from the failure.',
    unexpected:
      'The page stopped because of an unexpected failure. No result was produced. Reload the page and select the file again.',
    /** `name` arrives already passed through printable. */
    workerFailedFor: (name: string, size: number): string =>
      `Processing stopped for ${name}. Size: ${formatSize(size)}. No result was produced. If memory ran out, the command-line program can process larger files. Select Start over to choose a file again.`,
    /** `reason` arrives already passed through printable. */
    downloadReason: (reason: string): string => `Reason given: ${reason}`,
    outputSetFailed: (tables: number, reports: number): string =>
      `The output files were not produced. Tables found: ${formatCount(tables)}. Table reports found: ${formatCount(reports)}. The two counts must be equal.`,
    zipFailed: (reason: ZipLimitReason): string =>
      `The archive was not produced. ${ZIP_REASONS[reason]} The files remain available for download one at a time.`,
    downloadFailed: (name: string): string =>
      `${name} could not be downloaded. The browser refused to create the download. The other files remain available.`,
    zipReason: (reason: ZipLimitReason): string => ZIP_REASONS[reason],
  },
  footer: {
    localOnly: 'Files are processed in this browser and are not uploaded.',
  },
  a11y: {
    skipToMain: 'Skip to main content',
    headerLandmark: 'Site header',
    mainLandmark: 'Main content',
    footerLandmark: 'Site footer',
    intakeFile: 'Choose file: input table',
    intakeMemo: 'Choose memo file: .dbt or .fpt',
    dropTarget: 'Drop target for the input file',
    liveRegion: 'Status',
    resultHeading: 'Result',
    stamp: (verdict: Verdict): string => `Verdict: ${VERDICT_LABELS[verdict]}`,
    tableCaption: (name: string): string => `Table ${name}`,
  },
} as const;

export type StringLeaf = string | ((...args: never[]) => string);

export interface StringEntry {
  /** Dot-separated path, e.g. `size.advisory`. */
  path: string;
  value: StringLeaf;
}

function collect(node: unknown, prefix: string, out: StringEntry[]): void {
  if (typeof node === 'string' || typeof node === 'function') {
    out.push({ path: prefix, value: node as StringLeaf });
    return;
  }
  if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      collect(child, prefix === '' ? key : `${prefix}.${key}`, out);
    }
  }
}

/** Every leaf of `strings`, in declaration order. Plain strings and templates alike. */
export const ALL_ENTRIES: readonly StringEntry[] = (() => {
  const out: StringEntry[] = [];
  collect(strings, '', out);
  return out;
})();

/** The template functions only. Call each with representative arguments. */
export const ALL_TEMPLATES: readonly StringEntry[] = ALL_ENTRIES.filter(
  (e) => typeof e.value === 'function',
);

/** The plain strings only. */
export const ALL_PLAIN_STRINGS: readonly StringEntry[] = ALL_ENTRIES.filter(
  (e) => typeof e.value === 'string',
);

/** Every ZIP failure text, keyed by reason, so a test can check all six are mapped. */
export const ZIP_REASON_TEXT: Readonly<Record<ZipLimitReason, string>> = ZIP_REASONS;
