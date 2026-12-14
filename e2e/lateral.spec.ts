import { expect, test, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
  return errors;
}

for (const [targetName, url] of Object.entries(targets)) {
  test.describe(targetName, () => {
    test('Loads tab: wind (ASCE 7-22) is off by default; switching it on shows qh and a large wind speed gives uplift reactions', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await page.getByRole('tab', { name: 'Loads' }).click();
      const panel = page.locator('.tab-panel:not([hidden])');
      await expect(panel.getByText('Wind (ASCE 7-22)')).toBeVisible();
      await expect(panel.getByText('Seismic (ASCE 7-22)')).toBeVisible();
      const wind = panel.locator('[data-lateral-section="wind"]');
      await expect(wind.locator('[data-lateral="wind-enabled"]')).not.toBeChecked();
      await expect(panel.locator('[data-lateral-out]')).toHaveCount(0);

      // No wind in the default design: no uplift in the results.
      await page.getByRole('tab', { name: 'Results' }).click();
      await expect(page.locator('.tab-panel:not([hidden]) .ui-reactions tr.uplift')).toHaveCount(0);

      await page.getByRole('tab', { name: 'Loads' }).click();
      await wind.locator('[data-lateral="wind-enabled"]').check();
      const out = wind.locator('[data-lateral-out="wind"]');
      // 115 mph, Exposure C, the default Fink: qh = 0.00256 Kh V^2 with Kh at the mean roof height (about 0.9): around 30 psf.
      await expect(out).toContainText('Velocity pressure qh');
      await expect(out).toContainText(/qh \(Kh 0\.\d+\): \d\d(\.\d)? psf/);
      await expect(out).toContainText('MWFRS base shear');
      await expect(out).toContainText('Truss ties C&C');

      // A very high wind speed lifts the truss off its supports under 0.6D + 0.6W.
      const v = wind.getByLabel('Basic wind speed V (mph)');
      await v.fill('200');
      await expect(out).toContainText(/qh \(Kh 0\.\d+\): 87(\.\d)? psf/);
      await page.getByRole('tab', { name: 'Results' }).click();
      const results = page.locator('.tab-panel:not([hidden])');
      await expect(results.locator('.ui-reactions tr.uplift').first()).toBeVisible();
      await expect(results.locator('.ui-reactions')).toContainText('UPLIFT');

      // The combinations with W are in the Checks tab list of results (load combinations table of the results).
      await expect(results).toContainText('0.6D + 0.6W');
      expect(errors).toEqual([]);
    });

    test('Loads tab: seismic (ASCE 7-22) shows the Hazard Tool link, SDC and Cs', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await page.getByRole('tab', { name: 'Loads' }).click();
      const panel = page.locator('.tab-panel:not([hidden])');
      const seismic = panel.locator('[data-lateral-section="seismic"]');
      await seismic.locator('[data-lateral="seismic-enabled"]').check();
      await expect(seismic.locator('a[href="https://asce7hazardtool.online/"]')).toBeVisible();
      const out = seismic.locator('[data-lateral-out="seismic"]');
      // Defaults SDS 0.5 g, SD1 0.3 g, risk category II: seismic design category D.
      await expect(out).toContainText('Seismic design category: D');
      await expect(out).toContainText('Cs at R = 6.5');
      await expect(out).toContainText('Seismic weight W');
      expect(errors).toEqual([]);
    });
  });
}
