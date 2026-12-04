import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { AppErrorBoundary } from './components/AppErrorBoundary.js';
import './theme/tokens.css';
import './theme/base.css';
import './theme/texture.css';
import './theme/motion.css';

// design.md does not specify behavior for a missing mount point.
// Nothing is rendered and nothing is logged or thrown.
const container = document.getElementById('root');
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
}
