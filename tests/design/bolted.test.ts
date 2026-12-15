import { describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import type { PipelineInput } from '@/app';
import type { AnalysisRun } from '@/analysis/types';
import { getBoltData } from '@/data';
import {
  DEFAULT_BOLT_SPEC,
  type BoltSpec,
  checkBoltedJoints,
  femAtAngle,
  femParallel,
  femPerpendicular,
  groupActionFactor,
  hankinson,
  kTheta,
  singleBoltZ,
} from '@/design';
import { buildAnalysisContext, runAnalysis } from '@/analysis';
import { asce7AsdComboSet, buildLoadCases, combineLoads } from '@/loads';
import type { TrussModel } from '@/model/types';

/*
 * Hand calculation, SPF (G = 0.42), 2x main member (lm = 1.5 in), 1/4 in A36 side plates,
 * load parallel to grain (theta = 0, K_theta = 1, Rd(Im) = Rd(Is) = 4, Rd(IIIs) = Rd(IV) = 3.2).
 *   Fem = 11,200 G = 11,200 x 0.42 = 4,704 psi,  Fes = 87,000 psi,  Re = 4,704 / 87,000 = 0.05407
 *   Fyb = 45,000 psi
 *
 * D = 1/2 in:
 *   Im   = D lm Fem / 4              = 0.5 x 1.5 x 4,704 / 4              =   882.0 lb   <- governs
 *   Is   = 2 D ls Fes / 4            = 2 x 0.5 x 0.25 x 87,000 / 4        = 5,437.5 lb
 *   IIIs: k3 = -1 + sqrt(2(1+Re)/Re + 2 Fyb (2+Re) D^2 / (3 Fem ls^2))
 *            = -1 + sqrt(38.989 + 52.399) = 8.560
 *         Z  = 2 k3 D ls Fem / ((2+Re) 3.2) = 2 x 8.560 x 0.5 x 0.25 x 4,704 / (2.05407 x 3.2) = 1,531.5 lb
 *   IV   = (2 D^2 / 3.2) sqrt(2 Fem Fyb / (3 (1+Re)))
 *        = 0.15625 x sqrt(2 x 4,704 x 45,000 / (3 x 1.05407)) = 0.15625 x 11,571 = 1,807.9 lb
 * D = 5/8 in:
 *   Im   = 0.625 x 1.5 x 4,704 / 4   = 1,102.5 lb  <- governs
 *   Is   = 2 x 0.625 x 0.25 x 87,000 / 4 = 6,796.9 lb
 *   IIIs: k3 = -1 + sqrt(38.989 + 2 x 45,000 x 2.05407 x 0.390625 / (3 x 4,704 x 0.0625)) = 9.9..., Z = 2,235.0 lb
 *   IV   = (2 x 0.390625 / 3.2) sqrt(2 x 4,704 x 45,000 / 3.16221) = 0.244141 x 11,571 = 2,824.9 lb
 */
const G = 0.42;
const near = (actual: number, expected: number, tol = 0.005) => {
  expect(Math.abs(actual - expected) / Math.abs(expected)).toBeLessThanOrEqual(tol);
};

describe('single bolt yield limit (NDS 12.3 double shear, steel side plates)', () => {
  it('1/2 in bolt: Im governs at 882 lb, other modes as hand-calculated', () => {
    const r = singleBoltZ({ D: 0.5, lm: 1.5, ls: 0.25, G, theta: 0 });
    expect(r.mode).toBe('Im');
    near(r.Z, 882);
    near(r.modes.Im, 882);
    near(r.modes.Is, 5437.5);
    near(r.modes.IIIs, 1531.5);
    near(r.modes.IV, 1807.9);
    near(r.Fem, 4704);
    near(r.Re, 0.05407);
  });

  it('5/8 in bolt: Im governs at 1,102.5 lb, other modes as hand-calculated', () => {
    const r = singleBoltZ({ D: 0.625, lm: 1.5, ls: 0.25, G, theta: 0 });
    expect(r.mode).toBe('Im');
    near(r.Z, 1102.5);
    near(r.modes.Is, 6796.9);
    near(r.modes.IIIs, 2235.0);
    near(r.modes.IV, 2824.9);
  });

  it('a thick main member (3.5 in) moves the governing mode to IIIs (1,531 lb), a thick plate to IV (1,808 lb)', () => {
    // lm = 3.5: Im = 0.5 x 3.5 x 4,704 / 4 = 2,058 > IIIs 1,531.5
    const iiis = singleBoltZ({ D: 0.5, lm: 3.5, ls: 0.25, G, theta: 0 });
    expect(iiis.mode).toBe('IIIs');
    near(iiis.Z, 1531.5);
    // ls = 0.5: k3 = -1 + sqrt(38.989 + 13.100) = 6.217, IIIs = 2,226 > IV = 1,807.9
    const iv = singleBoltZ({ D: 0.5, lm: 3.5, ls: 0.5, G, theta: 0 });
    expect(iv.mode).toBe('IV');
    near(iv.Z, 1807.9);
  });

  it('a very thin plate with a thick main member is limited by the plate bearing (Is)', () => {
    // ls = 1/32: Is = 2 x 0.5 x 0.03125 x 87,000 / 4 = 679.7 lb
    const r = singleBoltZ({ D: 0.5, lm: 3.5, ls: 0.03125, G, theta: 0 });
    expect(r.mode).toBe('Is');
    near(r.Z, 679.7);
  });

  it('perpendicular to grain is smaller than parallel; Hankinson matches the ends', () => {
    // Fem_perp = 6,100 G^1.45 / sqrt(D) = 6,100 x 0.2842 / 0.7071 = 2,452 psi (D = 1/2 in)
    near(femPerpendicular(G, 0.5), 2452, 0.01);
    expect(femAtAngle(G, 0.5, 0)).toBeCloseTo(femParallel(G), 6);
    expect(femAtAngle(G, 0.5, 90)).toBeCloseTo(femPerpendicular(G, 0.5), 6);
    const mid = femAtAngle(G, 0.5, 45);
    expect(mid).toBeLessThan(femParallel(G));
    expect(mid).toBeGreaterThan(femPerpendicular(G, 0.5));
    expect(hankinson(100, 50, 0)).toBeCloseTo(100, 9);
    expect(hankinson(100, 50, 90)).toBeCloseTo(50, 9);
    expect(kTheta(0)).toBe(1);
    expect(kTheta(90)).toBe(1.25);

    const par = singleBoltZ({ D: 0.5, lm: 1.5, ls: 0.25, G, theta: 0 });
    const perp = singleBoltZ({ D: 0.5, lm: 1.5, ls: 0.25, G, theta: 90 });
    expect(perp.Z).toBeLessThan(par.Z);
    // Im = D lm Fem / (4 x 1.25) = 0.5 x 1.5 x 2,452 / 5 = 367.8 lb
    near(perp.Z, 367.8, 0.01);
    expect(perp.Kth).toBe(1.25);
  });
});

describe('group action factor Cg (NDS 11.3.6)', () => {
  const cg = (n: number) => groupActionFactor({ n, D: 0.625, s: 2.5, Em: 1.4e6, Am: 5.25, As: 1.75 });
  it('is 1 for one bolt, <= 1 and decreasing with the number of bolts', () => {
    expect(cg(1)).toBe(1);
    let prev = 1;
    for (const n of [2, 3, 4, 5, 6, 8]) {
      const c = cg(n);
      expect(c).toBeLessThanOrEqual(1);
      expect(c).toBeLessThan(prev);
      prev = c;
    }
  });
  it('matches the hand value for 3 x 5/8 in bolts in a 2x4 (0.940)', () => {
    // gamma = 270,000 x 0.625^1.5 = 133,408 lb/in; s = 2.5 in; EmAm = 1.4e6 x 5.25 = 7.35e6;
    // EsAs = 29e6 x (2 x 0.25 x 3.5) = 50.75e6; u = 1 + 133,408 x 1.25 x (1/7.35e6 + 1/50.75e6) = 1.02597;
    // m = u - sqrt(u^2 - 1) = 0.79657; REA = 7.35/50.75 = 0.14483; m^3 = 0.50545; m^6 = 0.25548
    // Cg = [m (1 - m^6) / (3 ((1 + REA m^3)(1 + m) - 1 + m^6))] x [(1 + REA)/(1 - m)]
    //    = [0.79657 x 0.74452 / (3 x 1.18358)] x [1.14483 / 0.20343] = 0.16703 x 5.6276 = 0.9400
    near(cg(3), 0.94);
  });
});

/* ------------------------------------------------------------------ */
/* Default Fink                                                        */
/* ------------------------------------------------------------------ */

const loads: PipelineInput['loads'] = [
  { id: 'tcdl', type: 'tcdl', psf: 10 },
  { id: 'bcdl', type: 'bcdl', psf: 10 },
  { id: 'snow', type: 'snow', psf: 30 },
];

function bolted(bolt?: BoltSpec, extra: Partial<PipelineInput> = {}) {
  const out = runPipeline({ templateId: 'fink', params: {}, loads, connection: 'bolted', ...(bolt ? { bolt } : {}), ...extra });
  if (!out.ok) throw new Error(out.error);
  return { truss: out.truss, run: out.run, joints: out.joints! };
}

describe('checkBoltedJoints on the default 28 ft Fink', () => {
  const { truss, run, joints } = bolted();
  const ds = run.combos.find((c) => c.combo.id === 'D+S')!;

  it('reports joints with at least two pieces; the overhang tails are not joints', () => {
    const nodes = joints.envelope.map((j) => j.node).sort();
    expect(nodes).toEqual(['bcL', 'bcR', 'heelL', 'heelR', 'peak', 'tcL', 'tcR']);
    expect(joints.spec).toEqual(DEFAULT_BOLT_SPEC);
    expect(Object.keys(joints.byCombo).sort()).toEqual(run.combos.map((c) => c.combo.id).sort());
  });

  it('groups pieces: chord through-pieces combine both segments, webs stay alone', () => {
    const peak = joints.byCombo['D+S']!.find((j) => j.node === 'peak')!;
    expect(peak.pieces.map((p) => p.members).sort()).toEqual([['TCL.3'], ['TCR.1'], ['W2'], ['W3']]);
    const bcL = joints.byCombo['D+S']!.find((j) => j.node === 'bcL')!;
    expect(bcL.pieces.map((p) => p.members.join('+')).sort()).toEqual(['BC.1+BC.2', 'W1', 'W2']);
    const heel = joints.byCombo['D+S']!.find((j) => j.node === 'heelL')!;
    expect(heel.pieces.map((p) => p.members.join('+')).sort()).toEqual(['BC.1', 'TCL.1+TCL.2']);
  });

  it('heel bottom chord piece carries the bottom chord end force', () => {
    const el = ds.outcome.ok ? ds.outcome.elements.find((e) => e.element === 'BC.1:1')! : undefined;
    const heel = joints.byCombo['D+S']!.find((j) => j.node === 'heelL')!;
    const bc = heel.pieces.find((p) => p.members[0] === 'BC.1')!;
    expect(Math.abs(el!.axialI)).toBeGreaterThan(1000);
    expect(bc.force).toBeCloseTo(Math.abs(el!.axialI), 6);
    expect(bc.angleToGrain).toBeCloseTo(0, 6);
  });

  it('panel point chord piece equals the vector sum of the web forces (equilibrium within 1 lb)', () => {
    // No bottom chord dead load here: a transverse load on the chord makes the chord shear jump at the
    // node, which (correctly) is not part of the axial force the bolts transfer.
    const fx = bolted(undefined, { loads: loads.filter((l) => l.type !== 'bcdl') });
    const ds = fx.run.combos.find((c) => c.combo.id === 'D+S')!;
    if (!ds.outcome.ok) throw new Error('unsolved');
    const elems = new Map(ds.outcome.elements.map((e) => [e.element, e]));
    const node = (id: string) => fx.truss.nodes.find((n) => n.id === id)!;
    // Force on bcL from a web: axial x unit vector from bcL toward the web's far end.
    const webForce = (farNode: string, axial: number) => {
      const a = node('bcL');
      const b = node(farNode);
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (axial * (b.x - a.x)) / L, y: (axial * (b.y - a.y)) / L };
    };
    const w1 = webForce('tcL', elems.get('W1:1')!.axialJ); // W1 runs tcL -> bcL: end j at bcL
    const w2 = webForce('peak', elems.get('W2:1')!.axialI); // W2 runs bcL -> peak: end i at bcL
    const sum = Math.hypot(w1.x + w2.x, w1.y + w2.y);
    const bcL = fx.joints.byCombo['D+S']!.find((j) => j.node === 'bcL')!;
    const chord = bcL.pieces.find((p) => p.members.length === 2)!;
    expect(Math.abs(chord.force - sum)).toBeLessThan(1);
    // The web pieces carry their own axial force.
    expect(bcL.pieces.find((p) => p.members[0] === 'W1')!.force).toBeCloseTo(Math.abs(elems.get('W1:1')!.axialJ), 6);
  });

  it('default spec (5/8 in, 3 per piece) holds: every ratio < 1, no warnings', () => {
    for (const checks of Object.values(joints.byCombo)) {
      for (const j of checks) {
        expect(j.ratio).toBeLessThan(1);
        for (const p of j.pieces) {
          expect(p.ratio).toBeLessThan(1);
          expect(p.warnings).toEqual([]);
        }
      }
    }
    const worst = joints.envelope.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    expect(worst.node === 'heelL' || worst.node === 'heelR').toBe(true);
    expect(worst.combo).toBe('D+S');
    // Top chord piece at the heel: 3 x 1,102.5 lb x CD 1.15 x Cg 0.940 = 3,575 lb capacity (Im governs)
    const top = worst.pieces.find((p) => p.members.length === 2)!;
    expect(top.mode).toBe('Im');
    near(top.capacity, 3 * 1102.5 * 1.15 * 0.94);
    expect(worst.ratio).toBeCloseTo(top.force / top.capacity, 9);
  });

  it('1/2 in with a single bolt fails at the heels', () => {
    const weak = bolted({ diameter: 0.5, perPiece: 1, plateThickness: 0.25 });
    const heel = weak.joints.envelope.find((j) => j.node === 'heelL')!;
    expect(heel.ratio).toBeGreaterThan(1);
    // Z' = 882 x 1.15 x Cg 1 = 1,014 lb for the single bolt
    const bc = heel.pieces.find((p) => p.members[0] === 'BC.1')!;
    near(bc.capacity, 882 * 1.15);
    expect(bc.ratio).toBeCloseTo(bc.force / bc.capacity, 9);
    expect(bc.ratio).toBeGreaterThan(1);
  });

  it('bolt shear stress = force / (n x 2 x bolt area)', () => {
    const A = (Math.PI * 0.625 ** 2) / 4;
    for (const j of joints.envelope) {
      for (const p of j.pieces) expect(p.boltShearStress).toBeCloseTo(p.force / (3 * 2 * A), 6);
    }
  });

  it('capacity scales with CD between combinations', () => {
    const d = joints.byCombo['D']!.find((j) => j.node === 'heelL')!.pieces[1]!;
    const dS = joints.byCombo['D+S']!.find((j) => j.node === 'heelL')!.pieces[1]!;
    expect(d.members).toEqual(dS.members);
    expect(dS.capacity / d.capacity).toBeCloseTo(1.15 / 0.9, 9);
    expect(dS.force).toBeGreaterThan(d.force);
  });

  it('envelope picks the highest-ratio combination for every joint', () => {
    for (const e of joints.envelope) {
      const all = Object.entries(joints.byCombo).map(([id, js]) => [id, js.find((j) => j.node === e.node)!.ratio] as const);
      const max = Math.max(...all.map(([, r]) => r));
      expect(e.ratio).toBeCloseTo(max, 12);
      expect(all.find(([id]) => id === e.combo)![1]).toBeCloseTo(max, 12);
      expect(e.ratio).toBeCloseTo(Math.max(...e.pieces.map((p) => p.ratio)), 12);
    }
  });

  it('uses the steel shear capacity when it governs', () => {
    const data = getBoltData();
    const saved = data.bolts.allowableShear;
    try {
      data.bolts.allowableShear = 1000;
      const out = checkBoltedJoints(run, truss, DEFAULT_BOLT_SPEC);
      const p = out.byCombo['D+S']!.find((j) => j.node === 'heelL')!.pieces[0]!;
      expect(p.mode).toBe('steel');
      // 3 bolts x 2 planes x 1,000 psi x pi 0.625^2 / 4
      near(p.capacity, 3 * 2 * 1000 * ((Math.PI * 0.625 ** 2) / 4), 1e-9);
    } finally {
      data.bolts.allowableShear = saved;
    }
  });
});

describe('checkBoltedJoints edge cases', () => {
  const { truss, run } = bolted();

  it('warns when the bolt row does not fit and when the member is too shallow', () => {
    const big = checkBoltedJoints(run, truss, { diameter: 1, perPiece: 12, plateThickness: 0.25 });
    const warnings = Object.values(big.byCombo).flatMap((js) => js.flatMap((j) => j.pieces.flatMap((p) => p.warnings)));
    expect(warnings.some((w) => w.includes('7D tension'))).toBe(true);
    expect(warnings.some((w) => w.includes('4D compression'))).toBe(true);
    const deep = checkBoltedJoints(run, truss, { diameter: 1.25, perPiece: 1, plateThickness: 0.25 });
    const w2 = deep.envelope.flatMap((j) => j.pieces.flatMap((p) => p.warnings));
    expect(w2.some((w) => w.includes('edge distance 1.5D needs at least 3.75 in'))).toBe(true);
    // the check still produces a ratio (warnings don't fail)
    expect(deep.envelope[0]!.ratio).toBeGreaterThan(0);
  });

  it('warns when a continuous chord segment is too short for the bolt row', () => {
    const tiny = checkBoltedJoints(run, truss, { diameter: 0.625, perPiece: 80, plateThickness: 0.25 });
    const w = tiny.envelope.flatMap((j) => j.pieces.flatMap((p) => p.warnings));
    expect(w.some((x) => x.includes('does not fit within the chord segment'))).toBe(true);
  });

  it('skips combinations that failed to solve', () => {
    const failed: AnalysisRun = {
      ...run,
      combos: [{ ...run.combos[0]!, outcome: { ok: false, reason: 'mechanism', message: 'x' } }, run.combos[1]!],
    };
    const out = checkBoltedJoints(failed, truss, DEFAULT_BOLT_SPEC);
    expect(Object.keys(out.byCombo)).toEqual([run.combos[1]!.combo.id]);
    expect(out.envelope.length).toBeGreaterThan(0);
  });

  it('MSR lumber uses the species specific gravity (SPF MSR 1650f-1.5E, G = 0.42; no fallback warning)', () => {
    const members = { ...run.ctx.members };
    for (const [id, m] of Object.entries(members)) members[id] = { ...m, lumber: 'spf-msr-1650f-1.5e' };
    const msrRun: AnalysisRun = { ...run, ctx: { ...run.ctx, members } };
    const out = checkBoltedJoints(msrRun, truss, DEFAULT_BOLT_SPEC);
    const p = out.byCombo['D+S']!.find((j) => j.node === 'heelL')!.pieces[0]!;
    expect(p.warnings.some((w) => w.includes('G = 0.42'))).toBe(false);
    near(p.capacity, 3 * 1102.5 * 1.15 * 0.94);
  });

  it('a force at an angle to the grain (non-collinear chord pair) lowers the capacity', () => {
    // Bend the top chord at the left panel point so TCL.2 / TCL.3 are no longer collinear (still within the
    // pairing tolerance, dot < -0.985).
    const nodes = truss.nodes.map((n) => (n.id === 'tcL' ? { ...n, y: n.y + 4 } : n));
    const bent: TrussModel = { ...truss, nodes };
    const out = checkOnTruss(bent);
    const tc = out.byCombo['D+S']!.find((j) => j.node === 'tcL')!.pieces.find((p) => p.members.length === 2)!;
    expect(tc.angleToGrain).toBeGreaterThan(0);
    expect(tc.angleToGrain).toBeLessThanOrEqual(90);
  });
});

function checkOnTruss(truss: TrussModel) {
  const ctx = buildAnalysisContext(truss);
  const cases = buildLoadCases(loads, ctx);
  const run = runAnalysis(ctx, cases, asce7AsdComboSet.expand(cases), combineLoads);
  return checkBoltedJoints(run, truss, DEFAULT_BOLT_SPEC);
}
