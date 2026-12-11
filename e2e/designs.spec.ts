import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL = 'http://localhost:4319/';

const spanField = (page: Page) => page.locator('.tab-panel[aria-label="Template"]').getByLabel(/^Span/).first();

async function boot(page: Page): Promise<void> {
  await page.goto(URL);
  await expect(page.locator('#game canvas')).toBeVisible();
}
async function tab(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name }).click();
}
const designs = (page: Page) => page.locator('.tab-panel[aria-label="Designs"]');
async function setSpan(page: Page, text: string): Promise<void> {
  await tab(page, 'Template');
  const f = spanField(page);
  await f.fill(text);
  await f.blur();
}

test.describe('saved designs', () => {
  test('save, change, reload (last session returns), load restores the saved one', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await boot(page);
    await tab(page, 'Template');
    const original = await spanField(page).inputValue();

    await tab(page, 'Designs');
    await designs(page).getByLabel('Name for a new saved design').fill('Shop roof');
    await designs(page).getByRole('button', { name: 'Save design' }).click();
    await expect(designs(page).locator('.designs-item .designs-name')).toHaveText('Shop roof');
    await expect(designs(page).locator('.designs-item time').first()).toBeVisible();

    await setSpan(page, "50'-0\"");
    const changed = await spanField(page).inputValue();
    expect(changed).not.toBe(original);
    await tab(page, 'Designs');
    await expect(designs(page).locator('.ui-designs-current')).toContainText('unsaved changes');

    // The autosave (last session) brings the edit back after a reload; the saved design is untouched.
    await page.waitForTimeout(700);
    await page.reload();
    await expect(page.locator('#game canvas')).toBeVisible();
    await tab(page, 'Template');
    await expect(spanField(page)).toHaveValue(changed);
    await tab(page, 'Designs');
    await expect(designs(page).locator('.designs-item .designs-name')).toHaveText('Shop roof');
    await expect(designs(page).locator('.ui-designs-current')).toContainText('Shop roof');
    await expect(designs(page).locator('.ui-designs-current')).toContainText('unsaved changes');

    // Load restores the saved span (reloading the design being edited needs no confirmation).
    await designs(page).getByRole('button', { name: 'Load', exact: true }).click();
    await tab(page, 'Template');
    await expect(spanField(page)).toHaveValue(original);
    expect(errors).toEqual([]);
  });

  test('rename, duplicate and delete with confirmation', async ({ page }) => {
    await boot(page);
    await tab(page, 'Designs');
    const d = designs(page);
    await d.getByRole('button', { name: 'Save design' }).click();
    await d.getByRole('button', { name: 'Rename' }).click();
    await d.getByLabel(/^New name for/).fill('Garage');
    await d.getByRole('button', { name: 'Save name' }).click();
    await expect(d.locator('.designs-name')).toHaveText('Garage');
    await d.getByRole('button', { name: 'Duplicate' }).click();
    await expect(d.locator('.designs-item')).toHaveCount(2);
    await d.locator('.designs-item').first().getByRole('button', { name: 'Delete' }).click();
    await d.getByRole('button', { name: 'Cancel' }).click();
    await expect(d.locator('.designs-item')).toHaveCount(2);
    await d.locator('.designs-item').first().getByRole('button', { name: 'Delete' }).click();
    await d.locator('.designs-confirm-delete').click();
    await expect(d.locator('.designs-item')).toHaveCount(1);
  });

  test('export all downloads parseable JSON and import restores the designs', async ({ page }) => {
    await boot(page);
    await tab(page, 'Template');
    const original = await spanField(page).inputValue();
    await tab(page, 'Designs');
    const d = designs(page);
    await d.getByLabel('Name for a new saved design').fill('Exported');
    await d.getByRole('button', { name: 'Save design' }).click();

    const [dl] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Export all (JSON)' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^truss-designs-\d{4}-\d{2}-\d{2}\.json$/);
    const file = (await dl.path())!;
    const obj = JSON.parse(readFileSync(file, 'utf8'));
    expect(obj.schema).toBe('truss-simulator-profiles/1');
    expect(obj.designs).toHaveLength(1);
    expect(obj.designs[0].name).toBe('Exported');
    expect(obj.designs[0].input.templateId).toBe('fink');

    const [one] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Download JSON' }).click()]);
    expect(JSON.parse(readFileSync((await one.path())!, 'utf8')).schema).toBe('truss-simulator-profile/1');

    // Change the design, delete the saved copy, then import the export: it comes back with the original span.
    await d.locator('.designs-item').getByRole('button', { name: 'Delete' }).click();
    await d.locator('.designs-confirm-delete').click();
    await expect(d.locator('.designs-item')).toHaveCount(0);
    await setSpan(page, "55'-0\"");
    await tab(page, 'Designs');
    await d.locator('input.designs-file').setInputFiles(file);
    await expect(d.locator('.designs-item .designs-name')).toHaveText('Exported');
    await expect(d.locator('.designs-status')).toContainText('Imported 1 design');
    await d.getByRole('button', { name: 'Load', exact: true }).click();
    await tab(page, 'Template');
    await expect(spanField(page)).toHaveValue(original);

    // Importing the same file again never overwrites: it adds a copy.
    await tab(page, 'Designs');
    await d.locator('input.designs-file').setInputFiles(file);
    await expect(d.locator('.designs-item')).toHaveCount(2);
    await expect(d.locator('.designs-item').filter({ hasText: 'imported copy' })).toHaveCount(1);
  });

  test('import accepts the report JSON and shows a clear error for a bad file', async ({ page }) => {
    await boot(page);
    await tab(page, 'Results');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: 'Download data (JSON)' }).click()]);
    const report = (await dl.path())!;
    await tab(page, 'Designs');
    const d = designs(page);
    await d.locator('input.designs-file').setInputFiles(report);
    await expect(d.locator('.designs-item')).toHaveCount(1);
    await expect(d.locator('.designs-item .designs-what')).toContainText('Fink');

    const bad = join(mkdtempSync(join(tmpdir(), 'designs-')), 'bad.json');
    writeFileSync(bad, '{"hello": 1}');
    await d.locator('input.designs-file').setInputFiles(bad);
    await expect(d.locator('.designs-status')).toContainText('Nothing was imported');
    await expect(d.locator('.designs-notices')).toContainText('Not a Truss Simulator file');
    await expect(d.locator('.designs-item')).toHaveCount(1);
  });
});
