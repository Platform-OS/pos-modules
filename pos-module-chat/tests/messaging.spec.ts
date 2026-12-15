import { BrowserContext, expect, Page, test } from '@playwright/test';
import { PeoplePage, InboxPage } from './pages/inbox';
import { ChannelClient } from './pages/channel';
import { switchContext } from './helper';
import { messages } from './data/messages';
import { users } from './data/users';


test.describe('Testing messaging', () => {
  test('creating a conversation card after first message', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const sender = users.test2;
    const senderMessage = messages.test2.message1;
    const receiver = users.test4;
    // the time of the message as shown live, right after it was sent
    let liveDate: string | null = null;

    await test.step(`${sender.fullName} sends message to ${receiver.fullName} via profile`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test2.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const isMessageSent = await inboxPage.sendMessage(receiver.fullName, senderMessage);
      expect(isMessageSent).toBe(true);

      // the first message always shows its time, relative to now like the sidebar's (formatted
      // by common-styling), with the exact date on hover
      const date = inboxPage.message.getMessageDate(senderMessage);
      await expect(date).toHaveText(/^(now|\d+ minutes? ago)$/);
      await expect(date).toHaveAttribute('title', /\d{4}, \d{1,2}:\d{2}/);
      liveDate = await date.getAttribute('title');
    });

    await test.step(`verify chatCard was created and is visible after page refresh`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test2.email}.json`));
      const inboxPage = new InboxPage(page);

      await inboxPage.goto();

      const isChatCardVisible = await inboxPage.chatList.isChatCardVisible(receiver.fullName);
      expect(isChatCardVisible).toBe(true);

      // when the last message was sent, relative to now and formatted by common-styling
      const lastMessageDate = inboxPage.chatList.getCardLastMessageDate(receiver.fullName);
      await expect(lastMessageDate).toHaveText(/^(now|\d+ minutes? ago)$/);
      await expect(lastMessageDate).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/);
      // the exact date on hover
      await expect(lastMessageDate).toHaveAttribute('title', /\d{4}/);
    });

    await test.step(`${receiver.fullName} received the message`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test4.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const isChatOpened = await inboxPage.isChatOpened(sender.fullName);
      expect(isChatOpened).toBe(true);

      const isChatCardVisible = await inboxPage.chatList.isChatCardVisible(sender.fullName);
      expect(isChatCardVisible).toBe(true);

      const isMessageVisible = await inboxPage.message.isMessageReceived(senderMessage);
      expect(isMessageVisible).toBe(true);

      // rendered by the server this time, but shown the same way as live - the same exact date on hover
      const receivedDate = inboxPage.message.getMessageDate(senderMessage);
      await expect(receivedDate).toHaveText(/^(now|\d+ minutes? ago)$/);
      await expect(receivedDate).toHaveAttribute('title', liveDate ?? '');
    });
  });

  test('sending multiple messages and order verification', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const sender = users.test4;
    const receiver = users.test5;

    const senderMessages = [messages.test4.message1, messages.test4.message2, messages.test4.message3]
    const lastMessageText = senderMessages[2];

    await test.step(`${sender.fullName} sends multiple messages to ${receiver.fullName}`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test4.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const areMessagesSent = await inboxPage.sendMessages(receiver.fullName, senderMessages);
      expect(areMessagesSent).toBe(true);

      const isOrderCorrect = await inboxPage.chat.verifyMessageOrder(senderMessages);
      expect(isOrderCorrect).toBe(true);
    });

    await test.step(`user ${receiver.fullName} received messages in correct order`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test5.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const isChatOpened = await inboxPage.isChatOpened(sender.fullName);
      expect(isChatOpened).toBe(true);

      const lastMessage = await inboxPage.chatList.getCardLastMessage(sender.fullName);
      expect(lastMessage).toHaveText(lastMessageText);

      const isOrderCorrect = await inboxPage.chat.verifyMessageOrder(senderMessages);
      expect(isOrderCorrect).toBe(true);
    });
  });

  test('conversation card not created without sending a message', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const sender = users.test4;
    const receiver = users.test7;

    await test.step(`${sender.fullName} opens empty conversation with ${receiver.fullName}`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test4.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const isChatOpened = await inboxPage.isChatOpened(receiver.fullName);
      expect(isChatOpened).toBe(true);

      // not started yet, but the sidebar shows it as the open conversation
      await expect(inboxPage.chatList.getCardByAuthor(receiver.fullName)).toHaveClass(/pos-chat-conversationCard-active/);
    });

    await test.step(`${receiver.fullName} verifies that his inbox is empty`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test7.email}.json`));
      const inboxPage = new InboxPage(page);

      await inboxPage.goto();

      // opening the chat didn't even create the conversation, so the inbox shows its empty
      // state - which renders a placeholder card of its own, so the cards aren't counted
      const isChatCardVisible = await inboxPage.chatList.isChatCardVisible(sender.fullName);
      expect(isChatCardVisible).toBe(false);
      // (attached, not visible - which of the desktop/mobile empty states shows depends on the viewport)
      await expect(page.locator('.pos-chat-conversations-blank-desktop')).toBeAttached();
    });
  });

  test(`user can't see his own profile card on people list`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test7.email}.json`));

    const peoplePage = new PeoplePage(page);

    await peoplePage.goto();

    const isPeopleCardVisible = await peoplePage.isPeopleCardVisible(users.test7.email);
    expect(isPeopleCardVisible).toBe(false);
  });

  test(`user can't send message to himself`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test7.email}.json`));

    await page.goto(`/inbox/?to_uuid=${users.test7.uuid}`);


    await expect(page.locator('header').getByText(users.test7.fullName)).not.toBeVisible();
  });

  test(`opening a chat changes nothing and a conversation can't be started without the CSRF token`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // no test sends anything to test7, so its conversations only change if this test changes them
    const user = users.test7;
    const other = users.test1;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));

    // the chat with them renders the conversation's id when there is one, empty conversations too
    const conversationId = async () => (await (await page.request.get(`/inbox?to_uuid=${toUuid}`)).text()).match(/data-conversation-id="([^"]*)"/)?.[1];

    await new PeoplePage(page).goto();
    const chatUrl = await page.getByRole('link', { name: other.fullName, exact: true }).getAttribute('href');
    const toUuid = new URL(chatUrl ?? '', page.url()).searchParams.get('to_uuid');
    expect(toUuid, 'the people list links to the chat by to_uuid').toBeTruthy();
    expect(await conversationId(), 'there is no conversation with them yet').toBe('');

    await test.step('a plain GET of the chat link, as a link or redirect from another site or a prefetch makes it, creates nothing', async () => {
      const response = await page.request.get(`/inbox?to_uuid=${toUuid}`);
      expect(response.ok()).toBe(true);
      expect(await conversationId()).toBe('');
    });

    await test.step('starting the conversation without the CSRF token is refused', async () => {
      const response = await page.request.post('/api/chat/conversations', { form: { 'participant_uuids[]': toUuid! } });
      expect(response.status()).toBe(403);
      expect(await conversationId()).toBe('');
    });

    await context?.close();
  });

  test(`the conversations list shows every conversation once, unread first, newest first`, async ({ browser }) => {
    test.setTimeout(120_000);
    let context: BrowserContext | null = null;
    let page: Page;

    // test6 has the 40 seeded conversations, and other tests send them messages meanwhile - so
    // only what holds while the list changes is checked: conversations that change move to the
    // top, above the page being loaded, and aren't shown again
    const user = users.test6;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);
    await inboxPage.goto();

    // a page of the sidebar as the inbox loads it - the cards, and the cursor of the next page from the 'load more' button
    const listPage = (query: string) => page.evaluate(async (query) => {
      const doc = new DOMParser().parseFromString(await (await fetch(`/conversations.frame?${query}`)).text(), 'text/html');
      const more = doc.querySelector<HTMLElement>('.pos-chat-conversations-more button');
      return {
        cards: [...doc.querySelectorAll<HTMLElement>('li[data-conversation-id]')].map(li => ({
          id: li.dataset.conversationId!,
          unread: !!li.querySelector('.pos-chat-conversationCard-unread'),
          at: li.querySelector('.pos-chat-conversationCard-lastMessage time')!.getAttribute('datetime')!
        })),
        next: more ? new URLSearchParams({ read: more.dataset.read!, before: more.dataset.before! }).toString() : null,
        html: doc.body.innerHTML
      };
    }, query);

    await test.step('the list pages through them by cursor, unread ones first, each group newest first', async () => {
      const listed: { id: string, unread: boolean, at: string }[] = [];
      let cursor = '';
      for (let i = 0; i < 20; i++) {
        const { cards, next } = await listPage(`per_page=7&${cursor}`);
        listed.push(...cards);
        if (!next) break;
        cursor = next;
      }

      expect(listed.length).toBeGreaterThanOrEqual(40);
      expect(new Set(listed.map(c => c.id)).size, 'no conversation is listed twice').toBe(listed.length);
      const firstRead = listed.findIndex(c => !c.unread);
      expect(listed.slice(firstRead).every(c => !c.unread), 'unread ones come first').toBe(true);
      for (const group of [listed.slice(0, firstRead), listed.slice(firstRead)]) {
        const times = group.map(c => Date.parse(c.at));
        expect(times, 'newest first').toEqual([...times].sort((a, b) => b - a));
      }
    });

    await test.step(`the list shows the participants' names, never their emails`, async () => {
      const { html } = await listPage('per_page=50');
      const { names, rest } = await page.evaluate((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        // the seeded messages mention emails in their text - what was typed is shown as typed,
        // so only the rest of the list is checked
        doc.querySelectorAll('.pos-chat-conversationCard-lastMessage small').forEach(text => text.remove());
        return { names: doc.querySelectorAll('.pos-chat-conversationCard-name').length, rest: doc.body.innerHTML };
      }, html);
      expect(names).toBeGreaterThan(0);
      expect(rest, 'no email address anywhere else in the list').not.toMatch(/@example\.com/);
    });

    await test.step('the inbox shows 30, scrolling down and the "Load more" button load the rest - each once', async () => {
      const cards = page.locator('#pos-chat-conversations .pos-chat-conversationCard');
      const loadMore = page.locator('.pos-chat-conversations-more button');
      await expect(cards).toHaveCount(30);
      await expect(loadMore).toBeVisible();

      // near the bottom is enough, not exactly at it
      await page.locator('#pos-chat-conversations').evaluate(list => list.scrollTop = list.scrollHeight - list.clientHeight - 20);
      await expect.poll(() => cards.count()).toBeGreaterThan(30);

      while (await loadMore.isVisible()) {
        const shown = await cards.count();
        await loadMore.click();
        await expect.poll(() => cards.count()).toBeGreaterThan(shown);
      }

      const ids = await page.locator('#pos-chat-conversations a[href*="conversation_id="]').evaluateAll(links => links.map(link => new URL((link as HTMLAnchorElement).href).searchParams.get('conversation_id')));
      expect(ids.length).toBeGreaterThanOrEqual(40);
      expect(new Set(ids).size, 'no conversation is shown twice').toBe(ids.length);

      const unread = await cards.evaluateAll(cards => cards.map(card => card.classList.contains('pos-chat-conversationCard-unread')));
      expect(unread.slice(unread.indexOf(false)).every(u => !u), 'unread ones come first').toBe(true);
    });

    await context?.close();
  });

  test(`starting the same conversation twice at once creates it only once`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // no other test starts a conversation between these two, so on a freshly seeded instance
    // both requests below really race to create it
    const user = users.test3;
    const otherName = 'Dummy40 User';

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);
    await inboxPage.goto();

    await inboxPage.search.searchFor('dummy40');
    await inboxPage.search.isResultVisible(otherName);
    const chatUrl = await inboxPage.search.getResultByFullName(otherName).locator('xpath=ancestor::a').getAttribute('href');
    const toUuid = new URL(chatUrl ?? '', page.url()).searchParams.get('to_uuid');
    expect(toUuid, 'the search result links to the chat by to_uuid').toBeTruthy();

    // what two tabs (or a double click) sending the first message at the same time do
    const ids = await page.evaluate(async (toUuid) => {
      const start = () => fetch('/api/chat/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': (window as any).pos.csrfToken },
        body: JSON.stringify({ participant_uuids: [toUuid] })
      }).then(response => response.json()).then(json => json.id);

      const ids = await Promise.all([start(), start(), start()]);
      // and later on - a duplicate left behind would usually be found instead
      ids.push(await start());
      return ids;
    }, toUuid);

    expect(ids[0]).toBeTruthy();
    expect(new Set(ids).size, `all requests get the same conversation, got ${ids}`).toBe(1);

    await context?.close();
  });

  test(`loading older messages doesn't repeat the ones already shown after new ones arrived`, async ({ browser }) => {
    test.setTimeout(120_000);
    let context: BrowserContext | null = null;
    let page: Page;

    // no other test talks to Dummy39; texts are unique per run, as the instance may not be reseeded
    const user = users.test5;
    const otherName = 'Dummy39 User';
    const run = Date.now();
    const history = Array.from({ length: 33 }, (_, i) => `history ${run} ${i}`);
    const live = Array.from({ length: 3 }, (_, i) => `live ${run} ${i}`);

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);
    const sendQuickly = async (text: string) => {
      await inboxPage.chat.messageInputField.fill(text);
      await inboxPage.chat.buttonWithText('Send').click();
      await inboxPage.chat.messageBox.getMessageByText(text, 'sent').waitFor();
    };
    const countOnPage = (text: string) => page.locator('#chat-messagesList .pos-chat-message-text').getByText(text, { exact: true }).count();

    await test.step(`${history.length} messages are sent to ${otherName}`, async () => {
      await inboxPage.goto();
      await inboxPage.isChatOpenedFromSearch('dummy39', otherName);
      await inboxPage.chat.messageInputFieldEnabled.waitFor();
      for (const text of history) {
        await sendQuickly(text);
      }
    });

    await test.step(`after a reload, ${live.length} more are sent - the page shows the newest 30 and those`, async () => {
      await page.reload();
      await inboxPage.chat.messageInputFieldEnabled.waitFor();
      expect(await countOnPage(history[history.length - 30])).toBe(1);
      expect(await countOnPage(history[history.length - 31])).toBe(0);
      for (const text of live) {
        await sendQuickly(text);
      }
    });

    await test.step(`scrolling to the top loads the older ones, each shown once`, async () => {
      const response = page.waitForResponse(response => response.url().includes('/messages.frame'));
      await page.locator('#chat-messagesList-container').evaluate(container => container.scrollTop = 0);
      await response;

      await expect(page.locator('#chat-messagesList .pos-chat-message-text').getByText(history[0], { exact: true })).toHaveCount(1);
      for (const text of [...history, ...live]) {
        expect(await countOnPage(text), text).toBe(1);
      }
    });

    await context?.close();
  });

  test(`regression: old conversation opens correct chat from people list`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const receiverFullName = "Dummy10 User";

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${users.test6.email}.json`));

    const peoplePage = new PeoplePage(page);
    const inboxPage = new InboxPage(page);

    await peoplePage.goto();

    const isChatOpened = await inboxPage.isChatOpened(receiverFullName);
    expect(isChatOpened).toBe(true);
  })

  test(`user can't subscribe to another user's notifications channel (IDOR)`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const attacker = users.test1;
    const victim = users.test3;
    // Unique per run so repeated local runs don't pile up identical messages.
    const probeMessage = `notification channel authorization probe ${Date.now()}`;

    let attackerRoomId = '';
    let victimRoomId = '';

    await test.step(`${attacker.fullName} starts a conversation with ${victim.fullName} and we read their notifications room`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${attacker.email}.json`));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);

      await peoplePage.goto();

      const isMessageSent = await inboxPage.sendMessage(victim.fullName, probeMessage);
      expect(isMessageSent).toBe(true);

      attackerRoomId = await new ChannelClient(page).ownNotificationsRoomId();
    });

    await test.step(`read ${victim.fullName}'s notifications room`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${victim.email}.json`));

      victimRoomId = await new ChannelClient(page).ownNotificationsRoomId();
      expect(victimRoomId).not.toBe(attackerRoomId);
    });

    await test.step(`${attacker.fullName} can subscribe to their own room but not ${victim.fullName}'s`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${attacker.email}.json`));
      const channel = new ChannelClient(page);

      const ownVerdict = await channel.subscribe(attackerRoomId);
      expect(ownVerdict).toBe('confirm_subscription');

      const crossVerdict = await channel.subscribe(victimRoomId);
      expect(crossVerdict).not.toBe('confirm_subscription');
    });

    await context?.close();
  })

  test(`recipient receives a real-time notification when they are sent a message`, async ({ browser }) => {
    // Notifications are delivered by a background-job consumer, so allow for queue latency.
    test.setTimeout(120_000);
    const sender = users.test2;
    const recipient = users.test6;
    // Unique per run so repeated local runs don't pile up identical messages.
    const firstMessage = `notification delivery setup ${Date.now()}`;
    const notifiedMessage = `notification delivery probe ${Date.now()}`;

    // Two concurrent sessions: the recipient must be listening while the sender sends.
    const senderContext = await browser.newContext({ storageState: `tests/.auth/${sender.email}.json` });
    const recipientContext = await browser.newContext({ storageState: `tests/.auth/${recipient.email}.json` });
    const senderPage = await senderContext.newPage();
    const recipientPage = await recipientContext.newPage();
    const recipientChannel = new ChannelClient(recipientPage);

    await test.step(`${sender.fullName} opens a conversation with ${recipient.fullName}`, async () => {
      await new PeoplePage(senderPage).goto();
      const isMessageSent = await new InboxPage(senderPage).sendMessage(recipient.fullName, firstMessage);
      expect(isMessageSent).toBe(true);
    });

    await test.step(`${recipient.fullName} starts listening on their own notifications room`, async () => {
      const recipientRoomId = await recipientChannel.ownNotificationsRoomId();
      await recipientChannel.startListening(recipientRoomId);
    });

    await test.step(`${sender.fullName} sends another message and ${recipient.fullName} is notified`, async () => {
      await new PeoplePage(senderPage).goto();
      const isMessageSent = await new InboxPage(senderPage).sendMessage(recipient.fullName, notifiedMessage);
      expect(isMessageSent).toBe(true);

      const notification = await recipientChannel.collectNotification(notifiedMessage, 60_000);
      expect(notification).not.toBeNull();
      expect(notification.sender_name).toBe(sender.fullName);
      expect(String(notification.conversation_id).length).toBeGreaterThan(0);
    });

    await senderContext.close();
    await recipientContext.close();
  })

  test(`user can't subscribe to a conversation they are not part of (conversate IDOR)`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // Dedicated pair so this test's messages don't pollute the order-verification test's conversation.
    const participantA = users.test1;
    const participantB = users.test2;
    const outsider = users.test3;
    // Unique per run so repeated local runs don't pile up identical messages.
    const probeMessage = `conversate authorization probe ${Date.now()}`;

    let conversationId = '';

    await test.step(`${participantA.fullName} opens a conversation with ${participantB.fullName}`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${participantA.email}.json`));
      const inboxPage = new InboxPage(page);

      await new PeoplePage(page).goto();

      const isMessageSent = await inboxPage.sendMessage(participantB.fullName, probeMessage);
      expect(isMessageSent).toBe(true);

      conversationId = await inboxPage.currentConversationId();
      expect(conversationId.length).toBeGreaterThan(0);
    });

    await test.step(`${participantA.fullName} (a participant) can subscribe to the conversation`, async () => {
      const verdict = await new ChannelClient(page, 'conversate').subscribe(conversationId);
      expect(verdict).toBe('confirm_subscription');
    });

    await test.step(`${outsider.fullName} (not a participant) cannot subscribe to the conversation`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${outsider.email}.json`));

      const verdict = await new ChannelClient(page, 'conversate').subscribe(conversationId);
      expect(verdict).not.toBe('confirm_subscription');
    });

    await context?.close();
  })

  test(`chat renders messages in chronological order even if they arrive out of order`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // Dedicated pair: avoid test4/test5 (order-verification) and test7 (must stay empty for
    // the "conversation card not created" test) so this test's setup message pollutes nothing.
    const user = users.test5;
    const peer = users.test6;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));

    // Open a conversation so the chat client (window.pos.modules.chat) is initialised.
    await new PeoplePage(page).goto();
    const inboxPage = new InboxPage(page);
    const isMessageSent = await inboxPage.sendMessage(peer.fullName, `ordering setup ${Date.now()}`);
    expect(isMessageSent).toBe(true);

    // Deliver three messages to the client out of chronological order and read back the
    // rendered order. created_at, not arrival order, must determine the displayed order.
    const renderedOrder = await page.evaluate(() => {
      const chat = (window as any).pos.modules.active.chat;
      const base = Date.parse('2020-01-01T00:00:00Z');
      // as the server renders them (message.liquid)
      const make = (text: string, offsetSeconds: number) => chat.settings.messageFromHtml(
        `<li class="pos-chat-message" data-autor-id="someone-else">` +
        `<time datetime="${new Date(base + offsetSeconds * 1000).toISOString()}"></time>` +
        `<div class="pos-chat-message-content pos-chat-message-text">${text}</div></li>`
      );

      // arrival order: third, first, second
      chat.showMessage(make('ordering-third', 3));
      chat.showMessage(make('ordering-first', 1));
      chat.showMessage(make('ordering-second', 2));

      return Array.from(document.querySelectorAll('#chat-messagesList > li .pos-chat-message-content'))
        .map((el) => (el.textContent || '').trim())
        .filter((t) => t.startsWith('ordering-'));
    });

    expect(renderedOrder).toEqual(['ordering-first', 'ordering-second', 'ordering-third']);

    await context?.close();
  })

  test(`user can start a conversation by searching for a person in the inbox`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // Dedicated pair: avoid test7 (must stay empty for the "conversation card not created" test).
    const sender = users.test3;
    const receiver = users.test5;
    const searchQuery = receiver.firstName.slice(0, 5).toLowerCase();
    // Unique per run so repeated local runs don't pile up identical messages.
    const senderMessage = `search conversation probe ${Date.now()}`;

    await test.step(`${sender.fullName} searches for "${searchQuery}" and opens a chat with ${receiver.fullName}`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`));
      const inboxPage = new InboxPage(page);

      await inboxPage.goto();

      const isChatOpened = await inboxPage.isChatOpenedFromSearch(searchQuery, receiver.fullName);
      expect(isChatOpened).toBe(true);

      const isMessageSent = await inboxPage.chat.sendMessage(senderMessage);
      expect(isMessageSent).toBe(true);
    });

    await test.step(`verify chatCard with ${receiver.fullName} is visible after page refresh`, async () => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`));
      const inboxPage = new InboxPage(page);

      await inboxPage.goto();

      const isChatCardVisible = await inboxPage.chatList.isChatCardVisible(receiver.fullName);
      expect(isChatCardVisible).toBe(true);
    });

    await context?.close();
  })

  test(`people are found by their name, not by their email`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const user = users.test6;
    const searched = users.test1;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);

    await inboxPage.goto();

    // no results show nothing on the page, so the search's own response is waited for
    const search = async (query: string) => {
      const response = page.waitForResponse(response => response.url().includes('/search.frame') && new URL(response.url()).searchParams.get('q') === query);
      await inboxPage.search.searchFor(query);
      return await (await response).text();
    };

    await test.step(`a part of ${searched.fullName}'s email finds nobody`, async () => {
      // "test1@example" - also tells whether that address is registered, if it matched
      const html = await search(searched.email.split('.')[0]);
      expect(html).not.toContain(searched.fullName);
      await expect(inboxPage.search.getResultByFullName(searched.fullName)).toHaveCount(0);
    });

    await test.step(`a part of their name finds them`, async () => {
      await search(searched.lastName.slice(0, 4).toLowerCase());
      expect(await inboxPage.search.isResultVisible(searched.fullName)).toBe(true);
    });

    await context?.close();
  });

  test(`a search typed before the chat started is run once it starts`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const user = users.test6;
    const searched = users.test1;
    const query = searched.lastName.slice(0, 4).toLowerCase();

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);

    // pos-chat.js is held back until the query is typed, so its input listener isn't there yet
    let release = () => {};
    const released = new Promise<void>(resolve => release = resolve);
    await page.route(/\/pos-chat\.js(\?|$)/, async route => {
      await released;
      await route.continue();
    });

    // the load event would wait for the held back script
    await page.goto(inboxPage.path, { waitUntil: 'domcontentloaded' });
    await inboxPage.search.searchFor(query);
    expect(await page.evaluate(() => !!(window as any).pos?.modules?.active?.chat)).toBe(false);

    release();

    expect(await inboxPage.search.isResultVisible(searched.fullName)).toBe(true);

    await context?.close();
  });

  test(`a search still running is aborted when a newer one starts`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const user = users.test6;
    const searched = users.test1;
    const firstQuery = `nobody${Date.now()}`;
    const secondQuery = searched.lastName.slice(0, 4).toLowerCase();

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);

    // the first search gets no answer until the test ends
    let release = () => {};
    const released = new Promise<void>(resolve => release = resolve);
    await page.route(url => url.pathname === '/search.frame' && url.searchParams.get('q') === firstQuery, async route => {
      await released;
      await route.continue().catch(() => {});
    });

    await inboxPage.goto();

    const firstAborted = page.waitForEvent('requestfailed', request => new URL(request.url()).searchParams.get('q') === firstQuery);
    const firstSent = page.waitForRequest(request => new URL(request.url()).searchParams.get('q') === firstQuery);
    await inboxPage.search.searchFor(firstQuery);
    await firstSent;

    await inboxPage.search.searchFor(secondQuery);

    await test.step('the first request is aborted, the second one shows its results without an error', async () => {
      expect((await firstAborted).failure()?.errorText).toMatch(/abort/i);
      expect(await inboxPage.search.isResultVisible(searched.fullName)).toBe(true);
      await expect(page.locator('.pos-chat-search-error')).toHaveCount(0);
    });

    release();
    await context?.close();
  });

  test(`clearing the search brings back the conversations list`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // test6 has seeded conversations, so the conversations list is never empty.
    const user = users.test6;
    const searchedPerson = users.test1;
    const searchQuery = searchedPerson.lastName.slice(0, 4).toLowerCase();
    const conversationsList = '#pos-chat-conversations';

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);

    await inboxPage.goto();

    await test.step(`search results for "${searchQuery}" replace the conversations list`, async () => {
      await expect(page.locator(conversationsList)).toBeVisible();

      await inboxPage.search.searchFor(searchQuery);

      const isResultVisible = await inboxPage.search.isResultVisible(searchedPerson.fullName);
      expect(isResultVisible).toBe(true);
      await expect(page.locator(conversationsList)).toBeHidden();
    });

    await test.step(`clicking the clear button brings back the conversations list`, async () => {
      await inboxPage.search.clear();

      await expect(inboxPage.search.input).toHaveValue('');
      await expect(inboxPage.search.results).toBeEmpty();
      await expect(inboxPage.search.results).toBeHidden();
      await expect(page.locator(conversationsList)).toBeVisible();
      expect(await inboxPage.chatList.countCards()).toBeGreaterThan(0);
    });

    await context?.close();
  })

  test('messages that are not text, too long or with malformed attachments are not stored', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // a pair no other test uses, so nothing here shows up in their conversations
    const sender = users.test2;
    const receiver = users.test3;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`));
    const peoplePage = new PeoplePage(page);
    const inboxPage = new InboxPage(page);

    await peoplePage.goto();
    await peoplePage.openChat(receiver.fullName);
    // the messages below go straight over the channel, which a new conversation only has once started
    const conversationId = await inboxPage.startConversation();

    const marker = `message validation ${Date.now()}`;

    await test.step('the message input is limited to the length the server accepts', async () => {
      await expect(inboxPage.chat.messageInputField).toHaveAttribute('maxlength', '10000');
    });

    await test.step('malformed messages sent straight over the channel are dropped', async () => {
      // bypasses the input, the same way a modified client could
      await page.evaluate((marker) => {
        const channel = (window as any).pos.modules.active.chat.channel;
        channel.send({ message: `${marker} too long ` + 'x'.repeat(10000) });
        channel.send({ message: { text: `${marker} not text` } });
        channel.send({ message: `${marker} media not a list`, media: 'not-a-list' });
      }, marker);

      // sent after the malformed ones, so they've been handled by the time it shows up
      const validMessage = `${marker} valid`;
      expect(await inboxPage.chat.sendMessage(validMessage)).toBe(true);

      const stored = await page.evaluate(async (conversationId) => {
        const response = await fetch(`/messages.frame?conversation_id=${conversationId}&per_page=20`);
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        return [...doc.querySelectorAll('li[data-id] .pos-chat-message-text')].reverse().map((text) => {
          text.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
          return (text.textContent || '').trim();
        });
      }, conversationId);

      const fromThisTest = stored.filter((text: string) => text.includes(marker));
      expect(fromThisTest).toEqual([validMessage]);
    });

    await context?.close();
  });

  test('Enter sends with a mouse, but not while an input method is composing, and starts a new line on a touch screen', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // the pair of the validation test, its messages are told apart by the marker
    const sender = users.test2;
    const receiver = users.test3;
    const marker = `enter key ${Date.now()}`;

    const openChat = async (options = {}) => {
      ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`, options));
      const peoplePage = new PeoplePage(page);
      const inboxPage = new InboxPage(page);
      await peoplePage.goto();
      await peoplePage.openChat(receiver.fullName);
      const conversationId = await inboxPage.startConversation();
      return { inboxPage, conversationId };
    };

    // newest first
    const storedWithMarker = (conversationId: string) => page.evaluate(async ({ conversationId, marker }) => {
      const stored = await (async () => {
        const response = await fetch(`/messages.frame?conversation_id=${conversationId}&per_page=20`);
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        return [...doc.querySelectorAll('li[data-id] .pos-chat-message-text')].reverse().map((text) => {
          text.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
          return (text.textContent || '').trim();
        });
      })();
      return stored.filter((text: string) => text.includes(marker));
    }, { conversationId, marker });

    const desktopMessage = `${marker} picked word, then more`;

    await test.step('with a mouse, the Enter that picks a word in an input method sends nothing, the next one sends', async () => {
      const { inboxPage, conversationId } = await openChat();
      const input = inboxPage.chat.messageInputField;

      await inboxPage.chat.messageInputFieldEnabled.waitFor();
      await expect(input).toHaveAttribute('enterkeyhint', 'send');

      await input.fill(`${marker} picked word`);
      // what browsers send for the Enter that ends a composition: Chrome and Firefox with isComposing,
      // Safari after the composition already ended, with keyCode 229
      await input.evaluate((element) => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
        const safari = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        Object.defineProperty(safari, 'keyCode', { value: 229 });
        element.dispatchEvent(safari);
      });

      await input.press('End');
      await input.pressSequentially(', then more');
      await input.press('Enter');

      await inboxPage.chat.messageBox.getMessageByText(desktopMessage, 'sent').waitFor();
      await expect(input).toHaveValue('');
      expect(await storedWithMarker(conversationId)).toEqual([desktopMessage]);
    });

    await test.step('on a touch screen, Enter starts a new line and the Send button sends', async () => {
      const { inboxPage, conversationId } = await openChat({ hasTouch: true });
      const input = inboxPage.chat.messageInputField;

      await inboxPage.chat.messageInputFieldEnabled.waitFor();
      await expect(input).toHaveAttribute('enterkeyhint', 'enter');

      await input.fill(`${marker} first line`);
      await input.press('End');
      await input.press('Enter');
      await input.pressSequentially('second line');
      await expect(input).toHaveValue(`${marker} first line\nsecond line`);

      await page.getByRole('button', { name: 'Send', exact: true }).click();
      // by this run's marker - a 'second line' from an earlier run would match at once, before this one is stored
      await inboxPage.chat.messageBox.getMessageByText(`${marker} first line`, 'sent').waitFor();
      expect(await storedWithMarker(conversationId)).toEqual([`${marker} first line\nsecond line`, desktopMessage]);
    });

    await context?.close();
  });

  test(`failing to load older messages shows one error, scrolling up again retries, and they're loaded once at a time`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // the pair of the validation test, its messages are told apart by the marker
    const sender = users.test2;
    const receiver = users.test3;

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`));
    const peoplePage = new PeoplePage(page);
    const inboxPage = new InboxPage(page);
    const pageErrors: Error[] = [];
    page.on('pageerror', error => pageErrors.push(error));

    // older messages are loaded from the oldest one rendered by the server, so there has to be one
    await peoplePage.goto();
    await peoplePage.openChat(receiver.fullName);
    await inboxPage.chat.sendMessage(`older messages ${Date.now()}`);
    await page.reload();
    await inboxPage.chat.messageInputFieldEnabled.waitFor();

    const historyUrl = '**/messages.frame*';
    const loadPage = () => page.evaluate(() => (window as any).pos.modules.active.chat.loadPage());
    const errorToasts = page.locator('#pos-toasts .pos-toast-error:not(.pos-toast-unloading)').filter({ hasText: 'We could not load older messages' });

    await test.step('a network error shows the error', async () => {
      await page.route(historyUrl, route => route.abort());
      await loadPage();
      await expect(errorToasts).toHaveCount(1);
    });

    await test.step('an error page shows it again, in place of the first one', async () => {
      await page.unrouteAll();
      await page.route(historyUrl, route => route.fulfill({ status: 500, contentType: 'text/html', body: '<html><body>Internal Server Error</body></html>' }));
      await loadPage();
      await expect(errorToasts).toHaveCount(1);
    });

    await test.step('the next try asks once, however many times it is started, and hides the error', async () => {
      await page.unrouteAll();
      let requests = 0;
      page.on('request', request => { if (request.url().includes('/messages.frame')) requests++; });

      const sameLoad = await page.evaluate(() => {
        const chat = (window as any).pos.modules.active.chat;
        const first = chat.loadPage();
        const second = chat.loadPage();
        return Promise.all([first, second]).then(() => first === second);
      });

      expect(sameLoad).toBe(true);
      expect(requests).toBe(1);
      await expect(errorToasts).toHaveCount(0);
    });

    expect(pageErrors).toEqual([]);

    await context?.close();
  });

  test(`a failed search shows an error in place of the results, and searching again works`, async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    const user = users.test6;
    const searched = users.test1;
    const query = searched.lastName.slice(0, 4).toLowerCase();

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${user.email}.json`));
    const inboxPage = new InboxPage(page);
    const pageErrors: Error[] = [];
    page.on('pageerror', error => pageErrors.push(error));

    await inboxPage.goto();

    const searchError = inboxPage.search.results.locator('.pos-chat-search-error');
    const searchUrl = '**/search.frame?*';

    await test.step(`results are shown for "${query}"`, async () => {
      await inboxPage.search.searchFor(query);
      expect(await inboxPage.search.isResultVisible(searched.fullName)).toBe(true);
    });

    await test.step('a network error replaces them with the error', async () => {
      await page.route(searchUrl, route => route.abort());
      await inboxPage.search.searchFor(`${query}x`);
      await expect(searchError).toHaveText('We could not search. Please try again.');
      await expect(inboxPage.search.getResultByFullName(searched.fullName)).toHaveCount(0);
    });

    await test.step('so does an error page', async () => {
      await page.unrouteAll();
      await page.route(searchUrl, route => route.fulfill({ status: 500, contentType: 'text/html', body: '<html><body>Internal Server Error</body></html>' }));
      await inboxPage.search.searchFor(query);
      await expect(searchError).toHaveText('We could not search. Please try again.');
      await expect(inboxPage.search.getResultByFullName(searched.fullName)).toHaveCount(0);
    });

    await test.step('searching again shows the results', async () => {
      await page.unrouteAll();
      await inboxPage.search.searchFor(query.slice(0, 3));
      expect(await inboxPage.search.isResultVisible(searched.fullName)).toBe(true);
      await expect(searchError).toHaveCount(0);
    });

    expect(pageErrors).toEqual([]);

    await context?.close();
  });
});
