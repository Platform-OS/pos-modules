import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'child_process';

// CX-61: public survey answer page /cx/s/<token> (prototype S17). Tokens come from the example
// app helper cx_test/survey_answer_e2e (a live native survey with an invite, an expired token and
// a closed survey); no sign-in: the page is public.
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const ENV = process.env.CX_ENV || (process.env.MPKIT_URL ? 'ci' : 'cx-dev');
const XSS = '<script>window.cxXss=1</script><b>bold</b> & "quotes"';

type Tokens = { token: string; expired_token: string; closed_token: string };

function liquid(code: string): string {
  const out = execFileSync('pos-cli', ['exec', 'liquid', ENV, code], { encoding: 'utf8' });
  return out.trim().split('\n').pop() || '';
}

function setup(ticket: string): Tokens {
  return JSON.parse(liquid(`{% function r = 'cx_test/survey_answer_e2e', part: 'setup', ticket: '${ticket}' %}{{ r | json }}`));
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).include('main').withTags(WCAG).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

function scoreButton(page: Page, n: number) {
  return page.locator(`button[data-cxa-score="${n}"]`);
}

test.describe('survey answer page', () => {
  test.describe.configure({ mode: 'serial' });
  let t: Tokens;

  test.beforeAll(() => {
    t = setup(`e2e-ticket-${Date.now()}`);
  });
  test.afterAll(() => {
    liquid(`{% function r = 'cx_test/survey_answer_e2e', part: 'cleanup' %}{{ r }}`);
  });

  test('one click saves the score; keyboard change; comment escaped; thanks; axe', async ({ page }) => {
    const res = await page.goto(`/cx/s/${t.token}?r=2`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('.pos-cxa-brand')).toHaveText('Harbor City · Permits Support');
    await expect(page.getByRole('heading', { level: 1, name: 'How did we do on your request?' })).toBeVisible();
    await expect(page.getByText('Request #5288 · Permit status not updating')).toBeVisible();
    await expect(scoreButton(page, 2)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toContainText('Your score is saved');
    await axe(page);

    // keyboard only: Tab to score 4, Enter
    await page.locator('body').focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    await expect(scoreButton(page, 4)).toBeFocused();
    await Promise.all([page.waitForURL(/changed=1/), page.keyboard.press('Enter')]);
    await expect(scoreButton(page, 4)).toHaveAttribute('aria-pressed', 'true');
    await expect(scoreButton(page, 2)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('status')).toContainText('Your score is updated');

    // comment with markup: stored and shown as text, never run
    await page.getByLabel(/What could we have done better/).fill(XSS);
    await Promise.all([page.waitForURL(/thanks=1/), page.getByRole('button', { name: 'Send feedback' }).click()]);
    await expect(page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeVisible();
    await axe(page);

    await page.getByRole('link', { name: 'Change your answer' }).click();
    await expect(page.getByLabel(/What could we have done better/)).toHaveValue(XSS);
    await expect(scoreButton(page, 4)).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => (window as unknown as { cxXss?: number }).cxXss)).toBeUndefined();
    expect(await page.locator('main b').count()).toBe(0);

    // a later email click changes the same answer and keeps the comment
    await page.goto(`/cx/s/${t.token}?r=5`);
    await expect(scoreButton(page, 5)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel(/What could we have done better/)).toHaveValue(XSS);
  });

  test('comment over 2,000 characters is refused server-side', async ({ page }) => {
    await page.goto(`/cx/s/${t.token}`);
    const box = page.getByLabel(/What could we have done better/);
    await box.evaluate((el) => el.removeAttribute('maxlength'));
    await box.fill('x'.repeat(2001));
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Send feedback' }).click(),
    ]);
    expect(res.status()).toBe(422);
    await expect(page.getByRole('alert')).toContainText('The comment is too long');
    await expect(box).toHaveAttribute('aria-invalid', 'true');
  });

  test('a hash sent as the comment is never stored as text (CX-20)', async ({ page }) => {
    await page.goto(`/cx/s/${t.token}`);
    const csrf = await page.locator('input[name=authenticity_token]').first().inputValue();
    const res = await page.request.post(`/cx/s/${t.token}`, {
      form: { authenticity_token: csrf, score: '4', 'comment[a]': 'b', intent: 'send' }, maxRedirects: 0,
    });
    expect(res.status()).toBe(303);
    await page.goto(`/cx/s/${t.token}`);
    await expect(page.getByLabel(/What could we have done better/)).toHaveValue('');
  });

  test('works at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`/cx/s/${t.token}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (let n = 1; n <= 5; n++) await expect(scoreButton(page, n)).toBeInViewport();
    await axe(page);
  });

  test('expired, closed and tampered links get friendly pages', async ({ page }) => {
    let res = await page.goto(`/cx/s/${t.expired_token}?r=3`);
    expect(res?.status()).toBe(410);
    await expect(page.getByRole('heading', { level: 1, name: 'This link has expired' })).toBeVisible();
    await expect(page.locator('.pos-cxa-brand')).toHaveText('Harbor City · Permits Support');
    await axe(page);

    res = await page.goto(`/cx/s/${t.closed_token}?r=3`);
    expect(res?.status()).toBe(410);
    await expect(page.getByRole('heading', { level: 1, name: 'This survey is closed' })).toBeVisible();

    const [payload, sig] = t.token.split('.');
    const tampered = `${payload}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    res = await page.goto(`/cx/s/${tampered}?r=1`);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'This link is not valid' })).toBeVisible();
    res = await page.goto(`/cx/s/not-a-token?r=1`);
    expect(res?.status()).toBe(404);
  });

  test('POST without the authenticity token is refused', async ({ page }) => {
    await page.goto(`/cx/s/${t.token}`);
    const res = await page.request.post(`/cx/s/${t.token}`, { form: { score: '1', comment: 'x' } });
    expect(res.status()).toBe(422);
    expect(await res.text()).toContain('Your session has expired');
  });

  test('more than 20 requests a minute get 429', async ({ page }) => {
    // the limit counts per clock minute, so a run that crosses into a new minute
    // needs up to 41 requests before one is refused
    test.setTimeout(120_000);
    const statuses: number[] = [];
    while (statuses.length < 45 && !statuses.includes(429)) {
      const r = await page.request.get(`/cx/s/${t.token}`);
      statuses.push(r.status());
    }
    expect(statuses[statuses.length - 1]).toBe(429);
    expect(statuses.slice(0, -1).every((s) => s === 200)).toBe(true);
  });
});
