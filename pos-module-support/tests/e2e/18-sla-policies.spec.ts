// Settings → SLA and hours (UX review, Option A): a list of policies with where
// each is used, an editor per policy on its own URL with plain-language hints
// and an unsaved-changes note, and a New policy dialog that copies a policy.
import { test, expect } from '@playwright/test';
import { choose, contextFor, desk, unique, users } from './helpers';

test('S1. the list shows each policy, the default and where it is used', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.superadmin);
  await page.goto(desk('/support-desk/settings/sla'));
  const first = page.locator('.pos-support-sla-list tbody tr').first();
  await expect(first.locator('.pos-tag')).toHaveText(/Default/);
  await expect(first).toContainText('Fallback for any department without its own policy');
  await expect(page.locator('a.pos-button-primary[data-support-sla-new]')).toHaveText(/New policy/);
  await expect(page.locator('.pos-support-step a[href="/support-desk/settings/departments"]')).toBeVisible();
  // Edit opens the policy on its own page, with a way back
  await first.locator('a', { hasText: 'Edit' }).click();
  await expect(page).toHaveURL(/\/support-desk\/settings\/sla\/\d+$/);
  await page.click('.pos-support-crumbs a[href="/support-desk/settings/sla"]');
  await expect(page).toHaveURL(/\/support-desk\/settings\/sla$/);
  // old ?edit= links still open the editor
  const id = (await first.locator('th a').getAttribute('href'))!.split('/').pop();
  await page.goto(desk(`/support-desk/settings/sla?edit=${id}`));
  await expect(page).toHaveURL(new RegExp(`/support-desk/settings/sla/${id}$`));
  await context.close();
});

test('S2. the default policy cannot be deleted, and says why', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.superadmin);
  await page.goto(desk('/support-desk/settings/sla'));
  await page.locator('.pos-support-sla-list tbody tr').first().locator('th a').click();
  const del = page.locator('.pos-support-sla-head button', { hasText: 'Delete' });
  await expect(del).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#sla-delete-why')).toContainText("can't be deleted");
  await expect(page.locator('.pos-support-sla-head p')).toContainText('any department without its own policy');
  await context.close();
});

test('S3. New policy: a modal dialog, copy a policy, edit with hints, save, delete', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.superadmin);
  await page.goto(desk('/support-desk/settings/sla'));
  const opener = page.locator('a.pos-button-primary[data-support-sla-new]');
  await opener.click();
  const dialog = page.locator('#sla-new');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.matches(':modal'))).toBe(true);
  await expect(page.locator('#sla-new-name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  const name = unique('E2E policy');
  await opener.click();
  await page.fill('#sla-new-name', name);
  await dialog.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/\/support-desk\/settings\/sla\/\d+$/);
  await expect(page.locator('h1')).toContainText(name);
  await expect(page.locator('.pos-support-sla-head p')).toContainText('Not used by any department yet');

  // hints follow the field; the working day comes from the policy's hours
  const day = Number(await page.locator('[data-support-sla-day]').first().textContent());
  await choose(page, '#p2_hours', 'business');
  await page.fill('#p2_first', String(day > 0 ? day * 3 : 4320));
  await expect(page.locator('#p2_first-hint')).toHaveText(day > 0 ? '= 3 working days' : '= 3 days');
  await page.fill('#p2_first', '');
  await expect(page.locator('#p2_first-hint')).toHaveText('No target');
  await page.fill('#p2_first', '90');
  await expect(page.locator('#p2_first-hint')).toHaveText('= 1 hour 30 min');
  await expect(page.locator('[data-support-sla-dirty]')).toContainText('Unsaved changes');

  await page.click('button:has-text("Save policy")');
  await expect(page).toHaveURL(/\/support-desk\/settings\/sla\/\d+$/);
  await expect(page.locator('#p2_first')).toHaveValue('90');
  await expect(page.locator('[data-support-sla-dirty] > span')).toBeHidden();

  // unused: Delete works (the confirm is accepted by contextFor)
  await page.locator('.pos-support-sla-head button', { hasText: 'Delete' }).click();
  await expect(page).toHaveURL(/\/support-desk\/settings\/sla$/);
  await expect(page.locator('.pos-support-sla-list')).not.toContainText(name);
  await context.close();
});

test('S4. Duplicate opens the dialog with the policy chosen and a name to change', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.superadmin);
  await page.goto(desk('/support-desk/settings/sla'));
  const first = page.locator('.pos-support-sla-list tbody tr').first();
  const source = (await first.locator('th a').textContent())!.trim();
  await first.locator('a', { hasText: 'Duplicate' }).click();
  await expect(page.locator('#sla-new')).toBeVisible();
  await expect(page.locator('#sla-new-name')).toHaveValue(`Copy of ${source}`);
  expect(await page.locator('#sla-new-copy').evaluate((s: HTMLSelectElement) => s.selectedOptions[0].text)).toBe(source);
  // Start blank turns the copy picker off
  await page.check('#sla-new input[value="blank"]');
  await expect(page.locator('#sla-new-copy')).toBeDisabled();
  await context.close();
});

test('S5. without JavaScript the dialog opens in the page', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.superadmin, { javaScriptEnabled: false });
  await page.goto(desk('/support-desk/settings/sla?new=1'));
  await expect(page.locator('#sla-new')).toBeVisible();
  await expect(page.locator('#sla-new-name')).toBeVisible();
  await context.close();
});
