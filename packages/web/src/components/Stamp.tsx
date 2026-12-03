// The Verdict stamp (requirements 10.1, 15.5).
import type { CSSProperties, JSX } from 'react';
import { strings, type Verdict } from '../strings.js';
import './Stamp.css';

export interface StampProps {
  verdict: Verdict;
}

/** Fixed per-Verdict rotation, within [-3deg, 3deg]. No randomness, so rendering is deterministic. */
export const STAMP_ROTATION: Readonly<Record<Verdict, string>> = {
  RECOVERED: '-2deg',
  RECOVERED_WITH_WARNINGS: '1.5deg',
  UNREADABLE: '-3deg',
};

const TONE_CLASS: Readonly<Record<Verdict, string>> = {
  RECOVERED: 'stamp--ok',
  RECOVERED_WITH_WARNINGS: 'stamp--warn',
  UNREADABLE: 'stamp--bad',
};

/**
 * Renders the decorative stamp graphic (aria-hidden) and, beside it, the Verdict as plain
 * text that is readable without the stamp styling. The landing animation comes from
 * `.stamp` in theme/motion.css, which reads `--stamp-rotation`.
 */
export function Stamp({ verdict }: StampProps): JSX.Element {
  const rotation = { '--stamp-rotation': STAMP_ROTATION[verdict] } as CSSProperties;
  return (
    <div className="stamp-block">
      <div className={`stamp ${TONE_CLASS[verdict]}`} style={rotation} aria-hidden="true">
        {strings.verdict[verdict]}
      </div>
      <p className="stamp-verdict">{strings.a11y.stamp(verdict)}</p>
    </div>
  );
}
