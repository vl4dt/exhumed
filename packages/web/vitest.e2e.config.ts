import { defineConfig } from 'vitest/config';

// End-to-end specs. Run with `npm run test:e2e -w @exhumed/web`. The default `npm test`
// (vite.config.ts) includes test/** only, so it never picks these up.
// Requires Chromium in the Playwright cache: `npx playwright install chromium` on a fresh machine.
export default defineConfig({
  test: {
    name: 'e2e',
    environment: 'node',
    include: ['e2e/**/*.spec.ts'],
    globalSetup: ['e2e/global-setup.ts'],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
