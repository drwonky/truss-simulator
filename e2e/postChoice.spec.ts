import { expect, test, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

const panel = (page: Page) => page.locator('.tab-panel:not([hidden])');

/** Select by label text within the visible panel (several fields share a label: pick the nth). */
async function pick(page: Page, label: string, value: string, nth = 0): Promise<void> {
  await panel(page).getByLabel(label, { exact: true }).nth(nth).selectOption(value);
}

const open = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('Reset to defaults restores one section of the Template tab and leaves the others alone', async ({ page }) => {
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Template');
      await pick(page, 'Material', 'steel');
      // Top chord 2x3 x 11 ga and webs 1x2 x 14 ga are the defaults: change both, reset only the webs.
      await pick(page, 'Tube dimensions', '3x3', 0);
      await pick(page, 'Tube dimensions', '2x3', 2);
      await pick(page, 'Wall thickness', '0.095', 2);
      await expect(panel(page).getByLabel('Tube dimensions', { exact: true }).nth(2)).toHaveValue('2x3');
      await panel(page).getByRole('button', { name: 'Reset Webs to defaults' }).click();
      await expect(panel(page).getByLabel('Tube dimensions', { exact: true }).nth(2)).toHaveValue('1x2');
      await expect(panel(page).getByLabel('Wall thickness', { exact: true }).nth(2)).toHaveValue('0.083');
      await expect(panel(page).getByLabel('Tube dimensions', { exact: true }).nth(0)).toHaveValue('3x3');
      // The recompute followed: the member table shows the reset webs and the unchanged top chord.
      await open(page, 'Checks');
      const members = page.locator('table[aria-label="Member checks"]');
      await expect(members).toContainText('HSS 1x2x14ga A500C');
      await expect(members).toContainText('HSS 3x3x11ga A500C');
    });

    test('a steel post fixed at HSS 2x2x3/16 is used by the wall design, and the lateral design reports its failure instead of upsizing it', async ({ page }) => {
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Walls & Beams');
      await pick(page, 'Wall type', 'postBeam');
      await pick(page, 'Post and beam construction', 'steel');
      // Auto: the lightest post that passes (not the 3/16 tube).
      await expect(panel(page).locator('.ui-checks-banner')).toContainText(/on HSS 2x2x13ga A500C posts/);
      // The steel form's size and wall (the wood form's "Post size" is hidden and comes first).
      await pick(page, 'Post size', '2x2', 1);
      await pick(page, 'Post wall thickness', '0.1875');
      const banner = panel(page).locator('.ui-checks-banner');
      await expect(banner).toContainText('on HSS 2x2x3/16 A500C posts');
      await expect(banner).toContainText('post fixed by you');
      await expect(panel(page).locator('.ui-walls-facts').first()).toContainText('fixed by you');

      // Wind and seismic: the Lateral tab keeps the 2x2 and says why it fails.
      await open(page, 'Loads');
      await panel(page).locator('[data-lateral="wind-enabled"]').check();
      await open(page, 'Lateral');
      const note = panel(page).locator('p.ui-hint.fails').filter({ hasText: /Post fixed at HSS 2x2x3\/16 A500C by the user: fails sway column at \d+%; choose a larger post or Auto\./ });
      await expect(note).toBeVisible({ timeout: 15_000 });
      await expect(panel(page)).toContainText('Posts: HSS 2x2x3/16 A500C (fixed by you)');

      // Back to Auto: the design picks the post again and the fixed-post note is gone.
      await open(page, 'Walls & Beams');
      await pick(page, 'Post size', 'auto', 1);
      await pick(page, 'Post wall thickness', 'auto');
      await open(page, 'Lateral');
      await expect(panel(page).locator('p.ui-hint.fails')).toHaveCount(0, { timeout: 15_000 });
    });
  });
}
