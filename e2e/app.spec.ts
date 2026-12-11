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
      await expect(page.locator('.tab')).toHaveCount(10);
      await expect.poll(() => canvasHasTruss(page), { timeout: 10_000 }).toBe(true);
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
      // Rows carry the internal member id; the visible name follows the panel point numbers.
      await expect(page.locator('.ui-results tr[data-member="BC.1"]')).toContainText(/^C\d+-\d+/);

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
    return page.locator('.ui-results tbody tr[data-member="BC.1"]').innerText();
  };
  const pinned = await bc1();
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  await page.locator('.tab-panel:not([hidden])').getByLabel('Heel joint').selectOption('rigid');
  await expect.poll(bc1).not.toBe(pinned);
});

test('opening the development source page from disk explains how to run the app', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('index.html')).href);
  await expect(page.locator('#boot-note')).toContainText('npm run dev');
});

/** Horizontal and vertical extent (in screen pixels) of the inked truss in the canvas screenshot. */
async function trussExtent(page: Page): Promise<{ x0: number; x1: number; y0: number; y1: number; w: number; h: number }> {
  const png = (
    await page.locator('#game canvas').screenshot({ style: '.ui-viz, .ui-legend { visibility: hidden !important; }' })
  ).toString('base64');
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
    let x0 = c.width;
    let x1 = -1;
    let y0 = c.height;
    let y1 = -1;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        const r = d[i]!;
        const g = d[i + 1]!;
        const b = d[i + 2]!;
        if (r + g + b < 450 || Math.max(r, g, b) - Math.min(r, g, b) > 90) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return { x0, x1, y0, y1, w: c.width, h: c.height };
  }, png);
}

/** Left edge of the free drawing area: right of the legend when the fit keeps its column clear. */
async function freeLeft(page: Page): Promise<number> {
  return page.evaluate(() => {
    const area = document.querySelector('#canvas-area')!.getBoundingClientRect();
    const leg = document.querySelector<HTMLElement>('.ui-legend');
    if (!leg || leg.hidden || !leg.offsetWidth) return 0;
    const r = leg.getBoundingClientRect();
    return area.width >= 2.5 * r.width ? r.right - area.left : 0;
  });
}

function expectCenteredAndFitted(
  e: { x0: number; x1: number; y0: number; y1: number; w: number; h: number },
  left: number,
): void {
  // Fully inside the canvas and clear of the legend, roughly centred in the free area, and
  // filling a good part of it.
  expect(e.x0).toBeGreaterThan(left);
  expect(e.x1).toBeLessThan(e.w - 1);
  expect(e.y0).toBeGreaterThan(0);
  expect(e.y1).toBeLessThan(e.h - 1);
  const freeW = e.w - left;
  expect(Math.abs((e.x0 + e.x1) / 2 - (left + freeW / 2))).toBeLessThan(freeW * 0.06);
  expect(Math.max((e.x1 - e.x0) / freeW, (e.y1 - e.y0) / e.h)).toBeGreaterThan(0.6);
}

test('view re-fits and re-centres when the truss type or size changes', async ({ page }) => {
  await page.goto(targets['http (vite preview)']);
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  await expect(async () => expectCenteredAndFitted(await trussExtent(page), await freeLeft(page))).toPass({ timeout: 10_000 });

  // Smaller truss type (mono, 16 ft default) must not stay tiny or off-centre.
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('mono');
  await expect(async () => expectCenteredAndFitted(await trussExtent(page), await freeLeft(page))).toPass({ timeout: 10_000 });

  // Change the span: back to Fink, then set a 40 ft span.
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('fink');
  const span = page.locator('.tab-panel:not([hidden]) input').first();
  await span.fill(`40'-0"`);
  await span.press('Enter');
  await span.blur();
  await expect(async () => expectCenteredAndFitted(await trussExtent(page), await freeLeft(page))).toPass({ timeout: 10_000 });
});

test('view toolbar changes the color mode, legend and drawing; load ramp replays', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await expect(page.locator('.ui-legend')).toContainText('Force in each member');
  await page.getByRole('button', { name: '⋯ View' }).click();
  const before = await page.locator('#game canvas').screenshot();
  await page.getByLabel('Color by').selectOption('bending');
  await expect(page.locator('.ui-legend')).not.toContainText('Force in each member');
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 5000 });
  expect(errors).toEqual([]);
});

test('deflected shape is a visible toggle, off by default', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  const toggle = page.getByRole('button', { name: 'Deflected shape' });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  const before = await page.locator('#game canvas').screenshot();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ui-legend')).toContainText('Deflection');
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  expect(errors).toEqual([]);
});

test('Fink web count: 7 webs adds members to the results', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Results' }).click();
  const rows = page.locator('.ui-results tbody tr');
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await page.getByRole('tab', { name: 'Template' }).click();
  const webs = page.locator('.tab-panel:not([hidden])').getByLabel('Webs', { exact: true });
  await webs.fill('7');
  await webs.press('Enter');
  await page.getByRole('tab', { name: 'Results' }).click();
  await expect.poll(() => rows.count()).toBeGreaterThan(before);
  await expect(page.locator('.ui-results tr[data-member="W7"]')).toContainText(/^W\d+-\d+/);
  expect(errors).toEqual([]);
});

test('bolted joints: options, joint table, and undersized bolts fail', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Material & Connections' }).click();
  const panel = page.locator('.tab-panel:not([hidden])');
  await panel.getByLabel('Joints').selectOption('bolted');
  const table = panel.locator('.ui-joints');
  await expect(table).toContainText('Bolted joints');
  await expect(table).toContainText('All bolted joints hold');
  await panel.getByLabel('Bolt diameter').selectOption('0.5');
  const n = panel.getByLabel('Bolts per member', { exact: true });
  await n.fill('1');
  await n.press('Enter');
  await expect(table).toContainText('FAILS');
  await expect(table.locator('tr.fails').first()).toBeVisible();
  // Back to truss plates: the bolted table goes away.
  await panel.getByLabel('Joints').selectOption('plate');
  await expect(table).toBeHidden();
  expect(errors).toEqual([]);
});

test('Walls & Beams tab: stud wall verdict, post and beam sizes change with the post spacing, sketch, no console errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await expect(page.locator('.tab').nth(4)).toHaveText('Walls & Beams');
  await page.getByRole('tab', { name: 'Walls & Beams' }).click();
  const panel = page.locator('.tab-panel:not([hidden])');
  await expect(panel.locator('.ui-checks-banner')).toContainText('2x6 studs at 16 in o.c. are fine');
  await expect(panel.locator('table[aria-label="Wall loads"] tbody tr')).toHaveCount(2);
  await expect(panel.locator('svg.ui-wall-sketch')).toBeVisible();
  await panel.getByLabel('Wall type').selectOption('postBeam');
  await panel.getByLabel('Beam material').selectOption('dimension');
  const banner = panel.locator('.ui-checks-banner');
  await expect(banner).toContainText('3-ply 2x12 on 4x6 posts at 8 ft');
  const before = (await panel.locator('svg.ui-wall-sketch').innerHTML()).length;
  const spacing = panel.getByRole('textbox', { name: 'Post spacing, center to center' });
  await spacing.fill('12 ft');
  await expect(banner).toContainText('FAILS');
  await panel.getByLabel('Beam material').selectOption('lvl');
  await expect(banner).toContainText('LVL');
  await expect(banner).toContainText('at 12 ft');
  for (const c of ['sandwich', 'saddle', 'top']) {
    await panel.getByLabel('Beam connection').selectOption(c);
    await expect(panel.locator('svg.ui-wall-sketch')).toBeVisible();
  }
  expect((await panel.locator('svg.ui-wall-sketch').innerHTML()).length).not.toBe(before);
  // The wall follows the truss: a mono truss has two different walls.
  await page.getByRole('tab', { name: 'Template' }).click();
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('mono');
  await page.getByRole('tab', { name: 'Walls & Beams' }).click();
  await expect(panel.locator('table[aria-label="Wall loads"] tbody tr')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('phone, short canvas: the legend never sits on top of the view toolbar', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Walls & Beams' }).click();
  const overlap = async (): Promise<boolean> =>
    page.evaluate(() => {
      const bar = document.querySelector('.ui-viz')?.getBoundingClientRect();
      const leg = document.querySelector('.ui-legend') as HTMLElement | null;
      if (!bar || !leg || leg.hidden || getComputedStyle(leg).visibility === 'hidden') return false;
      const r = leg.getBoundingClientRect();
      return r.top < bar.bottom && r.bottom > bar.top && r.left < bar.right && r.right > bar.left;
    });
  for (const flex of ['0 0 90px', '0 0 110px', '0 0 140px', '0 0 60%']) {
    await page.evaluate((f) => { document.getElementById('canvas-area')!.style.flex = f; }, flex);
    await page.waitForTimeout(400);
    expect(await overlap(), flex).toBe(false);
  }
  expect(errors).toEqual([]);
});

test('Fink web panel points: automatic by default (real positions shown, greyed out); untick to position them', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  const panel = page.locator('.tab-panel:not([hidden])');
  const auto = panel.getByLabel('Automatic web positions');
  const p1 = panel.getByLabel('Web point 1', { exact: true });
  const p2 = panel.getByLabel('Web point 2', { exact: true });
  const p3 = panel.getByLabel('Web point 3', { exact: true });
  // 4 webs, automatic: the classic W positions are shown, read-only; point 3 does not exist.
  await expect(auto).toBeChecked();
  await expect(p1).toHaveValue('50%');
  await expect(p2).toHaveValue('66.67%');
  await expect(p1).toBeDisabled();
  await expect(p3).toBeHidden();
  // 7 webs: three points per half, evenly spaced.
  const webs = panel.getByLabel('Webs', { exact: true });
  await webs.fill('7');
  await webs.press('Enter');
  await expect(p3).toBeVisible();
  await expect(p1).toHaveValue('25%');
  await expect(p3).toHaveValue('75%');
  await expect(panel.getByLabel('Web point 4', { exact: true })).toBeHidden();
  // Untick: the fields unlock, starting from the positions shown; moving one redraws the truss.
  await auto.uncheck();
  await expect(p1).toBeEnabled();
  await expect(p1).toHaveValue('25%');
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  const before = await page.locator('#game canvas').screenshot();
  await p1.fill('15');
  await p1.press('Enter');
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  // An out-of-order point is reported rather than silently accepted.
  await p2.fill('16');
  await p2.press('Enter');
  await expect(page.locator('.app-status')).toContainText('Web point 2 must be at least 5%');
  await p2.fill('45');
  await p2.press('Enter');
  await expect(page.locator('.app-status')).toHaveText('');
  // Ticking it again restores the standard layout.
  await auto.check();
  await expect(p1).toHaveValue('25%');
  await expect(p1).toBeDisabled();
  expect(errors).toEqual([]);
});

test('Scissor web count: changing Webs redraws the truss', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('scissor');
  const panel = page.locator('.tab-panel:not([hidden])');
  const webs = panel.getByLabel('Webs', { exact: true });
  await expect(webs).toHaveValue('5');
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  const before = await page.locator('#game canvas').screenshot();
  await webs.fill('7');
  await webs.press('Enter');
  await expect(panel.getByLabel('Web point 3', { exact: true })).toBeVisible();
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  await expect(page.locator('.app-status')).toHaveText('');
  expect(errors).toEqual([]);
});

test('Gambrel: pick it in the truss type picker, it renders and web count redraws it', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('gambrel');
  const panel = page.locator('.tab-panel:not([hidden])');
  await expect(panel.getByLabel('Lower pitch', { exact: true })).toBeVisible();
  const webs = panel.getByLabel('Webs', { exact: true });
  await expect(webs).toHaveValue('6');
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  const before = await page.locator('#game canvas').screenshot();
  await webs.fill('8');
  await webs.press('Enter');
  await expect(panel.getByLabel('Web point 2', { exact: true })).toBeVisible();
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  await expect(page.locator('.app-status')).toHaveText('');
  expect(errors).toEqual([]);
});

test('A-frame: pick it, it renders, the collar height field is there and the Checks tab shows results', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('a-frame');
  const panel = page.locator('.tab-panel:not([hidden])');
  await expect(panel.getByLabel('Collar tie height', { exact: true })).toBeVisible();
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  await page.getByRole('tab', { name: 'Checks' }).click();
  await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toContainText('Everything passes');
  await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-members tbody tr')).not.toHaveCount(0);
  await page.getByRole('tab', { name: 'Walls' }).click();
  await expect(page.locator('.tab-panel:not([hidden]) .ui-walls-thrust')).toContainText('Rafter thrust');
  await expect(page.locator('.app-status')).toHaveText('');
  expect(errors).toEqual([]);
});

test('Checks tab: summary, tables, snow until it FAILS, failing member row selects the member', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  // The placeholder is gone: the tab shows the summary banner.
  await page.getByRole('tab', { name: 'Checks' }).click();
  const panel = page.locator('.tab-panel:not([hidden])');
  await expect(panel.locator('.ui-checks-banner')).toBeVisible();
  await expect(panel).not.toContainText('controls will appear here');
  // The default 28 ft 2x4 Fink at 30 psf snow passes (ANSI/TPI 1 member checks): every table is there.
  await expect(panel.locator('.ui-checks-banner')).toContainText('OK');
  await expect(panel.locator('.ui-checks-banner')).toContainText('Everything passes');
  await expect(panel.locator('.ui-checks-members tbody tr')).toHaveCount(13);
  await expect(panel.locator('table[aria-label="Plate joints"] tbody tr')).toHaveCount(7);
  await expect(panel.locator('table[aria-label="Bearing at supports"] tbody tr')).toHaveCount(2);
  await expect(panel.locator('table[aria-label="Deflection"] tbody tr')).toHaveCount(2);

  // Raise the snow load until it fails.
  await page.getByRole('tab', { name: 'Loads' }).click();
  const snow = page.locator('.tab-panel:not([hidden])').getByLabel('Snow load');
  await snow.fill('120');
  await snow.press('Enter');
  await page.getByRole('tab', { name: 'Checks' }).click();
  await expect(panel.locator('.ui-checks-banner')).toContainText('FAILS');
  await expect(panel.locator('.ui-checks-banner')).toContainText('is overstressed');
  const failing = panel.locator('.ui-checks-members tr.fails').first();
  await expect(failing).toBeVisible();

  // Clicking the failing member row selects it (highlighted row, and the canvas redraws).
  await expect.poll(() => canvasHasTruss(page)).toBe(true);
  const before = await page.locator('#game canvas').screenshot();
  await failing.click();
  await expect(failing).toHaveClass(/selected/);
  await expect.poll(async () => Buffer.compare(before, await page.locator('#game canvas').screenshot())).not.toBe(0);
  // The same member is highlighted in the Results table.
  const id = await failing.getAttribute('data-member');
  await page.getByRole('tab', { name: 'Results' }).click();
  await expect(page.locator(`.ui-results tr[data-member="${id}"]`)).toHaveClass(/selected/);

  // The deflection limit is a setting that changes the verdict.
  await page.getByRole('tab', { name: 'Loads' }).click();
  await snow.fill('30');
  await snow.press('Enter');
  await page.getByRole('tab', { name: 'Checks' }).click();
  await expect(panel.locator('.ui-checks-banner')).toContainText('OK');
  const total = panel.getByLabel('Total load deflection limit, L / n');
  await total.fill('5000');
  await total.press('Enter');
  await expect(panel.locator('.ui-checks-banner')).toContainText('FAILS');
  await expect(panel.locator('.ui-checks-banner')).toContainText('deflection');
  expect(errors).toEqual([]);
});

test('legend: collapsed on a phone-sized screen, opens and closes from its title', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  const toggle = page.getByRole('button', { name: /Force in each member/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.ui-legend-bands')).toBeHidden();
  const closed = await page.locator('.ui-legend').boundingBox();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.ui-legend-bands')).toBeVisible();
  const opened = await page.locator('.ui-legend').boundingBox();
  expect(opened!.height).toBeGreaterThan(closed!.height * 3);
  await toggle.click();
  await expect(page.locator('.ui-legend-bands')).toBeHidden();
  expect(errors).toEqual([]);
  await context.close();
});

test('Template tab: top chord size and species/grade are set separately and change the Checks and Results', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Template' }).click();
  const tpl = page.locator('.tab-panel:not([hidden])');
  for (const g of ['Top chord', 'Bottom chord', 'Webs']) {
    await expect(tpl.locator('.ui-group', { hasText: g }).first()).toBeVisible();
  }
  const top = tpl.locator('.ui-group', { hasText: 'Top chord' });
  await top.getByLabel('Size').selectOption('2x6');
  await top.getByLabel('Species / grade').selectOption({ label: 'Southern Pine, No. 2' });
  // Bottom chord and webs keep their defaults.
  await expect(tpl.locator('.ui-group', { hasText: 'Bottom chord' }).getByLabel('Size')).toHaveValue('2x4');
  await expect(tpl.locator('.ui-group', { hasText: 'Webs' }).getByLabel('Species / grade')).toHaveValue('spf-no2');

  await page.getByRole('tab', { name: 'Results' }).click();
  await expect(page.locator('.ui-results tbody').first()).toContainText('2x6 SYP No.2');
  await expect(page.locator('.ui-results tbody').first()).toContainText('2x4 SPF No.2');
  await page.getByRole('tab', { name: 'Checks' }).click();
  const members = page.locator('.ui-checks-members tbody');
  await expect(members).toContainText('2x6 SYP No.2');
  await expect(members).toContainText('2x4 SPF No.2');
  await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toBeVisible();
  expect(errors).toEqual([]);
});

test('A-frame: "One heel free to slide" checkbox appears and changes the Checks', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Template' }).click();
  await page.locator('.tab-panel:not([hidden]) select').first().selectOption('a-frame');
  const box = page.getByLabel('One heel free to slide');
  await expect(box).toBeVisible();
  await page.getByRole('tab', { name: 'Checks' }).click();
  const before = await page.locator('.tab-panel:not([hidden])').innerText();
  await page.getByRole('tab', { name: 'Template' }).click();
  await box.check();
  await page.getByRole('tab', { name: 'Checks' }).click();
  await expect.poll(() => page.locator('.tab-panel:not([hidden])').innerText()).not.toBe(before);
  expect(errors).toEqual([]);
});

test('Loads tab: ASCE 7 snow calculator shows live steps and drives the Checks', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(targets['http (vite preview)']);
  await page.getByRole('tab', { name: 'Loads' }).click();
  const panel = page.locator('.tab-panel:not([hidden])');
  await panel.getByLabel('Snow input').selectOption('calc');
  const steps = panel.locator('.ui-snow-steps');
  // ASCE 7-22, starting from pf = 25 psf, default 6/12 fink (26.6 degrees), heated (Ct 1.0), non-slippery.
  await expect(steps).toContainText('pf = 25.0 psf');
  await expect(steps).toContainText('θ = 26.6°');
  await expect(steps).toContainText('Cs = 1 (Ct 1, non-slippery, Fig 7.4-1a');
  await expect(steps).toContainText('ps = 25.0 psf');
  await panel.getByLabel('Thermal condition (Ct)').selectOption('cold');
  await panel.getByLabel('Roof surface').selectOption('slip');
  await expect(steps).toContainText('Cs = 0.724 (Ct 1.1, slippery, Fig 7.4-1b');
  await expect(steps).toContainText('ps = 18.1 psf');
  await expect(panel.locator('.ui-load-row[data-type="snow"] .ui-load-value')).toContainText('18.1 psf');
  // Starting from pg applies Ce, Ct, Is.
  await panel.getByLabel('Starting value').selectOption('pg');
  await panel.getByLabel('Code edition').selectOption('asce7-16');
  await expect(steps).toContainText('pf = 0.7·Ce·Ct·Is·pg');
  await page.getByRole('tab', { name: 'Checks' }).click();
  await expect(page.locator('.tab-panel:not([hidden]) .ui-checks-banner')).toBeVisible();
  expect(errors).toEqual([]);
});
