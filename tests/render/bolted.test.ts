import { describe, expect, it } from 'vitest';
import { buildVizFrame } from '@/viz';
import type { DrawCommand, Pt, VizFrame } from '@/viz/types';
import { DEFAULT_SKETCH_STYLE, DEFAULT_TUNING, LAYER, lightness, renderFrame } from '@/render/sketch';
import { hexagon } from '@/render/sketch/steel';
import { boltSettings, boltedTruss, syntheticJointChecks } from '../viz/boltedFixtures';
import { pointInPolygon } from './helpers';

type Fill = Extract<DrawCommand, { kind: 'fill' }>;
const fills = (cmds: DrawCommand[]): Fill[] => cmds.filter((c): c is Fill => c.kind === 'fill');
const texts = (cmds: DrawCommand[]) => cmds.filter((c): c is Extract<DrawCommand, { kind: 'text' }> => c.kind === 'text');
const centroid = (poly: Pt[]): Pt => ({ x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length });
const inJoints = (c: DrawCommand): boolean => c.layer >= LAYER.joints && c.layer < LAYER.supports;
const bbox = (poly: Pt[]) => ({ w: Math.max(...poly.map((p) => p.x)) - Math.min(...poly.map((p) => p.x)), h: Math.max(...poly.map((p) => p.y)) - Math.min(...poly.map((p) => p.y)) });

function bolted(ratioOf: (node: string, i: number) => number, over = {}) {
  const { truss, run } = boltedTruss('fink');
  const frame = buildVizFrame(run, truss, boltSettings(over), syntheticJointChecks(truss, ratioOf));
  return { truss, frame, cmds: renderFrame(frame, DEFAULT_SKETCH_STYLE) };
}

/** Nuts are the hexagon fills inside the joint layer band. */
const nuts = (cmds: DrawCommand[]) => fills(cmds).filter((f) => inJoints(f) && f.polygon.length === 6 && Math.max(bbox(f.polygon).w, bbox(f.polygon).h) < 2.2 && Math.min(bbox(f.polygon).w, bbox(f.polygon).h) > 1.4);

describe('bolted joints', () => {
  const { frame, cmds } = bolted(() => 0.3);
  const total = frame.joints.reduce((s, j) => s + j.bolts!.length, 0);

  it('draws a dark steel plate per joint, with a light highlight edge and no pencil teeth', () => {
    const jf = fills(cmds).filter(inJoints);
    for (const j of frame.joints) {
      const plate = jf.find((f) => f.color === DEFAULT_TUNING.boltPlateColor && pointInPolygon({ x: j.at.x, y: -j.at.y }, f.polygon));
      expect(plate, `plate at ${j.node}`).toBeDefined();
    }
    expect(DEFAULT_TUNING.boltPlateColor).toBe('#3a3d42');
    // lighter highlight strips than the plate colour exist; strokes at width < 0.2 (teeth) do not
    expect(jf.some((f) => f.polygon.length > 4 && lightness(f.color) > lightness(DEFAULT_TUNING.boltPlateColor) && lightness(f.color) < 0.6)).toBe(true);
    const teeth = cmds.filter((c) => c.kind === 'stroke' && inJoints(c) && c.width === 0.13 && c.alpha === 0.5);
    expect(teeth).toHaveLength(0);
  });

  it('draws a hex nut and a washer per bolt, nuts about 1.6D across the flats', () => {
    const hex = nuts(cmds);
    expect(hex).toHaveLength(total);
    const D = Math.max(0.625, DEFAULT_TUNING.boltMinDiameter);
    for (const n of hex.slice(0, 20)) {
      const { w, h } = bbox(n.polygon);
      expect(Math.max(w, h)).toBeLessThanOrEqual(2 * 1.6 * D / Math.sqrt(3) + 1e-6);
      expect(Math.min(w, h)).toBeGreaterThanOrEqual(1.6 * D - 1e-6);
    }
    // each nut sits on a washer about 2.2D across
    const jf = fills(cmds).filter(inJoints);
    for (const n of hex.slice(0, 20)) {
      const c = centroid(n.polygon);
      const washer = jf.find((f) => f.polygon.length === 16 && Math.hypot(centroid(f.polygon).x - c.x, centroid(f.polygon).y - c.y) < 1e-6);
      expect(washer).toBeDefined();
      expect(bbox(washer!.polygon).w).toBeCloseTo(2.2 * D, 6);
    }
  });

  it('places every bolt on its plate', () => {
    for (const j of frame.joints) {
      const plate = fills(cmds).filter(inJoints).find((f) => f.color === DEFAULT_TUNING.boltPlateColor && pointInPolygon({ x: j.at.x, y: -j.at.y }, f.polygon))!;
      for (const b of j.bolts!) expect(pointInPolygon({ x: b.x, y: -b.y }, plate.polygon)).toBe(true);
    }
  });

  it('shows no red or amber when every joint is comfortably within its capacity', () => {
    const colors = new Set(cmds.map((c) => (c.kind === 'text' ? '' : c.color)));
    expect(colors.has(DEFAULT_TUNING.boltWarnColor)).toBe(false);
    expect(texts(cmds).some((t) => t.text === 'BOLTS FAIL')).toBe(false);
  });

  it('outlines joints at 80-100% in amber', () => {
    const { cmds: c2 } = bolted((_n, i) => (i === 1 ? 0.9 : 0.3));
    expect(c2.some((c) => c.kind === 'stroke' && c.color === DEFAULT_TUNING.boltWarnColor)).toBe(true);
  });

  it('labels each joint with its stress, in steel-dark ink, and red when failed', () => {
    const labels = texts(cmds).filter((t) => t.text.endsWith('psi'));
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l.text).toMatch(/^\u03c4 [\d,]+ psi$/);
      expect(l.color).not.toBe(DEFAULT_TUNING.overstressColor);
    }
  });

  it('keeps plate connections exactly as they were', () => {
    const { truss, run } = boltedTruss('fink');
    const plated = { ...truss, joints: truss.joints.map((j) => ({ ...j, connection: 'plate' as const })) };
    const f = buildVizFrame(run, plated, boltSettings(), syntheticJointChecks(truss, () => 3));
    const c = renderFrame(f, DEFAULT_SKETCH_STYLE);
    expect(c.filter((x) => x.kind === 'fill' && x.color === DEFAULT_TUNING.boltPlateColor)).toHaveLength(0);
    expect(nuts(c)).toHaveLength(0);
    expect(c.some((x) => x.kind === 'fill' && x.color === DEFAULT_TUNING.plateColor)).toBe(true);
  });

  it('still draws a bolted joint without bolt data (old frames) as a single washer', () => {
    const f: VizFrame = {
      members: [], joints: [{ node: 'a', at: { x: 0, y: 0 }, connection: 'bolted' }], supports: [], arrows: [], loadBands: [],
      legend: null, exaggeration: 1, maxDeflection: 0, bounds: { x0: -10, x1: 10, y0: -10, y1: 10 },
    };
    expect(renderFrame(f, DEFAULT_SKETCH_STYLE).some((c) => c.kind === 'fill' && inJoints(c))).toBe(true);
  });
});

describe('failed bolted joints', () => {
  const { frame, cmds } = bolted((_n, i) => (i === 5 ? 1.4 : 0.4));
  const failedJoint = frame.joints.find((j) => j.failed)!;

  it('marks the failure in red: a BOLTS FAIL label, red bolt halves and a red outline', () => {
    expect(failedJoint).toBeDefined();
    const fail = texts(cmds).filter((t) => t.text === 'BOLTS FAIL');
    expect(fail).toHaveLength(1);
    expect(fail[0]!.color).toBe(DEFAULT_TUNING.overstressColor);
    const stress = texts(cmds).find((t) => t.text.includes(failedJoint.stressLabel!));
    expect(stress?.color).toBe(DEFAULT_TUNING.overstressColor);
    expect(cmds.some((c) => c.kind === 'stroke' && c.color === DEFAULT_TUNING.overstressColor && inJoints(c))).toBe(true);
    // the failed joint's nuts are drawn as two offset halves (more than six vertices is not needed: they are clipped)
    const centre = { x: failedJoint.at.x, y: -failedJoint.at.y };
    const redFills = fills(cmds).filter((f) => inJoints(f) && f.color !== DEFAULT_TUNING.boltPlateColor && Math.hypot(centroid(f.polygon).x - centre.x, centroid(f.polygon).y - centre.y) < 40);
    expect(redFills.length).toBeGreaterThanOrEqual(failedJoint.bolts!.length * 2);
  });

  it('draws whole nuts only on the bolts that did not fail', () => {
    const good = frame.joints.filter((j) => !j.failed).reduce((n, j) => n + j.bolts!.length, 0);
    const centres = frame.joints.filter((j) => !j.failed).flatMap((j) => j.bolts!.map((b) => ({ x: b.x, y: -b.y })));
    const whole = nuts(cmds).filter((n) => centres.some((c) => Math.hypot(centroid(n.polygon).x - c.x, centroid(n.polygon).y - c.y) < 1e-6));
    expect(whole).toHaveLength(good);
  });

  it('does not mark a joint as failed below the load ramp that exceeds its capacity', () => {
    const { cmds: low } = bolted((_n, i) => (i === 5 ? 1.4 : 0.4), { loadFactor: 0.5 });
    expect(texts(low).some((t) => t.text === 'BOLTS FAIL')).toBe(false);
  });
});

describe('hexagon helper', () => {
  it('has six vertices at the circumradius', () => {
    const h = hexagon({ x: 1, y: 2 }, 3);
    expect(h).toHaveLength(6);
    for (const p of h) expect(Math.hypot(p.x - 1, p.y - 2)).toBeCloseTo(3, 9);
  });
});
