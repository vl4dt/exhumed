// Narration voice selection. Pure functions: the voice list and environment
// are passed in by the caller (demo/record.mjs).

export const DEFAULT_VOICE = 'Ava (Premium)';
export const FALLBACK_VOICE = 'Zoe (Premium)';

// A `say -v '?'` line is: <name>  <locale>  # <sample text>
// The name may contain spaces and nested parentheses, so match lazily up to
// the locale token that is directly followed by the `#` sample marker.
const VOICE_LINE = /^(.+?)\s+[A-Za-z]{2,3}[_-][A-Za-z0-9]+\s+#/;

/**
 * Extract installed voice names from the output of `say -v '?'`.
 * @param {string} sayDashVOutput
 * @returns {string[]}
 */
export function parseInstalledVoices(sayDashVOutput) {
  const names = [];
  for (const line of String(sayDashVOutput).split(/\r?\n/)) {
    const match = VOICE_LINE.exec(line);
    if (match) names.push(match[1].trim());
  }
  return names;
}

/**
 * Work out the requested and fallback voice from an environment object.
 * An explicit, non-empty DEMO_VOICE disables the fallback (fallback equals
 * requested), so no other voice is substituted.
 * @param {Record<string, string | undefined>} env
 * @returns {{ requested: string, fallback: string }}
 */
export function voiceRequestFromEnv(env) {
  const explicit = env.DEMO_VOICE;
  if (typeof explicit === 'string' && explicit.trim() !== '') {
    const requested = explicit.trim();
    return { requested, fallback: requested };
  }
  return { requested: DEFAULT_VOICE, fallback: FALLBACK_VOICE };
}

/**
 * Choose the narration voice.
 * @param {string[]} installed
 * @param {string} requested
 * @param {string} fallback  pass the same value as `requested` to forbid substitution
 * @returns {{ ok: boolean, voice: string, tried: string[] }}
 */
export function resolveVoice(installed, requested, fallback) {
  if (installed.includes(requested)) {
    return { ok: true, voice: requested, tried: [requested] };
  }
  if (fallback !== requested) {
    if (installed.includes(fallback)) {
      return { ok: true, voice: fallback, tried: [requested, fallback] };
    }
    return { ok: false, voice: '', tried: [requested, fallback] };
  }
  return { ok: false, voice: '', tried: [requested] };
}
