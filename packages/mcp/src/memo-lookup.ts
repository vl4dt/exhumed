import { basename, dirname, extname, join } from 'node:path';

/** Matches `ServerDeps['readdir']` in the design; declared locally so this module has no sibling dependency. */
export type ReaddirFn = (dir: string) => Promise<string[]>;

export interface MemoLookupResult {
  readonly path: string | null;
  readonly warnings: readonly string[];
}

const MEMO_EXTENSIONS: readonly string[] = ['.dbt', '.fpt'];

/**
 * Locates a memo sidecar next to `dbfPath`: a file in the same directory whose
 * name is the dbf's stem followed by `.dbt` or `.fpt`, compared
 * case-insensitively. Zero matches yields `path: null`; several matches yield
 * the lexicographically first file name plus a warning.
 */
export async function findMemoSidecar(
  dbfPath: string,
  readdir: ReaddirFn,
): Promise<MemoLookupResult> {
  const dir = dirname(dbfPath);
  const stem = basename(dbfPath, extname(dbfPath)).toLowerCase();

  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return {
      path: null,
      warnings: [
        `The directory containing ${dbfPath} could not be listed. No memo sidecar was searched for.`,
      ],
    };
  }

  const matches = names
    .filter((name) => {
      const lower = name.toLowerCase();
      return MEMO_EXTENSIONS.some((ext) => lower === stem + ext);
    })
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const first = matches[0];
  if (first === undefined) {
    return { path: null, warnings: [] };
  }

  const warnings: string[] = [];
  if (matches.length > 1) {
    warnings.push(
      `Found ${matches.length} memo sidecar candidates for ${basename(dbfPath)}: ${matches.join(', ')}. Used ${first}.`,
    );
  }
  return { path: join(dir, first), warnings };
}
