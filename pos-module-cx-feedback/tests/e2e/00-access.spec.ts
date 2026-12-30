import { test, expect } from '@playwright/test';
import { S, signIn } from './helpers';

// CX-03: without the host's permission every module URL answers 404 and
// reveals nothing; responses carry the security headers.
test.describe('access gate', () => {
  test('anonymous POST to the retry endpoint is a 404 with security headers', async ({ request }) => {
    const response = await request.post('/cx-feedback/analysis/retry', { form: { respond: 'json' } });
    expect(response.status()).toBe(404);
    const headers = response.headers();
    expect(headers['cache-control']).toContain('no-store');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('same-origin');
    // the instance may already send DENY (stricter); either keeps the page out of foreign frames
    expect(['SAMEORIGIN', 'DENY']).toContain(headers['x-frame-options']);
    expect(await response.text()).not.toContain('cx_feedback');
  });

  test('GET of a POST endpoint is a 404', async ({ request }) => {
    const response = await request.get('/cx-feedback/analysis/retry');
    expect(response.status()).toBe(404);
  });
});

// CX-20: every module URL is closed without access, POSTs need the CSRF token, and bad URL
// values never end in a server error.
const GETS = [
  '/cx-feedback', '/cx-feedback/analytics', '/cx-feedback/analytics/drivers', '/cx-feedback/analytics/trends',
  '/cx-feedback/dictionaries', '/cx-feedback/dictionary', '/cx-feedback/reviews', '/cx-feedback/reviews/items',
  '/cx-feedback/reviews/values.json?kind=agency', '/cx-feedback/surveys', '/cx-feedback/surveys/new',
  `${S}/analytics`, `${S}/drivers`, `${S}/reviews`, `${S}/rules/new`, `${S}/rules/1`, `${S}/rule-count`, `${S}/settings`,
];
const POSTS = [
  '/cx-feedback/analysis/retry', '/cx-feedback/dictionaries/starter', '/cx-feedback/dictionary/topics',
  '/cx-feedback/surveys/new', `${S}/rules/new`, `${S}/settings`, `${S}/tickets`,
];

test.describe('security (CX-20)', () => {
  for (const who of ['anonymous', 'other'] as const) {
    test(`${who}: every URL is a 404`, async ({ page }) => {
      if (who === 'other') await signIn(page, 'other');
      for (const url of GETS) {
        expect((await page.request.get(url, { maxRedirects: 0 })).status(), `GET ${url}`).toBe(404);
      }
      for (const url of POSTS) {
        expect((await page.request.post(url, { maxRedirects: 0 })).status(), `POST ${url}`).toBe(404);
      }
    });
  }

  test('admin POST without the CSRF token is refused', async ({ page }) => {
    await signIn(page);
    for (const url of POSTS) {
      expect((await page.request.post(url, { maxRedirects: 0 })).status(), `POST ${url}`).toBe(404);
    }
  });

  test('impossible, oversized and multi-line URL values never give a 500', async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page);
    const bad = [
      'from=9999-99-99&to=9999-99-99', 'from=0000-00-00&to=0001-01-01', 'from=2026-02-31&to=2026-02-31',
      'from=2026-01-01%0Ax&to=2026-01-02%0Ax', 'cursor=2026-01-01T00:00:00Z%7C99999999999999999999999',
      'review=1%0Ax', 'agency[]=_all', 'q[a]=x', 'prop=x',
    ];
    for (const path of [`${S}/reviews`, `${S}/analytics`, '/cx-feedback/reviews/items']) {
      for (const q of bad) {
        expect((await page.request.get(`${path}?${q}`)).status(), `${path}?${q}`).toBe(200);
      }
    }
  });
});
