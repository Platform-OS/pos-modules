import { test, expect } from '@playwright/test';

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
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(await response.text()).not.toContain('cx_feedback');
  });

  test('GET of a POST endpoint is a 404', async ({ request }) => {
    const response = await request.get('/cx-feedback/analysis/retry');
    expect(response.status()).toBe(404);
  });
});
