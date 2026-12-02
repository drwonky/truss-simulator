import { describe, expect, it } from 'vitest';
import { LAYER, dashPolyline, renderFrame } from '@/render/sketch/renderFrame';
import { DEFAULT_SKETCH_STYLE } from '@/render/sketch/style';
import type { DrawCommand, VizFrame } from '@/viz/types';
import { allPoints, smallFrame, STYLE } from './helpers';

const inBand = (c: DrawCommand, lo: number, hi: number) => c.layer >= lo && c.layer < hi;
const texts = (cmds: DrawCommand[]) => cmds.filter((c): c is Extract<DrawCommand, { kind: 'text' }> => c.kind === 'text');

describe('renderFrame', () => {
  const frame = smallFrame();
  const cmds = renderFrame(frame, STYLE);

  it('is deterministic for a seed and differs for another', () => {
    expect(renderFrame(frame, STYLE)).toEqual(cmds);
    expect(renderFrame(frame, { ...STYLE, seed: 43 })).not.toEqual(cmds);
    expect(renderFrame(frame, DEFAULT_SKETCH_STYLE).length).toBeGreaterThan(0);
  });

  it('produces only finite numbers', () => {
    for (const c of cmds) {
      expect(Number.isFinite(c.layer)).toBe(true);
      if (c.kind === 'stroke') {
        expect(Number.isFinite(c.width) && c.width > 0).toBe(true);
        expect(c.alpha).toBeGreaterThan(0);
        expect(c.alpha).toBeLessThanOrEqual(1);
      }
      if (c.kind === 'fill') expect(c.polygon.length).toBeGreaterThanOrEqual(3);
      if (c.kind === 'text') expect(Number.isFinite(c.size) && Number.isFinite(c.rotation)).toBe(true);
      for (const p of allPoints(c)) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
  });

  it('is sorted by layer, in the order grid, ghost, selection, boards, joints, supports, loads, labels', () => {
    for (let i = 1; i < cmds.length; i++) expect(cmds[i]!.layer).toBeGreaterThanOrEqual(cmds[i - 1]!.layer);
    const first = (lo: number, hi: number) => cmds.findIndex((c) => inBand(c, lo, hi));
    const bands = [
      [LAYER.grid, LAYER.ghost],
      [LAYER.ghost, LAYER.selection],
      [LAYER.selection, LAYER.boards],
      [LAYER.boards, LAYER.joints],
      [LAYER.joints, LAYER.supports],
      [LAYER.supports, LAYER.loads],
      [LAYER.loads, LAYER.labels],
      [LAYER.labels, LAYER.message],
    ] as const;
    const idx = bands.map(([lo, hi]) => first(lo, hi));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it('flips y (model y up -> world y down)', () => {
    const top = cmds.filter((c) => inBand(c, LAYER.boards, LAYER.joints));
    const ys = top.flatMap((c) => allPoints(c).map((p) => p.y));
    // the model has members from y=0 up to y=40: world y must be <= ~0 (plus board depth / overshoot)
    expect(Math.min(...ys)).toBeLessThan(-35);
    expect(Math.max(...ys)).toBeLessThan(10);
    const label = texts(cmds).find((t) => t.text === '900 T')!;
    expect(label.at.y).toBeLessThan(5); // bottom chord label sits at world y ~ -(0) minus offset, above the chord
    // the roller / pin supports hang below the nodes: world y larger than the node's 0
    const sup = cmds.filter((c) => inBand(c, LAYER.supports, LAYER.loads));
    expect(Math.max(...sup.flatMap((c) => allPoints(c).map((p) => p.y)))).toBeGreaterThan(8);
  });

  it('draws a faint construction grid over the bounds in 1 ft squares', () => {
    const grid = cmds.filter((c) => c.layer === LAYER.grid && c.kind === 'stroke');
    expect(grid.length).toBeGreaterThan(10);
    expect(grid.every((c) => c.kind === 'stroke' && c.alpha < 0.2 && c.width < 0.3)).toBe(true);
    const xs = new Set(grid.flatMap((c) => (c.kind === 'stroke' ? c.points.map((p) => Math.round(p.x / 12)) : [])));
    expect(xs.has(0) && xs.has(10)).toBe(true);
  });

  it('draws boards with cel fills, hatching and a bold ink outline', () => {
    const boards = cmds.filter((c) => inBand(c, LAYER.boards, LAYER.joints));
    expect(boards.filter((c) => c.kind === 'fill').length).toBeGreaterThanOrEqual(9); // 3 members x 3 tones
    const strokes = boards.filter((c) => c.kind === 'stroke');
    expect(strokes.some((c) => c.kind === 'stroke' && c.color === STYLE.ink && c.width > 0.5)).toBe(true);
    expect(strokes.some((c) => c.kind === 'stroke' && c.width < 0.2)).toBe(true); // hatching
  });

  it('draws the undeformed ghost as light dashes, only when the member moved', () => {
    const ghost = cmds.filter((c) => inBand(c, LAYER.ghost, LAYER.selection));
    expect(ghost.length).toBeGreaterThan(5);
    expect(ghost.every((c) => c.kind === 'stroke' && c.alpha <= 0.4)).toBe(true);
    const still: VizFrame = { ...frame, members: frame.members.map((m) => ({ ...m, undeformed: m.centerline })) };
    expect(renderFrame(still, STYLE).filter((c) => inBand(c, LAYER.ghost, LAYER.selection))).toHaveLength(0);
    const none: VizFrame = { ...frame, members: frame.members.map((m) => ({ ...m, undeformed: [] })) };
    expect(renderFrame(none, STYLE).filter((c) => inBand(c, LAYER.ghost, LAYER.selection))).toHaveLength(0);
  });

  it('draws a marker highlight behind selected members only', () => {
    const sel = cmds.filter((c) => inBand(c, LAYER.selection, LAYER.boards));
    expect(sel.some((c) => c.kind === 'fill' && c.color === '#ffd43b')).toBe(true);
    const unselected: VizFrame = { ...frame, members: frame.members.map((m) => ({ ...m, selected: false })) };
    expect(renderFrame(unselected, STYLE).filter((c) => inBand(c, LAYER.selection, LAYER.boards))).toHaveLength(0);
  });

  it('draws plates and bolts at joints', () => {
    const joints = cmds.filter((c) => inBand(c, LAYER.joints, LAYER.supports));
    expect(joints.filter((c) => c.kind === 'fill').length).toBeGreaterThanOrEqual(4);
    // the explicit plate outline is used: its fill spans about 10 x 8 around (60, -40)
    const plate = joints.find((c) => c.kind === 'fill' && c.polygon.length === 4 && Math.abs(c.polygon[0]!.y + 36) < 1e-9);
    expect(plate).toBeTruthy();
  });

  it('draws pin and roller supports with ground hatching', () => {
    const sup = cmds.filter((c) => inBand(c, LAYER.supports, LAYER.loads));
    const fills = sup.filter((c) => c.kind === 'fill');
    expect(fills.length).toBeGreaterThanOrEqual(4); // triangles + wheels
    expect(sup.filter((c) => c.kind === 'stroke').length).toBeGreaterThan(20);
    const pinOnly = renderFrame({ ...frame, supports: [frame.supports[0]!] }, STYLE).filter((c) => inBand(c, LAYER.supports, LAYER.loads));
    expect(pinOnly.filter((c) => c.kind === 'fill').length).toBeLessThan(fills.length); // no wheels
  });

  it('draws load arrows, a load band and reaction arrows in their own layers', () => {
    expect(cmds.some((c) => inBand(c, LAYER.loads, LAYER.reactions) && c.kind === 'fill')).toBe(true); // band wash
    const loads = cmds.filter((c) => inBand(c, LAYER.loads, LAYER.reactions) && c.kind === 'stroke');
    const reactions = cmds.filter((c) => inBand(c, LAYER.reactions, LAYER.labels) && c.kind === 'stroke');
    expect(loads.length).toBeGreaterThan(15);
    expect(reactions.length).toBeGreaterThan(2);
    const colors = new Set(reactions.map((c) => (c.kind === 'stroke' ? c.color : '')));
    expect(colors.size).toBe(1);
    expect(colors.has(STYLE.ink)).toBe(false);
  });

  it('places labels for members, arrows and load bands, readable and finite', () => {
    const t = texts(cmds);
    for (const want of ['900 T', '300 lb', '150 lb', '35 psf']) expect(t.some((x) => x.text === want)).toBe(true);
    expect(t.every((x) => x.layer >= LAYER.labels)).toBe(true);
    expect(t.every((x) => Math.abs(x.rotation) <= Math.PI / 2 + 1e-9)).toBe(true);
    expect(t.find((x) => x.text === '900 T')!.color).toBe(STYLE.ink);
  });

  it('emphasises overstressed members', () => {
    const red = cmds.filter((c) => c.kind === 'stroke' && c.color === '#c0301f');
    expect(red.length).toBeGreaterThan(3);
  });

  it('shows frame.message in a box', () => {
    const msg = renderFrame({ ...frame, message: 'Could not solve' }, STYLE);
    const text = texts(msg).find((t) => t.text === 'Could not solve')!;
    expect(text).toBeTruthy();
    expect(text.layer).toBeGreaterThanOrEqual(LAYER.message);
    expect(text.at.x).toBeCloseTo(60, 6);
    expect(text.at.y).toBeCloseTo(-30, 6);
    expect(msg.some((c) => c.kind === 'fill' && c.layer === LAYER.message)).toBe(true);
    expect(cmds.some((c) => c.layer >= LAYER.message)).toBe(false);
  });

  it('keeps unrelated members stable when one changes (per-element random streams)', () => {
    const changed: VizFrame = { ...frame, members: frame.members.map((m) => (m.member === 'web' ? { ...m, selected: true } : m)) };
    const outlinesOf = (cs: DrawCommand[]) =>
      JSON.stringify(cs.filter((c) => c.kind === 'stroke' && c.width > 0.5 && c.width < 1 && inBand(c, LAYER.boards, LAYER.joints)).filter((c) => c.kind === 'stroke' && c.points.some((p) => p.y > -1 && p.y < 1 && p.x > 90)));
    expect(outlinesOf(renderFrame(changed, STYLE))).toBe(outlinesOf(cmds));
  });

  it('copes with empty and degenerate frames', () => {
    const empty: VizFrame = { ...frame, members: [], joints: [], supports: [], arrows: [], loadBands: [], message: undefined };
    const out = renderFrame(empty, STYLE);
    expect(out.every((c) => c.layer === LAYER.grid)).toBe(true);
    const odd: VizFrame = {
      ...empty,
      members: [{ ...frame.members[0]!, centerline: [{ x: 0, y: 0 }] }, { ...frame.members[1]!, centerline: [{ x: NaN, y: 0 }, { x: 1, y: 1 }] }],
      loadBands: [{ along: [{ x: 0, y: 0 }], height: 5 }],
      arrows: [{ from: { x: 1, y: 1 }, to: { x: 1, y: 1 }, kind: 'load' }],
      bounds: { x0: NaN, x1: 1, y0: 0, y1: 1 },
    };
    expect(() => renderFrame(odd, STYLE)).not.toThrow();
    const huge = renderFrame({ ...empty, bounds: { x0: 0, x1: 1e5, y0: 0, y1: 1e5 } }, STYLE);
    expect(huge.length).toBeLessThan(8000);
  });

  it('accepts tuning overrides', () => {
    const a = renderFrame(frame, STYLE, { selectionColor: '#00ff00' });
    expect(a.some((c) => c.kind === 'fill' && c.color === '#00ff00')).toBe(true);
  });
});

describe('dashPolyline', () => {
  it('splits a line into dashes with gaps', () => {
    const d = dashPolyline([{ x: 0, y: 0 }, { x: 100, y: 0 }], 6, 4);
    expect(d.length).toBe(10);
    expect(d[0]![0]).toEqual({ x: 0, y: 0 });
    expect(d[0]![d[0]!.length - 1]!.x).toBeCloseTo(6, 9);
    expect(d[1]![0]!.x).toBeCloseTo(10, 9);
  });
  it('carries dashes across vertices and ignores empty segments', () => {
    const d = dashPolyline([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 20 }], 6, 4);
    expect(d.length).toBeGreaterThanOrEqual(2);
    expect(d[0]!.some((p) => p.x === 4 && p.y === 0)).toBe(true);
  });
});
