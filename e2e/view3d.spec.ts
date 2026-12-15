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

/** Share of pixels in the 3D canvas that are not the paper background (the building is drawn). */
async function modelShare(page: Page): Promise<number> {
  const png = (await page.locator('.v3-canvas').screenshot({ style: '.v3-bar { visibility: hidden !important; }' })).toString('base64');
  return page.evaluate(async (b64) => {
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
      // The paper is #f6f1e4 (246, 241, 228).
      if (Math.abs(d[i]! - 246) + Math.abs(d[i + 1]! - 241) + Math.abs(d[i + 2]! - 228) > 60) ink++;
    }
    return ink / (c.width * c.height);
  }, png);
}

/** Switch to 3D; resolves true when the WebGL view is up, false when the app showed its no-WebGL message instead. */
async function enter3D(page: Page): Promise<boolean> {
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const up = page.locator('.v3-canvas');
  const note = page.locator('.v3-note');
  await expect.poll(async () => (await up.isVisible()) || (await note.isVisible())).toBe(true);
  if (await note.isVisible()) {
    await expect(note).toContainText('WebGL');
    return false;
  }
  return true;
}

for (const [name, url] of Object.entries(targets)) {
  test.describe(name, () => {
    test('2D to 3D and back: orbit, zoom, pan, presets, layers, then 2D is unchanged', async ({ page }) => {
      // Many orbit/zoom/pan steps, each a frame of the roof covering on the CI's software WebGL: about 17 s locally, over 30 s on CI.
      test.setTimeout(90_000);
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      const two = page.getByRole('button', { name: '2D', exact: true });
      const three = page.getByRole('button', { name: '3D', exact: true });
      await expect(two).toHaveAttribute('aria-pressed', 'true');
      await expect(three).toHaveAttribute('aria-pressed', 'false');

      // Remember where the 2D camera is (world coordinates under two screen points).
      const world = (): Promise<unknown> =>
        page.evaluate(() => {
          const t = (window as unknown as { __truss: { worldAt(x: number, y: number): unknown } }).__truss;
          return [t.worldAt(100, 100), t.worldAt(500, 300)];
        });
      // Zoom the 2D view first so there is a camera state worth restoring.
      const box = (await page.locator('#game canvas').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(300);
      const before = await world();

      if (!(await enter3D(page))) {
        // No WebGL here: the app stays in 2D.
        await expect(two).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#game canvas')).toBeVisible();
        return;
      }
      await expect(three).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#game canvas')).toBeHidden();
      await expect.poll(() => modelShare(page), { timeout: 15_000 }).toBeGreaterThan(0.03);

      const v3 = page.locator('.v3-canvas');
      const b = (await v3.boundingBox())!;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const shot = async (): Promise<Buffer> => v3.screenshot({ style: '.v3-bar { visibility: hidden !important; }' });
      const still = await shot();

      // Left-drag orbits.
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 120, cy + 40, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => Buffer.compare(still, await shot())).not.toBe(0);
      // Wheel zooms, shift-drag pans.
      const orbited = await shot();
      await page.mouse.wheel(0, -400);
      await expect.poll(async () => Buffer.compare(orbited, await shot())).not.toBe(0);
      const zoomed = await shot();
      await page.keyboard.down('Shift');
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx - 80, cy - 30, { steps: 6 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await expect.poll(async () => Buffer.compare(zoomed, await shot())).not.toBe(0);

      // Presets and reset.
      for (const label of ['Front view', 'Side view', 'Top view']) {
        await page.getByRole('button', { name: label }).click();
        await expect.poll(() => modelShare(page)).toBeGreaterThan(0.01);
      }
      const top = await shot();
      await page.getByRole('button', { name: 'Reset view' }).click();
      await expect.poll(async () => Buffer.compare(top, await shot())).not.toBe(0);
      await expect.poll(() => modelShare(page)).toBeGreaterThan(0.03);

      // Layers: roof sheathing is off by default and can be turned on.
      await page.getByRole('button', { name: 'Layers' }).click();
      const roof = page.getByLabel('Roof sheathing');
      await expect(roof).not.toBeChecked();
      const noRoof = await shot();
      await roof.check();
      await expect.poll(async () => Buffer.compare(noRoof, await shot())).not.toBe(0);

      // Rebar: off by default (the footings are solid), on draws the bars through translucent concrete, a few merged meshes.
      type Stats = { layers: Record<string, boolean>; calls: number; triangles: number };
      const api = (): Promise<{ items: { layer: string; kind: string }[]; counts: { rebar?: { bars: number } } } | null> =>
        page.evaluate(() => (window as unknown as { __view3d: { sceneModel(): Promise<never> } }).__view3d.sceneModel());
      const stats = (): Promise<Stats> => page.evaluate(() => (window as unknown as { __view3d: { renderStats(): Stats } }).__view3d.renderStats());
      const rebar = page.getByLabel('Rebar');
      await expect(rebar).not.toBeChecked();
      const m = await api();
      expect(m!.items.filter((i) => i.layer === 'rebar').length).toBeGreaterThan(0);
      expect(m!.counts.rebar!.bars).toBeGreaterThan(0);
      const off = await stats();
      expect(off.layers.rebar).toBe(false);
      await rebar.check();
      const on = await stats();
      expect(on.layers.rebar).toBe(true);
      expect(on.triangles).toBeGreaterThan(off.triangles);
      expect(on.calls - off.calls).toBeLessThan(40);
      await rebar.uncheck();

      // Back to 2D: the Phaser canvas is back, showing the truss, in the same camera state.
      await two.click();
      await expect(page.locator('#game canvas')).toBeVisible();
      await expect(page.locator('.v3-host')).toBeHidden();
      await expect(two).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(world).toEqual(before);
      expect(errors).toEqual([]);
    });

    test('the mode is remembered across a reload', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      if (!(await enter3D(page))) return;
      await page.reload();
      await expect(page.locator('.v3-canvas')).toBeVisible();
      await expect(page.getByRole('button', { name: '3D', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: '2D', exact: true }).click();
      await page.reload();
      await expect(page.locator('#game canvas')).toBeVisible();
      await expect(page.locator('.v3-host')).toBeHidden();
      expect(errors).toEqual([]);
    });

    test('the shake needs a seismic response, then sways the building', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      if (!(await enter3D(page))) return;
      const shake = page.getByRole('button', { name: 'Shake' });
      await expect(shake).toBeDisabled();
      await expect(page.locator('.v3-hint')).toHaveText('turn on seismic loads');

      await page.evaluate(() => {
        const v = (window as unknown as { __view3d: { setSeismicResponse(r: unknown): void } }).__view3d;
        v.setSeismicResponse({ periodS: 0.5, driftIn: { transverse: 0.4, longitudinal: 0.2 } });
      });
      await expect(shake).toBeEnabled();
      await expect(page.locator('.v3-hint')).toBeHidden();
      await shake.click();
      await expect(shake).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.v3-hud')).toContainText('Period 0.50 s');
      await expect(page.locator('.v3-hud')).toContainText('20x = 8.0 in');
      const v3 = page.locator('.v3-canvas');
      const a = await v3.screenshot();
      await expect.poll(async () => Buffer.compare(a, await v3.screenshot())).not.toBe(0);
      await page.getByLabel('Direction').selectOption('longitudinal');
      await expect(page.locator('.v3-hud')).toContainText('4.0 in');
      await shake.click();
      await expect(shake).toHaveAttribute('aria-pressed', 'false');

      await page.evaluate(() => {
        (window as unknown as { __view3d: { setSeismicResponse(r: unknown): void } }).__view3d.setSeismicResponse(null);
      });
      await expect(shake).toBeDisabled();
      expect(errors).toEqual([]);
    });

    test('a member selected in the results table does not break the 3D view', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      if (!(await enter3D(page))) return;
      await page.getByRole('tab', { name: 'Results' }).click();
      const v3 = page.locator('.v3-canvas');
      await expect.poll(() => modelShare(page)).toBeGreaterThan(0.03);
      const before = await v3.screenshot({ style: '.v3-bar { visibility: hidden !important; }' });
      await page.locator('.ui-results tbody tr').first().click();
      await expect.poll(async () => Buffer.compare(before, await v3.screenshot({ style: '.v3-bar { visibility: hidden !important; }' }))).not.toBe(0);
      expect(errors).toEqual([]);
    });
  });
}

test('without WebGL the app says so and stays in 2D', async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof orig;
  });
  await page.goto(targets['http (vite preview)']);
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.locator('.v3-note')).toContainText('WebGL');
  await expect(page.getByRole('button', { name: '2D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.locator('.v3-host')).toBeHidden();
});

for (const [name, url] of Object.entries(targets)) {
  test.describe(`${name}: roof covering`, () => {
    test('switching the covering in the 3D view changes the roof items', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      if (!(await enter3D(page))) return;
      type Model = { items: { id: string; layer: string; material?: { key: string; color: number } }[] } | null;
      const roof = async (): Promise<{ id: string; layer: string; material?: { key: string; color: number } }[]> => {
        const m = await page.evaluate(() => (window as unknown as { __view3d: { sceneModel(): Promise<Model> } }).__view3d.sceneModel());
        return (m?.items ?? []).filter((i) => i.layer === 'roofCovering');
      };
      const ribbed = await roof();
      expect(ribbed.some((i) => i.material?.key === 'ribbed')).toBe(true);
      await page.getByRole('button', { name: 'Roof', exact: true }).click();
      await page.locator('.v3-roofpanel select').nth(0).selectOption('shingles');
      await expect.poll(async () => (await roof()).some((i) => i.material?.key === 'shingles')).toBe(true);
      expect((await roof()).some((i) => i.material?.key === 'deck')).toBe(true);
      await page.locator('.v3-roofpanel select').nth(1).selectOption('brown');
      await expect.poll(async () => (await roof()).find((i) => i.material?.key === 'shingles')?.material?.color).toBe(0x5b4331);
      await page.locator('.v3-roofpanel select').nth(0).selectOption('corrugated');
      await expect.poll(async () => (await roof()).some((i) => i.material?.key === 'corrugated')).toBe(true);
      await expect.poll(() => modelShare(page)).toBeGreaterThan(0.03);
      expect(errors).toEqual([]);
    });
  });
}
