import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame } from '@/viz';
import type { DrawCommand, Pt, VizSettings } from '@/viz/types';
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

describe.each(['fink', 'king-post', 'queen-post', 'fan', 'scissor', 'mono', 'attic', 'dual-pitch'])('layout: %s', (templateId) => {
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

  it('reaction labels are always shown', () => {
    const { frame, cmds } = render(templateId);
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
