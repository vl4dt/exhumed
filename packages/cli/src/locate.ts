import { basename, dirname, extname, join } from 'node:path';
import type { FsAccess, FsError } from './fs-access.js';

export interface MemoMatch {
  /** The chosen sidecar entry name, or null when no entry matches. */
  matched: string | null;
  /** True when two or more entries matched. */
  ambiguous: boolean;
  /** Every matching entry name, in UTF-16 code unit order. */
  allMatches: readonly string[];
}

/**
 * Pure. Finds the entries named `{stem}.dbt` or `{stem}.fpt`, compared
 * case-insensitively. With several matches, the first in UTF-16 code unit
 * order is chosen and the result is flagged ambiguous.
 */
export function matchMemoCandidates(stem: string, entries: readonly string[]): MemoMatch {
  const lowerStem = stem.toLowerCase();
  const wanted = [`${lowerStem}.dbt`, `${lowerStem}.fpt`];
  const allMatches = entries
    .filter((name) => wanted.includes(name.toLowerCase()))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    matched: allMatches.length === 0 ? null : (allMatches[0] ?? null),
    ambiguous: allMatches.length >= 2,
    allMatches,
  };
}

export interface LocateResult {
  dbfBytes: Uint8Array;
  memoBytes: Uint8Array | undefined;
  /** Ambiguity and unreadable-sidecar notes for the report preface. */
  notes: string[];
}

export type LocateOutcome = { ok: true; value: LocateResult } | { ok: false; reason: string };

function isFsError(value: unknown): value is FsError {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Uint8Array) &&
    !Array.isArray(value)
  );
}

/**
 * Reads Target_File and, when one exists beside it, its Memo_Sidecar. A missing
 * sidecar is not an error. A matched sidecar that cannot be read is omitted and
 * a note is recorded. With `skipMemo`, no directory or sidecar lookup happens
 * (Access inputs have no sidecar).
 */
export function locateInputs(
  targetFile: string,
  fsAccess: FsAccess,
  skipMemo = false,
): LocateOutcome {
  const dbfBytes = fsAccess.readFile(targetFile);
  if (isFsError(dbfBytes)) {
    return {
      ok: false,
      reason: `Expected a readable file at ${targetFile}; found: ${dbfBytes.error}.`,
    };
  }

  const notes: string[] = [];
  if (skipMemo) {
    return { ok: true, value: { dbfBytes, memoBytes: undefined, notes } };
  }
  const name = basename(targetFile);
  const stem = name.slice(0, name.length - extname(name).length);
  const directory = dirname(targetFile);

  const entries = fsAccess.readDir(directory);
  if (isFsError(entries)) {
    return { ok: true, value: { dbfBytes, memoBytes: undefined, notes } };
  }

  const match = matchMemoCandidates(stem, entries);
  if (match.matched === null) {
    return { ok: true, value: { dbfBytes, memoBytes: undefined, notes } };
  }
  if (match.ambiguous) {
    notes.push(
      `Several memo sidecars match ${stem}: ${match.allMatches.join(', ')}. Used ${match.matched}.`,
    );
  }

  const memoPath = join(directory, match.matched);
  const memoBytes = fsAccess.readFile(memoPath);
  if (isFsError(memoBytes)) {
    notes.push(
      `Memo sidecar ${memoPath} could not be read: ${memoBytes.error}. Memo values are unavailable.`,
    );
    return { ok: true, value: { dbfBytes, memoBytes: undefined, notes } };
  }
  return { ok: true, value: { dbfBytes, memoBytes, notes } };
}
