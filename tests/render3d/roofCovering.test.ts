import { describe, expect, it } from 'vitest';
import { defaultWallInput } from '@/design/walls';
import { defaultParams, getTemplate } from '@/templates';
import { sceneInputFromDesign } from '@/render3d/adapter';
import { buildSceneModel, rotate, type SceneInput, type SceneItem } from '@/render3d/sceneModel';
import { CORRUGATED, DEFAULT_ROOF_COVERING, RIBBED, normalizeRoofCovering, panelPeriod, roofColorHex, roofColors } from '@/render3d/roofCovering';
import { normalizeInput } from '@/app/designStore';

function input(templateId: string, roofCovering?: { type: 'shingles' | 'corrugated' | 'ribbed'; color: string }): SceneInput {
  const t = getTemplate(templateId)!;
  const params = t.normalize({ ...defaultParams(t.paramSchema) });
  return { ...sceneInputFromDesign({ truss: t.build(params), params, walls: defaultWallInput(), wallDesign: null }), ...(roofCovering ? { roofCovering } : {}) };
}
const roofItems = (items: SceneItem[]): SceneItem[] => items.filter((i) => i.layer === 'roofCovering');

describe('roof covering in the scene model', () => {
  it('defaults to ribbed galvalume panels, one per top chord', () => {
    const inp = input('dual-pitch');
    const m = buildSceneModel(inp);
    const panels = roofItems(m.items).filter((i) => i.kind === 'panel');
    expect(panels).toHaveLength(inp.truss.roofStrips.length);
    expect(panels.length).toBeGreaterThanOrEqual(2);
    for (const p of panels) {
      expect(p.material).toEqual({ key: 'ribbed', color: roofColorHex(DEFAULT_ROOF_COVERING) });
      expect(p.panel?.shape).toBe('ribbed');
      expect(p.panel!.width).toBeCloseTo(inp.building.length + 2);
    }
  });

  it('follows the dual pitch profile: two different slopes, each sheet on its chord, a ridge cap on top', () => {
    const inp = input('dual-pitch', { type: 'corrugated', color: 'barn-red' });
    const m = buildSceneModel(inp);
    const panels = roofItems(m.items).filter((i) => i.kind === 'panel');
    const slopes = panels.map((p) => {
      const d = rotate(p.instances[0]!.quaternion, [1, 0, 0]);
      return Math.atan2(d[2], d[0]);
    });
    expect(panels.length).toBe(inp.truss.roofStrips.length);
    // Rising on the left, falling on the right (every sheet's x axis points up the slope: left rises, right is flipped by its own axis).
    expect(new Set(slopes.map((s) => s.toFixed(2))).size).toBeGreaterThanOrEqual(2);
    expect(panels.every((p) => p.material!.key === 'corrugated' && p.material!.color === roofColorHex({ type: 'corrugated', color: 'barn-red' }))).toBe(true);
    const cap = roofItems(m.items).find((i) => i.id === 'roofcover:ridge')!;
    expect(cap.material!.key).toBe('capSteel');
    const apex = Math.max(...cap.profile!.map((p) => p.y));
    const eave = m.eaveHeight;
    expect(apex).toBeGreaterThan(eave + 20);
    // The cap is above the highest top chord node of the trusses.
    const trussTop = Math.max(...m.items.filter((i) => i.layer === 'trusses').flatMap((i) => i.profile!.map((p) => p.y)));
    expect(apex).toBeGreaterThan(trussTop);
  });

  it('follows the gambrel profile: a sheet per chord over the knee, sheets meeting without a gap', () => {
    const inp = input('gambrel');
    const m = buildSceneModel(inp);
    const panels = roofItems(m.items).filter((i) => i.kind === 'panel');
    expect(panels.length).toBe(inp.truss.roofStrips.length);
    expect(panels.length).toBeGreaterThanOrEqual(4);
    const ends = panels
      .map((p) => {
        const d = rotate(p.instances[0]!.quaternion, [1, 0, 0]);
        const a = p.instances[0]!.position;
        return { a: [a[0], a[2]], b: [a[0] + d[0] * p.panel!.length, a[2] + d[2] * p.panel!.length] };
      });
    // Every sheet end touches another sheet's end (the node it shares), within a few inches of the miter.
    const pts = ends.flatMap((e) => [e.a, e.b]);
    const shared = pts.filter((p, i) => pts.some((q, j) => j !== i && Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) < 0.5));
    expect(shared.length).toBeGreaterThanOrEqual(2 * (panels.length - 1));
    expect(roofItems(m.items).some((i) => i.id === 'roofcover:ridge')).toBe(true);
    // The sheets follow the chords' height: the highest end is the highest chord top.
    const top = Math.max(...pts.map((p) => p[1]!));
    const trussTop = Math.max(...m.items.filter((i) => i.layer === 'trusses').flatMap((i) => i.profile!.map((p) => p.y)));
    expect(top).toBeGreaterThan(trussTop - 1);
  });

  it('shingles: OSB deck under each shingle sheet, shingle colour from the choice', () => {
    const inp = input('gambrel', { type: 'shingles', color: 'brown' });
    const items = roofItems(buildSceneModel(inp).items);
    const decks = items.filter((i) => i.material?.key === 'deck');
    const sheets = items.filter((i) => i.kind === 'panel');
    expect(decks.length).toBe(sheets.length);
    expect(sheets.every((s) => s.material!.key === 'shingles' && s.panel!.shape === 'flat' && s.material!.color === roofColorHex({ type: 'shingles', color: 'brown' }))).toBe(true);
    expect(items.find((i) => i.id === 'roofcover:ridge')!.material!.key).toBe('capShingles');
    expect(buildSceneModel(input('gambrel')).items.filter((i) => i.material?.key === 'deck')).toHaveLength(0);
  });

  it('a mono roof has sheets but no ridge cap', () => {
    const items = roofItems(buildSceneModel(input('mono')).items);
    expect(items.some((i) => i.kind === 'panel')).toBe(true);
    expect(items.some((i) => i.id === 'roofcover:ridge')).toBe(false);
  });

  it('the covering changes the roof items and nothing else', () => {
    const a = buildSceneModel(input('dual-pitch', { type: 'shingles', color: 'charcoal' }));
    const b = buildSceneModel(input('dual-pitch', { type: 'ribbed', color: 'galvalume' }));
    expect(a.items.filter((i) => i.layer !== 'roofCovering')).toEqual(b.items.filter((i) => i.layer !== 'roofCovering'));
    expect(JSON.stringify(roofItems(a.items))).not.toBe(JSON.stringify(roofItems(b.items)));
  });
});

describe('panel profiles', () => {
  it('corrugated: 2-2/3 in pitch, 1/2 in deep, closed period', () => {
    const { pitch, points } = panelPeriod('corrugated');
    expect(pitch).toBeCloseTo(CORRUGATED.pitch);
    expect(Math.max(...points.map((p) => p[1]))).toBeCloseTo(0.5);
    expect(points[0]![1]).toBeCloseTo(points.at(-1)![1]);
    expect(points.at(-1)![0]).toBeCloseTo(8 / 3);
  });
  it('ribbed: 12 in rib spacing, 1-1/4 in ribs, two minor ribs between', () => {
    const { pitch, points } = panelPeriod('ribbed');
    expect(pitch).toBe(12);
    expect(Math.max(...points.map((p) => p[1]))).toBe(RIBBED.ribHeight);
    expect(points.filter((p) => p[1] === RIBBED.minorHeight)).toHaveLength(4);
    expect(points.at(-1)![0]).toBe(12);
  });
  it('is cheap: one sheet is a few thousand triangles at most', () => {
    // 40 ft building, corrugated: periods x 12 segments x 2 triangles.
    expect(Math.ceil(480 / CORRUGATED.pitch) * 12 * 2).toBeLessThan(5000);
  });
});

describe('roof covering in saved designs', () => {
  it('a saved design without the field loads with the default', () => {
    const { input: n, notices } = normalizeInput({ templateId: 'fink' });
    expect(n.roofCovering).toBeUndefined();
    expect(normalizeRoofCovering(n.roofCovering)).toEqual({ type: 'ribbed', color: 'galvalume' });
    expect(notices).toEqual([]);
  });
  it('keeps a valid covering and repairs an unknown type or colour', () => {
    expect(normalizeInput({ templateId: 'fink', roofCovering: { type: 'shingles', color: 'brown' } }).input.roofCovering).toEqual({ type: 'shingles', color: 'brown' });
    const bad = normalizeInput({ templateId: 'fink', roofCovering: { type: 'shingles', color: 'barn-red' } });
    expect(bad.input.roofCovering).toEqual({ type: 'shingles', color: 'charcoal' });
    expect(bad.notices.length).toBe(1);
    expect(normalizeInput({ templateId: 'fink', roofCovering: { type: 'thatch', color: 'x' } }).input.roofCovering).toEqual(DEFAULT_ROOF_COVERING);
    expect(normalizeInput({ templateId: 'fink', roofCovering: 5 }).input.roofCovering).toEqual(DEFAULT_ROOF_COVERING);
  });
  it('every type has colours, steel types the painted ones', () => {
    expect(roofColors('shingles').length).toBeGreaterThanOrEqual(3);
    for (const id of ['galvalume', 'charcoal', 'barn-red', 'forest-green', 'white', 'brown']) expect(roofColors('ribbed').some((c) => c.id === id)).toBe(true);
  });
});
