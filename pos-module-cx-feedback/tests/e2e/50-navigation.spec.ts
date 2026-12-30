import { test, expect } from '@playwright/test';
import { signIn, S } from './helpers';

// CX-49: survey pages, 301s from the pre-iteration-3 URLs (query string kept), embed without
// the module bar.
test.describe('navigation', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('old URLs answer 301 to the survey pages and keep the query string', async ({ page }) => {
    const cases: [string, string][] = [
      ['/cx-feedback/reviews?review=123&embed=1&agency[]=e2e-a', `${S}/reviews?review=123&embed=1&agency%5B%5D=e2e-a`],
      ['/cx-feedback/analytics/drivers?range=7d', `${S}/drivers?range=7d`],
      ['/cx-feedback/analytics/trends?group=week&embed=1', `${S}/analytics?group=week&embed=1`],
      ['/cx-feedback/analytics', `${S}/drivers`],
      ['/cx-feedback', '/cx-feedback/surveys'],
      ['/cx-feedback?embed=1', '/cx-feedback/surveys?embed=1'],
      ['/cx-feedback?review=7', `${S}/reviews?review=7`],
      ['/cx-feedback/dictionary?embed=1', '/cx-feedback/dictionaries?embed=1'],
    ];
    for (const [from, to] of cases) {
      const res = await page.request.get(from, { maxRedirects: 0 });
      expect(res.status(), from).toBe(301);
      const location = res.headers()['location'] ?? '';
      expect(location.endsWith(to), `${from} -> ${location}`).toBe(true);
    }
  });

  test('an old notification link opens the same review on the survey page', async ({ page }) => {
    await page.goto('/cx-feedback/reviews?agency[]=e2e-a&agency[]=e2e-b');
    const first = page.locator('[data-cx-card]').first();
    const id = (await first.getAttribute('id'))?.replace('cx-review-', '');
    expect(id).toMatch(/^\d+$/);
    await page.goto(`/cx-feedback/reviews?review=${id}`);
    await expect(page).toHaveURL(new RegExp(`${S}/reviews\\?review=${id}$`));
    await expect(page.locator('[data-cx-card]')).toHaveCount(1);
    await expect(page.locator(`#cx-review-${id}`)).toBeVisible();
  });

  test('survey tabs, breadcrumb and module bar', async ({ page }) => {
    await page.goto(`${S}/reviews?range=7d&agency[]=e2e-a`);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Surveys');
    const tabs = page.getByRole('navigation', { name: 'Survey views' });
    await expect(tabs.getByRole('link', { name: 'Reviews' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'Analytics' }).click();
    await expect(page).toHaveURL(/\/analytics\?range=7d&agency%5B%5D=e2e-a$/);
    await expect(page.locator('svg.pos-cx-svg')).toHaveCount(2);
    await page.getByRole('navigation', { name: 'Survey views' }).getByRole('link', { name: 'Drivers' }).click();
    await expect(page.getByRole('heading', { name: /Top topics/ })).toBeVisible();
    const bar = page.locator('.pos-cx-shell');
    await expect(bar.getByRole('link', { name: 'Surveys' })).toHaveAttribute('aria-current', 'page');
    await expect(bar.getByRole('link', { name: 'Dictionaries' })).toBeVisible();
  });

  test('embed: no module bar, tabs keep embed=1', async ({ page }) => {
    await page.goto(`${S}/drivers?embed=1`);
    await expect(page.locator('.pos-cx-shell')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Reviews' })).toHaveAttribute('href', /embed=1/);
    await page.goto('/cx-feedback/dictionaries?embed=1');
    await expect(page.locator('.pos-cx-shell')).toHaveCount(0);
  });

  test('unknown survey key is a 404', async ({ page }) => {
    const res = await page.goto('/cx-feedback/surveys/no-such-survey/reviews');
    expect(res?.status()).toBe(404);
  });
});
