// Pure timeline computation. No I/O.

/**
 * @typedef {{ id: string, durationSec: number }} SceneDuration
 * @typedef {{ id: string, startSec: number, durationSec: number }} TimelineEntry
 */

/**
 * Lay scenes back to back, in input order.
 * startSec[0] = 0; startSec[i] = startSec[i-1] + durationSec[i-1] + gapSec.
 * The default gap of 0.4 s is the pad required by Requirement 4.7.
 *
 * @param {SceneDuration[]} scenes
 * @param {number} [gapSec]
 * @returns {TimelineEntry[]}
 */
export function computeTimeline(scenes, gapSec = 0.4) {
  const entries = [];
  let cursor = 0;
  for (const scene of scenes) {
    entries.push({ id: scene.id, startSec: cursor, durationSec: scene.durationSec });
    cursor += scene.durationSec + gapSec;
  }
  return entries;
}
