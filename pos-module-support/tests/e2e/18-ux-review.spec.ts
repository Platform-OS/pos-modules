// UX review (Dec 2026): the join confirmation email, "Signed in as" next to
// Sign out on the gate pages, and the Install button on My profile.
import { test, expect } from '@playwright/test';
import { contentOf, contextFor, createHostUser, desk, recipients, unique, users, waitForStub } from './helpers';

test('U1. the join confirmation email is framed: steps, fallback link, expiry, reason, and a text part', async ({ page }) => {
  const email = `${unique('framed')}@e2e.example`;
  await page.goto(desk('/support-desk/join'));
  await page.fill('#pos-support-join-name', 'Fran Framed');
  await page.fill('#pos-support-join-email', email);
  await page.fill('#pos-support-join-password', 'Framed-password-2026');
  await page.fill('#pos-support-join-confirm', 'Framed-password-2026');
  await page.click('button[type=submit]');
  await expect(page.locator('.pos-support-callout[role=status]')).toBeVisible();

  const mail = await waitForStub((b) => recipients(b).includes(email));
  const html = (mail.content || []).find((c: any) => c.type === 'text/html')?.value || '';
  const text = (mail.content || []).find((c: any) => c.type === 'text/plain')?.value || '';
  expect(html).toContain('role="presentation"');
  expect(html).toContain('What happens next');
  expect(html).toMatch(/word-break:break-all;">https:\/\/[^<]+\/support-desk\/join\/verify\?token=/);
  expect(html).toContain('24 hours');
  expect(html).toMatch(/If it wasn(&#39;|')t you/);
  expect(text).toMatch(/1\. Confirm your email/);
  expect(text).toMatch(/\/support-desk\/join\/verify\?token=[^\s&]+&email=/);
  expect(contentOf(mail)).toContain('24 hours');
});

test('U2. a signed-in non-member sees which account is signed in next to Sign out', async ({ browser }) => {
  const email = `${unique('whoami')}@e2e.example`;
  const user = createHostUser(email, []);
  const { context, page } = await contextFor(browser, user);
  await page.goto(desk('/support-desk'));
  const signout = page.locator('.pos-support-gate-signout');
  await expect(signout).toContainText('Signed in as');
  await expect(signout.locator('strong')).toHaveText(email);
  // the button is small and keeps its own width, not the full card
  const button = signout.locator('button');
  const [buttonBox, formBox] = [await button.boundingBox(), await signout.boundingBox()];
  expect(buttonBox!.width).toBeLessThan(formBox!.width * 0.6);
  await context.close();
});

test('U3. My profile: Install Support app is as wide as its label, like Send test notification', async ({ browser }) => {
  const { context, page } = await contextFor(browser, users.agent);
  await page.goto(desk('/support-desk/profile'));
  // the browser shows it only after beforeinstallprompt; show it to measure
  const install = page.locator('[data-support-install]');
  await install.evaluate((el) => { (el as HTMLElement).hidden = false; });
  const [buttonBox, cardBox] = [await install.boundingBox(), await page.locator('#device').boundingBox()];
  expect(buttonBox!.width).toBeLessThan(cardBox!.width * 0.6);
  await context.close();
});
