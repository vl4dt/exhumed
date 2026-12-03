import { basename, dirname, extname, join } from 'node:path';

export interface OutputPaths {
  csv: string;
  reportJson: string;
  reportText: string;
}

/**
 * Derives the Output_Set paths. The stem is the target file name with only its final
 * extension removed. Files go in outDir when given, otherwise in the target's directory.
 */
export function computeOutputPaths(targetFile: string, outDir: string | undefined): OutputPaths {
  const name = basename(targetFile);
  const stem = name.slice(0, name.length - extname(name).length);
  const dir = outDir ?? dirname(targetFile);
  return {
    csv: join(dir, `${stem}.csv`),
    reportJson: join(dir, `${stem}.report.json`),
    reportText: join(dir, `${stem}.report.txt`),
  };
}
