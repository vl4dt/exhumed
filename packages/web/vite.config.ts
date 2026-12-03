import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The CSP meta tag in index.html is strict (no inline script or style, connect-src 'none').
// `vite dev` cannot run under it: the React plugin injects an inline Fast Refresh preamble,
// Vite injects inline styles, and HMR needs a WebSocket. The dev server therefore serves
// index.html without the CSP meta tag. This hook applies to `serve` only, so the built
// dist/index.html always carries the policy unchanged (checked by test/static/csp.test.ts).
const devWithoutCsp: Plugin = {
  name: 'exhumed:dev-without-csp',
  apply: 'serve',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace(/\s*<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i, ''),
  },
};

const shared = {
  // Property runs generate many cases; the default 5s is too tight.
  testTimeout: 30_000,
  hookTimeout: 30_000,
};

export default defineConfig({
  base: './',
  plugins: [react(), devWithoutCsp],
  worker: {
    // Module Worker (Vite's ESM worker format); worker-src 'self' covers the emitted file.
    format: 'es',
  },
  build: {
    // Never inline assets as data: URIs. img-src and font-src allow 'self' only.
    assetsInlineLimit: 0,
    // One stylesheet file, loaded by <link>; style-src 'self' forbids inline styles.
    cssCodeSplit: false,
  },
  test: {
    projects: [
      {
        // Component tests render React into jsdom.
        extends: true,
        test: {
          ...shared,
          name: 'jsdom',
          environment: 'jsdom',
          // Gives TextEncoder output the global Uint8Array realm, as in a browser.
          setupFiles: ['test/setup/jsdom-realm.ts'],
          include: ['test/**/*.test.tsx', 'test/components/**/*.test.ts'],
        },
      },
      {
        // Static, parity, model, and worker-protocol tests run under Node.
        extends: true,
        test: {
          ...shared,
          name: 'node',
          environment: 'node',
          include: ['test/**/*.test.ts'],
          exclude: ['test/components/**'],
        },
      },
    ],
  },
});
