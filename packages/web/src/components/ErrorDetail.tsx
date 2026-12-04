// Closed-by-default technical detail (requirement 17.7). Raw exception text appears only here,
// passed through printable so control and bidirectional characters are visible.
import type { JSX } from 'react';
import { printable } from '../model/printable.js';
import { strings } from '../strings.js';
import './ErrorDetail.css';

export function ErrorDetail({ detail }: { detail: string }): JSX.Element {
  return (
    <details className="error-detail">
      <summary>{strings.errors.technicalDetail}</summary>
      <pre className="error-detail__text">{printable(detail)}</pre>
    </details>
  );
}
