import { expect, test, type Page } from '@playwright/test';

/** Test hook installed by the scene (see TrussDebug in src/render/MainScene.ts). */
interface TrussHook {
  forceFailure(node: string | null, members?: string[]): void;
  nodes(): string[];
  collapsed(): boolean;
}
declare global {
  interface Window {
    __truss?: TrussHook;
  }
}

const URL = 'http://localhost:4319/';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** The canvas alone: the HTML overlays (hover states, legend) are hidden so shots compare exactly. */
const shot = (page: Page): Promise<Buffer> =>
  page.locator('#game canvas').screenshot({ style: '.ui-viz, .ui-legend { visibility: hidden !important; }' });
const collapsed = (page: Page): Promise<boolean> => page.evaluate(() => window.__truss?.collapsed() ?? false);

/** Number of strongly inked / coloured pixels on the canvas: roughly how much truss is drawn. */
/** `region` limits the count to a fraction of the canvas (x0, y0, x1, y1 in 0..1). */
async function inkPixels(page: Page, region: [number, number, number, number] = [0, 0, 1, 1]): Promise<number> {
  const png = (await shot(page)).toString('base64');
  return page.evaluate(async ([b64, r]) => {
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
    for (let y = Math.floor(r[1]! * c.height); y < r[3]! * c.height; y++) {
      for (let x = Math.floor(r[0]! * c.width); x < r[2]! * c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (d[i]! + d[i + 1]! + d[i + 2]! < 450 || Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 90) ink++;
      }
    }
    return ink;
  }, [png, region] as const);
}

async function open(page: Page): Promise<void> {
  await page.goto(URL);
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__truss?.nodes().length ?? 0)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '⋯ View' }).click();
  await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible();
}

test('a normal Replay without a failing joint leaves the truss intact', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const before = await inkPixels(page);
  expect(before).toBeGreaterThan(2000);
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(500);
  expect(await collapsed(page)).toBe(false);
  // still a whole truss (same amount of drawing, give or take label text), not a pile of pieces
  const after = await inkPixels(page);
  expect(Math.abs(after - before) / before).toBeLessThan(0.15);
  expect(errors).toEqual([]);
});

test('a failing joint collapses the truss during Replay, settles, and restores on a view change', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.evaluate(() => window.__truss?.forceFailure('tcL', ['TCL.2', 'TCL.3', 'W1']));
  const intact = await shot(page);
  expect(await collapsed(page)).toBe(false);

  await page.getByRole('button', { name: 'Replay' }).click();
  await expect.poll(() => collapsed(page), { timeout: 8000 }).toBe(true);
  // the canvas keeps changing while the pieces fall (~2 s)
  const frames: Buffer[] = [];
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(500);
    frames.push(await shot(page));
  }
  expect(frames.some((f, i) => i > 0 && Buffer.compare(f, frames[i - 1]!) !== 0)).toBe(true);
  expect(Buffer.compare(frames[0]!, intact)).not.toBe(0);

  // ...then comes to rest: two shots a moment apart are identical and differ from the intact truss
  await page.waitForTimeout(4500);
  const rest = await shot(page);
  await page.waitForTimeout(700);
  expect(Buffer.compare(rest, await shot(page))).toBe(0);
  expect(Buffer.compare(rest, intact)).not.toBe(0);
  expect(await collapsed(page)).toBe(true);

  // any view change puts the intact truss back
  await page.getByRole('button', { name: 'Ghost' }).click();
  await expect.poll(() => collapsed(page)).toBe(false);
  await page.getByRole('button', { name: 'Ghost' }).click();
  await expect.poll(async () => Buffer.compare(rest, await shot(page))).not.toBe(0);
  expect(errors).toEqual([]);
});

test('a real bolted failure (undersized bolts) collapses and settles near the truss, nothing flies off', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__truss?.nodes().length ?? 0)).toBeGreaterThan(0);
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  const panel = page.locator('.tab-panel:not([hidden])');
  await panel.getByLabel('Joints').selectOption('bolted');
  await panel.getByLabel('Bolt diameter').selectOption('0.5');
  const n = panel.getByLabel('Bolts per member', { exact: true });
  await n.fill('1');
  await n.press('Enter');
  await expect(panel.locator('.ui-joints')).toContainText('FAILS');

  await page.getByRole('button', { name: '⋯ View' }).click();
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect.poll(() => collapsed(page), { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(6000);

  // settled: the picture no longer changes, and the pieces are still around the middle of the canvas
  const rest = await shot(page);
  await page.waitForTimeout(700);
  expect(Buffer.compare(rest, await shot(page))).toBe(0);
  expect(await collapsed(page)).toBe(true);
  expect(await inkPixels(page, [0.25, 0.15, 0.85, 0.9])).toBeGreaterThan(3000);
  // and not scattered: the outer edges of the canvas stay (nearly) empty
  const edges = (await inkPixels(page, [0, 0.4, 0.05, 1])) + (await inkPixels(page, [0.95, 0.4, 1, 1]));
  expect(edges).toBeLessThan(200);
  expect(errors).toEqual([]);
});
