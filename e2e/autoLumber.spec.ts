import { expect, test, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

const panel = (page: Page) => page.locator('.tab-panel:not([hidden])');
const group = (page: Page, title: string) => panel(page).locator('.ui-group').filter({ has: page.locator('.ui-group-title', { hasText: new RegExp(`^${title}$`) }) });

/** Highest CSI in the Checks tab member table. */
async function maxCsi(page: Page): Promise<number> {
  await page.getByRole('tab', { name: 'Checks' }).click();
  const cells = await panel(page).locator('table[aria-label="Member checks"] tbody tr td:nth-child(8)').allTextContents();
  expect(cells.length).toBeGreaterThan(0);
  return Math.max(...cells.map(Number));
}

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('choose lumber automatically: fields lock and show the choice, the Checks tab stays under the target', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await page.getByRole('tab', { name: 'Template' }).click();

      const box = page.getByLabel('Choose lumber automatically');
      await expect(box).not.toBeChecked();
      await expect(page.getByLabel('Target CSI', { exact: true })).toBeHidden();
      await expect(group(page, 'Top chord').getByLabel('Size')).toBeEnabled();

      // Conventional lumber, target 0.90: the default Fink passes with the cheapest boards.
      await box.check();
      await expect(page.getByLabel('Lumber to choose from')).toBeVisible();
      await expect(page.getByLabel('Target CSI', { exact: true })).toHaveValue(/0\.9/);
      await expect(group(page, 'Top chord').getByLabel('Size')).toBeDisabled();
      await expect(group(page, 'Webs').getByLabel('Species / grade')).toBeDisabled();
      await expect(group(page, 'Top chord').getByLabel('Size')).toHaveValue('2x4');
      await expect(group(page, 'Top chord').getByLabel('Species / grade')).toHaveValue('spf-no2');
      await expect(panel(page).getByTestId('auto-lumber')).toContainText('Chosen automatically (target CSI 0.90): TC 2x4 SPF No.2');
      expect(await maxCsi(page)).toBeLessThanOrEqual(0.9);
      await expect(panel(page).getByTestId('auto-lumber')).toContainText('Chosen automatically');

      // Machine stress rated chords and a lower target.
      await page.getByRole('tab', { name: 'Template' }).click();
      await page.getByLabel('Lumber to choose from').selectOption('msr');
      const target = page.getByLabel('Target CSI', { exact: true });
      await target.fill('0.7');
      await target.press('Enter');
      await target.blur();
      await expect(group(page, 'Top chord').getByLabel('Species / grade')).toHaveValue(/msr/);
      await expect(group(page, 'Webs').getByLabel('Species / grade')).not.toHaveValue(/msr/);
      await expect(panel(page).getByTestId('auto-lumber')).toContainText('target CSI 0.70');
      expect(await maxCsi(page)).toBeLessThanOrEqual(0.7);

      // Untick: the chosen values stay in the fields and can be edited again.
      await page.getByRole('tab', { name: 'Template' }).click();
      await box.uncheck();
      await expect(group(page, 'Top chord').getByLabel('Size')).toBeEnabled();
      await expect(group(page, 'Top chord').getByLabel('Species / grade')).toHaveValue(/msr/);
      await expect(page.getByLabel('Target CSI', { exact: true })).toBeHidden();
      expect(errors).toEqual([]);
    });
  });
}
