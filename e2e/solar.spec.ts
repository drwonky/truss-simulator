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

const panel = (page: Page) => page.locator('.tab-panel:not([hidden])');

async function open(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name, exact: true }).click();
}

type SceneProbe = { counts: { panels?: number }; items: { id: string; layer: string; instances: { position: number[] }[] }[] } | null;
async function scene(page: Page): Promise<SceneProbe> {
  return page.evaluate(async () => (window as unknown as { __view3d: { sceneModel(): Promise<SceneProbe> } }).__view3d.sceneModel());
}

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('Solar tab: enable, choose the plane of a dual-pitch roof, the panels show in the 3D scene and the top chord load follows', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();

      // A dual-pitch truss: two planes on each side.
      await open(page, 'Template');
      await panel(page).getByLabel('Truss type').selectOption('dual-pitch');

      await open(page, 'Solar');
      await expect(panel(page).locator('.ui-solar-summary')).toContainText('off');
      expect((await scene(page))?.counts.panels).toBeUndefined();
      await open(page, 'Loads');
      await expect(panel(page).locator('[data-testid="solar-load"]')).toBeHidden();

      await open(page, 'Solar');
      await panel(page).getByLabel('Put solar panels on the roof').check();
      const plane = panel(page).getByLabel(/^Roof plane/);
      const labels = await plane.locator('option').allTextContents();
      expect(labels).toHaveLength(4);
      expect(labels.join('|')).toMatch(/Lower .*\/12/);
      expect(labels.join('|')).toMatch(/Upper .*\/12/);
      await panel(page).getByLabel('Orientation').selectOption('landscape');
      await panel(page).getByRole('textbox', { name: 'Number of panels' }).fill('3');
      await plane.selectOption({ index: 1 });
      // Fits: the summary gives the array and no warning.
      await expect(panel(page).locator('.ui-solar-summary')).toContainText('Array footprint');
      await expect(panel(page).locator('[data-testid="solar-warning"]')).toHaveCount(0);

      // The panels are in the 3D scene model, one frame and one glass instance per panel.
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(3);
      const s = (await scene(page))!;
      expect(s.items.filter((i) => i.layer === 'solar').map((i) => i.id).sort()).toEqual(['solar:frame', 'solar:glass']);
      expect(s.items.find((i) => i.id === 'solar:glass')!.instances).toHaveLength(3);

      // The Loads tab shows the dead load of the array, and it changes with the plane.
      await open(page, 'Loads');
      const first = await panel(page).locator('[data-testid="solar-load"]').innerText();
      expect(first).toContain('psf along the slope');
      await open(page, 'Results');
      const results1 = await panel(page).innerText();
      await open(page, 'Solar');
      await plane.selectOption({ index: 0 });
      await open(page, 'Loads');
      const second = await panel(page).locator('[data-testid="solar-load"]').innerText();
      expect(second).not.toBe(first);
      await open(page, 'Results');
      expect(await panel(page).innerText()).not.toBe(results1);

      // Too many panels: a warning and the most that fit.
      await open(page, 'Solar');
      await panel(page).getByRole('textbox', { name: 'Number of panels' }).fill('40');
      await expect(panel(page).locator('[data-testid="solar-warning"]').first()).toContainText('do not fit');
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(40);

      // Reset puts the defaults back: off, no panels.
      await panel(page).getByRole('button', { name: 'Reset Solar panels to defaults' }).click();
      await expect.poll(async () => (await scene(page))?.counts.panels).toBeUndefined();
      expect(errors).toEqual([]);
    });

    test('Solar tab: add a second array on the other slope, fill both slopes, and the panels of all arrays are in the 3D scene', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Template');
      await panel(page).getByLabel('Truss type').selectOption('dual-pitch');
      await open(page, 'Solar');
      await panel(page).getByLabel('Put solar panels on the roof').check();
      const cards = panel(page).locator('[data-testid="solar-array"]');
      await expect(cards).toHaveCount(1);
      await cards.first().getByLabel('Orientation').selectOption('landscape');
      await cards.first().getByRole('textbox', { name: 'Number of panels' }).fill('2');
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(2);

      // Add array: a second card on a free plane, with the most panels that fit.
      await panel(page).getByRole('button', { name: 'Add array' }).click();
      await expect(cards).toHaveCount(2);
      await expect(panel(page).locator('[data-testid="solar-totals"]')).toContainText('Panels');
      const second = cards.nth(1).getByRole('textbox', { name: 'Number of panels' });
      const fitted = Number(await second.inputValue());
      expect(fitted).toBeGreaterThan(1);
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(2 + fitted);
      await second.fill('1');
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(3);
      await expect(panel(page).locator('[data-testid="solar-overlap-warning"]')).toHaveCount(0);

      // Both arrays are in the same frame and glass items of the scene.
      const s = (await scene(page))!;
      expect(s.items.find((i) => i.id === 'solar:frame')!.instances).toHaveLength(3);

      // Fill both slopes of the left side: the most that fit on each plane.
      await panel(page).getByRole('button', { name: 'Fill both slopes of this side' }).click();
      await expect(cards).toHaveCount(2);
      const counts = await cards.getByRole('textbox', { name: 'Number of panels' }).evaluateAll((els) => els.map((e) => Number((e as HTMLInputElement).value)));
      expect(counts.every((c) => c >= 1)).toBe(true);
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(counts[0]! + counts[1]!);

      // The Loads tab shows both arrays, and removing one drops its panels.
      await open(page, 'Loads');
      await expect(panel(page).locator('[data-testid="solar-load"]')).toContainText('Array 2');
      await open(page, 'Solar');
      await cards.nth(1).getByRole('button', { name: 'Remove array 2' }).click();
      await expect(cards).toHaveCount(1);
      await expect.poll(async () => (await scene(page))?.counts.panels).toBe(counts[0]!);
      expect(errors).toEqual([]);
    });
  });
}
