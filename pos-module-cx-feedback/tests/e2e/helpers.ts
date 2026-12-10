import { Page, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

// Token written by tests/data/seed/seed.sh (CI and local dev); never committed.
export function token(): string {
  if (process.env.CX_E2E_TOKEN) return process.env.CX_E2E_TOKEN;
  return fs.readFileSync(path.join(__dirname, '..', '.e2e-token'), 'utf8').trim();
}

// Signs in through the example app's form (it carries the CSRF token the platform needs
// to keep the new session). `as: 'other'` is a signed-in user without module access.
export async function signIn(page: Page, as: 'admin' | 'other' = 'admin') {
  await page.goto('/cx-example/sign-in');
  await page.fill('#token', token());
  await page.selectOption('#as', as);
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
}

// The e2e reviews: two agencies, 45 reviews in the last 8 days (app/lib/cx_test/e2e_seed).
export const S = '/cx-feedback/surveys/inspection_reviews';
export const E2E = '/cx-feedback/surveys/inspection_reviews/reviews?agency[]=e2e-a&agency[]=e2e-b';

export async function kpi(page: Page, name: string) {
  return (await page.locator(`[data-cx-kpi="${name}"]`).textContent())?.trim();
}

export async function waitForSwap(page: Page, urlPart: string) {
  await page.waitForURL((u) => decodeURIComponent(u.toString()).includes(urlPart));
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}
