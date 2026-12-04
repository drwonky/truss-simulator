import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame } from '@/viz';
import type { DrawCommand, Pt, VizSettings } from '@/viz/types';
import { boltedTruss, syntheticJointChecks } from '../viz/boltedFixtures';
import { boardOutline, convexOverlap, DEFAULT_SKETCH_STYLE, LAYER, labelBox, renderFrame } from '@/render/sketch';

const settings: VizSettings = {
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: false,
  showLoads: true,
  showReactions: true,
  showForceLabels: true,
  loadFactor: 1,
  selected: null,
};

function render(templateId: string) {
  const out = runPipeline({ templateId, params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  const frame = buildVizFrame(out.run, out.truss, settings);
  return { frame, cmds: renderFrame(frame, DEFAULT_SKETCH_STYLE) };
}

function renderBolted(templateId: string) {
  const { truss, run } = boltedTruss(templateId);
  const checks = syntheticJointChecks(truss, (_n, i) => (i === 1 ? 1.5 : i === 2 ? 0.9 : 0.4));
  const frame = buildVizFrame(run, truss, settings, checks);
  return { frame, cmds: renderFrame(frame, DEFAULT_SKETCH_STYLE) };
}

function inside(p: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

const texts = (cmds: DrawCommand[]) => cmds.filter((c): c is Extract<DrawCommand, { kind: 'text' }> => c.kind === 'text');

describe.each(['fink', 'king-post', 'queen-post', 'fan', 'scissor', 'mono', 'attic', 'dual-pitch', 'gambrel'])('layout: %s', (templateId) => {
  it('labels never overlap each other', () => {
    const { cmds } = render(templateId);
    const boxes = texts(cmds).map((t) => labelBox(t.text, t.size, { at: t.at, rotation: t.rotation }, 0.05));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(convexOverlap(boxes[i]!, boxes[j]!)).toBe(false);
    }
  });

  it('load and reaction arrows stay off the lumber', () => {
    const { frame, cmds } = render(templateId);
    // Boards slightly inset, so the hand-drawn wobble of an arrow that stops near an edge is allowed.
    const boards = frame.members
      .map((m) => boardOutline(m.centerline.map((p) => ({ x: p.x, y: -p.y })), m.depth * 0.7))
      .filter((b) => b !== null)
      .map((b) => b.polygon);
    const arrows = cmds.filter((c) => c.kind === 'stroke' && c.layer >= LAYER.loads && c.layer < LAYER.labels - 1);
    expect(arrows.length).toBeGreaterThan(0);
    for (const a of arrows) {
      if (a.kind !== 'stroke') continue;
      for (const p of a.points) for (const poly of boards) expect(inside(p, poly)).toBe(false);
    }
  });

  it('labels each distinct distributed load once', () => {
    const { frame, cmds } = render(templateId);
    const bandLabels = new Set(frame.loadBands.map((b) => b.label));
    for (const l of bandLabels) expect(texts(cmds).filter((t) => t.text === l).length).toBeLessThanOrEqual(1);
  });

  it('numbers (nearly) every panel point', () => {
    const { frame, cmds } = render(templateId);
    const pts = frame.panelPoints ?? [];
    expect(pts.length).toBeGreaterThan(3);
    const shown = pts.filter((p) => texts(cmds).some((t) => t.text === String(p.number)));
    expect(shown.length / pts.length).toBeGreaterThanOrEqual(0.9);
  });

  it('reaction labels are always shown', () => {
    const { frame, cmds } = render(templateId);
    for (const a of frame.arrows.filter((x) => x.kind === 'reaction')) {
      expect(texts(cmds).some((t) => t.text === a.label)).toBe(true);
    }
  });
});

describe.each(['fink', 'king-post', 'queen-post', 'fan', 'scissor', 'mono', 'attic', 'dual-pitch', 'gambrel'])('layout, bolted: %s', (templateId) => {
  it('labels never overlap each other or a plate', () => {
    const { frame, cmds } = renderBolted(templateId);
    const boxes = texts(cmds).map((t) => labelBox(t.text, t.size, { at: t.at, rotation: t.rotation }, 0.05));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(convexOverlap(boxes[i]!, boxes[j]!)).toBe(false);
    }
    const plates = frame.joints.map((j) => j.plate!.map((p) => ({ x: p.x, y: -p.y })));
    for (const b of boxes) for (const pl of plates) expect(convexOverlap(b, pl)).toBe(false);
  });

  it('shows the failure marker and keeps the reaction labels', () => {
    const { frame, cmds } = renderBolted(templateId);
    expect(frame.failure).toBeDefined();
    expect(texts(cmds).some((t) => t.text === 'BOLTS FAIL')).toBe(true);
    for (const a of frame.arrows.filter((x) => x.kind === 'reaction')) {
      expect(texts(cmds).some((t) => t.text === a.label)).toBe(true);
    }
  });
});

it('labels the long Fink members and the roof load', () => {
  const { frame, cmds } = render('fink');
  const shown = new Set(texts(cmds).map((t) => t.text));
  const long = frame.members.filter((m) => m.role !== 'web');
  expect(long.filter((m) => m.label && shown.has(m.label)).length).toBeGreaterThanOrEqual(long.length - 2);
  expect([...shown].some((t) => t.endsWith('plf'))).toBe(true);
});

describe('ridge plate', () => {
  it('comes to a point on the ridge line above the peak, symmetric for a symmetric roof', async () => {
    const { shapedPlate } = await import('@/render/sketch/renderFrame');
    const mk = (member: string, a: Pt, b: Pt) => ({
      member, role: 'topChord' as const, depth: 3.5, centerline: [a, b], segmentColors: [], undeformed: [],
      selected: false, intensity: 0,
    });
    const peak = { x: 0, y: 60 };
    const near = [mk('L', { x: -120, y: 0 }, peak), mk('R', peak, { x: 120, y: 0 })];
    const frame = { members: near } as unknown as Parameters<typeof shapedPlate>[0];
    const poly = shapedPlate(frame, peak, near, 5, 1.1);
    const top = poly.reduce((a, b) => (b.y < a.y ? b : a)); // world y is down
    expect(top.x).toBeCloseTo(0, 6);
    // On the line of the chords' outer edges: (half depth + pad) / cos(slope) above the node.
    const cos = Math.cos(Math.atan(60 / 120));
    expect(-top.y - 60).toBeCloseTo((1.75 + 1.1) / cos, 6);
    // Only one vertex at the top: a point, not a flat or tilted edge.
    expect(poly.filter((p) => Math.abs(p.y - top.y) < 0.5)).toHaveLength(1);
    const xs = poly.map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs), 6);
  });
});
