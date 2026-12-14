// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runPipeline, windPressureOf } from '@/app';
import { withBuiltPost, type SteelAssembly } from '@/design/walls';
import { createWallsPanel } from '@/ui';
import { buildReport, type ReportInput } from '@/report/data';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel } from '@/render3d/sceneModel';
import { chain } from '../buildingChain';

/** The default open steel building, 20 x 32 ft, snow 25 psf. */
const big = { span: 240, wallLength: 384, snowPsf: 25 } as const;

function scenePost(c: ReturnType<typeof chain>): number[] {
  const scene = buildSceneModel({ ...sceneInputFromDesign({ truss: c.truss, params: { span: 240 }, walls: c.walls, wallDesign: c.wd }), extras: c.b.extras });
  const posts = scene.items.find((i) => i.id === 'posts');
  if (!posts?.size) throw new Error('no posts');
  return [...posts.size];
}

describe('one post: the Walls tab, the report and the 3D view show the post that is built', () => {
  it('wind on: the knee-braced frames upsize the post; the helper, the 3D view and the report all say so', () => {
    const c = chain({ ...big, material: 'steel', which: 'wind' });
    const p = c.b.post!;
    expect(p.upsized).toBe(true);
    expect(p.gravityLabel).toMatch(/HSS 2x2/);
    expect(p.label).not.toBe(p.gravityLabel);
    expect(p.text).toContain(`Post: ${p.label}`);
    expect(p.text).toContain(`gravity alone needs ${p.gravityLabel}`);
    expect(p.text).toContain('see Lateral');
    // 3D view: the box of the posts is the built post, not the gravity post
    const [t, w] = scenePost(c);
    expect([t, w]).toEqual([p.t, p.w]);
    expect(p.t).toBeGreaterThan(2);
    // the base plates are designed on the same post
    expect(c.b.connectors.details.basePlates[0]!.design.label).toBeTruthy();
    // the report
    const input: ReportInput = { ...c.input, templateId: 'fink', params: { span: 240 } };
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.report.sections)).toContain(p.text);
  });

  it('wind and seismic off: every consumer shows the gravity post', () => {
    const c = chain({ ...big, material: 'steel', which: 'none' });
    const p = c.b.post!;
    expect(p.upsized).toBe(false);
    expect(p.label).toBe(p.gravityLabel);
    const [t, w] = scenePost(c);
    const g = c.wd.steelPostBeam!.recommended!.assembly.post;
    expect([t, w]).toEqual([g.sec.H, g.sec.H]);
    expect(p.text).not.toMatch(/gravity alone/);
  });

  it('wood: the post is named by its nominal size', () => {
    const c = chain({ ...big, material: 'wood', which: 'both' });
    expect(c.b.post!.label).toMatch(/^\d+x\d+$/);
    const [t, w] = scenePost(c);
    expect([t, w]).toEqual([c.b.post!.t, c.b.post!.w]);
  });

  it('the headline, the checks and the cap plate of the Walls tab are those of the built post, not of the gravity post', () => {
    for (const material of ['steel', 'wood'] as const) {
      const c = chain({ ...big, material, which: material === 'steel' ? 'wind' : 'both' });
      const p = c.b.post!;
      expect(p.upsized, material).toBe(true);
      const shown = withBuiltPost(c.wd, c.walls, { section: p.section, gravityLabel: p.gravityLabel }, windPressureOf(c.truss, c.input));
      const rec = (material === 'steel' ? shown.steelPostBeam!.recommended! : shown.postBeam!.recommended!).assembly;
      const grav = (material === 'steel' ? c.wd.steelPostBeam!.recommended! : c.wd.postBeam!.recommended!).assembly;
      // one post in the headline, and it is the built one
      const name = material === 'steel' ? (rec.post as { label: string }).label : (rec.post as { nominal: string }).nominal;
      expect(name).toContain(p.label);
      expect(shown.summary).toContain(`on ${name} posts`);
      expect(shown.summary).toContain('knee-braced frames');
      expect(shown.summary).toContain(`gravity alone would need ${p.gravityLabel}`);
      // the beam is the beam the lateral design checked; the post checks were evaluated again on the built post
      expect(rec.beam.id).toBe(grav.beam.id);
      expect(rec.post.id).not.toBe(grav.post.id);
      expect(rec.items.length).toBe(grav.items.length);
      expect(rec.ratio).toBeCloseTo(Math.max(...rec.items.map((i) => i.ratio)), 9);
      const col = (a: typeof rec): number => a.items.find((i) => i.id === 'post-column')!.ratio;
      expect(col(rec)).toBeLessThan(col(grav));
      if (material === 'steel') {
        // the cap plate bearing uses the post top: a larger post has a larger contact area
        const cap = (a: typeof rec): number => a.items.find((i) => i.id === 'cap-bearing')!.ratio;
        expect(cap(rec)).toBeLessThanOrEqual(cap(grav));
        expect((rec as SteelAssembly).weightPlf).toBeGreaterThan((grav as SteelAssembly).weightPlf);
      }
      // not upsized: the design is returned unchanged
      expect(withBuiltPost(c.wd, c.walls, { section: 'nothing', gravityLabel: 'x' })).toBe(c.wd);
    }
  });

  it('the Walls tab: the banner names the built post (one answer), getDesign stays the gravity design, null restores it', () => {
    const c = chain({ material: 'steel', which: 'wind' });
    const out = runPipeline(c.input);
    if (!out.ok) throw new Error(out.error);
    const host = document.createElement('div');
    document.body.append(host);
    const panel = createWallsPanel(host, { input: c.walls });
    panel.update(out.run, out.truss);
    const gravity = c.wd.steelPostBeam!.recommended!.assembly.post.label;
    const headline = (): string => host.querySelector('.ui-checks-headline')!.textContent!;
    expect(headline()).toContain(`on ${gravity} posts`);
    const p = c.b.post!;
    panel.setBuiltPost({ section: p.section, gravityLabel: p.gravityLabel });
    expect(headline()).toContain(`on ${p.label}`);
    expect(headline()).not.toContain(`on ${gravity} posts`);
    expect(host.textContent).not.toMatch(/Post: .*gravity alone needs/);
    expect(panel.getDesign()!.steelPostBeam!.recommended!.assembly.post.label).toBe(gravity);
    panel.setBuiltPost(null);
    expect(headline()).toContain(`on ${gravity} posts`);
    panel.destroy();
  });

  it('the report headline and tables name the built post', () => {
    const c = chain({ ...big, material: 'steel', which: 'wind' });
    const input: ReportInput = { ...c.input, templateId: 'fink', params: { span: 240 } };
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    const p = c.b.post!;
    const wallsRow = JSON.stringify(r.report.sections).match(/Walls & Beams","value":"([^"]*)"/);
    expect(wallsRow![1]).toContain(`on ${p.label} posts`);
    expect(wallsRow![1]).not.toContain(`on ${p.gravityLabel} posts`);
    const wallsSection = JSON.stringify(r.report.sections.find((s) => s.id === 'walls'));
    expect(wallsSection).toContain(p.label);
  });

  it('a user-fixed post is the built post with wind on', () => {
    const c = chain({ material: 'steel', which: 'wind', walls: (w) => { w.postBeam.steel.postSize = '4x4'; w.postBeam.steel.postWall = '0.25'; } });
    expect(c.b.post!.upsized).toBe(false);
    expect([c.b.post!.t, c.b.post!.w]).toEqual([4, 4]);
  });
});
