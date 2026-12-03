/**
 * Output file naming for one exhumation.
 *
 * Pure string arithmetic. Models POSIX `basename` and `extname`: `/` is the
 * only separator, trailing slashes are ignored, and `\` is an ordinary
 * character.
 */

const SEPARATOR = '/';
const DOT = '.';

/** Last path component, with trailing separators ignored. */
function baseName(fileName: string): string {
  let end = fileName.length;
  while (end > 0 && fileName[end - 1] === SEPARATOR) end -= 1;
  const trimmed = fileName.slice(0, end);
  return trimmed.slice(trimmed.lastIndexOf(SEPARATOR) + 1);
}

/** Final extension including its dot; empty when none applies. */
function extName(base: string): string {
  const dot = base.lastIndexOf(DOT);
  if (dot <= 0 || base === '..') return '';
  return base.slice(dot);
}

/**
 * Removes only the final extension from a file name. A name with no dot, or
 * whose only dot is the first character, keeps its whole name.
 */
export function outputStem(fileName: string): string {
  const base = baseName(fileName);
  return base.slice(0, base.length - extName(base).length);
}
