import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn, kpi, S } from './helpers';

// CX-51: survey header and tabs, survey-scoped filters and cards, By agent (prototype S2–S4, S7–S9).
// Seed: tests/e2e/seed-e2e.sh part "support" (12 answers in the native survey e2e-support).
const SUP = '/cx-feedback/surveys/e2e-support';
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function axeIds(page) {
  const r = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.describe('survey pages', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('header, survey filters and cards of a native survey; axe', async ({ page }) => {
    await page.goto(`${SUP}/reviews?range=7d`);
    await expect(page.getByRole('heading', { level: 1, name: 'E2E Support feedback' })).toBeVisible();
    await expect(page.locator('[data-cx-survey-meta]')).toContainText('12 responses');
    await expect(page.locator('.pos-cx-survey-meta')).toContainText('Native');
    await expect(page.getByRole('link', { name: 'Survey settings' })).toHaveAttribute('href', `${SUP}/settings`);
    expect(await kpi(page, 'reviews')).toBe('12');
    // survey fields as filters, no Agency (a column of imported surveys)
    await expect(page.locator('#cx-f-agency')).toHaveCount(0);
    for (const label of ['Department', 'Agent', 'Category']) {
      await expect(page.locator('#pos-cx-filters .pos-cx-label', { hasText: label }).first()).toBeVisible();
    }
    // meta line: Department · Agent · Category
    const meta = page.locator('[data-cx-card] .pos-cx-meta').first();
    await expect(meta).toContainText('Department: E2E');
    await expect(meta).toContainText('Agent: E2E');
    await expect(meta).toContainText('Category:');
    expect(await axeIds(page)).toEqual([]);
  });

  test('switching surveys never shows the other survey data', async ({ page }) => {
    await page.goto(`${SUP}/reviews?range=all&q=E2E+support+answer`);
    expect(await kpi(page, 'reviews')).toBe('12');
    await page.goto(`${S}/reviews?range=all&q=E2E+support+answer`);
    await expect(page.getByText('No reviews match these filters')).toBeVisible();
    await page.goto(`${S}/reviews?range=7d&agency[]=e2e-a&agency[]=e2e-b`);
    await expect(page.locator('[data-cx-card] .pos-cx-meta', { hasText: 'Department:' })).toHaveCount(0);
    await page.goto(`${S}/analytics?range=7d`);
    await expect(page.getByRole('heading', { name: /^By agent/ })).toHaveCount(0);
    await page.goto(`${SUP}/drivers?range=7d`);
    await expect(page.locator('#cx-a-agency')).toHaveCount(0);
  });

  test('a shared link reopens the same tab and filters', async ({ page, context }) => {
    const url = `${SUP}/analytics?range=7d&prop%5Bagent%5D%5B%5D=E2E+Tom&group=week`;
    const other = await context.newPage();
    await other.goto(url);
    await expect(other.getByRole('navigation', { name: 'Survey views' }).getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');
    await expect(other.locator('input[name="prop[agent][]"][value="E2E Tom"]')).toBeChecked();
    await expect(other.locator('#cx-a-group-week')).toBeChecked();
    // tabs keep the survey field filter
    await expect(other.getByRole('navigation', { name: 'Survey views' }).getByRole('link', { name: 'Reviews' })).toHaveAttribute('href', /prop%5Bagent%5D%5B%5D=E2E\+Tom/);
  });

  test('By agent: rows, sorting, row click filters; axe', async ({ page }) => {
    await page.goto(`${SUP}/analytics?range=7d`);
    const table = page.locator('table[data-cx-sortable]');
    await expect(table.locator('tbody tr')).toHaveCount(3);
    const total = await table.locator('tbody tr td:nth-child(2)').evaluateAll((tds) => tds.reduce((s, td) => s + Number(td.textContent), 0));
    expect(total).toBe(12);
    expect(await axeIds(page)).toEqual([]);

    const avgHead = table.locator('th', { hasText: 'Avg score' });
    await avgHead.getByRole('button').click();
    await expect(avgHead).toHaveAttribute('aria-sort', 'descending');
    const desc = await table.locator('tbody tr td:nth-child(3)').allTextContents();
    expect(desc.map(Number)).toEqual([...desc.map(Number)].sort((a, b) => b - a));
    await avgHead.getByRole('button').click();
    await expect(avgHead).toHaveAttribute('aria-sort', 'ascending');

    // clicking the row (not the link) filters by that agent
    const row = table.locator('tbody tr', { hasText: 'E2E Mia' });
    await row.locator('td').nth(1).click();
    await expect(page).toHaveURL(/prop%5Bagent%5D%5B%5D=E2E\+Mia/);
    await expect(page.locator('table[data-cx-sortable] tbody tr')).toHaveCount(1);
    await expect(page.locator('input[name="prop[agent][]"][value="E2E Mia"]')).toBeChecked();
  });
});
