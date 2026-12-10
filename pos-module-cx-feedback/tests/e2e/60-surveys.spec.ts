import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn, kpi, S } from './helpers';

// CX-50: Surveys list (prototype S1, without the dashed New survey card).
test.describe('surveys list', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('cards, header button, keyboard and axe', async ({ page }) => {
    await page.goto('/cx-feedback/surveys');
    await expect(page.getByRole('heading', { level: 1, name: 'Surveys' })).toBeVisible();
    await expect(page.getByRole('link', { name: '+ New survey' })).toHaveAttribute('href', '/cx-feedback/surveys/new');
    await expect(page.locator('.pos-cx-shell').getByRole('link', { name: 'Surveys' })).toHaveAttribute('aria-current', 'page');
    const card = page.locator('[data-cx-survey-card="inspection_reviews"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('vs previous 30 days');
    await expect(card).toContainText('Scale 1–5');

    const axe = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ') + ' ' + n.failureSummary).join(' | ')}`)).toEqual([]);

    // keyboard: Tab reaches the card, Enter opens the survey
    await card.focus();
    await expect(card).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${S}/reviews$`));
  });

  test('card numbers equal the survey Reviews totals', async ({ page }) => {
    await page.goto('/cx-feedback/surveys');
    const card = page.locator('[data-cx-survey-card="inspection_reviews"]');
    const count = (await card.locator('[data-cx-card-kpi="reviews"]').textContent())?.trim();
    const avg = (await card.locator('[data-cx-card-kpi="avg"]').textContent())?.trim();
    await page.goto(`${S}/reviews?range=all`);
    expect(await kpi(page, 'reviews')).toBe(count);
    expect((await kpi(page, 'avg'))?.replace(' ★', '')).toBe(avg);
  });

  test('embed keeps embed=1 on cards and the button; New survey placeholder', async ({ page }) => {
    await page.goto('/cx-feedback/surveys?embed=1');
    await expect(page.locator('.pos-cx-shell')).toHaveCount(0);
    await expect(page.locator('[data-cx-survey-card="inspection_reviews"]')).toHaveAttribute('href', /reviews\?embed=1$/);
    await page.getByRole('link', { name: '+ New survey' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New survey' })).toBeVisible();
  });
});
