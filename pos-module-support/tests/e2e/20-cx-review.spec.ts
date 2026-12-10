// CX-58: a ticket created from a CX review (prototype S13 and the S12 badge).
// CX is faked by firing the cx_feedback_ticket_create hook on the instance
// exactly as pos-module-cx-feedback does; the unit tests cx_ticket_from_review_test
// and cx_review_card_test cover the data. These check the rendered pages,
// above all that review text is escaped in the browser.
import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { HOSTILE, contextFor, desk, expectHostileInert, liquid, unique, users, watchDialogs } from './helpers';

const state = () => JSON.parse(fs.readFileSync(path.join(__dirname, '.state.json'), 'utf8'));

function createFromReview(reviewId: string, departmentId: string, customer = { name: 'Rafael Kaplan', email: 'rafael.kaplan@e2e.example' }) {
  return liquid(`{% liquid
  assign review = { "score": 2, "score_max": 5, "topics": [{ "name": "Punctuality", "sentiment": "negative" }, { "name": "Technical knowledge", "sentiment": "positive" }], "customer": { "name": null, "email": null }, "agency": "Rock Creek <b>Code</b> Consultants", "inspector": "Marcus Brennan", "project_number": "906", "properties": { "inspection_type": "Building Framing", "permit": "B2610097" }, "url": "https://cx.example.com/cx-feedback/reviews?review=906", "day": "2026-12-08" }
  assign review.customer.name = '${customer.name}'
  assign review.customer.email = '${customer.email}'
  assign review.id = '${reviewId}'
  assign review.comment = 'Late <script>window.cxPwned = 1</script><img src=x onerror="window.cxPwned = 2"> and no call'
  assign params = { "survey": { "id": "s1", "name": "Inspection reviews" }, "priority": "p1", "category": null, "rule": { "id": "r1", "name": "Low scores to E2E" }, "actor": { "type": "system", "id": null, "name": null } }
  assign params.review = review
  assign params.department_id = '${departmentId}'
  function results = 'modules/core/commands/hook/fire', hook: 'cx_feedback_ticket_create', params: params, merge_to_object: false
  echo results.first | json | html_safe
%}`);
}

test('a ticket from a CX review opens with the review card, escapes review text and shows the queue badge', async ({ browser }) => {
  const created = createFromReview(unique('e2e-review'), state().department_id);
  expect(created.valid).toBe(true);
  const { context, page } = await contextFor(browser, users.superadmin);

  await page.goto(desk(`/support-desk/tickets/${created.ticket_id}`));
  const card = page.locator('[data-support-cx-review]');
  await expect(card).toBeVisible();
  await expect(page.locator('h1')).toContainText('★2 · Rock Creek <b>Code</b> Consultants · Inspection #906');
  await expect(page.locator('.pos-support-ticket-meta')).toContainText('★ via CX review');
  // the card is the first entry of the conversation
  await expect(page.locator('.pos-support-thread > article').first()).toHaveAttribute('data-support-cx-review', '');
  await expect(card.locator('.pos-support-cx-score b')).toHaveText('2');
  await expect(card.locator('.pos-support-cx-score')).toHaveClass(/pos-support-cx-tone-negative/);
  await expect(card.locator('.pos-support-cx-chip-negative')).toContainText('Punctuality');
  await expect(card.locator('.pos-support-cx-chip-positive')).toContainText('Technical knowledge');
  await expect(card).toContainText('Marcus Brennan');
  await expect(card).toContainText('Building Framing');
  await expect(card).toContainText('B2610097');
  await expect(card.locator('a', { hasText: 'Open in CX' })).toHaveAttribute('href', 'https://cx.example.com/cx-feedback/reviews?review=906');
  // review text stays text: no script runs, no element is made from it
  await expect(card.locator('.pos-support-cx-comment')).toContainText('<script>window.cxPwned = 1</script>');
  await expect(card.locator('.pos-support-cx-comment script, .pos-support-cx-comment img')).toHaveCount(0);
  await expect(page.locator('.pos-support-cx-facts b')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cxPwned)).toBeUndefined();
  // the creation line and no customer email
  await expect(page.locator('[data-support-cx-created]')).toContainText('Rule “Low scores to E2E” created this ticket');
  await expect(page.locator('[data-support-cx-created]')).toContainText('no email was sent to the customer');
  // the CX link is on the card only, not under Engineering
  await expect(page.locator('#pos-support-side-engineering ~ p a[href*="cx.example.com"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('translation missing');
  const axe = await new AxeBuilder({ page }).include('[data-support-cx-review]').include('[data-support-cx-created]').analyze();
  expect(axe.violations).toEqual([]);

  // S12: the queue row carries the channel badge
  await page.goto(desk(`/support-desk?view=all_open&q=${created.number}`));
  const row = page.locator('tr.pos-support-row', { hasText: `#${created.number}` });
  await expect(row.locator('[data-support-via-cx]')).toHaveText('via CX review');
  await context.close();
});

// CX-65 F1: a customer name that breaks out of an attribute (the avatar's title
// and aria-label) or renders as markup stays text on the ticket page and in the
// queue row, also on a host that does not escape {{ }} output.
test('a hostile customer name from a CX review stays text on the ticket page and in the queue', async ({ browser }) => {
  const created = createFromReview(unique('e2e-review'), state().department_id, { name: HOSTILE, email: `${unique('hostile')}@e2e.example` });
  expect(created.valid).toBe(true);
  const { context, page } = await contextFor(browser, users.superadmin);
  const dialogs = watchDialogs(page);

  await page.goto(desk(`/support-desk/tickets/${created.ticket_id}`));
  await expect(page.locator('[data-support-cx-review]')).toBeVisible();
  await expectHostileInert(page, page.locator('[data-support-cx-review]'));
  await expectHostileInert(page, page.locator('.pos-support-ticket-side'));
  // the name is the avatar's title, as text
  const avatar = page.getByTitle(HOSTILE).first();
  await expect(avatar).toBeVisible();
  await avatar.hover();

  await page.goto(desk(`/support-desk?view=all_open&q=${created.number}`));
  const row = page.locator('tr.pos-support-row', { hasText: `#${created.number}` });
  await expect(row).toBeVisible();
  await expectHostileInert(page, row);
  expect(dialogs).toEqual([]);
  await context.close();
});
