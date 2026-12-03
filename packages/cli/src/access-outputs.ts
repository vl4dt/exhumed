import { basename, dirname, extname, join } from 'node:path';
import { slugifyTableNames } from '@exhumed/core';

export interface AccessTableOutputPaths {
  index: number;
  name: string;
  slug: string;
  csv: string;
  reportJson: string;
  reportText: string;
}

export interface AccessOutputPaths {
  fileReportJson: string;
  fileReportText: string;
  tables: AccessTableOutputPaths[];
}

/**
 * Derives every Output_Set path for one Access file. The stem is the target file name
 * with only its final extension removed. Files go in outDir when given, otherwise in
 * the target's directory. Per-table names use the slug from slugifyTableNames, which
 * contains only [A-Za-z0-9_-], so no table name can add a path separator or a dot.
 */
export function computeAccessOutputPaths(
  targetFile: string,
  outDir: string | undefined,
  tableNames: readonly string[],
): AccessOutputPaths {
  const name = basename(targetFile);
  const stem = name.slice(0, name.length - extname(name).length);
  const dir = outDir ?? dirname(targetFile);
  return {
    fileReportJson: join(dir, `${stem}.report.json`),
    fileReportText: join(dir, `${stem}.report.txt`),
    tables: slugifyTableNames(tableNames).map((entry) => ({
      index: entry.index,
      name: entry.name,
      slug: entry.slug,
      csv: join(dir, `${stem}.${entry.slug}.csv`),
      reportJson: join(dir, `${stem}.${entry.slug}.report.json`),
      reportText: join(dir, `${stem}.${entry.slug}.report.txt`),
    })),
  };
}
