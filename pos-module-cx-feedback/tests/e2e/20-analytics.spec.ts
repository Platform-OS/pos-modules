import { test, expect } from '@playwright/test';
import { signIn, waitForSwap } from './helpers';

// CX-14, CX-15: Analytics tabs (DRV-01..06, TRD-01..04).
test.describe('analytics', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('drivers: charts, agency filter in the URL, formula help, empty state', async ({ page }) => {
    await page.goto('/cx-feedback/surveys/inspection_reviews/drivers?agency[]=e2e-a');
    await expect(page.getByRole('heading', { name: /Top topics/ })).toBeVisible();
    const rows = page.locator('[data-cx-topic]');
    expect(await rows.count()).toBeGreaterThan(0);
    // sorted by mentions, descending
    const counts = await rows.evaluateAll((els) => els.map((e) => Number(e.children[1].textContent)));
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    // the hover/focus tip carries counts and %
    await rows.first().locator('.pos-cx-stack').focus();
    await expect(page.locator('.pos-cx-float')).toContainText('mentions');
    await expect(page.locator('[data-cx-share]').first()).toBeVisible();
    await expect(page.locator('#cx-prob-help')).toBeHidden();
    await page.locator('.pos-cx-help').first().focus();
    await expect(page.locator('#cx-top-help')).toBeVisible();

    await page.locator('#cx-a-agency-dd summary').click();
    await page.locator('#cx-a-agency-list input[value="e2e-b"]').check();
    await waitForSwap(page, 'agency[]=e2e-b');
    await expect(page.locator('#cx-a-agency-dd summary')).toHaveText('2 selected');

    await page.goto('/cx-feedback/surveys/inspection_reviews/drivers?from=2001-01-01&to=2001-01-02');
    await expect(page.getByText('Not enough reviews in this period')).toHaveCount(3);
  });

  test('trends: group by week and month, hover values, tabs keep filters', async ({ page }) => {
    await page.goto('/cx-feedback/surveys/inspection_reviews/analytics?range=7d&agency[]=e2e-a&agency[]=e2e-b');
    await expect(page.locator('svg.pos-cx-svg')).toHaveCount(2);
    const hits = page.locator('svg.pos-cx-svg').first().locator('.pos-cx-hit');
    await expect(hits).toHaveCount(7);
    const total = await hits.evaluateAll((els) => els.reduce((s, e) => s + Number(e.getAttribute('data-reviews')), 0));
    expect(total).toBeGreaterThan(0);
    await hits.last().focus();
    await expect(page.locator('.pos-cx-float')).toContainText('Average score');

    await page.locator('label:has(#cx-a-group-week)').click();
    await waitForSwap(page, 'group=week');
    const weeks = await page.locator('svg.pos-cx-svg').first().locator('.pos-cx-hit').count();
    expect(weeks).toBeGreaterThanOrEqual(1);
    expect(weeks).toBeLessThanOrEqual(2);

    await page.getByRole('link', { name: 'Drivers' }).click();
    await expect(page).toHaveURL(/drivers\?range=7d&agency%5B%5D=e2e-a&agency%5B%5D=e2e-b/);
  });
});
