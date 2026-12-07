import { expect, test } from '@playwright/test';

const APP_URL = process.env.INZAN_E2E_URL || 'https://admin.inzanathletics.com';
const DB_HEALTH_URL = process.env.INZAN_DB_HEALTH_URL || 'https://db.inzanathletics.com/v1/health';
const E2E_EMAIL = process.env.INZAN_E2E_EMAIL || '';
const E2E_PASSWORD = process.env.INZAN_E2E_PASSWORD || '';

test.describe('Inzan Production Smoke Suite', () => {
  test('D1 edge worker health endpoint responds 200 and primary/secondary are healthy', async ({
    request,
  }) => {
    const res = await request.get(DB_HEALTH_URL);
    expect(res.status()).toBe(200);
    const json = (await res.json()) as { ok?: boolean; circuitState?: string };
    expect(json.ok).toBe(true);
    expect(json.circuitState).toBe('CLOSED');
  });

  test('Admin web app loads cleanly with zero uncaught page errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const response = await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBe(200);

    await expect(page.locator('#root')).toBeVisible({ timeout: 15_000 });
    const html = await page.content();
    expect(html).toContain('INZAN Athletics');
    expect(pageErrors).toEqual([]);
  });

  test('Authenticated Command Palette & Packages flow (when credentials provided)', async ({
    page,
  }) => {
    test.skip(!E2E_EMAIL || !E2E_PASSWORD, 'Set INZAN_E2E_EMAIL and INZAN_E2E_PASSWORD to run authenticated UI smoke.');

    await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
    const emailInput = page.locator('input[type="email"]').first();
    const passInput = page.locator('input[type="password"]').first();
    if (await emailInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      await emailInput.fill(E2E_EMAIL);
      await passInput.fill(E2E_PASSWORD);
      await page.getByRole('button', { name: /sign in|login/i }).first().click();
    }

    await page.waitForSelector('input[aria-label="Search explicitly by ID"]', { timeout: 25_000 });

    // 1. Open Ctrl+K palette & verify instant search shows results or clean loading
    await page.keyboard.press('Control+k');
    const paletteInput = page.getByPlaceholder(/search entire system/i);
    await expect(paletteInput).toBeVisible();
    await paletteInput.fill('6m');
    await expect(page.getByText(/Packages/i).first()).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press('Escape');
  });
});
