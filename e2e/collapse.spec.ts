import { expect, test, type Page } from '@playwright/test';

/** Test hook installed by the scene (see TrussDebug in src/render/MainScene.ts). */
interface TrussHook {
  forceFailure(node: string | null, members?: string[]): void;
  nodes(): string[];
  collapsed(): boolean;
  settled(): boolean;
  worldAt(sx: number, sy: number): { x: number; y: number };
}
declare global {
  interface Window {
    __truss?: TrussHook;
  }
}

const URL = 'http://localhost:4319/';

// The physics plays in simulated time; on GPU-less CI runners the frames come slowly.
test.slow();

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

/** Vertical distribution of the ink on the canvas: its mean height (0 = top, 1 = bottom) and the share below `from` (0..1). */
async function inkProfile(page: Page, from = 0.6): Promise<{ meanY: number; below: number; ink: number }> {
  const png = (await shot(page)).toString('base64');
  return page.evaluate(async ([b64, f]) => {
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
    let sumY = 0;
    let below = 0;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (d[i]! + d[i + 1]! + d[i + 2]! < 450 || Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 90) {
          ink++;
          sumY += y / c.height;
          if (y >= f! * c.height) below++;
        }
      }
    }
    return { meanY: ink ? sumY / ink : 0, below: ink ? below / ink : 0, ink };
  }, [png, from] as const);
}

/** Wait until the canvas stops changing (the pieces have come to rest): two shots 1.2 s apart are identical. */
/**
 * Wait until the collapse has come to rest. The scene reports it (simulated time, not wall time),
 * so this works however slowly the machine draws: CI runners render WebGL in software.
 */
async function waitForRest(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__truss?.settled() ?? false), { timeout: 90_000, intervals: [250] }).toBe(true);
  await page.waitForTimeout(200); // let the last frame reach the canvas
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
  await waitForRest(page);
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
  await waitForRest(page); // the whole failure sequence plays first (a few seconds), then the pieces settle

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

test('bolted 1/2 in x 1: heel lets go, boards break, the truss comes down onto the walls and floor, and the list says so', async ({ page }) => {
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
  // the failure sequence: the heel first, then boards, ending in a collapse
  const list = panel.locator('.ui-failures');
  await expect(list).toBeVisible();
  await expect(list.locator('li').first()).toContainText('lets go');
  await expect(list.locator('li').first()).toContainText('40% load'); // 38% before the support moved to the bearing centre (a longer heel lever arm)
  await expect(list).toContainText('breaks in bending');
  await expect(list).toContainText('collapses');
  expect(await list.locator('li').count()).toBeGreaterThan(3);

  const intact = await inkProfile(page);
  expect(intact.ink).toBeGreaterThan(2000);

  await page.getByRole('button', { name: '⋯ View' }).click();
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect.poll(() => collapsed(page), { timeout: 10_000 }).toBe(true);
  await waitForRest(page);

  // collapsed: the ink has dropped towards the floor compared with the intact drawing
  const after = await inkProfile(page);
  expect(after.ink).toBeGreaterThan(2000);
  expect(after.meanY).toBeGreaterThan(intact.meanY + 0.08);
  expect(after.below).toBeGreaterThan(intact.below + 0.2);
  expect(after.below).toBeGreaterThan(0.5);
  // and nothing has flown off to the sides
  const edges = (await inkPixels(page, [0, 0.4, 0.05, 1])) + (await inkPixels(page, [0.95, 0.4, 1, 1]));
  expect(edges).toBeLessThan(200);
  expect(errors).toEqual([]);
});

test('truss plates with a very high snow load: a board breaks (no joint can fail), the list shows it', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__truss?.nodes().length ?? 0)).toBeGreaterThan(0);
  // nothing fails with the defaults
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  await expect(page.locator('.tab-panel:not([hidden]) .ui-failures')).toBeHidden();
  // 200 psf of snow
  await page.getByRole('tab', { name: 'Loads' }).click();
  const snow = page.locator('.tab-panel:not([hidden])').getByLabel('Snow load');
  await snow.fill('200');
  await snow.press('Enter');
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  const list = page.locator('.tab-panel:not([hidden]) .ui-failures');
  await expect(list).toBeVisible();
  await expect(list.locator('li').first()).toContainText('breaks in bending');
  await expect(list.locator('li').first()).not.toContainText('Joint');
  await expect(list).toContainText('collapses');
  expect(errors).toEqual([]);
});

test('wheel zoom keeps the world point under the cursor fixed', async ({ page }) => {
  await page.goto(URL);
  await expect.poll(() => page.evaluate(() => window.__truss?.nodes().length ?? 0)).toBeGreaterThan(0);
  const box = (await page.locator('#game canvas').boundingBox())!;
  const sx = box.width * 0.8;
  const sy = box.height * 0.25;
  // The initial fit can be redone after load (fonts ready, legend/toolbar insets, resize): wait until
  // the view has stopped changing before taking the reference point, or a late re-fit looks like drift.
  let last = '';
  await expect
    .poll(async () => {
      await page.waitForTimeout(300);
      const p = await page.evaluate(([x, y]) => window.__truss!.worldAt(x!, y!), [sx, sy]);
      const key = `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
      const stable = key === last;
      last = key;
      return stable;
    }, { timeout: 20000 })
    .toBe(true);
  const before = await page.evaluate(([x, y]) => window.__truss!.worldAt(x!, y!), [sx, sy]);
  await page.mouse.move(box.x + sx, box.y + sy);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => {
    const a = await page.evaluate(([x, y]) => window.__truss!.worldAt(x!, y!), [sx, sy]);
    return Math.hypot(a.x - before.x, a.y - before.y);
  }).toBeLessThan(0.5);
  // and the view really did zoom (the centre's world point moved)
  const c0 = await page.evaluate(([x, y]) => window.__truss!.worldAt(x!, y!), [box.width / 2 + 100, box.height / 2]);
  expect(Math.abs(c0.x - before.x)).toBeGreaterThan(0);
});

test('a resize after the user zoomed keeps their zoom (phone address bar showing/hiding)', async ({ page }) => {
  await page.goto(URL);
  await expect.poll(() => page.evaluate(() => window.__truss?.nodes().length ?? 0)).toBeGreaterThan(0);
  const box = (await page.locator('#game canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.4);
  await page.mouse.wheel(0, -600);
  await page.waitForTimeout(300);
  const span = async () => {
    const a = await page.evaluate(() => window.__truss!.worldAt(0, 0));
    const b = await page.evaluate(() => window.__truss!.worldAt(100, 0));
    return b.x - a.x; // world units per 100 px: changes only with zoom
  };
  const zoomed = await span();
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.width, height: vp.height - 60 });
  await page.waitForTimeout(500);
  expect(await span()).toBeCloseTo(zoomed, 3);
});
