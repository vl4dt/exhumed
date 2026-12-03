// The size note and refusal (requirements 4.8 and 4.9).
import type { JSX } from 'react';
import { sizeCheck } from '../model/size-check.js';
import { strings } from '../strings.js';
import './SizeAdvisory.css';

export interface SizeAdvisoryProps {
  name: string;
  size: number;
}

/**
 * Renders the advisory for a size above the note threshold, the refusal for a
 * size above the limit, and nothing otherwise. design.md names no role for
 * either, so both are polite status regions.
 */
export function SizeAdvisory({ name, size }: SizeAdvisoryProps): JSX.Element | null {
  const verdict = sizeCheck(size);
  if (verdict === 'OK') return null;
  const refused = verdict === 'REFUSED';
  return (
    <p
      className={`size-advisory ${refused ? 'size-advisory--refused' : 'size-advisory--advisory'}`}
      role="status"
      aria-live="polite"
    >
      {refused ? strings.size.refusal(name, size) : strings.size.advisory(name, size)}
    </p>
  );
}
