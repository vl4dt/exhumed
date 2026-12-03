// Local-only notice (requirement 1.6). Rendered in every run phase.
import type { JSX } from 'react';
import { strings } from '../strings.js';
import './Footer.css';

export function Footer(): JSX.Element {
  return (
    <footer className="site-footer" aria-label={strings.a11y.footerLandmark}>
      <p className="site-footer__text">{strings.footer.localOnly}</p>
    </footer>
  );
}
