import { describe, expect, it } from 'vitest';
import { normalizeInput } from '@/app';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { defaultLoadInputs } from '@/loads';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { chain, loadsOf, type Which } from '../buildingChain';

/** The default open steel post-and-beam with the post fixed at HSS 2x2x3/16 (the user's case). */
const post2x2 = (w: WallInput): void => {
  w.postBeam.steel.postSize = '2x2';
  w.postBeam.steel.postWall = '0.1875';
};
const plates = (c: ReturnType<typeof chain>) => c.b.connectors.details.basePlates.map((p) => p.design);

describe('steel post base on a 2x2x3/16 post: the plate follows the post and the rods', () => {
  for (const which of ['none', 'both'] as Which[]) {
    it(`wind and seismic ${which === 'none' ? 'off' : 'on'}: auto plate about 6 x 6, no thicker than 1/2 in, 4 rods, passes`, () => {
      const c = chain({ material: 'steel', which, walls: post2x2 });
      expect(c.b.connectors.ok).toBe(true);
      expect(c.b.post!.label).toMatch(/HSS 2x2x3\/16/);
      for (const d of plates(c)) {
        expect(d.ok).toBe(true);
        expect(d.plate.N).toBe(6);
        expect(d.plate.B).toBe(6);
        expect(d.plate.t).toBeLessThanOrEqual(0.5);
        expect(d.rods.count).toBe(4);
        expect(d.rods.diameter).toBeLessThanOrEqual(0.75);
        expect(d.rods.install).toBe('snug');
        expect(d.weld.legText).toMatch(/leg required/);
      }
      expect(c.b.foundation.ok).toBe(true);
    });
  }

  it('a fixed 6 x 6 x 1/2 plate is used exactly and passes, with and without wind and seismic', () => {
    for (const which of ['none', 'both'] as Which[]) {
      const c = chain({ material: 'steel', which, walls: (w) => { post2x2(w); w.postBeam.steel.plateSize = '6'; w.postBeam.steel.plateThickness = '0.5'; } });
      for (const d of plates(c)) {
        expect([d.plate.N, d.plate.B, d.plate.t]).toEqual([6, 6, 0.5]);
        expect(d.ok).toBe(true);
        expect(d.fixed.map((f) => f.ok)).toEqual([true, true]);
      }
      expect(c.b.connectors.ok).toBe(true);
    }
  });

  it('a fixed plate too small for the fixed rods fails and says so; the plate is not enlarged', () => {
    const c = chain({ material: 'steel', which: 'none', walls: (w) => { post2x2(w); w.postBeam.steel.plateSize = '6'; w.postBeam.steel.rodDiameter = '0.75'; } });
    expect(c.b.connectors.ok).toBe(false);
    const d = plates(c)[0]!;
    expect(d.plate.N).toBe(6);
    expect(d.rods.diameter).toBe(0.75);
    expect(d.fixed.some((f) => !f.ok && /too small/.test(f.note))).toBe(true);
    expect(c.b.connectors.details.rows.flatMap((r) => r.notes ?? []).join(' ')).toMatch(/too small/);
  });

  it('snug tight is the default; torqued needs ca,min = 6 da and a wider footing edge', () => {
    const snug = chain({ material: 'steel', walls: post2x2 });
    const tq = chain({ material: 'steel', walls: (w) => { post2x2(w); w.postBeam.steel.anchorInstall = 'torqued'; } });
    const a = plates(snug)[0]!;
    const b = plates(tq)[0]!;
    expect(a.footing.caMin).toBeCloseTo(1.5 + a.rods.diameter / 2, 9);
    expect(b.footing.caMin).toBeCloseTo(6 * b.rods.diameter, 9);
    expect(b.footing.edge).toBeGreaterThan(a.footing.edge);
  });
});

describe('the foundation fits the plate: stem, pilaster and Sonotube', () => {
  it('stem under a steel post: the plate and 1 in each side; the IRC 6 in stem gets pilasters, the ACI 8 in stem does not for a 6 in plate', () => {
    const aci = chain({ material: 'steel', walls: post2x2 });
    for (const f of aci.b.foundation.footings.filter((x) => x.kind === 'grade-beam')) {
      expect(f.dims.stemWidth).toBeGreaterThanOrEqual(8);
      expect(f.pilasters).toBeUndefined();
    }
    const irc = chain({ material: 'steel', walls: post2x2, foundation: { minimums: 'irc' } });
    const lines = irc.b.foundation.footings.filter((x) => x.kind === 'grade-beam');
    expect(lines.length).toBeGreaterThan(0);
    for (const f of lines) {
      expect(f.dims.stemWidth).toBe(6);
      expect(f.pilasters?.length ?? 0).toBeGreaterThan(0);
      for (const q of f.pilasters!) {
        expect(q.width).toBeGreaterThanOrEqual(8);
        expect(q.length).toBeGreaterThanOrEqual(8);
      }
      expect(f.sizeSetBy!.text).toMatch(/pilaster/);
      expect(f.shape.pilasters!.length).toBe(f.pilasters!.length);
      expect(f.shape.stem!.width).toBe(6);
    }
    // wood posts on an open building: no plate, so no pilaster
    const wood = chain({ material: 'wood', foundation: { minimums: 'irc' } });
    for (const f of wood.b.foundation.footings) expect(f.pilasters).toBeUndefined();
  });

  it('Sonotube: the 2x2 post needs a much smaller tube than the 4x4 lateral post, and 24 in is no longer the answer', () => {
    const small = chain({ material: 'steel', walls: post2x2, foundation: { type: 'sonotube' } });
    const sd = small.b.foundation.footings.filter((f) => f.kind === 'pier').map((f) => f.pier!.diameter);
    expect(sd.length).toBeGreaterThan(0);
    expect(Math.max(...sd)).toBeLessThanOrEqual(12);
    const big = chain({ material: 'steel', foundation: { type: 'sonotube' } });
    const bd = big.b.foundation.footings.filter((f) => f.kind === 'pier').map((f) => f.pier!.diameter);
    expect(Math.min(...bd)).toBeGreaterThanOrEqual(Math.max(...sd));
    expect(small.b.foundation.ok).toBe(true);
  });
});

describe('saved designs, the report and the JSON', () => {
  it('the choices round-trip; an older design is Auto and snug tight; bad values fall back with a notice', () => {
    const walls = defaultWallInput();
    walls.option = 'postBeam';
    walls.postBeam.system = 'steel';
    Object.assign(walls.postBeam.steel, { plateSize: '6', plateThickness: '0.5', rodDiameter: '0.625', anchorInstall: 'torqued' });
    const { input, notices } = normalizeInput({ templateId: 'fink', params: {}, walls });
    expect(notices).toEqual([]);
    expect(input.walls.postBeam.steel).toMatchObject({ plateSize: '6', plateThickness: '0.5', rodDiameter: '0.625', anchorInstall: 'torqued' });

    const old = defaultWallInput();
    const { plateSize: _a, plateThickness: _b, rodDiameter: _c, anchorInstall: _d, ...oldSteel } = old.postBeam.steel;
    const migrated = normalizeInput({ templateId: 'fink', params: {}, walls: { ...old, postBeam: { ...old.postBeam, steel: oldSteel as never } } });
    expect(migrated.notices).toEqual([]);
    expect(migrated.input.walls.postBeam.steel).toMatchObject({ plateSize: 'auto', plateThickness: 'auto', rodDiameter: 'auto', anchorInstall: 'snug' });

    const bad = normalizeInput({ templateId: 'fink', params: {}, walls: { ...old, postBeam: { ...old.postBeam, steel: { ...old.postBeam.steel, plateSize: '7', plateThickness: '2', rodDiameter: '3', anchorInstall: 'glued' as never } } } });
    expect(bad.input.walls.postBeam.steel).toMatchObject({ plateSize: 'auto', plateThickness: 'auto', rodDiameter: 'auto', anchorInstall: 'snug' });
    expect(bad.notices.length).toBe(4);
  });

  it('the report states the choices and the JSON carries them', () => {
    const walls = defaultWallInput();
    walls.option = 'postBeam';
    walls.postBeam.system = 'steel';
    post2x2(walls);
    Object.assign(walls.postBeam.steel, { plateSize: '6', plateThickness: '0.5', anchorInstall: 'torqued' });
    const input: ReportInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, lateral: loadsOf('none') };
    const r = buildReport(input);
    if (!r.ok) throw new Error(r.error);
    const text = JSON.stringify(r.report.sections);
    expect(text).toContain('Post base plate and anchor rods');
    expect(text).toContain('plate 6 x 6 in (fixed by the user)');
    expect(text).toContain('anchors torqued');
    expect(text).toMatch(/Weld: .*leg required/);
    const json = reportToObject(r.report, input) as { input: { walls: WallInput } };
    expect(json.input.walls.postBeam.steel).toMatchObject({ plateSize: '6', plateThickness: '0.5', anchorInstall: 'torqued', rodDiameter: 'auto' });
  });
});
