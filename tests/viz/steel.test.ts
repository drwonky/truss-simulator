import { beforeAll, describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame, registerVizModes, type VizSettings } from '@/viz';
import { DEFAULT_SKETCH_STYLE, renderFrame } from '@/render/sketch';
import type { SteelJointSpec } from '@/design/steel/joints';

beforeAll(() => registerVizModes());

const settings: VizSettings = {
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: false,
  showLoads: false,
  showReactions: false,
  showForceLabels: false,
  loadFactor: 1,
  selected: null,
};

function frame(spec?: SteelJointSpec) {
  const out = runPipeline({ templateId: 'fink', params: { material: 'steel' }, loads: defaultLoadInputs(), ...(spec ? { steelJoint: spec } : {}) });
  if (!out.ok) throw new Error(out.error);
  return { out, frame: buildVizFrame(out.run, out.truss, settings, undefined, out.progressive, out.steelJoints) };
}

describe('steel on the canvas', () => {
  it('members are steel tubes with their wall, drawn at the in-plane depth', () => {
    const { frame: f } = frame();
    expect(f.members.every((m) => m.material === 'steel')).toBe(true);
    const chord = f.members.find((m) => m.role === 'topChord')!;
    expect(chord.depth).toBeCloseTo(3, 6);
    expect(chord.wall).toBeCloseTo(0.12, 6);
    const web = f.members.find((m) => m.role === 'web')!;
    expect(web.depth).toBeCloseTo(2, 6);
  });

  it('welded joints get weld beads at the web edges; no doubler unless asked for', () => {
    const { frame: f } = frame();
    const withWebs = f.joints.filter((j) => (j.welds?.length ?? 0) > 0);
    expect(withWebs.length).toBeGreaterThan(0);
    for (const j of withWebs) {
      expect(j.connection).toBe('welded');
      expect(j.welds!.every((w) => w.length === 3)).toBe(true);
      expect(j.doubler).toBeUndefined();
    }
  });

  it('a doubler is a plate on the chord face under the web welds: as long as the check says, on the web side of the chord', () => {
    const { out, frame: f } = frame({ doubler: { mode: 'all', thickness: 0.25, grade: 'a36' } });
    const plated = f.joints.filter((j) => j.doubler);
    expect(plated.length).toBeGreaterThan(0);
    for (const j of plated) {
      const check = out.steelJoints!.envelope.find((c) => c.node === j.node)!;
      const poly = j.doubler!.polygon;
      expect(poly).toHaveLength(4);
      const len = Math.hypot(poly[1]!.x - poly[0]!.x, poly[1]!.y - poly[0]!.y);
      expect(len).toBeCloseTo(check.doubler!.length, 6);
      // the plate sits on the face of the chord (half its depth from the joint), not through the middle
      const mid = { x: (poly[0]!.x + poly[2]!.x) / 2, y: (poly[0]!.y + poly[2]!.y) / 2 };
      expect(Math.hypot(mid.x - j.at.x, mid.y - j.at.y)).toBeGreaterThan(1.4);
      expect(j.doubler!.thickness).toBe(0.25);
    }
  });

  it('a failing welded joint is flagged', () => {
    const out = runPipeline({
      templateId: 'fink',
      params: { material: 'steel', webSteelSize: '1x1', webSteelWall: '0.065', topChordSteelSize: '1x1', topChordSteelWall: '0.065' },
      loads: defaultLoadInputs(),
    });
    if (!out.ok) throw new Error(out.error);
    const f = buildVizFrame(out.run, out.truss, settings, undefined, out.progressive, out.steelJoints);
    expect(f.joints.some((j) => j.failed) || out.steelJoints!.envelope.every((c) => c.status !== 'fail')).toBe(true);
  });

  it('renders: steel boards, hollow inner lines, welds and doubler plates are drawn, deterministically', () => {
    const plain = renderFrame(frame().frame, DEFAULT_SKETCH_STYLE);
    const plated = renderFrame(frame({ doubler: { mode: 'all', thickness: 0.25, grade: 'a36' } }).frame, DEFAULT_SKETCH_STYLE);
    expect(plain.length).toBeGreaterThan(50);
    expect(plated.length).toBeGreaterThan(plain.length); // plates add fills and strokes
    expect(renderFrame(frame().frame, DEFAULT_SKETCH_STYLE)).toEqual(plain);
    const colors = new Set(plain.filter((c) => c.kind === 'fill').map((c) => (c as { color: string }).color));
    expect([...colors].some((c) => c.toLowerCase() === '#2d3136')).toBe(true); // weld bead colour
    // no wood-tan board anywhere
    expect([...colors].every((c) => c.toLowerCase() !== '#c9b48a')).toBe(true);
  });

  it('wood trusses are unchanged: no steel flags, no weld beads', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const f = buildVizFrame(out.run, out.truss, settings, undefined, out.progressive);
    expect(f.members.some((m) => m.material)).toBe(false);
    expect(f.joints.some((j) => j.welds)).toBe(false);
  });
});
