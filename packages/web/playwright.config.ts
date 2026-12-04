// Playwright launch settings shared by the e2e global setup and the e2e specs.
// The `playwright` package is the browser-automation library only. It has no test runner, so the
// specs run under vitest (see vitest.e2e.config.ts). This module is plain data, not a runner config.
//
// Chromium must be present in the Playwright cache. On a fresh machine run once:
//   npx playwright install chromium
import type { LaunchOptions } from 'playwright';

export const PREVIEW_PORT = 4173;
export const baseURL = `http://127.0.0.1:${PREVIEW_PORT}/`;

export const launchOptions: LaunchOptions = {
  headless: true,
};
