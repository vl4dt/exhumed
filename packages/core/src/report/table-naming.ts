// Filename-stem derivation for the tables of an Access file. Pure; no I/O; never throws.

export interface TableNamingEntry {
  index: number;
  name: string;
  slug: string;
}

const MAX_SLUG_LENGTH = 128;
const MAX_CANDIDATE_LENGTH = 100;
const FALLBACK_STEM = 'table';

const RESERVED_DEVICE_NAMES: ReadonlySet<string> = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

/** ASCII-only lowercase; independent of host locale. */
function asciiLower(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 0x41 && c <= 0x5a ? String.fromCharCode(c + 0x20) : s.charAt(i);
  }
  return out;
}

/** Replaces every UTF-16 code unit outside [A-Za-z0-9_-] with '_'. */
function sanitize(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    const safe =
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x30 && c <= 0x39) ||
      c === 0x2d ||
      c === 0x5f;
    out += safe ? name.charAt(i) : '_';
  }
  return out;
}

function candidateFor(name: unknown): string {
  const raw = typeof name === 'string' ? sanitize(name) : '';
  const stem = (raw.length === 0 ? FALLBACK_STEM : raw).slice(0, MAX_CANDIDATE_LENGTH);
  return RESERVED_DEVICE_NAMES.has(stem.toUpperCase()) ? `${stem}_T` : stem;
}

/**
 * Derives one filesystem-safe, deterministic, collision-free filename stem per table
 * name, in input order. Slugs match [A-Za-z0-9_-]{1,128}. Collisions are judged on the
 * ASCII-lowercased slug because macOS and Windows filesystems fold case.
 */
export function slugifyTableNames(names: readonly string[]): TableNamingEntry[] {
  const used = new Set<string>();
  const entries: TableNamingEntry[] = [];
  for (let index = 0; index < names.length; index++) {
    const name = names[index] ?? '';
    const base = candidateFor(name);
    let slug = base;
    if (used.has(asciiLower(slug))) {
      let n = 1;
      let suffix = `-${index}`;
      slug = base.slice(0, MAX_SLUG_LENGTH - suffix.length) + suffix;
      while (used.has(asciiLower(slug))) {
        n += 1;
        suffix = `-${index}-${n}`;
        slug = base.slice(0, MAX_SLUG_LENGTH - suffix.length) + suffix;
      }
    }
    used.add(asciiLower(slug));
    entries.push({ index, name, slug });
  }
  return entries;
}
