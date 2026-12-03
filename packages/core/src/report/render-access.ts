// Plain-text rendering of an AccessFileReport (schema version 2). Pure. Never throws:
// every read goes through the defensive helpers shared with render.ts, and a final
// guard returns fixed text. Strings that came from the input file pass through
// escapeControlAndSurrogates. Fixed text written here is printable ASCII and uses
// no Banned_Term.

import { escapeControlAndSurrogates } from './escape.js';
import { explanationFor } from './explanations.js';
import {
  FALLBACK_TEXT,
  bool,
  list,
  num,
  orNone,
  rec,
  renderDiagnostics,
  resolveMax,
  str,
} from './render.js';
import type { Rec, RenderOptions } from './render.js';
import type { AccessFileReport } from './types.js';

function renderSource(out: string[], source: Rec): void {
  const input = rec(source['input']);
  out.push(
    '',
    'SOURCE',
    `Format: ${str(source['format'])}`,
    `Engine: ${str(source['engine'])}`,
    `Format byte: ${orNone(source['formatByte'])}`,
    `Page size: ${source['pageSize'] === null ? 'not available' : num(source['pageSize'])}`,
    `Encrypted: ${source['encrypted'] === null ? 'not available' : bool(source['encrypted'])}`,
    `Input file: ${num(input['byteLength'])} bytes, SHA-256 ${orNone(input['sha256'])}`,
  );
}

function renderEncoding(out: string[], encoding: unknown): void {
  out.push('', 'ENCODING');
  if (encoding === null || encoding === undefined) {
    out.push('Codepage: not available', 'Text encoding: not available');
    return;
  }
  const e = rec(encoding);
  out.push(
    `Codepage: ${e['codepage'] === null ? 'not available' : num(e['codepage'])}`,
    `Text encoding: ${str(e['textEncoding'])}`,
  );
}

function renderTables(out: string[], tables: readonly unknown[]): void {
  out.push('', 'TABLES');
  if (tables.length === 0) {
    out.push('No tables were recovered.');
    return;
  }
  for (const item of tables) {
    const t = rec(item);
    out.push(
      `Table ${num(t['index'])}: ${str(t['name'])}, rows ${num(t['rowCount'])}, diagnostics ${num(t['diagnosticCount'])}`,
    );
  }
}

function renderSkipped(out: string[], skipped: readonly unknown[]): void {
  out.push('', 'SKIPPED OBJECTS');
  if (skipped.length === 0) {
    out.push('No objects were skipped.');
    return;
  }
  const groups = new Map<string, string[]>();
  for (const item of skipped) {
    const s = rec(item);
    const type = str(s['type']);
    const names = groups.get(type);
    if (names === undefined) groups.set(type, [str(s['name'])]);
    else names.push(str(s['name']));
  }
  for (const [type, names] of groups) {
    out.push(`${type}: ${names.length}`);
    for (const name of names) out.push(`  ${name}`);
  }
}

/** Meaning, effect, and action for every distinct code, whatever the per-code entry cap. */
function renderExplanations(out: string[], diagnostics: readonly unknown[]): void {
  const codes: string[] = [];
  for (const item of diagnostics) {
    const raw = rec(item)['code'];
    const code = typeof raw === 'string' ? raw : '';
    if (!codes.includes(code)) codes.push(code);
  }
  if (codes.length === 0) return;
  out.push('', 'Explanations by code');
  for (const code of codes) {
    const x = explanationFor(code);
    out.push(
      `${escapeControlAndSurrogates(code)}`,
      `  Meaning: ${x.meaning}`,
      `  Effect: ${x.effect}`,
      `  Action: ${x.action}`,
    );
  }
}

function render(report: AccessFileReport, options: RenderOptions | undefined): string {
  const r = rec(report);
  const out: string[] = [];
  out.push(str(r['statement']), '', `Outcome: ${str(r['outcome'])}`);

  const diagnostics = list(r['diagnostics']);
  if (r['outcome'] === 'UNREADABLE') {
    const first = diagnostics.map(rec).find((d) => d['severity'] === 'error');
    if (first === undefined) {
      out.push('The file could not be read. No error diagnostic is listed.');
    } else {
      const code = typeof first['code'] === 'string' ? first['code'] : '';
      const x = explanationFor(code);
      out.push(
        `The file could not be read. Error code: ${escapeControlAndSurrogates(code)}`,
        `Meaning: ${x.meaning}`,
        `Effect: ${x.effect}`,
        `Action: ${x.action}`,
      );
    }
  }

  renderSource(out, rec(r['source']));
  renderEncoding(out, r['encoding']);
  renderTables(out, list(r['tables']));
  renderSkipped(out, list(r['skippedObjects']));
  renderDiagnostics(out, diagnostics, resolveMax(options));
  renderExplanations(out, diagnostics);
  return out.join('\n') + '\n';
}

/**
 * Renders an AccessFileReport as plain text: LF line endings, no tabs, no ANSI, no
 * timestamps. Sections follow a fixed order. At most `maxPerCode` (default 20)
 * diagnostic entries are written per code; the omitted count is stated, and the
 * explanation of every code that appears is still written once.
 */
export function renderAccessFileReportText(
  fileReport: AccessFileReport,
  options?: RenderOptions,
): string {
  try {
    return render(fileReport, options);
  } catch {
    return FALLBACK_TEXT + '\n';
  }
}
