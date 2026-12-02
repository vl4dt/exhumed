// Vitest globalSetup for the node project. Build tooling, not core. With UPDATE_GOLDEN=1 it
// rewrites test/golden/<case>.json from the current parser output, so that golden.test.ts
// itself never touches the file system. Without the variable it does nothing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDbf } from './src/index.js';
import { goldenInputs } from './test/golden/inputs.js';
import { serializeGolden } from './test/golden/serialize.js';

export default function setup(): void {
  if (process.env['UPDATE_GOLDEN'] !== '1') return;
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'test', 'golden');
  mkdirSync(dir, { recursive: true });
  for (const [name, input] of Object.entries(goldenInputs)) {
    writeFileSync(join(dir, `${name}.json`), serializeGolden(parseDbf(input.dbf, input.memo)));
  }
}
