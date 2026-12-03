import { dirname } from 'node:path';

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import type { ServerDeps } from './deps.js';
import {
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  pathFailureError,
  unreadableError,
} from './errors.js';
import { resolveRealPathWithinRoot, resolveWithinRoot } from './paths.js';

export interface OutputTarget {
  readonly writePath: string;
}

/**
 * Checks that `directory` lies within the root and is an existing directory. A location
 * failure names `suppliedPath`; a missing or non-directory result names `missingPath`.
 * Creates nothing.
 */
export async function checkOutputDirectory(
  deps: ServerDeps,
  directory: string,
  suppliedPath: string,
  missingPath: string,
): Promise<CallToolResult | undefined> {
  const resolved = await resolveRealPathWithinRoot(deps.allowedRoot, directory, deps.realpath);
  if (!resolved.ok) {
    if (resolved.reason === 'not_found') return outputDirectoryMissingError(missingPath);
    return pathFailureError(resolved.reason, suppliedPath);
  }
  let stat: Awaited<ReturnType<ServerDeps['stat']>>;
  try {
    stat = await deps.stat(resolved.realPath);
  } catch {
    return unreadableError(missingPath);
  }
  if (stat === null || !stat.isDirectory()) return outputDirectoryMissingError(missingPath);
  return undefined;
}

/**
 * Checks one file path whose directory is already verified: a symbolic link is refused
 * whatever `overwrite` says, and an existing file is refused unless `overwrite` is true.
 * `located` is the path inside the root; `suppliedPath` is the path named in errors.
 */
export async function checkExistingTarget(
  deps: ServerDeps,
  overwrite: boolean | undefined,
  located: string,
  suppliedPath: string,
): Promise<OutputTarget | CallToolResult> {
  // `stat` follows links, so a link (dangling or not) at the final component
  // is checked first with `lstat`, whatever `overwrite` says.
  try {
    const link = await deps.lstat(located);
    if (link !== null && link.isSymbolicLink()) return outputIsSymlinkError(suppliedPath);
  } catch {
    return unreadableError(suppliedPath);
  }

  let existing: Awaited<ReturnType<ServerDeps['stat']>>;
  try {
    existing = await deps.stat(located);
  } catch {
    return unreadableError(suppliedPath);
  }
  if (existing === null) return { writePath: located };
  if (overwrite !== true) return outputExistsError(suppliedPath);

  const real = await resolveRealPathWithinRoot(deps.allowedRoot, located, deps.realpath);
  if (!real.ok) return pathFailureError(real.reason, suppliedPath);
  return { writePath: real.realPath };
}

/**
 * Checks Output_Path before Core is called: location, parent directory, and
 * existence against `overwrite`. Creates nothing.
 */
export async function checkOutputTarget(
  deps: ServerDeps,
  overwrite: boolean | undefined,
  outputPath: string,
): Promise<OutputTarget | CallToolResult> {
  const located = resolveWithinRoot(deps.allowedRoot, outputPath);
  if (!located.ok) return pathFailureError(located.reason, outputPath);

  const parent = dirname(located.realPath);
  const parentFailure = await checkOutputDirectory(deps, parent, outputPath, parent);
  if (parentFailure !== undefined) return parentFailure;
  return checkExistingTarget(deps, overwrite, located.realPath, outputPath);
}

export function isTarget(value: OutputTarget | CallToolResult): value is OutputTarget {
  return 'writePath' in value;
}
