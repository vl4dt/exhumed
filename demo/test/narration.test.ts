import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { lintNarration } from '../lib/lint.mjs';

interface Scene {
  id: string;
  text: string;
  actions: string[];
}

const lint = lintNarration as (scenes: Array<{ id: string; text: string }>) => unknown[];

const raw: unknown = JSON.parse(
  readFileSync(new URL('../narration.json', import.meta.url), 'utf8'),
);

function isScene(v: unknown): v is Scene {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.text === 'string' &&
    Array.isArray(o.actions) &&
    o.actions.every((a) => typeof a === 'string')
  );
}

const scenes: Scene[] = Array.isArray(raw) ? raw.filter(isScene) : [];

const EXPECTED_IDS = [
  'title',
  'problem',
  'privacy',
  'access-walkthrough',
  'damaged-file',
  'cancel',
  'cli',
  'mcp',
  'kiro-story',
  'closing',
];

const FIXED_ACTIONS = new Set([
  'card:title',
  'card:cli',
  'card:mcp',
  'card:kiro-tree',
  'card:closing',
  'goto:app',
  'devtools:network',
  'click:start',
  'click:cancel',
  'wait:stamp',
  'wait:cancelled-status',
  'scroll:diagnostics',
  'show:zip',
]);
// The cancel scene selects the 531,808-byte Natural Earth file: PEOPLE.DBF (418 bytes) can finish
// before Cancel is clicked.
const SELECTABLE_FILES = new Set([
  'testV2007.accdb',
  'SHOWDATA.DBF',
  'PEOPLE.DBF',
  'ne_110m_admin_0_countries.dbf',
]);

function textOf(id: string): string {
  return scenes.find((s) => s.id === id)?.text ?? '';
}

describe('narration.json structure (Requirement 3.1)', () => {
  it('is an array in which every entry has id, text and an actions list', () => {
    expect(Array.isArray(raw)).toBe(true);
    expect(scenes).toHaveLength((raw as unknown[]).length);
  });

  it('has unique, non-empty ids, texts and action lists', () => {
    expect(new Set(scenes.map((s) => s.id)).size).toBe(scenes.length);
    for (const s of scenes) {
      expect(s.id).not.toBe('');
      expect(s.text.trim()).not.toBe('');
      expect(s.actions.length).toBeGreaterThan(0);
    }
  });
});

describe('narration.json scene order (Requirement 3.2)', () => {
  it('lists the ten scenes in the order of docs/DEMO.md section f', () => {
    expect(scenes.map((s) => s.id)).toEqual(EXPECTED_IDS);
  });
});

describe('narration.json spoken pronunciations (Requirement 3.3)', () => {
  const all = (): string => scenes.map((s) => s.text).join('\n');

  it('spells out D-B-F, dot accdb, M-C-P and C-L-I', () => {
    expect(textOf('problem')).toContain('D-B-F');
    expect(textOf('access-walkthrough')).toContain('dot accdb');
    expect(textOf('mcp')).toContain('M-C-P');
    expect(textOf('cli')).toContain('C-L-I');
  });

  it('never leaves the unspelled forms in spoken text', () => {
    const text = all();
    expect(text).not.toMatch(/\bDBF\b/i);
    expect(text).not.toMatch(/\bMCP\b/);
    expect(text).not.toMatch(/\bCLI\b/);
    expect(text).not.toMatch(/\.accdb/i);
    expect(text).not.toMatch(/\.dbf/i);
  });
});

describe('narration.json action vocabulary', () => {
  it('uses only actions defined in design.md', () => {
    for (const s of scenes) {
      for (const action of s.actions) {
        if (FIXED_ACTIONS.has(action)) continue;
        const m = /^select:(.+)$/.exec(action);
        const file = m?.[1] ?? '';
        expect(SELECTABLE_FILES.has(file), `scene ${s.id}: unknown action ${action}`).toBe(true);
      }
    }
  });
});

describe('narration.json tone', () => {
  it('passes lintNarration with zero findings', () => {
    expect(lint(scenes.map((s) => ({ id: s.id, text: s.text })))).toEqual([]);
  });
});

describe('.gitignore demo entries (Requirements 1.6, 8.5)', () => {
  const lines = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());

  it('ignores demo/out/', () => {
    expect(lines).toContain('demo/out/');
  });

  it('ignores demo/.scratch/', () => {
    expect(lines).toContain('demo/.scratch/');
  });
});
