import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

// CX-16: Dictionary (DIC-01..06) and the status strip (CX-07).
test.describe('dictionary', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('add, duplicate error, edit and delete a topic', async ({ page }) => {
    const name = `E2E Topic ${Date.now()}`;
    await page.goto('/cx-feedback/dictionaries');
    await expect(page.getByRole('group', { name: 'Analysis status' })).toContainText('Analysed');
    await expect(page.getByText('Changes apply only to reviews analysed after the change')).toBeVisible();

    await page.getByRole('button', { name: '+ Add topic' }).click();
    const dialog = page.locator('[data-cx-topic-dialog]');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Topic name').fill('communication');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.locator('[data-cx-error="name"]')).toHaveText('A topic with this name already exists');

    await dialog.getByLabel('Topic name').fill(name);
    await dialog.getByLabel(/Description/).fill('Created by the e2e suite.');
    await dialog.getByLabel(/Keyword examples/).fill('e2e phrase');
    await page.keyboard.press('Enter');
    await expect(dialog.locator('.pos-cx-tag')).toHaveText(/e2e phrase/);
    await Promise.all([page.waitForNavigation(), dialog.getByRole('button', { name: 'Save' }).click()]);
    const row = page.locator('[data-cx-topic-row]', { hasText: name });
    await expect(row).toContainText('e2e phrase');

    // search by name
    await page.fill('#cx-dict-search', name.toLowerCase());
    await expect(page.locator('[data-cx-topic-row]:visible')).toHaveCount(1);

    await row.getByRole('button', { name: /Edit/ }).click();
    await expect(dialog.getByLabel('Topic name')).toHaveValue(name);
    await dialog.getByLabel('Topic name').fill(`${name} edited`);
    await Promise.all([page.waitForNavigation(), dialog.getByRole('button', { name: 'Save' }).click()]);
    const edited = page.locator('[data-cx-topic-row]', { hasText: `${name} edited` });
    await expect(edited).toBeVisible();

    await edited.getByRole('button', { name: /Delete/ }).click();
    const del = page.locator('[data-cx-delete-dialog]');
    await expect(del).toContainText(`Delete topic “${name} edited”?`);
    await Promise.all([page.waitForNavigation(), del.getByRole('button', { name: 'Delete' }).click()]);
    await expect(page.locator('[data-cx-topic-row]', { hasText: `${name} edited` })).toHaveCount(0);
  });

  test('retry failed: button, CSRF form and toast', async ({ page }) => {
    // The real endpoint would queue a live AI call per failed review: answer it here instead
    // (the endpoint itself is covered by the analysis unit tests).
    let posted = '';
    await page.route('**/cx-feedback/analysis/retry', async (route) => {
      posted = route.request().postData() || '';
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"queued":true}' });
    });
    await page.goto('/cx-feedback/dictionaries');
    const retry = page.getByRole('button', { name: 'Retry failed' });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(page.locator('[data-cx-toast]')).toContainText('queued');
    expect(posted).toMatch(/authenticity_token/);
  });

  test('topic endpoint refuses a POST without the CSRF token', async ({ page }) => {
    await page.goto('/cx-feedback/dictionaries');
    const res = await page.request.post('/cx-feedback/dictionary/topics', { form: { op: 'create', name: 'No CSRF', respond: 'json' } });
    expect([404, 422]).toContain(res.status());
    await page.goto('/cx-feedback/dictionaries');
    await expect(page.locator('[data-cx-topic-row]', { hasText: 'No CSRF' })).toHaveCount(0);
  });
});
