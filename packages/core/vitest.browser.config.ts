import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Browser target for the golden-file test. Run with `npm run test:browser`. Requires the
// Chromium build that Playwright downloads: `npx playwright install chromium`.
export default defineConfig({
  test: {
    name: 'browser',
    include: ['test/golden/**/*.test.ts'],
    testTimeout: 30_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
});
