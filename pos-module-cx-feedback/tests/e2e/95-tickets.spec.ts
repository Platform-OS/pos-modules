import { test, expect, BrowserContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execSync } from 'child_process';
import { signIn, S, E2E } from './helpers';

// CX-55 / CX-57 / CX-59: ticket UI. cx-dev has no Support Desk; the example app's stand-in hooks
// (app/lib/hooks/hook_cx_feedback_ticket_*) answer only when the cookie cx_fake_support=1 is set,
// so the other specs keep seeing an instance without Support.
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const ENV = process.env.MPKIT_URL ? 'ci' : 'cx-dev';

function resetTickets() {
  execSync(`pos-cli exec liquid ${ENV} "{% function r = 'cx_test/tickets_e2e_reset' %}{{ r }}"`, { stdio: 'pipe' });
}
async function fakeSupport(context: BrowserContext, baseURL: string | undefined) {
  const url = new URL(baseURL || 'https://cx-dev.staging.oregon.platform-os.com');
  await context.addCookies([{ name: 'cx_fake_support', value: '1', domain: url.hostname, path: '/' }]);
}

test.describe('tickets', () => {
  test.beforeAll(() => { resetTickets(); });
  test.afterAll(() => { resetTickets(); });
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('without Support Desk: no ticket UI anywhere', async ({ page }) => {
    await page.goto(E2E);
    await expect(page.locator('[data-cx-card]').first()).toBeVisible();
    await expect(page.locator('[data-cx-ticket-open], [data-cx-ticket-badge], [data-cx-ticket-dialog]')).toHaveCount(0);
    await expect(page.locator('input[name="ticket"]')).toHaveCount(0);
    await page.goto(`${S}/settings`);
    await expect(page.locator('[data-cx-ticket-rules]')).toHaveCount(0);
    const r = await page.goto(`${S}/rules/new`);
    expect(r?.status()).toBe(404);
  });

  test('Create ticket dialog, badge, no duplicate, Ticket filter; axe', async ({ page, context, baseURL }) => {
    await fakeSupport(context, baseURL);
    await page.goto(E2E);
    const card = page.locator('[data-cx-card]').filter({ has: page.locator('[data-cx-ticket-open]') }).first();
    const cardId = (await card.getAttribute('id'))!.replace('cx-review-', '');
    await card.locator('[data-cx-ticket-open]').click();
    const dialog = page.getByRole('dialog', { name: 'Create a Support ticket' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Department')).toHaveValue('fake-tp');
    await expect(dialog.getByLabel('Priority')).toHaveValue('p1');
    await expect(dialog.getByLabel('Customer')).toContainText('Internal: no email to the customer');
    await expect(dialog.locator('[data-cx-ticket-subject]')).toContainText('★');
    await expect(dialog.locator('[data-cx-ticket-tags]')).toContainText('cx-review');
    const axe = await new AxeBuilder({ page }).include('[data-cx-ticket-dialog]').withTags(WCAG).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    await dialog.getByLabel('Category').selectOption('conduct');
    await dialog.getByRole('button', { name: 'Create ticket' }).click();
    await expect(dialog).toBeHidden();
    const badge = page.locator(`#cx-ticket-${cardId} [data-cx-ticket-badge]`);
    await expect(badge).toHaveText(`Ticket #9${cardId} · New`);
    await expect(badge).toHaveAttribute('href', `https://support.example.com/support-desk/tickets/fake-${cardId}`);
    await expect(page.locator('[data-cx-toast]')).toContainText(`Ticket #9${cardId} created in TP oversight`);

    // after a reload the card shows the badge; a second create answers the same ticket
    await page.reload();
    await expect(page.locator(`#cx-ticket-${cardId} [data-cx-ticket-badge]`)).toHaveText(`Ticket #9${cardId} · New`);
    const token = await page.locator('[data-cx-ticket-dialog] input[name=authenticity_token]').inputValue();
    const again = await page.request.post(`${S}/tickets`, { form: { authenticity_token: token, review_id: cardId, department_id: 'fake-tp', priority: 'p1', respond: 'json' } });
    const body = await again.json();
    expect(body.valid).toBe(true);
    expect(body.existing).toBe(true);
    expect(body.link.ticket_number).toBe(`9${cardId}`);
    // Ticket filter
    await page.getByRole('radio', { name: 'Has a ticket' }).check();
    await expect(page).toHaveURL(/ticket=yes/);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.locator('[data-cx-card]')).toHaveCount(1);
    await expect(page.locator(`#cx-review-${cardId}`)).toBeVisible();
    await page.getByRole('radio', { name: 'No ticket' }).check();
    await expect(page).toHaveURL(/ticket=no/);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.locator(`#cx-review-${cardId}`)).toHaveCount(0);

    // CSRF is required (the platform also drops the session: keep this last)
    const noCsrf = await page.request.post(`${S}/tickets`, { form: { review_id: cardId, respond: 'json' } });
    expect([404, 422]).toContain(noCsrf.status());
  });

  test('ticket rules: create, list, switch off, edit, delete; axe', async ({ page, context, baseURL }) => {
    await fakeSupport(context, baseURL);
    await page.goto(`${S}/settings`);
    const section = page.locator('[data-cx-ticket-rules]');
    await expect(section.getByRole('heading', { name: 'Support ticket rules' })).toBeVisible();
    await section.getByRole('link', { name: '+ New ticket rule' }).click();
    await expect(page).toHaveURL(`${S}/rules/new`);
    await expect(page.getByRole('heading', { level: 1, name: 'New ticket rule' })).toBeVisible();
    await expect(page.getByLabel('Department')).toHaveValue('fake-tp');
    await expect(page.getByLabel('Priority')).toHaveValue('p1');

    // validation: name required
    await page.getByRole('button', { name: 'Save rule' }).click();
    await expect(page.getByRole('alert').first()).toContainText('not saved');
    await expect(page.locator('#cx-rule-name')).toHaveAttribute('aria-invalid', 'true');

    await page.locator('#cx-rule-name').fill('E2E Low scores');
    await page.getByRole('checkbox', { name: '1 star' }).check();
    await page.getByRole('checkbox', { name: '2 stars' }).check();
    await expect(page.locator('[data-cxf-sentence]')).toContainText('score is 1 or 2');
    await expect(page.locator('[data-cx-rule-count]')).toHaveText(/^\d+ reviews?$/);
    await page.getByLabel('Category').selectOption('inspection_quality');
    const axe = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    await page.getByRole('button', { name: 'Save rule' }).click();
    await expect(page).toHaveURL(new RegExp(`${S}/settings\\?rule=saved`));
    await expect(page.getByRole('status').filter({ hasText: 'Rule saved' })).toBeVisible();

    const row = page.locator('[data-cx-rule]').filter({ hasText: 'E2E Low scores' });
    await expect(row).toContainText('score is 1 or 2');
    await expect(row).toContainText('Creates a P1 ticket in TP oversight, category Inspection quality');
    const toggle = row.getByRole('switch', { name: 'Enabled: E2E Low scores' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(page.locator('[data-cx-rule]').filter({ hasText: 'E2E Low scores' }).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    const axe2 = await new AxeBuilder({ page }).include('[data-cx-ticket-rules]').withTags(WCAG).analyze();
    expect(axe2.violations.map((v) => v.id)).toEqual([]);

    // duplicate name refused
    await page.locator('[data-cx-ticket-rules]').getByRole('link', { name: '+ New ticket rule' }).click();
    await page.locator('#cx-rule-name').fill('e2e low SCORES');
    await page.getByRole('button', { name: 'Save rule' }).click();
    await expect(page.locator('#cx-rule-name-err')).toContainText('already used');

    // edit, then delete with confirmation
    await page.goto(`${S}/settings`);
    await page.locator('[data-cx-rule]').filter({ hasText: 'E2E Low scores' }).getByRole('link', { name: 'Edit E2E Low scores' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'E2E Low scores' })).toBeVisible();
    await expect(page.getByLabel('Enabled')).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: '2 stars' })).toBeChecked();
    page.once('dialog', (d) => d.dismiss());
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'E2E Low scores' })).toBeVisible();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(new RegExp(`${S}/settings\\?rule=deleted`));
    await expect(page.locator('[data-cx-rule]').filter({ hasText: 'E2E Low scores' })).toHaveCount(0);
  });
});
