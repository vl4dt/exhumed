// Verifies the e2e setup: the built app is served and Chromium can open it.
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseURL, launchOptions } from '../playwright.config';

describe('e2e setup', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch(launchOptions);
  });

  afterAll(async () => {
    await browser.close();
  });

  it('serves the built page with the h1 and the CSP meta tag', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(baseURL);
      await page.locator('h1').first().waitFor();
      expect(await page.locator('h1').first().textContent()).toBe('Exhumed');
      expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(1);
    } finally {
      await page.close();
    }
  });
});
