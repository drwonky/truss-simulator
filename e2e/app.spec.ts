import { expect, test, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const targets = {
  'file:// (opened from disk)': pathToFileURL(resolve('dist/index.html')).href,
  'http (vite preview)': 'http://localhost:4319/',
};

/** Collect page errors and console errors; tests assert there are none. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
  return errors;
}

/**
 * True if the canvas shows truss strokes: a reasonable share of clearly dark or strongly colored
 * pixels. Uses a real screenshot (decoded in the page) because Phaser's WebGL buffer is not readable.
 */
async function canvasHasTruss(page: Page): Promise<boolean> {
  const png = (await page.locator('#game canvas').screenshot()).toString('base64');
  const share = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!;
      const g = d[i + 1]!;
      const b = d[i + 2]!;
      // Paper is ~#f6f1e4 and grid ~#cfc6ad; truss strokes are much darker or strongly colored.
      if (r + g + b < 450 || Math.max(r, g, b) - Math.min(r, g, b) > 90) ink++;
    }
    return ink / (c.width * c.height);
  }, png);
  return share > 0.002;
}

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('loads with no errors and renders the truss on the canvas', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await expect(page.locator('.tab')).toHaveCount(8);
      await expect.poll(() => canvasHasTruss(page), { timeout: 5000 }).toBe(true);
      expect(errors).toEqual([]);
    });

    test('results table shows member forces, and switching template updates it', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await page.getByRole('tab', { name: 'Results' }).click();
      const rows = page.locator('.ui-results tbody tr');
      await expect(rows.first()).toBeVisible();
      const finkRows = await rows.count();
      expect(finkRows).toBeGreaterThan(5);
      await expect(page.locator('.ui-results')).toContainText('BC.1');

      await page.getByRole('tab', { name: 'Template' }).click();
      await page.locator('.tab-panel:not([hidden]) select').first().selectOption('scissor');
      await page.getByRole('tab', { name: 'Results' }).click();
      await expect.poll(() => rows.count()).not.toBe(finkRows);
      expect(errors).toEqual([]);
    });
  });
}

test('selecting a member in the results table highlights it on the canvas', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Results' }).click();
  const before = await page.locator('#game canvas').screenshot();
  await page.locator('.ui-results tbody tr').first().click();
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  expect(errors).toEqual([]);
});

test('heel fixity option changes the bottom chord moment', async ({ page }) => {
  await page.goto(targets['http (vite preview)']);
  const bc1 = async (): Promise<string> => {
    await page.getByRole('tab', { name: 'Results' }).click();
    return page.locator('.ui-results tbody tr', { hasText: 'BC.1' }).first().innerText();
  };
  const pinned = await bc1();
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('rigid');
  await expect.poll(bc1).not.toBe(pinned);
});

test('opening the development source page from disk explains how to run the app', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('index.html')).href);
  await expect(page.locator('#boot-note')).toContainText('npm run dev');
});
