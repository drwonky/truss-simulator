import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

/** The report buttons are at the top of the Results tab. */
async function openResults(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Results' }).click();
}

async function download(page: Page, name: string): Promise<{ file: string; name: string; bytes: Buffer }> {
  await openResults(page);
  const button = page.getByRole('button', { name });
  await expect(button).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), button.click()]);
  const file = await dl.path();
  return { file, name: dl.suggestedFilename(), bytes: readFileSync(file) };
}

for (const [targetName, url] of Object.entries(targets)) {
  test.describe(targetName, () => {
    test('Download report (PDF): a Letter landscape PDF of the default Fink', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      const pdf = await download(page, 'Download report (PDF)');
      expect(pdf.name).toMatch(/^truss-report-fink-\d{4}-\d{2}-\d{2}\.pdf$/);
      expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdf.bytes.length).toBeGreaterThan(100_000);
      expect(pdf.bytes.subarray(-1024).toString('latin1')).toContain('%%EOF');
      const text = pdf.bytes.toString('latin1');
      expect((text.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBeGreaterThanOrEqual(15);
      expect(text).toMatch(/\/MediaBox \[0 0 792\.? 612\.?\]/);
      await expect(page.locator('.report-status')).toContainText('Downloaded');
      expect(errors).toEqual([]);
    });

    test('Shop drawing (PDF): dimensioned assembly sheet, tables and piece sheets as a Letter landscape PDF', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      const pdf = await download(page, 'Shop drawing (PDF)');
      expect(pdf.name).toMatch(/^truss-shop-drawing-fink-\d{4}-\d{2}-\d{2}\.pdf$/);
      expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdf.bytes.subarray(-1024).toString('latin1')).toContain('%%EOF');
      expect(pdf.bytes.length).toBeGreaterThan(15_000);
      const text = pdf.bytes.toString('latin1');
      // Assembly, tables and the piece sheets of the Fink (4 distinct pieces): at least 4 pages, all Letter landscape.
      expect((text.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBeGreaterThanOrEqual(4);
      expect(text).toMatch(/\/MediaBox \[0 0 792\.? 612\.?\]/);
      await expect(page.locator('.report-status')).toContainText('Downloaded truss-shop-drawing-fink-');

      // Another truss type: the drawing follows what is on screen.
      await page.getByRole('tab', { name: 'Template' }).click();
      await page.locator('.tab-panel[aria-label="Template"] select').first().selectOption('a-frame');
      const pdf2 = await download(page, 'Shop drawing (PDF)');
      expect(pdf2.name).toMatch(/^truss-shop-drawing-a-frame-/);
      expect(pdf2.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(errors).toEqual([]);
    });

    test('the assembly sheet of the shop drawing can be previewed in the Results tab', async ({ page }) => {
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await openResults(page);
      await page.locator('.shop-preview summary').click();
      const svg = page.locator('.shop-preview-view svg');
      await expect(svg).toBeVisible({ timeout: 60_000 });
      await expect(svg).toContainText('Assembly elevation');
      await expect(svg).toContainText('P1');
      await expect(svg).toContainText('Heel');
      await expect(page.locator('.report-status')).toContainText('Shop drawing preview');
    });

    test('Download data (JSON): the whole design, for the template picked', async ({ page }) => {
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      const json = await download(page, 'Download data (JSON)');
      expect(json.name).toMatch(/^truss-report-fink-\d{4}-\d{2}-\d{2}\.json$/);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const obj = JSON.parse(json.bytes.toString('utf8')) as Record<string, any>;
      expect(obj.schema).toBe('truss-simulator-design/1');
      expect(obj.input.templateId).toBe('fink');
      expect(obj.model.members).toHaveLength(15); // 13 boards plus the two heel stubs
      expect(obj.analysis.combinations.length).toBeGreaterThanOrEqual(3);
      expect(obj.checks.members.envelope).toHaveLength(13);
      expect(obj.walls).toBeTruthy();

      // Another truss type: the download follows what is on screen.
      await page.getByRole('tab', { name: 'Template' }).click();
      await page.locator('.tab-panel[aria-label="Template"] select').first().selectOption('a-frame');
      const json2 = await download(page, 'Download data (JSON)');
      expect(json2.name).toMatch(/^truss-report-a-frame-/);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const obj2 = JSON.parse(json2.bytes.toString('utf8')) as Record<string, any>;
      expect(obj2.input.templateId).toBe('a-frame');
      expect(obj2.model.members.length).not.toBe(13);
    });
  });
}

test('the download buttons are reachable on a phone-sized screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(targets['http (vite preview)']);
  // Not on the other tabs: only on Results, above the table and its CSV download.
  await expect(page.getByRole('button', { name: 'Download report (PDF)' })).toBeHidden();
  await openResults(page);
  const pdf = page.getByRole('button', { name: 'Download report (PDF)' });
  const json = page.getByRole('button', { name: 'Download data (JSON)' });
  const shop = page.getByRole('button', { name: 'Shop drawing (PDF)' });
  await expect(pdf).toBeVisible();
  await expect(shop).toBeVisible();
  await expect(json).toBeVisible();
  const box = await pdf.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(700);
  expect(box!.height).toBeGreaterThanOrEqual(32);
  const csv = await page.getByRole('button', { name: 'Download CSV' }).boundingBox();
  expect(box!.y).toBeLessThan(csv!.y);
});
