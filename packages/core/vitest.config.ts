import { defineConfig } from 'vitest/config';

// Default run: the whole suite under Node, and the golden-file test again under the edge
// runtime (@edge-runtime/vm). The browser target is a separate config, vitest.browser.config.ts,
// because it needs a Playwright browser download (`npm run test:browser`).
const shared = {
  // Property runs generate many cases; the default 5s is too tight.
  testTimeout: 30_000,
  hookTimeout: 30_000,
};

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          ...shared,
          name: 'node',
          environment: 'node',
          include: ['test/**/*.test.ts'],
          // Supplies file texts to static tests so no test imports node:*; the second entry
          // rewrites golden files when UPDATE_GOLDEN=1.
          globalSetup: ['./vitest.global-setup.ts', './vitest.golden-setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          ...shared,
          name: 'edge',
          environment: 'edge-runtime',
          include: ['test/golden/**/*.test.ts'],
        },
      },
    ],
  },
});
