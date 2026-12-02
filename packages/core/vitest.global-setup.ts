// Vitest globalSetup. Build tooling, not core: it may use node:* so that no
// test has to. It supplies file texts to tests through provide/inject.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

const packageRoot = dirname(fileURLToPath(import.meta.url));
const designPath = join(packageRoot, '..', '..', '.kiro', 'specs', 'dbf-parser', 'design.md');

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTs(full));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out.sort();
}

function readTree(subdir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const full of listTs(join(packageRoot, subdir))) {
    files[relative(packageRoot, full).split(sep).join('/')] = readFileSync(full, 'utf8');
  }
  return files;
}

// Text of design.md section 8, from its heading to the next "## " heading.
function designSection8(): string {
  const text = readFileSync(designPath, 'utf8');
  const start = text.indexOf('\n## Diagnostic Code Inventory');
  if (start < 0) return '';
  const next = text.indexOf('\n## ', start + 1);
  return text.slice(start + 1, next < 0 ? text.length : next);
}

export default function setup(project: TestProject): void {
  project.provide('packageJsonText', readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  project.provide('srcFiles', readTree('src'));
  project.provide('testFiles', readTree('test'));
  project.provide('designSection8', designSection8());
}
