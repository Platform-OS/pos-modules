import { test, expect, Browser, Page } from '@playwright/test';
import { LogInPage } from './pages/login';
import { ChannelClient } from './pages/channel';

/*
  Group conversations, through their endpoints (POST /api/chat/groups, POST and DELETE
  /api/chat/groups/participants), and the "New conversation" picker that starts them - the rest
  of their UI isn't there yet. A group's messages are sent from the inbox opened on it, which
  works for any conversation.

  No other test talks to Dummy21 to Dummy29 (seeded by tests/post_import, password "password"),
  and each test here has people of its own, as they run at the same time. Texts are unique per run.
  The picker's test (as Dummy29) is the only one talking to Dummy11 and Dummy12, the test of adding
  people from a group's header the only one with Dummy13 to Dummy15.
*/

const person = (n: number) => ({ email: `dummy${n}@example.com`, name: `Dummy${n} User` });
const run = Date.now();

const logIn = async (browser: Browser, email: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const logInPage = new LogInPage(page);
  await logInPage.goto();
  await logInPage.logIn(email, 'password');
  await page.waitForURL('/');
  // the inbox sets window.pos.csrfToken, which the requests below send
  await page.goto('/inbox');
  return { context, page };
};

type Response = { status: number, json: any };

// a request as the chat's own scripts make it - JSON, with the CSRF token
const api = (page: Page, method: string, url: string, body?: object): Promise<Response> => page.evaluate(async ({ method, url, body }) => {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': (window as any).pos.csrfToken },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}, { method, url, body });

// a person's uuid, from the inbox's people search (which links to the chat by to_uuid)
const uuidOf = (page: Page, name: string): Promise<string> => page.evaluate(async (name) => {
  const doc = new DOMParser().parseFromString(await (await fetch(`/search.frame?q=${encodeURIComponent(name)}`)).text(), 'text/html');
  const link = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="to_uuid="]')].find(a => a.textContent?.includes(name));
  return new URL(link!.href).searchParams.get('to_uuid')!;
}, name);

const createGroup = (page: Page, uuids: string[]) => api(page, 'POST', '/api/chat/groups', { participant_uuids: uuids });
const addToGroup = (page: Page, id: string, uuids: string[]) => api(page, 'POST', '/api/chat/groups/participants', { conversation_id: id, participant_uuids: uuids });
const leaveGroup = (page: Page, id: string) => api(page, 'DELETE', '/api/chat/groups/participants', { conversation_id: id });

// the texts of the conversation's messages the user can load - none when they don't take part in it
const messageTexts = (page: Page, id: string): Promise<string[]> => page.evaluate(async (id) => {
  const doc = new DOMParser().parseFromString(await (await fetch(`/messages.frame?conversation_id=${id}&per_page=50`)).text(), 'text/html');
  return [...doc.querySelectorAll('.pos-chat-message-text')].map(el => el.textContent!.trim());
}, id);

// sends a message from the inbox opened on the conversation
const sendMessage = async (page: Page, id: string, text: string) => {
  await page.goto(`/inbox?conversation_id=${id}`);
  const input = page.locator('#chat-messageInput');
  await expect(input).toBeEnabled();
  await input.fill(text);
  await page.locator('#chat-sendButton').click();
  await expect(page.locator('.pos-chat-message-text', { hasText: text })).toBeVisible();
};

test.describe('Group conversations', () => {
  test('a group is started with several people, all of them get its messages, and it is never the conversation between two of them', async ({ browser }) => {
    // four people log in and many requests follow - more than the default 30 s on a busy staging instance
    test.setTimeout(90_000);
    const [creator, second, third, outsider] = [person(21), person(22), person(23), person(24)];
    const text = `group message ${run}`;

    const a = await logIn(browser, creator.email);
    const b = await logIn(browser, second.email);
    const c = await logIn(browser, third.email);
    const d = await logIn(browser, outsider.email);

    const secondUuid = await uuidOf(a.page, second.name);
    const thirdUuid = await uuidOf(a.page, third.name);

    let groupId = '';
    await test.step('the group is started, and starting it again with the same people starts another one', async () => {
      const first = await createGroup(a.page, [secondUuid, thirdUuid]);
      expect(first.status).toBe(200);
      groupId = String(first.json.id);
      expect(groupId).toBeTruthy();

      const again = await createGroup(a.page, [secondUuid, thirdUuid]);
      expect(again.status).toBe(200);
      expect(String(again.json.id)).not.toBe(groupId);
    });

    await test.step('its people can open its live view, anyone else can\'t', async () => {
      expect(await new ChannelClient(b.page, 'conversate').subscribe(groupId)).toBe('confirm_subscription');
      expect(await new ChannelClient(d.page, 'conversate').subscribe(groupId)).not.toBe('confirm_subscription');
    });

    await test.step('a message sent to it reaches every other person in it', async () => {
      const listener = new ChannelClient(b.page);
      await listener.startListening(await listener.ownNotificationsRoomId());

      await sendMessage(a.page, groupId, text);

      const notification = await listener.collectNotification(text);
      expect(notification, `${second.name} is notified`).not.toBeNull();
      expect(String(notification.conversation_id)).toBe(groupId);

      expect(await messageTexts(c.page, groupId)).toContain(text);
      expect(await messageTexts(d.page, groupId)).not.toContain(text);
    });

    await test.step('each message shows its author\'s avatar and name', async () => {
      // the sender's live message, broadcast as the same HTML to everyone, placed as their own
      const sent = a.page.locator('li.pos-chat-message', { hasText: text });
      await expect(sent).toHaveClass(/pos-chat-message-authored/);
      await expect(sent.locator('.pos-chat-message-avatar')).toBeVisible();
      // and their name above the bubble, the date after it
      await expect(sent.locator('.pos-chat-message-author')).toHaveText(creator.name);
      await expect(sent.locator('.pos-chat-message-header time')).toHaveText(/^(now|\d+ minutes? ago)$/);

      // rendered by the inbox for someone else
      await c.page.goto(`/inbox?conversation_id=${groupId}`);
      const received = c.page.locator('li.pos-chat-message', { hasText: text });
      await expect(received).not.toHaveClass(/pos-chat-message-authored/);
      await expect(received.locator('.pos-chat-message-avatar')).toBeVisible();
      await expect(received.locator('.pos-chat-message-author')).toHaveText(creator.name);

      // and by messages.frame (the older messages), the same way
      const frame = await c.page.evaluate(async (id) => (await fetch(`/messages.frame?conversation_id=${id}&per_page=50`)).text(), groupId);
      expect(frame).toContain(`<span class="pos-chat-message-author">${creator.name}</span>`);
    });

    await test.step('the avatar and the name are shown like the date - once for messages sent one after another - and whenever the author changes', async () => {
      const followUp = `${text} again`;
      const reply = `${text} reply`;

      // sent right after, live: neither the date nor the avatar, the message above stands for both
      await a.page.locator('#chat-messageInput').fill(followUp);
      await a.page.locator('#chat-sendButton').click();
      const followUpLive = a.page.locator('li.pos-chat-message', { hasText: followUp });
      await expect(followUpLive).toBeVisible();
      await expect(followUpLive.locator('time')).toBeEmpty();
      await expect(followUpLive.locator('.pos-chat-message-avatar')).toBeHidden();
      await expect(followUpLive.locator('.pos-chat-message-header')).toBeHidden();

      // someone else writing in between: their avatar, though no date
      await sendMessage(c.page, groupId, reply);
      const replyLive = a.page.locator('li.pos-chat-message', { hasText: reply });
      await expect(replyLive).toBeVisible();
      await expect(replyLive.locator('time')).toBeEmpty();
      await expect(replyLive.locator('.pos-chat-message-avatar')).toBeVisible();
      // the name alone, with no date to follow it
      await expect(replyLive.locator('.pos-chat-message-author')).toHaveText(third.name);
      await expect(replyLive.locator('.pos-chat-message-author')).toBeVisible();

      // the inbox renders them the same way
      await a.page.reload();
      await expect(a.page.locator('li.pos-chat-message', { hasText: followUp }).locator('.pos-chat-message-avatar')).toBeHidden();
      await expect(a.page.locator('li.pos-chat-message', { hasText: followUp }).locator('.pos-chat-message-header')).toBeHidden();
      await expect(a.page.locator('li.pos-chat-message', { hasText: reply }).locator('.pos-chat-message-avatar')).toBeVisible();
      await expect(a.page.locator('li.pos-chat-message', { hasText: reply }).locator('.pos-chat-message-author')).toBeVisible();
    });

    await test.step('the conversation between two of its people is another one, even with a group of just the two of them', async () => {
      // started before their own conversation, so looking it up by its two people would find the group
      const pair = await createGroup(a.page, [secondUuid]);
      expect(pair.status).toBe(200);
      const pairId = String(pair.json.id);

      const direct = await api(a.page, 'POST', '/api/chat/conversations', { to_uuid: secondUuid });
      expect(direct.status).toBe(200);
      expect(String(direct.json.id)).not.toBe(groupId);
      expect(String(direct.json.id)).not.toBe(pairId);

      // and opening the chat with them by to_uuid shows their conversation, not the group
      const inbox = await (await a.page.request.get(`/inbox?to_uuid=${secondUuid}`)).text();
      expect(inbox.match(/data-conversation-id="([^"]*)"/)?.[1]).toBe(String(direct.json.id));
      expect(await messageTexts(a.page, String(direct.json.id))).not.toContain(text);

      // and it can't be left, and nobody can be added to it, unlike a group
      expect((await leaveGroup(a.page, String(direct.json.id))).status).toBe(422);
      const addToDirect = await addToGroup(a.page, String(direct.json.id), [thirdUuid]);
      expect(addToDirect.status).toBe(422);
      expect(addToDirect.json.errors.conversation_id).toBeTruthy();
      expect(await messageTexts(c.page, String(direct.json.id)), `${third.name} doesn't get into it`).toEqual([]);
    });

    await test.step('with reuse (the picker\'s draft), the group of exactly these people is taken - the one with the newest message - and requests at the same time start just one', async () => {
      const reused = await api(a.page, 'POST', '/api/chat/groups', { participant_uuids: [thirdUuid, secondUuid], reuse: true });
      expect(reused.status).toBe(200);
      expect(String(reused.json.id), 'the group with the message, not the empty one').toBe(groupId);

      // nobody has a group with just these two yet - the requests race to start it
      const outsiderUuid = await uuidOf(a.page, outsider.name);
      const both = await Promise.all([1, 2, 3].map(() => api(a.page, 'POST', '/api/chat/groups', { participant_uuids: [thirdUuid, outsiderUuid], reuse: true })));
      both.forEach(response => expect(response.status).toBe(200));
      expect(new Set(both.map(response => String(response.json.id))).size).toBe(1);
      expect(String(both[0].json.id)).not.toBe(groupId);
    });

    for (const { context } of [a, b, c, d]) {
      await context.close();
    }
  });

  test('anyone in a group can add people, who see its whole history, and whoever leaves it stops seeing it', async ({ browser }) => {
    // three people log in and a dozen requests follow - more than the default 30 s on a busy staging instance
    test.setTimeout(90_000);
    const [creator, member, newcomer] = [person(25), person(26), person(27)];
    const text = `before they joined ${run}`;

    const a = await logIn(browser, creator.email);
    const b = await logIn(browser, member.email);
    const n = await logIn(browser, newcomer.email);

    const memberUuid = await uuidOf(a.page, member.name);
    const newcomerUuid = await uuidOf(a.page, newcomer.name);

    const created = await createGroup(a.page, [memberUuid]);
    expect(created.status).toBe(200);
    const groupId = String(created.json.id);
    await sendMessage(a.page, groupId, text);

    await test.step('someone not in it can\'t add anyone, leave it or read it', async () => {
      expect((await addToGroup(n.page, groupId, [newcomerUuid])).status).toBe(404);
      expect((await leaveGroup(n.page, groupId)).status).toBe(404);
      expect(await messageTexts(n.page, groupId)).toEqual([]);
    });

    // the newcomer's own notifications, on a page of its own - the other ChannelClients below use n.page
    const newcomerNotifications = new ChannelClient(await n.context.newPage());
    await newcomerNotifications.startListening(await newcomerNotifications.ownNotificationsRoomId());
    let joinedCount = 0;

    await test.step('a member who didn\'t start it adds someone, once', async () => {
      const added = await addToGroup(b.page, groupId, [newcomerUuid]);
      expect(added.status).toBe(200);
      expect(added.json.added_participant_uuids).toEqual([newcomerUuid]);

      // the person added is told, with their unread count, which now includes the group
      const joined = await newcomerNotifications.collectNotificationWith({ type: 'conversation_joined', conversation_id: groupId });
      expect(joined, `${newcomer.name} is notified of being added`).not.toBeNull();
      expect(joined.unread_conversations).toBeGreaterThanOrEqual(1);
      joinedCount = joined.unread_conversations;

      const again = await addToGroup(b.page, groupId, [newcomerUuid, memberUuid]);
      expect(again.status).toBe(200);
      expect(again.json.added_participant_uuids).toEqual([]);
    });

    await test.step('the person added sees the whole history, as unread, and can open the live view', async () => {
      expect(await messageTexts(n.page, groupId)).toContain(text);
      expect(await new ChannelClient(n.page, 'conversate').subscribe(groupId)).toBe('confirm_subscription');

      const unread = await n.page.evaluate(async (id) => {
        const doc = new DOMParser().parseFromString(await (await fetch('/conversations.frame?per_page=50')).text(), 'text/html');
        return !!doc.querySelector(`li[data-conversation-id="${id}"] .pos-chat-conversationCard-unread`);
      }, groupId);
      expect(unread, 'the group is listed as unread for them').toBe(true);
    });

    await test.step('after leaving, they don\'t see it, can\'t open it and can\'t add anyone', async () => {
      expect((await leaveGroup(n.page, groupId)).status).toBe(200);
      expect((await leaveGroup(n.page, groupId)).status).toBe(404);

      // they're told too, and the group, unread for them, no longer counts
      const left = await newcomerNotifications.collectNotificationWith({ type: 'conversation_left', conversation_id: groupId });
      expect(left, `${newcomer.name} is notified of leaving`).not.toBeNull();
      expect(left.unread_conversations).toBe(joinedCount - 1);

      expect(await messageTexts(n.page, groupId)).toEqual([]);
      expect(await new ChannelClient(n.page, 'conversate').subscribe(groupId)).not.toBe('confirm_subscription');
      expect((await addToGroup(n.page, groupId, [memberUuid])).status).toBe(404);

      // and the others still do
      expect(await messageTexts(b.page, groupId)).toContain(text);
    });

    for (const { context } of [a, b, n]) {
      await context.close();
    }
  });

  test('a group is only started with the CSRF token, and with people who exist, not too many of them', async ({ browser }) => {
    const user = await logIn(browser, person(28).email);
    const page = user.page;

    const response = await page.request.post('/api/chat/groups', { form: { 'participant_uuids[]': 'whatever' } });
    expect(response.status()).toBe(403);

    const empty = await createGroup(page, []);
    expect(empty.status).toBe(422);
    expect(empty.json.errors.participant_uuids).toBeTruthy();

    const unknown = await createGroup(page, ['00000000-0000-4000-8000-000000000000']);
    expect(unknown.status).toBe(422);
    expect(unknown.json.errors.participant_uuids).toBeTruthy();

    const notText = await api(page, 'POST', '/api/chat/groups', { participant_uuids: [{ id: 1 }] });
    expect(notText.status).toBe(422);

    // more than the default maximum of 50 - refused before they're looked up
    const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const tooMany = await createGroup(page, many);
    expect(tooMany.status).toBe(422);
    expect(JSON.stringify(tooMany.json.errors.participant_uuids)).toContain('50');

    await user.context.close();
  });

  test('"New conversation" picks the people in the header, each pick opens the conversation with them, and a new group is created with its first message', async ({ browser }) => {
    // only this test talks to Dummy11 and Dummy12
    const user = await logIn(browser, person(29).email);
    const page = user.page;
    const [first, second] = [person(11), person(12)];
    const text = `picked group message ${run}`;

    const inbox = page.locator('#pos-chat-inbox');
    const picker = page.locator('#pos-chat-picker');
    const input = picker.locator('.pos-chat-picker-input');
    const results = picker.locator('.pos-chat-picker-results');
    const people = picker.locator('.pos-chat-picker-person');
    const addButton = picker.locator('.pos-chat-picker-add');
    const messageInput = page.locator('#chat-messageInput');

    // picking opens the inbox with the people picked
    const pick = async (name: string, url: RegExp) => {
      await input.fill(name);
      await results.locator('.pos-chat-picker-result', { hasText: name }).click();
      await page.waitForURL(url);
      await expect(people.filter({ hasText: name })).toBeVisible();
    };

    await test.step('the button opens the picker, with nothing to write in yet', async () => {
      await page.locator('.pos-chat-tools-new').click();
      await expect(page).toHaveURL(/[?&]new=true/);
      await expect(input).toBeFocused();
      await expect(messageInput).toHaveCount(0);
    });

    await test.step('one person opens the conversation between the two, the picker stays to pick more', async () => {
      await pick(first.name, /[?&]to_uuid=/);
      await expect(messageInput).toBeEnabled();
      await expect(input).toBeFocused();
    });

    await test.step('a person picked is left out of the results', async () => {
      // the search has to have finished (its results placed) before the empty list says anything
      const searched = page.waitForResponse(response => response.url().includes('/search.frame') && response.url().includes('mode=pick'));
      await input.fill(first.name);
      await searched;
      await page.waitForFunction(() => (window as any).pos.modules.active.chat.settings.picker.controller === null);
      await expect(results.locator('.pos-chat-picker-result')).toHaveCount(0);
      await input.fill('');
    });

    let groupId = '';
    // whether this run starts the group - a run before (or a retry) has started it already, and
    // then the picker opens it right away, with no conversation to start
    let started = false;
    await test.step('more people open their group, created with the first message', async () => {
      await pick(second.name, /to_uuids/);
      await expect(people).toHaveCount(2);
      await expect(messageInput).toBeEnabled();
      started = !!(await inbox.getAttribute('data-to-uuids'));

      await messageInput.fill(text);
      await page.locator('#chat-sendButton').click();
      await expect(page.locator('.pos-chat-message-text', { hasText: text })).toBeVisible();
      await expect(inbox).toHaveAttribute('data-conversation-id', /\d+/);
      groupId = (await inbox.getAttribute('data-conversation-id'))!;
    });

    await test.step('once started, the url opens it by its id, as a group - without the picker', async () => {
      if (started) {
        const url = new URL(page.url());
        expect(url.searchParams.get('conversation_id')).toBe(groupId);
        expect(url.searchParams.has('new')).toBe(false);
        expect(url.searchParams.has('to_uuids[]')).toBe(false);
        await page.reload();
      } else {
        // opened from the picker as it was, the url still holds the people picked
        await page.goto(`/inbox?conversation_id=${groupId}`);
      }
      await expect(page.locator('.pos-chat-conversation-header-group')).toBeVisible();
      await expect(people).toHaveCount(0);
    });

    await test.step('opened in the picker again, the people are shown like a heading, and + opens the popover with the search for more', async () => {
      // without the hash a pick adds, the search is closed
      await page.goto(`/inbox?new=true&conversation_id=${groupId}`);
      await expect(people).toHaveCount(2);
      // their avatars stacked before the names, like a group's header - none next to each name
      await expect(picker.locator('.pos-chat-conversation-header-avatars')).toBeVisible();
      await expect(picker.locator('.pos-chat-conversation-header-avatars .pos-avatar')).toHaveCount(2);
      await expect(people.locator('.pos-avatar')).toHaveCount(0);
      await expect(input).toBeHidden();
      await expect(addButton).toBeVisible();

      await addButton.click();
      await expect(page.locator('#pos-chat-picker-popover')).toBeVisible();
      await expect(input).toBeFocused();

      // Escape closes it, and the focus goes back to the + button
      await input.press('Escape');
      await expect(input).toBeHidden();
      await expect(addButton).toBeFocused();
    });

    await test.step('picking the same people again opens that group, with its messages', async () => {
      await page.goto('/inbox?new=true');
      await pick(first.name, /[?&]to_uuid=/);
      await pick(second.name, /to_uuids/);
      await expect(inbox).toHaveAttribute('data-conversation-id', groupId);
      await expect(page.locator('.pos-chat-message-text', { hasText: text })).toBeVisible();

      // its sidebar card is named by all of its people
      const cardName = page.locator(`#pos-chat-conversations li[data-conversation-id="${groupId}"] .pos-chat-conversationCard-name`);
      await expect(cardName).toHaveAttribute('title', `${first.name}, ${second.name}`);
    });

    await test.step('Backspace takes the last person off, back to the conversation between the two', async () => {
      await input.press('Backspace');
      await page.waitForURL(/[?&]to_uuid=/);
      await expect(people).toHaveCount(1);
      await expect(inbox).not.toHaveAttribute('data-conversation-id', groupId);
    });

    await user.context.close();
  });

  test("the + at the end of a group's header adds people to it, one after another", async ({ browser }) => {
    // only this test talks to Dummy13 to Dummy15
    const [member, newcomer] = [person(14), person(15)];
    const user = await logIn(browser, person(13).email);
    const page = user.page;

    const created = await createGroup(page, [await uuidOf(page, member.name)]);
    expect(created.status).toBe(200);
    const groupId = String(created.json.id);

    const header = page.locator('.pos-chat-conversation-header-group');
    const names = header.locator('.pos-chat-conversation-header-person');
    const picker = header.locator('#pos-chat-picker');
    const addButton = picker.locator('.pos-chat-picker-add');
    const input = picker.locator('.pos-chat-picker-input');
    const results = picker.locator('.pos-chat-picker-results');

    await test.step("the group's header shows its people with their avatars stacked, and the + button closed", async () => {
      await page.goto(`/inbox?conversation_id=${groupId}`);
      await expect(names).toHaveText([member.name]);
      await expect(header.locator('.pos-chat-conversation-header-avatars .pos-avatar')).toHaveCount(1);
      await expect(addButton).toBeVisible();
      await expect(input).toBeHidden();
    });

    await test.step('+ opens the search, which leaves out the people in the group', async () => {
      await addButton.click();
      await expect(input).toBeFocused();

      const searched = page.waitForResponse(response => response.url().includes('/search.frame') && response.url().includes('mode=pick'));
      await input.fill(member.name);
      await searched;
      await page.waitForFunction(() => (window as any).pos.modules.active.chat.settings.picker.controller === null);
      await expect(results.locator('.pos-chat-picker-result')).toHaveCount(0);
      // said in the live region next to the list, which holds only options - so nothing here
      const status = picker.getByRole('status');
      await expect(status).toHaveText('Everyone found is already in the conversation.');
      await expect(results.locator('li')).toHaveCount(0);
      await expect(input).toHaveAttribute('aria-expanded', 'false');

      // and says so when it finds nobody at all
      await input.fill(`nobody ${run}`);
      await expect(status).toHaveText('No people found.');
    });

    await test.step('picking a person with the keyboard (a combobox) adds them, and the search is open again for the next one', async () => {
      await input.fill(newcomer.name);
      const option = results.getByRole('option', { name: newcomer.name });
      await expect(option).toBeVisible();
      await expect(input).toHaveAttribute('aria-expanded', 'true');

      // the arrows point the input at the option - the focus stays in the input
      await input.press('ArrowDown');
      await expect(option).toHaveAttribute('aria-selected', 'true');
      await expect(input).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!);
      await expect(input).toBeFocused();

      // and Enter picks it
      await Promise.all([
        page.waitForEvent('load'),
        input.press('Enter')
      ]);

      await expect(names).toHaveText([member.name, newcomer.name]);
      await expect(header.locator('.pos-chat-conversation-header-avatars .pos-avatar')).toHaveCount(2);
      await expect(page.locator('#pos-chat-inbox')).toHaveAttribute('data-conversation-id', groupId);
      // the message input is unlocked once the channel connects, and leaves the focus in the search
      await expect(page.locator('#chat-messageInput')).toBeEnabled();
      await expect(input).toBeFocused();
      // the hash that reopened it is gone, so reloading doesn't open it again
      expect(new URL(page.url()).hash).toBe('');
    });

    await user.context.close();
  });
});
