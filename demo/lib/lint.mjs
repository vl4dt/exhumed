// Narration tone linter. Pure functions, no I/O.
// Rules come from .kiro/steering/product.md: no exclamation marks, no banned terms.

/**
 * @typedef {{ sceneId: string, kind: 'exclamation' | 'banned-term', text: string, index: number }} LintFinding
 */

export const BANNED_TERMS = [
  'haunted',
  'necromancy',
  'magic',
  'seamless',
  'rise from the grave',
  'is correct',
];

/**
 * Report every exclamation mark and every banned term in one scene text.
 * Banned terms match case-insensitively; `text` in a finding is the
 * substring as written in the scene. Findings are ordered by index.
 * @param {string} sceneId
 * @param {string} text
 * @returns {LintFinding[]}
 */
export function lintScene(sceneId, text) {
  /** @type {LintFinding[]} */
  const findings = [];

  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '!') {
      findings.push({ sceneId, kind: 'exclamation', text: '!', index: i });
    }
  }

  const lower = text.toLowerCase();
  for (const term of BANNED_TERMS) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(term, from);
      if (at === -1) break;
      findings.push({
        sceneId,
        kind: 'banned-term',
        text: text.slice(at, at + term.length),
        index: at,
      });
      from = at + term.length;
    }
  }

  findings.sort((a, b) => a.index - b.index);
  return findings;
}

/**
 * @param {Array<{ id: string, text: string }>} scenes
 * @returns {LintFinding[]}
 */
export function lintNarration(scenes) {
  return scenes.flatMap((scene) => lintScene(scene.id, scene.text));
}
