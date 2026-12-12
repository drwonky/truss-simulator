import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

/** Select by label text within the visible panel (several fields share a label: pick the nth). */
async function pick(page: Page, label: string, value: string, nth = 0): Promise<void> {
  await page.locator('.tab-panel:not([hidden])').getByLabel(label, { exact: true }).nth(nth).selectOption(value);
}

async function chooseSteel(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Template' }).click();
  await pick(page, 'Material', 'steel');
  // top chord and bottom chord 2x3 x 11 ga, webs 1x2 x 14 ga (the defaults), set explicitly
  await pick(page, 'Tube dimensions', '2x3', 0);
  await pick(page, 'Wall thickness', '0.12', 0);
  await pick(page, 'Tube dimensions', '1x2', 2);
  await pick(page, 'Wall thickness', '0.083', 2);
}

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('steel truss: choose steel, see checks with AISC sections, the welded joint table, a doubler, the drawing and the report', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await chooseSteel(page);
      await expect(page.getByLabel('Saw kerf', { exact: true })).toBeVisible();
      await pick(page, 'Steel stock length', '24');

      // Checks tab: steel labels, AISC governing check, welded joints
      await page.getByRole('tab', { name: 'Checks' }).click();
      const members = page.locator('table[aria-label="Member checks"]');
      await expect(members).toContainText('HSS 2x3x11ga A500C');
      await expect(members).toContainText('HSS 1x2x14ga A500C');
      await expect(members).toContainText(/AISC H1-1b/);
      await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toContainText('OK');

      // Material & Connections: welded joints and the doubler
      await page.getByRole('tab', { name: 'Material & Connections' }).click();
      await expect(page.getByText('Reinforcing plate (doubler) on the chord face')).toBeVisible();
      await expect(page.getByLabel('Plate thickness', { exact: true })).toBeHidden();
      await pick(page, 'Reinforcing plate (doubler) on the chord face', 'all');
      await expect(page.getByLabel('Plate thickness', { exact: true })).toBeVisible();
      await pick(page, 'Plate thickness', '0.25');
      await expect(page.locator('.tab-panel:not([hidden]) table[aria-label="Welded joints"]')).toBeVisible();
      await expect(page.locator('.tab-panel:not([hidden]) table[aria-label="Welded joints"]')).toContainText(/0\.25 x 2 x 4 in/);

      // The drawing renders
      await expect(page.locator('#game canvas')).toBeVisible();

      // Report downloads
      await page.getByRole('tab', { name: 'Results' }).click();
      const button = page.getByRole('button', { name: 'Download report (PDF)' });
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), button.click()]);
      const bytes = readFileSync((await dl.path())!);
      expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const jsonButton = page.getByRole('button', { name: 'Download data (JSON)' });
      const [jl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), jsonButton.click()]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const obj = JSON.parse(readFileSync((await jl.path())!).toString('utf8')) as Record<string, any>;
      expect(obj.steel.sections.length).toBeGreaterThanOrEqual(2);
      expect(obj.input.steelJoint.doubler.mode).toBe('all');
      expect(obj.steel.weights.doublerWeightLb).toBeGreaterThan(0);
      expect(obj.steel.weights.stockFt).toBe(24);
      expect(obj.steel.weights.bars.length).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    });

    test('steel post and beam: Walls & Beams sizes the lightest steel beam and post', async ({ page }) => {
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await page.getByRole('tab', { name: 'Walls & Beams' }).click();
      await pick(page, 'Wall type', 'postBeam');
      await pick(page, 'Post and beam construction', 'steel');
      await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toContainText(/Use a .* beam .* on HSS .* posts/);
      await expect(page.locator('table[aria-label="Steel post and beam checks"]')).toBeVisible();
      await pick(page, 'Steel beam shape', 'w');
      await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toContainText(/Use a W\d+x\d+ \(A992\) beam/);
    });
  });
}
