import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn } from './helpers';

// CX-53: New survey (prototype S10); CX-54: Dictionaries "Used by" and the Support starter
// topics offer. Surveys created here have keys e2e-new-…; the seed reset deletes them.
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('new survey', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('form: support default fields, live preview, validation; axe', async ({ page }) => {
    await page.goto('/cx-feedback/surveys');
    await page.getByRole('link', { name: '+ New survey' }).click();
    await expect(page).toHaveURL('/cx-feedback/surveys/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New survey' })).toBeVisible();
    for (const key of ['department', 'agent', 'category', 'priority', 'sla_met']) {
      await expect(page.getByLabel(`Label of ${key}`)).toBeVisible();
    }
    await expect(page.getByLabel('Scale')).toBeDisabled();

    const preview = page.locator('[data-cx-preview-out="question"]');
    await expect(preview).toHaveText('How did we do on your request?');
    await page.getByLabel('Rating question').fill('How was your visit?');
    await expect(preview).toHaveText('How was your visit?');
    await page.getByLabel('Low label (1)').fill('Awful');
    await expect(page.locator('[data-cx-preview-out="label_low"]')).toHaveText('Awful');

    const axe = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);

    await page.getByLabel('Rating question').fill('');
    await page.getByRole('button', { name: 'Publish survey' }).click();
    await expect(page.getByRole('alert')).toContainText('not saved');
    await expect(page.locator('#cx-n-name-err')).toContainText('is required');
    await expect(page.locator('#cx-n-question-err')).toContainText('is required');
    await expect(page.locator('#cx-n-name')).toHaveAttribute('aria-invalid', 'true');
  });

  test('publish and save draft; unique key from the name', async ({ page }) => {
    await page.goto('/cx-feedback/surveys/new');
    await page.locator('#cx-n-name').fill('E2E New Survey');
    await page.getByLabel('Rating question').fill('How did we do?');
    await page.getByLabel('Use SLA met as filter').uncheck();
    await page.getByRole('button', { name: 'Publish survey' }).click();
    await expect(page).toHaveURL(/\/cx-feedback\/surveys\?created=e2e-new-survey$/);
    await expect(page.getByRole('status')).toContainText('published');
    const card = page.locator('[data-cx-survey-card]', { hasText: 'E2E New Survey' });
    await expect(card).toHaveCount(1);

    await page.goto('/cx-feedback/surveys/e2e-new-survey/settings');
    await expect(page.getByRole('radio', { name: /Live/ })).toBeChecked();
    await expect(page.getByLabel('Use SLA met as filter')).not.toBeChecked();
    await expect(page.getByLabel('Use Agent as filter')).toBeChecked();

    await page.goto('/cx-feedback/surveys/new');
    await page.locator('#cx-n-name').fill('E2E New Survey');
    await page.getByLabel('Rating question').fill('How did we do?');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page).toHaveURL(/created=e2e-new-survey-2$/);
    await expect(page.getByRole('status')).toContainText('Draft saved');
    await page.goto('/cx-feedback/surveys/e2e-new-survey-2/settings');
    await expect(page.getByRole('radio', { name: /Draft/ })).toBeChecked();
  });

  test('POST without the CSRF token is refused', async ({ page }) => {
    await page.goto('/cx-feedback/surveys/new');
    const res = await page.request.post('/cx-feedback/surveys/new', { form: { 'survey[name]': 'E2E New Hacked', 'survey[question]': 'Q', intent: 'publish' } });
    expect([404, 422]).toContain(res.status());
    await signIn(page);
    await page.goto('/cx-feedback/surveys');
    await expect(page.locator('[data-cx-survey-card]', { hasText: 'E2E New Hacked' })).toHaveCount(0);
  });
});

test.describe('dictionaries (CX-54)', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('Used by line and the Support starter topics offer; axe', async ({ page }) => {
    await page.goto('/cx-feedback/dictionaries');
    const used = page.locator('[data-cx-used-by]');
    await expect(used).toContainText('Used by:');
    await expect(used).toContainText('E2E Support feedback');
    // a native survey exists (e2e-support) and the starter topics were never added on cx-dev
    const offer = page.locator('[data-cx-starter-offer]');
    await expect(offer).toBeVisible();
    await expect(offer.getByRole('button', { name: 'Add starter topics' })).toBeVisible();
    await page.goto('/cx-feedback/surveys');
    await expect(page.locator('[data-cx-starter-offer]')).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });

  test('starter endpoint refuses a POST without the CSRF token', async ({ page }) => {
    await page.goto('/cx-feedback/dictionaries');
    const res = await page.request.post('/cx-feedback/dictionaries/starter', { form: { back: 'dictionaries' } });
    expect([404, 422]).toContain(res.status());
    await signIn(page);
    await page.goto('/cx-feedback/dictionaries');
    await expect(page.locator('[data-cx-starter-offer]')).toBeVisible();
  });
});
