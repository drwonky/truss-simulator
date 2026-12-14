import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';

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

/** Wind and seismic on in the Loads tab (115 mph exposure C and the seismic defaults). */
async function windAndSeismicOn(page: Page): Promise<void> {
  await open(page, 'Loads');
  await panel(page).locator('[data-lateral="wind-enabled"]').check();
  await panel(page).locator('[data-lateral="seismic-enabled"]').check();
}

/** The text of every Flate stream of a PDF (the page content), so the words of the report can be searched. */
function pdfText(bytes: Buffer): string {
  const raw = bytes.toString('latin1');
  const out: string[] = [raw];
  let at = 0;
  for (;;) {
    const s = raw.indexOf('stream', at);
    if (s < 0) break;
    const e = raw.indexOf('endstream', s + 6);
    if (e < 0) break;
    let start = s + 6;
    if (raw[start] === '\r') start++;
    if (raw[start] === '\n') start++;
    try {
      out.push(inflateSync(bytes.subarray(start, e)).toString('latin1'));
    } catch {
      /* not a Flate stream (fonts, images): skip */
    }
    at = e + 9;
  }
  return out.join('\n').replace(/\\([()])/g, '$1');
}

for (const [targetName, url] of Object.entries(targets)) {
  test.describe(targetName, () => {
    test('Lateral and Foundation tabs: hint with wind and seismic off, the system with R once on, fc changes the foundation result', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();

      // Off: the Lateral tab says where to switch the loads on; the Foundation tab already designs for gravity.
      await open(page, 'Lateral');
      await expect(panel(page).locator('.ui-lateral-hint')).toContainText('Loads tab');
      await expect(panel(page).locator('.ui-lateral')).toHaveCount(0);
      await open(page, 'Foundation');
      await expect(panel(page).locator('.ui-verdict')).toContainText('footings pass');
      await expect(panel(page).locator('.connectors-view')).toContainText('Connectors to the foundation');

      // On: a seismic system with R, and the shear walls.
      await windAndSeismicOn(page);
      await open(page, 'Lateral');
      await expect(panel(page).locator('.ui-lateral-hint')).toBeHidden();
      await expect(panel(page).locator('.ui-checks-banner')).toContainText('OK');
      const system = panel(page).locator('table[aria-label="Seismic force-resisting system"]');
      await expect(system).toContainText('A.15');
      await expect(system.locator('tbody tr td').nth(2)).toHaveText('6.5');
      await expect(panel(page).locator('table[aria-label="Shear wall lines"]')).toBeVisible();
      await expect(panel(page).locator('table[aria-label="Hold-downs"]')).toBeVisible();

      // The foundation follows the strength of the concrete.
      await open(page, 'Foundation');
      await expect(panel(page).locator('.ui-foundation')).toContainText("f'c 3000 psi");
      const before = await panel(page).innerText();
      await panel(page).getByLabel('Concrete strength').selectOption('5000');
      await expect(panel(page).locator('.ui-foundation')).toContainText("f'c 5000 psi");
      expect(await panel(page).innerText()).not.toBe(before);
      await expect(panel(page).locator('.connectors-view')).toContainText("f'c = 5000 psi");
      await expect(panel(page).locator('table[aria-label="Footings"]')).toBeVisible();
      expect(errors).toEqual([]);
    });

    test('a steel post and beam building: base plates, a continuous footing along the post lines by default, spread footings or Sonotube piers at every post on request, and the anchors follow fc', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await windAndSeismicOn(page);
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Wall type', { exact: true }).first().selectOption('postBeam');
      await panel(page).getByLabel('Post and beam construction', { exact: true }).first().selectOption('steel');
      await open(page, 'Lateral');
      await expect(panel(page).locator('.ui-lateral h4', { hasText: 'Knee-braced frames' })).toBeVisible();
      await open(page, 'Foundation');
      await expect(panel(page).locator('.baseplate-detail').first()).toBeVisible();
      // The default is a continuous footing with a stem wall along each of the four post lines (and the total row), each saying what set its size.
      await expect(panel(page).locator('table[aria-label="Footings"] tbody tr')).toHaveCount(5);
      await expect(panel(page).locator('.ui-size-set-by').first()).toContainText('Size set by');
      await panel(page).getByLabel('Foundation type').selectOption('strip-and-spread');
      await expect(panel(page).locator('table[aria-label="Footings"] tbody tr')).toHaveCount(19); // 18 posts and the total row
      await expect(panel(page).getByLabel('Footing minimums')).toBeVisible();
      // Round piers in cardboard forms: one per post, the forms in the takeoff, the section with the bars and ties.
      await panel(page).getByLabel('Foundation type').selectOption('sonotube');
      await expect(panel(page).locator('table[aria-label="Footings"] tbody tr')).toHaveCount(19);
      await expect(panel(page).locator('table[aria-label="Cardboard forms"]')).toBeVisible();
      await expect(panel(page).getByLabel('Form diameter')).toBeVisible();
      await expect(panel(page).locator('.ui-foundation')).toContainText('Tube pier');
      await panel(page).getByLabel('Form diameter').selectOption('24');
      await expect(panel(page).locator('table[aria-label="Cardboard forms"]')).toContainText('24 in');
      await panel(page).getByLabel('Foundation type').selectOption('strip-and-spread');
      // Soil bearing sizes the pads, so the concrete strength shows in the anchors and base plates (ACI 318 Chapter 17) and in the notes.
      const connectors = panel(page).locator('.connectors-view');
      const before = await connectors.innerText();
      await panel(page).getByLabel('Concrete strength').selectOption('5000');
      await expect.poll(async () => connectors.innerText()).not.toBe(before);
      expect(errors).toEqual([]);
    });

    test('gable end wall posts: "None" leaves corner posts only, the Lateral tab shows the gable end beam, and the 3D scene has no other posts on the gable walls', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await windAndSeismicOn(page);
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Wall type', { exact: true }).first().selectOption('postBeam');
      // The scene model of the current design (works without WebGL): the posts of the 3D view.
      const posts = async (): Promise<{ total: number; gable: number }> =>
        page.evaluate(async () => {
          const v = (window as unknown as { __view3d: { sceneModel(): Promise<{ counts: { posts: number }; items: { id: string; instances: { position: number[] }[] }[] } | null> } }).__view3d;
          const m = await v.sceneModel();
          if (!m) return { total: -1, gable: -1 };
          const p = m.items.find((i) => i.id === 'posts');
          // The default building is 40 ft (480 in) long: the posts within 20 in of either end are on the gable walls.
          const ends = (p?.instances ?? []).filter((i) => i.position[1]! < 20 || i.position[1]! > 460);
          return { total: m.counts.posts, gable: ends.length };
        });
      await expect.poll(posts).toEqual({ total: 18, gable: 10 }); // the default: the long-wall spacing on the gable walls too
      await panel(page).getByLabel('Gable end wall posts', { exact: true }).selectOption('none');
      await expect.poll(posts).toEqual({ total: 12, gable: 4 }); // corner posts only
      await open(page, 'Lateral');
      await expect(panel(page).locator('.ui-lateral h4', { hasText: 'Gable end wall' })).toBeVisible();
      await expect(panel(page).locator('table[aria-label="Gable end beam"]')).toContainText('Gable end beam');
      await expect(panel(page).locator('.ui-gable-end')).toContainText('corner posts only');
      // A spacing of its own: 10 ft on the 28 ft gable wall is 3 bays and 2 posts between the corners.
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Gable end wall posts', { exact: true }).selectOption('spacing');
      const spacing = panel(page).getByRole('textbox', { name: 'Gable end post spacing (largest bay)' });
      await spacing.fill('10 ft');
      await spacing.press('Tab');
      await expect.poll(posts).toEqual({ total: 16, gable: 8 });
      expect(errors).toEqual([]);
    });

    test('3D: the footings and bracing are drawn, the Shake button is enabled with seismic on and toggles', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await page.getByRole('button', { name: '3D', exact: true }).click();
      const up = page.locator('.v3-canvas');
      const note = page.locator('.v3-note');
      await expect.poll(async () => (await up.isVisible()) || (await note.isVisible())).toBe(true);
      if (await note.isVisible()) return; // no WebGL here: the app says so and stays in 2D (covered in view3d.spec.ts)
      const shake = page.getByRole('button', { name: 'Shake' });
      await expect(shake).toBeDisabled();
      await windAndSeismicOn(page);
      await expect(shake).toBeEnabled();
      await expect(page.locator('.v3-hint')).toBeHidden();
      await shake.click();
      await expect(shake).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.v3-hud')).toContainText(/Period 0\.\d\d s, roof drift \d+\.\d\d in/);
      await shake.click();
      await expect(shake).toHaveAttribute('aria-pressed', 'false');
      // Turning the seismic load off again disables it.
      await open(page, 'Loads');
      await panel(page).locator('[data-lateral="seismic-enabled"]').uncheck();
      await expect(shake).toBeDisabled();
      expect(errors).toEqual([]);
    });

    test('a 2x2 steel post: a 6 x 6 base plate, a small Sonotube, round piers in the 3D scene, and the base plate choices with a reset button', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Wall type', { exact: true }).first().selectOption('postBeam');
      await panel(page).getByLabel('Post and beam construction', { exact: true }).first().selectOption('steel');
      await panel(page).getByLabel('Post size', { exact: true }).nth(1).selectOption('2x2');
      await panel(page).getByLabel('Post wall thickness', { exact: true }).selectOption('0.1875');
      // The base plate choices: sizes that fit the post and the rods, snug tight by default, a reset button for the section.
      await expect(panel(page).getByLabel('Base plate size', { exact: true })).toHaveValue('auto');
      await expect(panel(page).getByLabel('Anchor installation', { exact: true })).toHaveValue('snug');
      await panel(page).getByLabel('Base plate size', { exact: true }).selectOption('6');
      await panel(page).getByLabel('Base plate thickness', { exact: true }).selectOption('0.5');
      await open(page, 'Foundation');
      await expect(panel(page).locator('.baseplate-detail').first()).toContainText('Plate 1/2 x 6 x 6 in');
      await expect(panel(page).locator('.baseplate-detail').first()).toContainText('leg required');
      await panel(page).getByLabel('Foundation type').selectOption('sonotube');
      const forms = panel(page).locator('table[aria-label="Cardboard forms"]');
      await expect(forms).toBeVisible();
      await expect(forms).toContainText('10 in');
      await expect(forms).not.toContainText('24 in');
      // The 3D scene (works without WebGL): round piers, a cylinder per post, no square box in their place.
      const piers = await page.evaluate(async () => {
        const v = (window as unknown as { __view3d: { sceneModel(): Promise<{ items: { id: string; kind: string; radius?: number; height?: number }[] } | null> } }).__view3d;
        const m = await v.sceneModel();
        const cyl = (m?.items ?? []).filter((i) => i.id.startsWith('footing:') && i.kind === 'cylinder' && !i.id.endsWith(':base'));
        const boxes = (m?.items ?? []).filter((i) => i.id.startsWith('footing:') && i.kind === 'box' && !i.id.endsWith(':base'));
        return { cylinders: cyl.length, boxes: boxes.length, radius: cyl[0]?.radius ?? 0 };
      });
      expect(piers.cylinders).toBe(18);
      expect(piers.boxes).toBe(0);
      expect(piers.radius).toBe(5);
      // Reset the base section: Auto and snug tight again.
      await open(page, 'Walls & Beams');
      await panel(page).getByRole('button', { name: 'Reset Steel post base to defaults' }).click();
      await expect(panel(page).getByLabel('Base plate size', { exact: true })).toHaveValue('auto');
      await expect(panel(page).getByLabel('Base plate thickness', { exact: true })).toHaveValue('auto');
      expect(errors).toEqual([]);
    });

    test('the Walls & Beams headline names the post that is built (the one of the knee-braced frames), the same as the Lateral tab', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Wall type', { exact: true }).first().selectOption('postBeam');
      await panel(page).getByLabel('Post and beam construction', { exact: true }).first().selectOption('steel');
      const banner = panel(page).locator('.ui-checks-headline');
      await expect(banner).not.toContainText('knee-braced frames');
      await windAndSeismicOn(page);
      await open(page, 'Walls & Beams');
      await expect(banner).toContainText('The post is set by the knee-braced frames', { timeout: 15_000 });
      // The designs settle after each switch in the Loads tab: wait until the Walls headline and the Lateral tab name the same post.
      let built: string | undefined;
      await expect
        .poll(
          async () => {
            await open(page, 'Walls & Beams');
            built = ((await banner.innerText()).match(/ on (HSS [^ ]+ [A-Z0-9]+) posts/) ?? [])[1];
            await open(page, 'Lateral');
            const lateralPost = ((await panel(page).innerText()).match(/Posts: (HSS [^ ]+ [A-Z0-9]+)\./) ?? [])[1];
            return built !== undefined && built === lateralPost;
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      await open(page, 'Walls & Beams');
      expect((await banner.innerText()).match(/gravity alone would need (HSS [^ ]+ [A-Z0-9]+)/)?.[1]).not.toBe(built);
      expect(errors).toEqual([]);
    });

    test('the Walls & Beams headline names the beam that is built (the one of the knee-braced frames), the same as the Lateral Beams note', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Walls & Beams');
      await panel(page).getByLabel('Wall type', { exact: true }).first().selectOption('postBeam');
      await panel(page).getByLabel('Post and beam construction', { exact: true }).first().selectOption('steel');
      await panel(page).getByLabel('Post height', { exact: true }).fill('15 ft');
      await panel(page).getByLabel('Post height', { exact: true }).blur();
      await open(page, 'Loads');
      await panel(page).locator('[data-lateral="wind-enabled"]').check();
      await panel(page).locator('[data-lateral="seismic-enabled"]').check();
      await panel(page).getByLabel('SDS (g)').fill('1');
      await open(page, 'Walls & Beams');
      const banner = panel(page).locator('.ui-checks-headline');
      await expect(banner).toContainText('The beam is set by the knee-braced frames', { timeout: 15_000 });
      // The designs settle after each switch in the Loads tab: wait until the Walls headline names the beam of the Lateral note.
      let gravity: string | undefined;
      let frames: string | undefined;
      await expect
        .poll(
          async () => {
            await open(page, 'Walls & Beams');
            const text = await banner.innerText();
            gravity = text.match(/The beam is set by the knee-braced frames \(see Lateral\): gravity alone would need (HSS [^ ]+ [A-Z0-9]+)/)?.[1];
            await open(page, 'Lateral');
            const notes = panel(page).locator('li', { hasText: /^Beams: gravity / });
            const noteText = (await notes.count()) > 0 ? ((await notes.first().textContent()) ?? '') : '';
            frames = noteText.match(/the frames need (HSS [^ ]+ [A-Z0-9]+)/)?.[1];
            const noteGravity = noteText.match(/^Beams: gravity (HSS [^ ]+ [A-Z0-9]+);/)?.[1];
            return !!gravity && !!frames && gravity === noteGravity && text.includes(`Use a ${frames} beam`);
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      expect(frames).not.toBe(gravity);
      await expect(panel(page).locator('[data-frame-beam]')).toContainText(`Beams: ${frames}`);
      expect(errors).toEqual([]);
    });

    test('the foundation inputs are part of the saved session: a reload keeps the concrete strength', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Foundation');
      await panel(page).getByLabel('Concrete strength').selectOption('4000');
      await expect(panel(page).locator('.ui-foundation')).toContainText("f'c 4000 psi");
      await page.waitForTimeout(900); // the autosave waits 400 ms
      await page.reload();
      await expect(page.locator('#game canvas')).toBeVisible();
      await open(page, 'Foundation');
      await expect(panel(page).getByLabel('Concrete strength')).toHaveValue('4000');
      await expect(panel(page).locator('.ui-foundation')).toContainText("f'c 4000 psi");
      expect(errors).toEqual([]);
    });

    test('the PDF report has the lateral system, the connectors and the foundation', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(url);
      await expect(page.locator('#game canvas')).toBeVisible();
      await windAndSeismicOn(page);
      await open(page, 'Results');
      const button = page.getByRole('button', { name: 'Download report (PDF)' });
      await expect(button).toBeVisible();
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), button.click()]);
      const bytes = readFileSync(await dl.path());
      expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const text = pdfText(bytes);
      for (const word of ['Foundation', 'Lateral system', 'Connectors to the foundation', 'Foundation plan']) expect(text, word).toContain(word);
      expect(errors).toEqual([]);
    });
  });
}
