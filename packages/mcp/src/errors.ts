import { BANNED_TERMS } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export interface ToolErrorInput {
  /** One dry sentence. No exclamation mark, no banned term. */
  readonly summary: string;
  /** A path the caller supplied. Never file contents. */
  readonly path?: string;
}

/** Builds a CallToolResult with `isError: true` and a single text block. */
export function toToolError(input: ToolErrorInput): CallToolResult {
  const text = input.path === undefined ? input.summary : `${input.summary} Path: ${input.path}`;
  return { isError: true, content: [{ type: 'text', text }] };
}

/** Fixed summaries. None interpolates a thrown value or file contents. */
export const ERROR_SUMMARIES = Object.freeze({
  outsideRoot:
    'The path resolves outside the directory the server was started in. No file was accessed.',
  notFound: 'The path does not exist. No file was read.',
  unreadable: 'The path exists but could not be read. No file was read.',
  outputExists:
    'A file already exists at the output path. No file was written. Set overwrite to true to replace it.',
  outputDirectoryMissing:
    'The directory for the output path does not exist. No file was written and no directory was created.',
  outputIsSymlink:
    'The output path is a symbolic link. No file was written. Supply the path of a regular file.',
  outputUnwritable: 'The output file could not be written. No data was written to it.',
  notARecognizedReport: 'The input was not a recognized report. No report text was produced.',
  tableNotFound:
    'The requested table does not match any table name or zero-based index in the file. No table preview was produced. The table names are listed in the naming list of the file report. Select a table by name or by zero-based index.',
  notAnAccessFile:
    'The file is not an Access file. It was identified as a dBase file. No file was exhumed as Access. Use the dBase exhume tool for this file.',
  responseTooLarge:
    'The verification report for this file is larger than the 1 MiB response size limit. No result was returned and no file was written. Run the exhumed command-line tool on this file to write the full report to disk.',
  internalError: 'An internal error occurred. No result was produced.',
} as const);

export type PathFailureReason = 'outside_root' | 'not_found' | 'unreadable';

export function outsideRootError(suppliedPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.outsideRoot, path: suppliedPath });
}

export function notFoundError(suppliedPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.notFound, path: suppliedPath });
}

export function unreadableError(suppliedPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.unreadable, path: suppliedPath });
}

/** Maps a `PathResolution` failure reason to its fixed-text error. */
export function pathFailureError(reason: PathFailureReason, suppliedPath: string): CallToolResult {
  switch (reason) {
    case 'outside_root':
      return outsideRootError(suppliedPath);
    case 'not_found':
      return notFoundError(suppliedPath);
    case 'unreadable':
      return unreadableError(suppliedPath);
  }
}

export function outputExistsError(outputPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.outputExists, path: outputPath });
}

export function outputDirectoryMissingError(directoryPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.outputDirectoryMissing, path: directoryPath });
}

export function outputIsSymlinkError(outputPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.outputIsSymlink, path: outputPath });
}

export function outputUnwritableError(outputPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.outputUnwritable, path: outputPath });
}

export function notARecognizedReportError(): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.notARecognizedReport });
}

/**
 * The selector is the Client-supplied `table` value, interpolated as supplied
 * in the same way suppliedPath is (no escaping, no length cap).
 */
export function tableNotFoundError(selector: string | number): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: `${ERROR_SUMMARIES.tableNotFound} Table: ${selector}` }],
  };
}

export function notAnAccessFileError(suppliedPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.notAnAccessFile, path: suppliedPath });
}

export function responseTooLargeError(suppliedPath: string): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.responseTooLarge, path: suppliedPath });
}

export function internalError(): CallToolResult {
  return toToolError({ summary: ERROR_SUMMARIES.internalError });
}

/**
 * Wraps a handler so any thrown value, or rejected promise, becomes the fixed
 * internal-error result. The caught value is discarded, so its message and
 * stack cannot reach the output. Never rethrows.
 */
export function withErrorBoundary<Args extends unknown[]>(
  fn: (...args: Args) => Promise<CallToolResult>,
): (...args: Args) => Promise<CallToolResult> {
  return async (...args: Args): Promise<CallToolResult> => {
    try {
      return await fn(...args);
    } catch {
      return internalError();
    }
  };
}

const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

/**
 * True when `text` contains an exclamation mark, an emoji, or any term from
 * Core's `BANNED_TERMS` (case-insensitive substring match).
 */
export function containsBannedTermOrPunctuation(text: string): boolean {
  if (text.includes('!')) return true;
  if (EMOJI_PATTERN.test(text)) return true;
  const lower = text.toLowerCase();
  return BANNED_TERMS.some((term) => lower.includes(term.toLowerCase()));
}
