import { describe, expect, it, inject } from 'vitest';
import { CODES } from '../src/codes.js';
import { LOSS_REASON_EXPLANATIONS } from '../src/report/loss.js';

const REGISTRY_FILE = 'src/codes.ts';
const KEY_PATTERN = /^(DBF|MEMO|MDB)_[A-Z0-9_]+$/;

// A code literal is a quoted string that looks like a code. Comments and
// identifiers such as a constant named DBF_X are not literals.
const LITERAL = /(['"`])((?:DBF|MEMO|MDB)_[A-Z0-9_]+)\1/g;

function literalsIn(files: Record<string, string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [file, text] of Object.entries(files)) {
    if (file === REGISTRY_FILE) continue;
    for (const match of text.matchAll(LITERAL)) {
      const code = match[2];
      if (code === undefined) continue;
      found.set(code, [...(found.get(code) ?? []), file]);
    }
  }
  return found;
}

const COVERS_CALL = /\bcovers\(\s*'((?:DBF|MEMO|MDB)_[A-Z0-9_]+)'/g;
const TRIGGER_FILE = /^test\/codes\/[^/]+\.test\.ts$/;

// code -> files that call covers() for it, from test/codes/*.test.ts.
function coveredCodes(files: Record<string, string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [file, text] of Object.entries(files)) {
    if (!TRIGGER_FILE.test(file)) continue;
    for (const match of text.matchAll(COVERS_CALL)) {
      const code = match[1];
      if (code === undefined) continue;
      found.set(code, [...(found.get(code) ?? []), file]);
    }
  }
  return found;
}

// Rows of the form: | `CODE` | severity | ...
function designTable(section: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of section.split('\n')) {
    const m = /^\|\s*`([A-Z0-9_]+)`\s*\|\s*([a-z]+)\s*\|/.exec(line);
    if (m?.[1] !== undefined && m[2] !== undefined) rows.set(m[1], m[2]);
  }
  return rows;
}

describe('code registry', () => {
  it('every code literal in src/ is registered in CODES', () => {
    const registered = new Set(Object.keys(CODES));
    // Loss reasons (report/loss.ts) share the MEMO_ prefix but are not diagnostic codes.
    const lossReasons = new Set(Object.keys(LOSS_REASON_EXPLANATIONS));
    const unregistered: string[] = [];
    for (const [code, files] of literalsIn(inject('srcFiles'))) {
      if (lossReasons.has(code)) continue;
      if (!registered.has(code)) unregistered.push(`${code} (${files.join(', ')})`);
    }
    expect(unregistered).toEqual([]);
  });

  it('every CODES key matches ^(DBF|MEMO|MDB)_[A-Z0-9_]+$', () => {
    const bad = Object.keys(CODES).filter((key) => !KEY_PATTERN.test(key));
    expect(bad).toEqual([]);
  });

  it('design.md section 8 matches CODES on code and severity', () => {
    const table = designTable(inject('designSection8'));
    // Section 8 belongs to dbf-parser and lists DBF_ and MEMO_ codes only. The MDB_ codes come
    // from access-parser, whose design.md has no code table to compare against.
    const registry = new Map<string, string>(
      Object.entries(CODES)
        .filter(([code]) => !code.startsWith('MDB_'))
        .map(([code, info]) => [code, info.severity]),
    );
    expect(table.size).toBeGreaterThan(0);
    const sorted = (m: Map<string, string>): Array<[string, string]> =>
      [...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    expect(sorted(table)).toEqual(sorted(registry));
  });

  // Each triggering test calls covers('CODE', result) from test/codes/covers.ts, which fails
  // unless `result` carries that code. This check reads the calls and compares the set.
  it('every registered code has a triggering test, and only registered codes are claimed', () => {
    const covered = coveredCodes(inject('testFiles'));
    const registered = Object.keys(CODES).sort();
    expect([...covered.keys()].sort()).toEqual(registered);
  });

  it('every code has exactly one triggering test', () => {
    const duplicated = [...coveredCodes(inject('testFiles'))]
      .filter(([, sites]) => sites.length !== 1)
      .map(([code, sites]) => `${code} (${sites.join(', ')})`);
    expect(duplicated).toEqual([]);
  });

  it('the covers scan reads calls in test/codes/ only', () => {
    const found = coveredCodes({
      'test/codes/a.test.ts': "covers('DBF_A', r); covers(\n  'MEMO_B', r);",
      'test/codes/covers.ts': "covers('DBF_IGNORED', r);",
      'test/other.test.ts': "covers('DBF_IGNORED_TOO', r);",
    });
    expect([...found.keys()]).toEqual(['DBF_A', 'MEMO_B']);
  });

  it('the literal scan finds quoted codes and ignores comments and identifiers', () => {
    const found = literalsIn({
      'src/a.ts': "const c = 'DBF_X_Y'; // DBF_IN_COMMENT\nconst DBF_CONST = 1;",
      'src/codes.ts': "'DBF_REGISTRY_ONLY'",
    });
    expect([...found.keys()]).toEqual(['DBF_X_Y']);
  });
});
