import { test, expect } from '@playwright/test';
import { signIn, E2E, kpi, waitForSwap } from './helpers';

// CX-12, CX-13: Reviews page (REV-01..15).
test.describe('reviews page', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('lists every review once with infinite scroll, newest first', async ({ page }) => {
    await page.goto(E2E);
    await expect(page.locator('[data-cx-total]')).toHaveText('45 reviews');
    expect(await kpi(page, 'reviews')).toBe('45');
    await expect(page.locator('[data-cx-card]')).toHaveCount(20);
    for (let i = 0; i < 6; i++) {
      await page.locator('[data-cx-pager]').last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(800);
    }
    await expect(page.getByText('You have reached the end')).toBeVisible({ timeout: 15_000 });
    const ids = await page.locator('[data-cx-card]').evaluateAll((els) => els.map((e) => e.id));
    expect(ids.length).toBe(45);
    expect(new Set(ids).size).toBe(45);
  });

  test('score filter, search and URL state', async ({ page, context }) => {
    await page.goto(E2E);
    await page.locator('#cx-f-score-5').check();
    await waitForSwap(page, 'score[]=5');
    await expect(page.locator('[data-cx-total]')).toHaveText('9 reviews');
    expect(await kpi(page, 'avg')).toBe('5.0 ★');
    await expect(page.locator('.pos-cx-listhead')).toContainText('Score 5');

    await page.locator('#cx-f-score-5').uncheck();
    await waitForSwap(page, 'agency[]=e2e-b');
    await page.fill('#cx-search', 'hidden fees');
    await waitForSwap(page, 'q=hidden');
    await expect(page.locator('[data-cx-total]')).toHaveText('6 reviews');
    await expect(page.locator('.pos-cx-listhead')).toContainText('Search: “hidden fees”');

    // the URL alone restores the view
    const other = await context.newPage();
    await other.goto(page.url());
    await expect(other.locator('[data-cx-total]')).toHaveText('6 reviews');
    await expect(other.locator('#cx-search')).toHaveValue('hidden fees');
  });

  test('sentiment and properties filters, clear all, empty state', async ({ page }) => {
    await page.goto(`${E2E}&prop[ward][]=2&sentiment[]=negative`);
    const total = await page.locator('[data-cx-total]').textContent();
    expect(Number(total?.split(' ')[0])).toBeGreaterThan(0);
    await expect(page.locator('.pos-cx-listhead')).toContainText('Ward: 2');
    for (const card of await page.locator('[data-cx-card]').all()) {
      await expect(card.locator('.pos-cx-chip--negative').first()).toBeVisible();
    }
    await page.goto(`${E2E}&q=zzzz-no-match`);
    await expect(page.getByText('No reviews match these filters')).toBeVisible();
    await page.getByRole('link', { name: 'Clear all' }).last().click();
    await expect(page).toHaveURL(/\/cx-feedback\/surveys\/inspection_reviews\/reviews$/);
  });

  test('card: properties toggle, chip tooltip, states, XSS as text', async ({ page }) => {
    await page.goto(`${E2E}&q=e2e+customer+1`);
    const xss = page.locator('[data-cx-card]', { hasText: 'XSS check' });
    await expect(xss.locator('.pos-cx-comment')).toContainText('<script>window.cxXss=1</script><b>bold</b>');
    expect(await page.evaluate(() => (window as any).cxXss)).toBeUndefined();
    await expect(xss.locator('.pos-cx-comment b, .pos-cx-comment script')).toHaveCount(0);

    const details = xss.locator('details.pos-cx-props');
    await expect(details).not.toHaveAttribute('open', '');
    await expect(details.locator('dl')).toBeHidden();
    await details.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(details.locator('dl')).toBeVisible();
    await expect(details.locator('dl')).toContainText('Ward');

    const chip = xss.locator('.pos-cx-chip').first();
    await chip.focus();
    await expect(chip.locator('.pos-cx-tip')).toBeVisible();

    await page.goto(`${E2E}&q=e2e+customer+2`);
    await expect(page.getByText('Analysing topics… (refresh in a few seconds)').first()).toBeVisible();
    await page.goto(`${E2E}&q=e2e+customer+3`);
    await expect(page.getByText('Topics could not be analysed').first()).toBeVisible();
    await page.goto(`${E2E}&q=e2e+customer+4`);
    await expect(page.getByText('No comment').first()).toBeVisible();
  });

  test('embed mode has no module bar and keeps embed on links', async ({ page }) => {
    await page.goto(`${E2E}&embed=1`);
    await expect(page.locator('.pos-cx-shell')).toHaveCount(0);
    await expect(page.locator('body')).toHaveClass(/pos-cx-embed/);
    await expect(page.locator('#pos-cx-filters input[name=embed]')).toHaveValue('1');
    await page.locator('#cx-f-score-4').check();
    await waitForSwap(page, 'score[]=4');
    expect(page.url()).toContain('embed=1');
  });
});

test.describe('reviews access', () => {
  test('a signed-in user without access gets 404', async ({ page }) => {
    await signIn(page, 'other');
    const res = await page.goto('/cx-feedback/reviews');
    expect(res?.status()).toBe(404);
  });
  test('anonymous gets 404 on every page', async ({ request }) => {
    for (const p of ['/cx-feedback/reviews', '/cx-feedback/reviews/items', '/cx-feedback/analytics/drivers', '/cx-feedback/analytics/trends', '/cx-feedback/dictionary', '/cx-feedback/reviews/values.json?kind=agency', '/cx-feedback', '/cx-feedback/dictionaries', '/cx-feedback/surveys/inspection_reviews/reviews', '/cx-feedback/surveys/inspection_reviews/analytics', '/cx-feedback/surveys/inspection_reviews/drivers', '/cx-feedback/surveys', '/cx-feedback/surveys/new']) {
      expect((await request.get(p)).status(), p).toBe(404);
    }
  });
});
