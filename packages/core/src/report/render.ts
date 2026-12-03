// Plain-text rendering of a Report (R14). Pure. Never throws: every read of the
// Report goes through a defensive helper, and a final guard returns fixed text.
//
// Strings that came from the input file, and any string the Report carries that
// could be hostile, pass through escapeControlAndSurrogates. Fixed text written
// here is printable ASCII and uses no Banned_Term.

import { CANONICAL_ENCODING_NOTE } from './canonical.js';
import { escapeControlAndSurrogates } from './escape.js';
import { explanationFor } from './explanations.js';
import { LOSS_REASON_EXPLANATIONS } from './loss.js';
import { STATEMENT } from './statement.js';
import type { Report } from './types.js';

export interface RenderOptions {
  maxPerCode?: number;
}

const DEFAULT_MAX_PER_CODE = 20;

export const FALLBACK_TEXT = [
  STATEMENT,
  '',
  'Outcome: UNREADABLE',
  'The report could not be rendered because its contents were not in the expected form.',
].join('\n');

export type Rec = Readonly<Record<string, unknown>>;

export function rec(value: unknown): Rec {
  return typeof value === 'object' && value !== null ? (value as Rec) : {};
}

export function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? (value as readonly unknown[]) : [];
}

/** Escaped text of a value that should be a string. */
export function str(value: unknown): string {
  if (typeof value === 'string') return escapeControlAndSurrogates(value);
  return 'not available';
}

export function num(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return 'not available';
}

export function bool(value: unknown): string {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return 'not available';
}

export function orNone(value: unknown): string {
  return value === null || value === undefined ? 'none' : str(value);
}

export function resolveMax(options: RenderOptions | undefined): number {
  const raw = rec(options)['maxPerCode'];
  if (typeof raw === 'number' && !Number.isNaN(raw) && raw >= 0) return Math.floor(raw);
  return DEFAULT_MAX_PER_CODE;
}

function renderSource(out: string[], source: Rec): void {
  out.push('', 'SOURCE', `Format: ${str(source['format'])}`);
  const inputs = rec(source['inputs']);
  const files: [string, unknown][] = [
    ['DBF file', inputs['dbf']],
    ['Memo file', inputs['memo']],
  ];
  for (const [label, file] of files) {
    if (file === null || file === undefined) {
      out.push(`${label}: not supplied`);
    } else {
      const f = rec(file);
      out.push(`${label}: ${num(f['byteLength'])} bytes, SHA-256 ${orNone(f['sha256'])}`);
    }
  }
  const version = source['version'];
  if (version === null || version === undefined) {
    out.push('Version: not available');
  } else {
    const v = rec(version);
    out.push(`Version: byte ${str(v['byte'])}, family ${str(v['family'])}`);
    if (v['note'] !== null && v['note'] !== undefined) out.push(`Version note: ${str(v['note'])}`);
  }
  const codepage = source['codepage'];
  if (codepage === null || codepage === undefined) {
    out.push('Codepage: not available');
  } else {
    const c = rec(codepage);
    if (c['selection'] === 'ACCESS_HEADER') {
      out.push(`Codepage: ${str(c['name'])}, read from the Access file header`);
    } else if (c['selection'] === 'ACCESS_UCS2') {
      out.push(`Text encoding: ${str(c['name'])}`);
    } else {
      out.push(
        `Codepage: ${str(c['name'])}, language driver byte ${num(c['languageDriverByte'])}, selection ${str(c['selection'])}`,
      );
    }
    if (c['note'] !== null && c['note'] !== undefined) out.push(`Codepage note: ${str(c['note'])}`);
  }
}

function renderRows(out: string[], rows: Rec): void {
  out.push(
    '',
    'ROWS',
    `Declared in header: ${rows['declared'] === null ? 'not available' : num(rows['declared'])}`,
    `Computed from file size: ${rows['computed'] === null ? 'not available' : num(rows['computed'])}`,
    `Returned: ${num(rows['returned'])}`,
    `Deleted: ${rows['deleted'] === null ? 'not applicable' : num(rows['deleted'])}`,
    `Live: ${rows['live'] === null ? 'not applicable' : num(rows['live'])}`,
    `Declared count matches computed count: ${rows['declaredMatchesComputed'] === null ? 'not available' : bool(rows['declaredMatchesComputed'])}`,
    `Deletion flags checksum: ${orNone(rows['deletionFlagsChecksum'])}`,
  );
}

function renderColumns(out: string[], columns: readonly unknown[]): void {
  out.push('', 'COLUMNS');
  if (columns.length === 0) {
    out.push('No columns were recovered.');
    return;
  }
  out.push(`Columns recovered: ${columns.length}`, `Checksum encoding: ${CANONICAL_ENCODING_NOTE}`);
  for (const item of columns) {
    const c = rec(item);
    out.push(
      '',
      `Column ${num(c['index'])}: ${str(c['name'])}`,
      `  Source type: ${str(c['sourceType'])}`,
      `  Normalized type: ${str(c['normalizedType'])}`,
      `  Length: ${num(c['length'])}`,
      `  Decimals: ${num(c['decimals'])}`,
    );
    const reasons = list(c['lossReasons']);
    if (c['lossy'] === true || reasons.length > 0) {
      out.push(`  Loss: yes${reasons.length === 0 ? ' (no reason listed)' : ''}`);
      for (const r of reasons) {
        const id = typeof r === 'string' ? r : '';
        const known = Object.prototype.hasOwnProperty.call(LOSS_REASON_EXPLANATIONS, id)
          ? (LOSS_REASON_EXPLANATIONS as Readonly<Record<string, string>>)[id]
          : undefined;
        out.push(`    ${str(r)}${known === undefined ? '' : ': ' + known}`);
      }
    } else {
      out.push(`  Loss: ${bool(c['lossy'])}`);
    }
    out.push(
      `  Values: ${num(c['valueCount'])}`,
      `  Null: ${num(c['nullCount'])}`,
      `  Empty: ${num(c['emptyCount'])}`,
      `  Present: ${num(c['presentCount'])}`,
    );
    const cs = rec(c['checksum']);
    out.push(`  Checksum (${str(cs['algorithm'])}): ${str(cs['value'])}`);
  }
}

function renderChecks(out: string[], checks: readonly unknown[]): void {
  out.push('', 'CHECKS');
  if (checks.length === 0) {
    out.push('No checks are listed.');
    return;
  }
  for (const item of checks) {
    const k = rec(item);
    out.push(`${str(k['id'])}: ${str(k['outcome'])}`, `  ${str(k['detail'])}`);
  }
}

function renderSummary(out: string[], entries: readonly unknown[]): void {
  out.push('', 'DIAGNOSTIC SUMMARY');
  if (entries.length === 0) {
    out.push('No diagnostics were raised.');
    return;
  }
  for (const item of entries) {
    const e = rec(item);
    out.push(
      `${str(e['code'])}: ${str(e['severity'])}, count ${num(e['count'])}`,
      `  Meaning: ${str(e['meaning'])}`,
      `  Effect: ${str(e['effect'])}`,
      `  Action: ${str(e['action'])}`,
    );
  }
}

export function renderDiagnostics(
  out: string[],
  diagnostics: readonly unknown[],
  max: number,
): void {
  out.push('', 'DIAGNOSTICS');
  if (diagnostics.length === 0) {
    out.push('No diagnostics were raised.');
    return;
  }
  const groups = new Map<string, Rec[]>();
  for (const item of diagnostics) {
    const d = rec(item);
    const code = typeof d['code'] === 'string' ? d['code'] : '';
    const group = groups.get(code);
    if (group === undefined) groups.set(code, [d]);
    else group.push(d);
  }
  for (const [code, group] of groups) {
    out.push(`${escapeControlAndSurrogates(code)}: ${group.length} raised`);
    let written = 0;
    for (const d of group) {
      if (written >= max) break;
      written++;
      const where = typeof d['record'] === 'number' ? `, record ${num(d['record'])}` : '';
      out.push(
        `  Offset ${num(d['offset'])}${where}`,
        `    Message: ${str(d['message'])}`,
        `    Expected: ${str(d['expected'])}`,
        `    Found: ${str(d['found'])}`,
      );
    }
    if (group.length > written) {
      out.push(
        `  ${group.length - written} further entries for this code are omitted here. The JSON report lists all of them.`,
      );
    }
  }
}

function render(report: Report, options: RenderOptions | undefined): string {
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
  renderRows(out, rec(r['rows']));
  renderColumns(out, list(r['columns']));
  renderChecks(out, list(r['checks']));
  renderSummary(out, list(r['diagnosticSummary']));
  renderDiagnostics(out, diagnostics, resolveMax(options));
  return out.join('\n') + '\n';
}

/**
 * Renders a Report as plain text: LF line endings, no tabs, no ANSI, no timestamps.
 * Sections follow a fixed order. At most `maxPerCode` (default 20) diagnostic
 * entries are written per code; the omitted count is stated.
 */
export function renderReportText(report: Report, options?: RenderOptions): string {
  try {
    return render(report, options);
  } catch {
    return FALLBACK_TEXT + '\n';
  }
}
