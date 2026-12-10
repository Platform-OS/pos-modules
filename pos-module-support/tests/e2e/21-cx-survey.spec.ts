// CX-63 / CX-64: the survey after close. CX is faked by the example app's
// hook_support_survey_options / hook_support_survey_invite, which answer only
// inside the request that turned them on (cx_fake.on), so each step runs in
// one `pos-cli exec liquid` call; the unit tests cx_survey_send_test and
// cx_survey_result_test cover the data. These check what leaves the desk (the
// email at the provider stub) and what agents see.
import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { HOSTILE, contentOf, contextFor, desk, expectHostileInert, liquid, recipients, unique, users, waitForStub, watchDialogs } from './helpers';

const state = () => JSON.parse(fs.readFileSync(path.join(__dirname, '.state.json'), 'utf8'));

// A closed ticket in the E2E department with one agent reply, its survey
// scheduled and sent in the same request (the delayed job then finds it sent).
export function closedAndSurveyed(email: string, subject: string, name = 'Rafael Kaplan') {
  return liquid(`{% liquid
  assign on = true
  export on, namespace: 'cx_fake'
  assign department_id = '${state().department_id}'
  assign survey_props = { "survey_enabled": true, "survey_id": "fake-survey-live", "survey_delay_minutes": 0, "survey_cap_days": 30 }
  function props = 'modules/support/helpers/props', values: survey_props
  graphql u = 'modules/support/records/update', id: department_id, properties: props
  function contact = 'modules/support/commands/contacts/find_or_create', email: '${email}', name: '${name}'
  assign object = { "channel": "email", "actor_type": "customer" }
  assign object.subject = '${subject}'
  assign object.department_id = department_id
  assign object.requester_id = contact.id
  assign object.actor_id = contact.id
  function ticket = 'modules/support/commands/tickets/create', object: object
  assign replied = { "first_replied_at": null }
  assign replied.first_replied_at = 'now' | to_time
  function props = 'modules/support/helpers/props', values: replied
  graphql u = 'modules/support/records/update', id: ticket.id, properties: props
  function ticket = 'modules/support/queries/tickets/find', id: ticket.id, number: null, member: null
  assign actor = { "type": "system", "id": null, "member": null }
  function closed = 'modules/support/commands/tickets/change_status', ticket: ticket, status_key: 'closed', actor: actor
  function scheduled = 'modules/support/commands/surveys/schedule', ticket_id: ticket.id
  function sent = 'modules/support/commands/surveys/send', ticket_id: ticket.id
  assign survey_props = { "survey_enabled": false }
  function props = 'modules/support/helpers/props', values: survey_props
  graphql u = 'modules/support/records/update', id: department_id, properties: props
  assign out = { "ticket_id": null }
  assign out.ticket_id = ticket.id
  assign out.number = ticket.number
  assign out.scheduled = scheduled
  assign out.sent = sent
  echo out | json | html_safe
%}`);
}

test('closing a ticket sends one survey email with the 1–5 links, from the department, threaded like other automatic emails', async () => {
  const email = `${unique('survey')}@e2e.example`;
  const out = closedAndSurveyed(email, 'Permit status not updating');
  expect(out.scheduled).toBe('scheduled');
  expect(out.sent).toBe('sent');
  const body = await waitForStub((b) => recipients(b).includes(email));
  expect(body.subject).toBe(`How did we do on #${out.number}?`);
  const content = contentOf(body);
  for (const score of [1, 2, 3, 4, 5]) expect(content).toContain(`https://cx.example.com/r/tok123?score=${score}`);
  expect(content).toContain('We ask at most once every 30 days');
  expect(content).not.toContain('<script');
  expect(content).not.toContain('onclick');
  expect(body.reply_to?.email).toBeTruthy();
  expect(body.headers?.['Message-ID']).toMatch(/^<support\./);
  expect(body.headers?.['Auto-Submitted']).toBe('auto-replied');
  // only one survey email for this person
  await new Promise((r) => setTimeout(r, 5000));
  const { stubBodies } = await import('./helpers');
  expect(stubBodies().filter((b) => recipients(b).includes(email)).length).toBe(1);
});

// CX saves an answer and fires cx_feedback_response_saved, as CX does.
function answer(ticketId: string, score: number, comment: string) {
  return liquid(`{% liquid
  assign params = { "survey_id": "fake-survey-live", "survey_name": "Support feedback", "topics": [{ "name": "Response <b>speed</b>", "sentiment": "negative" }, { "name": "Communication", "sentiment": "negative" }], "url": "https://cx.example.com/cx-feedback/responses/e2e", "answered_at": null }
  assign params.external_id = '${ticketId}'
  assign params.score = ${score}
  assign params.comment = '${comment}'
  function results = 'modules/core/commands/hook/fire', hook: 'cx_feedback_response_saved', params: params, merge_to_object: false
  assign out = { "ok": true }
  echo out | json | html_safe
%}`);
}

test('a survey answer shows on the ticket and in the queue; a low score adds one note and the ticket stays closed', async ({ browser }) => {
  const email = `${unique('answer')}@e2e.example`;
  const out = closedAndSurveyed(email, 'Survey answer on the ticket');
  expect(out.sent).toBe('sent');
  const { context, page } = await contextFor(browser, users.superadmin);

  // the queue row updates live when the answer arrives
  await page.goto(desk(`/support-desk?view=closed&q=${out.number}`));
  const row = page.locator(`tr[data-url*="${out.ticket_id}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-support-csat]')).toHaveCount(0);
  answer(out.ticket_id, 2, 'Took three days <script>window.surveyPwned = 1</script><img src=x onerror="window.surveyPwned = 2">');
  await expect(row.locator('[data-support-csat="2"]')).toBeVisible({ timeout: 20000 });
  await expect(row.locator('[data-support-csat]')).toContainText('★ 2');

  // a second save with another comment: updated, not duplicated
  answer(out.ticket_id, 2, 'Took three days <script>window.surveyPwned = 1</script><img src=x onerror="window.surveyPwned = 2"> and twice');

  await page.goto(desk(`/support-desk/tickets/${out.ticket_id}`));
  await expect(page.locator('[data-support-survey-sent]')).toContainText(`Survey “Support feedback” sent to ${email}`);
  const card = page.locator('[data-support-survey-answer]');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.pos-support-cx-score b')).toHaveText('2');
  await expect(card.locator('.pos-support-cx-score')).toHaveClass(/pos-support-cx-tone-negative/);
  await expect(card.locator('.pos-support-cx-chip-negative').first()).toContainText('Response <b>speed</b>');
  await expect(card.locator('.pos-support-cx-comment')).toContainText('<script>window.surveyPwned = 1</script>');
  await expect(card.locator('.pos-support-cx-comment')).toContainText('and twice');
  await expect(card.locator('script, img, .pos-support-cx-chip b')).toHaveCount(0);
  await expect(card.locator('a', { hasText: 'Open in CX' })).toHaveAttribute('href', 'https://cx.example.com/cx-feedback/responses/e2e');
  expect(await page.evaluate(() => (window as any).surveyPwned)).toBeUndefined();
  // the survey email comes before the answer, the lead's note after it, once
  const order = await page.locator('.pos-support-thread > article').evaluateAll((els) => els.map((e) => (e.hasAttribute('data-support-survey-sent') ? 'sent' : e.hasAttribute('data-support-survey-answer') ? 'answer' : e.textContent?.includes('Low satisfaction score') ? 'note' : 'other')));
  expect(order.filter((o) => o !== 'other')).toEqual(['sent', 'answer', 'note']);
  await expect(page.locator('.pos-support-thread')).toContainText('Low satisfaction score (2). Lead: please review.');
  // still closed; side panel Satisfaction block
  await expect(page.locator('.pos-support-ticket-layout')).toContainText('Closed');
  const side = page.locator('[data-support-satisfaction]');
  await expect(side).toContainText('2');
  await expect(side).toContainText('Took three days');
  await expect(side.locator('a', { hasText: 'View in CX' })).toHaveAttribute('href', 'https://cx.example.com/cx-feedback/responses/e2e');
  await expect(page.locator('body')).not.toContainText('translation missing');
  const axe = await new AxeBuilder({ page }).include('[data-support-survey-answer]').include('[data-support-satisfaction]').include('[data-support-survey-sent]').analyze();
  expect(axe.violations).toEqual([]);
  await context.close();
});

// CX-65 F1: a hostile customer name and survey comment stay text on the ticket
// page and in the queue, also on a host that does not escape {{ }} output.
test('a hostile customer name and survey comment stay text on the ticket and in the queue', async ({ browser }) => {
  const email = `${unique('hostile')}@e2e.example`;
  const out = closedAndSurveyed(email, 'Hostile survey answer', HOSTILE);
  expect(out.sent).toBe('sent');
  answer(out.ticket_id, 2, HOSTILE);
  const { context, page } = await contextFor(browser, users.superadmin);
  const dialogs = watchDialogs(page);

  await page.goto(desk(`/support-desk/tickets/${out.ticket_id}`));
  const card = page.locator('[data-support-survey-answer]');
  await expect(card).toHaveCount(1);
  await expectHostileInert(page, card.locator('.pos-support-cx-comment'));
  // the side panel shortens the comment; what it shows is text
  await expect(page.locator('[data-support-satisfaction]')).toContainText('"><img src=x onerror=alert(1)> x" onmouseover=');
  await expectHostileInert(page, page.locator('.pos-support-ticket-side'));
  const avatar = page.getByTitle(HOSTILE).first();
  await expect(avatar).toBeVisible();
  await avatar.hover();

  await page.goto(desk(`/support-desk?view=closed&q=${out.number}`));
  const row = page.locator(`tr[data-url*="${out.ticket_id}"]`);
  await expect(row).toBeVisible();
  await expectHostileInert(page, row);
  expect(dialogs).toEqual([]);
  await context.close();
});

test('an answer saved while the ticket is open shows within seconds, without a reload and without touching the composer', async ({ browser }) => {
  const email = `${unique('live')}@e2e.example`;
  const out = closedAndSurveyed(email, 'Live survey answer');
  expect(out.sent).toBe('sent');
  const { context, page } = await contextFor(browser, users.superadmin);
  await page.goto(desk(`/support-desk/tickets/${out.ticket_id}`));
  await expect(page.locator('[data-support-satisfaction]')).toContainText('Survey sent, no answer yet');
  await expect(page.locator('[data-support-survey-answer]')).toHaveCount(0);
  // the agent is typing a note; the page must not be reloaded
  const note = page.locator('#pos-support-body:visible, #pos-support-note:visible').first();
  const draft = 'Draft text while the answer arrives';
  await note.fill(draft);
  await page.evaluate(() => { (window as any).surveyNoReload = true; });

  answer(out.ticket_id, 4, 'Quick and clear');
  const side = page.locator('[data-support-satisfaction]');
  await expect(side.locator('.pos-support-csat-score')).toHaveText('4', { timeout: 20000 });
  await expect(side).toContainText('Quick and clear');
  const card = page.locator('[data-support-survey-answer]');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.pos-support-cx-score b')).toHaveText('4');
  // right after the survey email in the thread
  await expect(page.locator('[data-support-survey-sent] + [data-support-survey-answer]')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).surveyNoReload)).toBe(true);
  await expect(note).toHaveValue(draft);

  // a changed answer replaces the card instead of adding one
  answer(out.ticket_id, 5, 'Even better');
  await expect(side.locator('.pos-support-csat-score')).toHaveText('5', { timeout: 20000 });
  await expect(page.locator('[data-support-survey-answer]')).toHaveCount(1);
  await expect(card).toContainText('Even better');
  await context.close();
});
