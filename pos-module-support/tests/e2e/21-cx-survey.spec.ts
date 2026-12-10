// CX-63 / CX-64: the survey after close. CX is faked by the example app's
// hook_support_survey_options / hook_support_survey_invite, which answer only
// inside the request that turned them on (cx_fake.on), so each step runs in
// one `pos-cli exec liquid` call; the unit tests cx_survey_send_test and
// cx_survey_result_test cover the data. These check what leaves the desk (the
// email at the provider stub) and what agents see.
import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import { contentOf, liquid, recipients, unique, waitForStub } from './helpers';

const state = () => JSON.parse(fs.readFileSync(path.join(__dirname, '.state.json'), 'utf8'));

// A closed ticket in the E2E department with one agent reply, its survey
// scheduled and sent in the same request (the delayed job then finds it sent).
export function closedAndSurveyed(email: string, subject: string) {
  return liquid(`{% liquid
  assign on = true
  export on, namespace: 'cx_fake'
  assign department_id = '${state().department_id}'
  assign survey_props = { "survey_enabled": true, "survey_id": "fake-survey-live", "survey_delay_minutes": 0, "survey_cap_days": 30 }
  function props = 'modules/support/helpers/props', values: survey_props
  graphql u = 'modules/support/records/update', id: department_id, properties: props
  function contact = 'modules/support/commands/contacts/find_or_create', email: '${email}', name: 'Rafael Kaplan'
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
