import { BrowserContext, expect, Locator, Page, test } from '@playwright/test';
import { PeoplePage, InboxPage } from './pages/inbox';
import { switchContext } from './helper';
import { users } from './data/users';


test.describe('Message formatting', () => {
  test('messages are formatted with Markdown, while typed HTML, headings and images are shown as typed', async ({ browser }) => {
    let context: BrowserContext | null = null;
    let page: Page;

    // the pair of the validation test, its messages are told apart by the marker
    const sender = users.test2;
    const receiver = users.test3;
    const marker = `formatting ${Date.now()}`;

    const text = [
      `${marker} **bold** *italic* ~~gone~~ \`<b>in code</b>\` https://example.com/path?a=1&b=2`,
      'second line',
      '',
      '> quoted',
      '',
      '- one',
      '- two',
      '',
      '3. third',
      '4. fourth',
      '',
      '```',
      "const tag = '<i>';",
      '```',
      '',
      '# not a heading',
      '<b>typed html</b> &copy; ![image](https://example.com/image.png) [script](javascript:alert(1))',
      '<script>window.formattingXss = true</script><img src=x onerror="window.formattingXss = true">',
      '| a | b |',
      '|---|---|',
    ].join('\n');

    // what a message's HTML has to be, live and rendered by the server - the same partial
    const expectFormatted = async (message: Locator) => {
      const content = message.locator('.pos-chat-message-text');

      await expect(content.locator('strong')).toHaveText('bold');
      await expect(content.locator('em')).toHaveText('italic');
      await expect(content.locator('del')).toHaveText('gone');
      await expect(content.locator('p > code')).toHaveText('<b>in code</b>');
      // the URL typed is a link, opened in a new tab without the chat as its opener
      const link = content.locator('a[href="https://example.com/path?a=1&b=2"]');
      await expect(link).toHaveText('https://example.com/path?a=1&b=2');
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      // a new line is a line break
      expect(await content.locator('p').first().evaluate(p => p.innerHTML)).toMatch(/<br>second line$/);
      await expect(content.locator('blockquote')).toHaveText('quoted');
      await expect(content.locator('ul > li')).toHaveText(['one', 'two']);
      await expect(content.locator('ol')).toHaveAttribute('start', '3');
      await expect(content.locator('ol > li')).toHaveText(['third', 'fourth']);
      await expect(content.locator('pre > code')).toHaveText("const tag = '<i>';");

      // shown as typed
      await expect(content).toContainText('# not a heading');
      await expect(content).toContainText('<b>typed html</b> &copy; ![image](');
      await expect(content).toContainText('<script>window.formattingXss = true</script><img src=x');
      await expect(content).toContainText('| a | b |');
      await expect(content.locator('h1, h2, b, img, script, table, hr')).toHaveCount(0);
      // a link to javascript: keeps its text, not its URL
      await expect(content.locator('a', { hasText: 'script' })).not.toHaveAttribute('href');
      expect(await page.evaluate(() => (window as any).formattingXss)).toBeUndefined();
    };

    ({ context, page } = await switchContext(context, browser, `tests/.auth/${sender.email}.json`));
    const peoplePage = new PeoplePage(page);
    const inboxPage = new InboxPage(page);
    const message = page.locator('#chat-messagesList > li', { hasText: marker });

    await test.step(`${sender.fullName} sends a message with Markdown - it's shown formatted`, async () => {
      await peoplePage.goto();
      await peoplePage.openChat(receiver.fullName);
      // sent over the channel, as typed - the input sends on Enter
      await inboxPage.startConversation();
      await page.evaluate((text) => (window as any).pos.modules.active.chat.channel.send({ message: text }), text);

      await expectFormatted(message);
    });

    await test.step('the sidebar shows its text without the Markdown', async () => {
      await expect(inboxPage.chatList.getCardLastMessage(receiver.fullName)).toContainText(`${marker} bold italic gone <b>in code</b> https://example.com/path?a=1&b=2 second line quoted`);
    });

    await test.step('after a reload, rendered by the server, it is the same', async () => {
      await page.reload();
      await expectFormatted(message);
    });

    await context?.close();
  });
});
