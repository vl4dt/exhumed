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

export type ReadTargetOutcome = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

/** Reads Target_File once. An unreadable file yields a reason, never a throw. */
export function readTarget(targetFile: string, fsAccess: FsAccess): ReadTargetOutcome {
  const bytes = fsAccess.readFile(targetFile);
  if (isFsError(bytes)) {
    return {
      ok: false,
      reason: `Expected a readable file at ${targetFile}; found: ${bytes.error}.`,
    };
  }
  return { ok: true, bytes };
}

/**
 * Finds the Memo_Sidecar beside Target_File. A missing sidecar is not an
 * error. A matched sidecar that cannot be read is omitted and a note is
 * recorded.
 */
export function locateMemo(
  targetFile: string,
  dbfBytes: Uint8Array,
  fsAccess: FsAccess,
): LocateResult {
  const notes: string[] = [];
  const name = basename(targetFile);
  const stem = name.slice(0, name.length - extname(name).length);
  const directory = dirname(targetFile);

  const entries = fsAccess.readDir(directory);
  if (isFsError(entries)) {
    return { dbfBytes, memoBytes: undefined, notes };
  }

  const match = matchMemoCandidates(stem, entries);
  if (match.matched === null) {
    return { dbfBytes, memoBytes: undefined, notes };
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
    return { dbfBytes, memoBytes: undefined, notes };
  }
  return { dbfBytes, memoBytes, notes };
}

/**
 * Reads Target_File and, unless `skipMemo`, its Memo_Sidecar. With `skipMemo`,
 * no directory or sidecar lookup happens (Access inputs have no sidecar).
 */
export function locateInputs(
  targetFile: string,
  fsAccess: FsAccess,
  skipMemo = false,
): LocateOutcome {
  const target = readTarget(targetFile, fsAccess);
  if (!target.ok) {
    return target;
  }
  if (skipMemo) {
    return { ok: true, value: { dbfBytes: target.bytes, memoBytes: undefined, notes: [] } };
  }
  return { ok: true, value: locateMemo(targetFile, target.bytes, fsAccess) };
}
