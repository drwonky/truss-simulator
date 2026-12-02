import { describe, expect, it } from 'vitest';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { buildVizFrame, type Pt, type VizJoint } from '@/viz';
import { boltEndDistance, boltSpacing } from '@/viz/bolts';
import { pointInPolygon } from '../render/helpers';
import { boltSettings, boltedTruss, piece, syntheticJointChecks } from './boltedFixtures';

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
const joint = (joints: VizJoint[], node: string): VizJoint => {
  const j = joints.find((x) => x.node === node);
  if (!j) throw new Error(`no joint ${node}`);
  return j;
};

describe('bolt layout', () => {
  const { truss, run } = boltedTruss('fink');
  const frame = buildVizFrame(run, truss, boltSettings(), syntheticJointChecks(truss, () => 0.5));

  it('lays out bolts only for bolted joints and keeps plate joints as before', () => {
    const plated = buildVizFrame(run, { ...truss, joints: truss.joints.map((j, i) => (i === 0 ? { ...j, connection: 'plate' as const } : j)) }, boltSettings(), syntheticJointChecks(truss, () => 0.5));
    const first = plated.joints[0]!;
    expect(first.connection).toBe('plate');
    expect(first.bolts).toBeUndefined();
    expect(first.plate).toBeUndefined();
    expect(first.ratio).toBeUndefined();
    expect(plated.joints[1]!.bolts).toBeDefined();
  });

  it('has perPiece bolts per member end, on the member axis, at the end distance and spacing', () => {
    const spec = DEFAULT_BOLT_SPEC;
    const e = boltEndDistance(spec.diameter);
    const sp = boltSpacing(spec.diameter);
    expect(e).toBeGreaterThanOrEqual(Math.max(4 * spec.diameter, 2));
    for (const j of frame.joints) {
      const ends = truss.members.filter((m) => m.start === j.node || m.end === j.node);
      expect(j.bolts).toHaveLength(ends.length * spec.perPiece);
      expect(j.boltDiameter).toBe(spec.diameter);
      for (const m of ends) {
        const vm = frame.members.find((x) => x.member === m.id)!;
        const atStart = m.start === j.node;
        const cl = atStart ? vm.centerline : vm.centerline.slice().reverse();
        // the bolts of this member are the ones near its axis: distances 4D, 8D, 12D from the centre
        const mine = j.bolts!.filter((b) => Math.abs(dist(b, j.at) - e) < 0.05 || Math.abs(dist(b, j.at) - e - sp) < 0.05 || Math.abs(dist(b, j.at) - e - 2 * sp) < 0.05);
        expect(mine.length).toBeGreaterThanOrEqual(spec.perPiece);
        const dir = { x: cl[1]!.x - cl[0]!.x, y: cl[1]!.y - cl[0]!.y };
        const len = Math.hypot(dir.x, dir.y);
        const ux = dir.x / len;
        const uy = dir.y / len;
        const onAxis = j.bolts!.filter((b) => Math.abs((b.x - j.at.x) * uy - (b.y - j.at.y) * ux) < 0.05 && (b.x - j.at.x) * ux + (b.y - j.at.y) * uy > 0);
        const d = onAxis.map((b) => (b.x - j.at.x) * ux + (b.y - j.at.y) * uy).sort((a, b) => a - b);
        expect(d.length).toBeGreaterThanOrEqual(spec.perPiece);
        expect(d[0]).toBeCloseTo(e, 2);
        expect(d[1]! - d[0]!).toBeCloseTo(sp, 2);
        expect(d[2]! - d[1]!).toBeCloseTo(sp, 2);
      }
    }
  });

  it('scales end distance and spacing with the bolt diameter (min 2 in / 1.5 in)', () => {
    expect(boltEndDistance(0.5)).toBe(2);
    expect(boltEndDistance(1)).toBe(4);
    expect(boltSpacing(0.5)).toBe(2);
    expect(boltSpacing(0.25)).toBe(1.5);
    const big = { diameter: 1, perPiece: 2, plateThickness: 0.25 };
    const f = buildVizFrame(run, truss, boltSettings(), syntheticJointChecks(truss, () => 0.5, big));
    const j = joint(f.joints, 'bcL');
    expect(j.boltDiameter).toBe(1);
    expect(j.bolts!.length).toBe(truss.members.filter((m) => m.start === 'bcL' || m.end === 'bcL').length * 2);
    const dists = j.bolts!.map((b) => dist(b, j.at)).sort((a, b) => a - b);
    expect(dists[0]).toBeCloseTo(4, 1);
  });

  it('lays out bolts without joint checks, with the default spec', () => {
    const f = buildVizFrame(run, truss, boltSettings());
    for (const j of f.joints) {
      expect(j.bolts!.length).toBeGreaterThan(0);
      expect(j.boltDiameter).toBe(DEFAULT_BOLT_SPEC.diameter);
      expect(j.ratio).toBeUndefined();
      expect(j.stressLabel).toBeUndefined();
      expect(j.failed).toBeUndefined();
    }
    expect(f.failure).toBeUndefined();
  });

  it('a plate polygon contains every bolt with margin, and is part of the bounds', () => {
    const margin = 1.5 * DEFAULT_BOLT_SPEC.diameter;
    for (const j of frame.joints) {
      expect(j.plate!.length).toBeGreaterThanOrEqual(3);
      for (const b of j.bolts!) {
        expect(pointInPolygon(b, j.plate!)).toBe(true);
        // distance from the bolt to every plate edge >= margin
        for (let i = 0; i < j.plate!.length; i++) {
          const p = j.plate![i]!;
          const q = j.plate![(i + 1) % j.plate!.length]!;
          const l2 = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
          const t = Math.max(0, Math.min(1, ((b.x - p.x) * (q.x - p.x) + (b.y - p.y) * (q.y - p.y)) / l2));
          expect(dist(b, { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })).toBeGreaterThanOrEqual(margin - 1e-6);
        }
      }
      expect(pointInPolygon(j.at, j.plate!)).toBe(true);
      for (const p of j.plate!) {
        expect(p.x).toBeGreaterThanOrEqual(frame.bounds.x0 - 1e-6);
        expect(p.x).toBeLessThanOrEqual(frame.bounds.x1 + 1e-6);
        expect(p.y).toBeLessThanOrEqual(frame.bounds.y1 + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(frame.bounds.y0 - 1e-6);
      }
    }
  });

  it('the peak plate comes to a point on the roof line', () => {
    const peak = joint(frame.joints, 'peak');
    const top = peak.plate!.reduce((a, b) => (b.y > a.y ? b : a));
    expect(top.x).toBeCloseTo(peak.at.x, 4);
    expect(top.y).toBeGreaterThan(peak.at.y);
    expect(peak.plate!.filter((p) => Math.abs(p.y - top.y) < 0.5)).toHaveLength(1);
  });

  it('uses the deflected node positions', () => {
    const def = buildVizFrame(run, truss, boltSettings({ showDeflected: true, exaggeration: 100 }), syntheticJointChecks(truss, () => 0.5));
    const still = frame;
    const a = joint(def.joints, 'bcL');
    const b = joint(still.joints, 'bcL');
    expect(dist(a.at, b.at)).toBeGreaterThan(0.5);
    // the bolts moved with the joint, and still sit on the deflected members
    expect(dist(a.bolts![0]!, a.at)).toBeLessThan(dist(a.bolts![0]!, b.at) + 20);
    for (const bolt of a.bolts!) expect(pointInPolygon(bolt, a.plate!)).toBe(true);
  });

  it('shares the bolts of a piece made of two members between them', () => {
    const joints = syntheticJointChecks(truss, () => 0.4);
    const node = 'bcL';
    const ms = truss.members.filter((m) => (m.start === node || m.end === node) && m.role === 'bottomChord');
    expect(ms.length).toBe(2);
    joints.envelope = joints.envelope.map((c) =>
      c.node === node ? { ...c, pieces: [piece(ms.map((m) => m.id), 0.4), ...c.pieces.filter((p) => !ms.some((m) => p.members.includes(m.id)))] } : c,
    );
    const f = buildVizFrame(run, truss, boltSettings(), joints);
    const j = joint(f.joints, node);
    const others = truss.members.filter((m) => (m.start === node || m.end === node) && m.role !== 'bottomChord').length;
    expect(j.bolts).toHaveLength((1 + others) * DEFAULT_BOLT_SPEC.perPiece);
  });
});

describe('joint ratio, label and failure', () => {
  const { truss, run } = boltedTruss('fink');
  const nodes = truss.joints.map((j) => j.node);
  const comboId = run.combos.find((c) => c.outcome.ok)!.combo.id;

  it('envelope view uses JointChecks.envelope, a combo view uses byCombo[combo]', () => {
    const checks = syntheticJointChecks(truss, () => 0.5);
    checks.byCombo[comboId] = checks.envelope.map(({ combo: _c, ...rest }) => ({ ...rest, ratio: 0.25, pieces: rest.pieces.map((p) => ({ ...p, ratio: 0.25, boltShearStress: 1234 })) }));
    const env = buildVizFrame(run, truss, boltSettings({ view: 'envelope' }), checks);
    const combo = buildVizFrame(run, truss, boltSettings({ view: comboId }), checks);
    expect(env.joints[0]!.ratio).toBe(0.5);
    expect(env.joints[0]!.stressLabel).toBe('3,000 psi');
    expect(combo.joints[0]!.ratio).toBe(0.25);
    expect(combo.joints[0]!.stressLabel).toBe('1,234 psi');
  });

  it('formats the label with thousands separators from the max bolt shear stress of the joint', () => {
    const checks = syntheticJointChecks(truss, () => 0.5);
    const first = checks.envelope.find((c) => c.node === nodes[0])!;
    first.pieces = [piece(['x'], 0.1, 100), piece(['y'], 0.5, 6520.4), piece(['z'], 0.3, 2000)];
    const f = buildVizFrame(run, truss, boltSettings(), checks);
    expect(f.joints.find((j) => j.node === nodes[0])!.stressLabel).toBe('6,520 psi');
  });

  it('a combo view without checks for that combo has no ratio', () => {
    const f = buildVizFrame(run, truss, boltSettings({ view: comboId }), syntheticJointChecks(truss, () => 0.5));
    for (const j of f.joints) {
      expect(j.ratio).toBeUndefined();
      expect(j.failed).toBeUndefined();
    }
    expect(f.failure).toBeUndefined();
  });

  it('failed means ratio x loadFactor > 1', () => {
    const checks = syntheticJointChecks(truss, (_n, i) => (i === 0 ? 1.6 : 0.5));
    const at = (lf: number) => buildVizFrame(run, truss, boltSettings({ loadFactor: lf }), checks).joints[0]!;
    expect(at(1).failed).toBe(true);
    expect(at(0.7).failed).toBe(true); // 1.12
    expect(at(0.6).failed).toBe(false); // 0.96
    expect(at(1).ratio).toBe(1.6);
    expect(buildVizFrame(run, truss, boltSettings(), checks).joints[1]!.failed).toBe(false);
    // the label follows the shown load, like the force labels
    expect(at(0.5).stressLabel).toBe('4,800 psi');
  });

  it('frame.failure is the joint with the highest ratio over 1, with its worst piece and 1 / ratio', () => {
    const checks = syntheticJointChecks(truss, (_n, i) => (i === 2 ? 2.5 : i === 4 ? 1.25 : 0.6));
    const worst = checks.envelope[2]!;
    worst.pieces[0]!.ratio = 1.1;
    worst.pieces[1]!.ratio = 2.5;
    const f = buildVizFrame(run, truss, boltSettings({ loadFactor: 0.2 }), checks);
    expect(f.failure).toBeDefined();
    expect(f.failure!.node).toBe(worst.node);
    expect(f.failure!.members).toEqual(worst.pieces[1]!.members);
    expect(f.failure!.atLoadFactor).toBeCloseTo(1 / 2.5, 9);
  });

  it('no failure when every ratio is within 1', () => {
    const f = buildVizFrame(run, truss, boltSettings(), syntheticJointChecks(truss, () => 0.99));
    expect(f.failure).toBeUndefined();
  });

  it('ignores plate joints for ratio and failure', () => {
    const mixed = { ...truss, joints: truss.joints.map((j) => ({ ...j, connection: 'plate' as const })) };
    const f = buildVizFrame(run, mixed, boltSettings(), syntheticJointChecks(truss, () => 3));
    expect(f.failure).toBeUndefined();
    expect(f.joints.every((j) => j.ratio === undefined)).toBe(true);
  });
});
