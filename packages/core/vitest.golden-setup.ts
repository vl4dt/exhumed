// Vitest globalSetup for the node project. Build tooling, not core. With UPDATE_GOLDEN=1 it
// rewrites test/golden/<case>.json from the current parser output and
// test/golden/<case>.report.txt from the current report text, so that golden.test.ts
// itself never touches the file system. Without the variable it does nothing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDbf } from './src/dbf-parse.js';
import { exhumeDbf } from './src/exhume.js';
import { renderReportText } from './src/report/render.js';
import { goldenInputs } from './test/golden/inputs.js';
import { serializeGolden } from './test/golden/serialize.js';

const reportGoldenNames: readonly string[] = ['ledger', 'notes'];

export default function setup(): void {
  if (process.env['UPDATE_GOLDEN'] !== '1') return;
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'test', 'golden');
  mkdirSync(dir, { recursive: true });
  for (const [name, input] of Object.entries(goldenInputs)) {
    writeFileSync(join(dir, `${name}.json`), serializeGolden(parseDbf(input.dbf, input.memo)));
  }
  for (const name of reportGoldenNames) {
    const input = goldenInputs[name];
    if (input === undefined) continue;
    writeFileSync(
      join(dir, `${name}.report.txt`),
      renderReportText(exhumeDbf(input.dbf, input.memo).report),
    );
  }
}
