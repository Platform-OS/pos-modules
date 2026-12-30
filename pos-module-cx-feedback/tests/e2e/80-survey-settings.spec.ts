import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn, S } from './helpers';

// CX-52: Survey settings (prototype S5). Uses the seeded native survey e2e-support; the seed
// restores its name, fields and status on every run.
const SUP = '/cx-feedback/surveys/e2e-support';
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('survey settings', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('imported survey: origin and scale read-only, no question texts; axe', async ({ page }) => {
    await page.goto(`${S}/reviews`);
    await page.getByRole('link', { name: 'Survey settings' }).click();
    await expect(page).toHaveURL(`${S}/settings`);
    await expect(page.getByRole('heading', { level: 1, name: 'Survey settings' })).toBeVisible();
    await expect(page.getByLabel('Origin')).toHaveAttribute('readonly', '');
    await expect(page.getByLabel('Scale')).toHaveAttribute('readonly', '');
    await expect(page.getByLabel('Rating question')).toHaveCount(0);
    // no Support Desk on cx-dev: no ticket rules section
    await expect(page.locator('[data-cx-ticket-rules]')).toHaveCount(0);
    const axe = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });

  test('rename a label and turn a filter off; close warning; validation', async ({ page }) => {
    await page.goto(`${SUP}/settings`);
    await expect(page.getByLabel('Rating question')).toHaveValue('How did we do on your request?');
    await page.getByLabel('Label of agent').fill('Support agent');
    await page.getByLabel('Use Category as filter').uncheck();
    await page.locator('button[type=submit]', { hasText: 'Save' }).click();
    await expect(page).toHaveURL(`${SUP}/settings?saved=1`);
    await expect(page.getByRole('status').filter({ hasText: 'Settings saved' })).toBeVisible();

    await page.goto(`${SUP}/reviews?range=7d`);
    await expect(page.locator('#pos-cx-filters .pos-cx-label', { hasText: 'Support agent' })).toBeVisible();
    await expect(page.locator('#pos-cx-filters .pos-cx-label', { hasText: 'Category' })).toHaveCount(0);
    await expect(page.locator('[data-cx-card] .pos-cx-meta').first()).toContainText('Support agent: E2E');
    await page.goto(`${SUP}/analytics?range=7d`);
    await expect(page.getByRole('heading', { name: 'By support agent' })).toBeVisible();

    // close warning shows only for Closed
    await page.goto(`${SUP}/settings`);
    const warning = page.locator('[data-cx-close-warning]');
    await expect(warning).toBeHidden();
    await page.getByRole('radio', { name: /Closed/ }).check();
    await expect(warning).toBeVisible();
    await page.getByRole('radio', { name: /Live/ }).check();
    await expect(warning).toBeHidden();

    // validation: a blank name and a blank question on a live survey
    await page.locator('#cx-s-name').fill('');
    await page.getByLabel('Rating question').fill('');
    await page.locator('button[type=submit]', { hasText: 'Save' }).click();
    await expect(page.getByRole('alert')).toContainText('not saved');
    await expect(page.locator('#cx-s-name')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#cx-s-question-err')).toContainText('required before the survey goes live');

    // restore
    await page.goto(`${SUP}/settings`);
    await page.getByLabel('Label of agent').fill('Agent');
    await page.getByLabel('Use Category as filter').check();
    await page.locator('button[type=submit]', { hasText: 'Save' }).click();
    await expect(page).toHaveURL(`${SUP}/settings?saved=1`);
  });

  test('POST without the CSRF token is refused', async ({ page }) => {
    await page.goto(`${SUP}/settings`);
    const res = await page.request.post(`${SUP}/settings`, { form: { 'survey[name]': 'Hacked' } });
    // 422 from the CSRF check, or 404 when the platform drops the session first
    expect([404, 422]).toContain(res.status());
    await signIn(page);
    await page.goto(`${SUP}/settings`);
    await expect(page.locator('#cx-s-name')).toHaveValue('E2E Support feedback');
  });
});
