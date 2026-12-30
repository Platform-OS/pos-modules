import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signIn } from './helpers';

// CX-27: the shared review filter form (modules/cx_feedback/filters/review_filter),
// hosted by the example page /cx-example/filter like a notification form would.
test.describe('shared review filter form', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('keyboard use, live Reads as, round trip through filters/check', async ({ page }) => {
    await page.goto('/cx-example/filter');
    const block = page.locator('[data-cxf]');
    const reads = block.locator('[data-cxf-sentence]');
    await expect(reads).toHaveText('Any review.');
    await expect(reads).toHaveAttribute('aria-live', 'polite');

    // score by keyboard
    await page.getByRole('checkbox', { name: '1 star' }).focus();
    await page.keyboard.press('Space');
    await page.getByRole('checkbox', { name: '2 stars' }).check();
    await expect(reads).toHaveText('A review is analysed where score is 1 or 2');

    // topic rows: add two, set sentiment, remove one, match all
    const add = block.getByRole('button', { name: '+ Add topic' });
    await add.focus();
    await page.keyboard.press('Enter');
    await expect(block.getByRole('combobox', { name: 'Topic 1', exact: true })).toBeFocused();
    await add.click();
    await block.getByRole('combobox', { name: 'Sentiment for topic 2' }).selectOption('');
    const t1 = await block.getByRole('combobox', { name: 'Topic 1', exact: true }).locator('option:checked').textContent();
    const t2 = await block.getByRole('combobox', { name: 'Topic 2', exact: true }).locator('option:checked').textContent();
    await expect(reads).toHaveText(`A review is analysed where score is 1 or 2 AND (${t1} is negative OR ${t2} is mentioned)`);
    await block.getByRole('radio', { name: 'All topics (AND)' }).check();
    await expect(reads).toContainText(`(${t1} is negative AND ${t2} is mentioned)`);
    await add.click();
    await block.getByRole('button', { name: 'Remove topic 3' }).click();
    await expect(block.locator('[data-cxf-row]')).toHaveCount(2);

    // agency multi-select: open with keyboard, search, pick, Escape closes
    const agency = block.locator('[data-cxf-ms][data-cxf-label="Agency"]');
    await agency.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(agency).toHaveAttribute('open', '');
    await agency.getByRole('searchbox').fill('e2e alpha');
    await agency.getByRole('checkbox', { name: 'E2E Alpha Agency' }).check();
    await expect(agency.locator('[data-cxf-ms-summary]')).toHaveText('E2E Alpha Agency');
    await page.keyboard.press('Escape');
    await expect(agency).not.toHaveAttribute('open', '');
    await expect(agency.locator('summary')).toBeFocused();
    await expect(reads).toContainText('AND agency is E2E Alpha Agency');

    // axe: no WCAG 2.1 A/AA violations in the block (dropdown open and closed)
    await agency.locator('summary').click();
    const axe = await new AxeBuilder({ page }).include('[data-cxf]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await page.keyboard.press('Escape');

    const clientSentence = (await reads.textContent())!.replace('A review is analysed where ', '');
    await Promise.all([page.waitForNavigation(), page.getByRole('button', { name: 'Save' }).click()]);
    await expect(page.locator('[data-test=valid]')).toHaveText('true');
    await expect(page.locator('[data-test=sentence]')).toHaveText(clientSentence);
    const saved = JSON.parse((await page.locator('[data-test=json]').textContent())!);
    expect(saved.scores).toEqual([1, 2]);
    expect(saved.topics.match).toBe('all');
    expect(saved.topics.rows).toHaveLength(2);
    expect(saved.topics.rows[1].sentiment).toBe('');
    expect(saved.agency_ids).toEqual(['e2e-a']);
    // the saved filter renders back into the form
    await expect(block.locator('[data-cxf-row]')).toHaveCount(2);
    await expect(block.locator('[data-cxf-sentence]')).toHaveText(`A review is analysed where ${clientSentence}`);
  });
});
