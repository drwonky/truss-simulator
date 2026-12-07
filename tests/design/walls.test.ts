import { describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { groupActionFactor, woodBoltZ, doubleShearZ, femAtAngle } from '@/design/bolted';
import {
  beamName,
  checkConnection,
  columnCapacity,
  defaultWallInput,
  designPostBeam,
  designStudWall,
  designWall,
  dimensionBeam,
  evaluateAssembly,
  glulamBeam,
  inchesText,
  lvlBeam,
  mostLoadedWall,
  postSections,
  sandwichSpacing,
  spanDeflection,
  ircNote,
  platePlacement,
  studSummary,
  spanEnvelope,
  supportLoad,
  wallLoads,
  type PostCombo,
  type WallLoad,
} from '@/design/walls';
import { getBoltData, getEngineeredProduct, getPostsFile } from '@/data';

function pipeline(template = 'fink') {
  const out = runPipeline({ templateId: template, params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  return out;
}

/** A synthetic wall: one combination, reaction R per truss at 24 in o.c. */
function wall(R: number, CD = 1, spacing = 24): WallLoad {
  const g = { combo: 'X', CD, reaction: R, plf: (R * 12) / spacing };
  return {
    node: 'n',
    point: 1,
    name: 'Wall',
    x: 0,
    spacing,
    bearingThickness: 1.5,
    combos: [{ id: 'X', label: 'X', CD, reaction: R }],
    dead: 0,
    snow: R,
    roofLive: 0,
    live: R,
    governing: g,
    max: g,
    deadPlf: 0,
    snowPlf: g.plf,
    thrust: 0,
    uplift: 0,
  };
}

describe('wall loads', () => {
  it('default Fink: line load = reaction / spacing, governing D + S', () => {
    const { run, truss } = pipeline();
    const w = wallLoads(run, truss);
    expect(w.map((x) => x.name)).toEqual(['Left wall', 'Right wall']);
    const L = w[0]!;
    expect(L.spacing).toBe(24);
    expect(L.dead).toBeCloseTo(637.8, 1);
    expect(L.snow).toBeCloseTo(960, 1);
    expect(L.max.reaction).toBeCloseTo(1597.8, 1);
    expect(L.max.plf).toBeCloseTo(798.9, 1); // 1597.8 lb / 2 ft
    expect(L.governing.combo).toBe('D + S');
    expect(L.governing.CD).toBe(1.15);
    expect(L.deadPlf + L.snowPlf).toBeCloseTo(L.max.plf, 6);
    expect(L.bearingThickness).toBe(1.5);
  });

  it('mono truss: the two walls carry different loads; the high wall is the default', () => {
    const { run, truss } = pipeline('mono');
    const w = wallLoads(run, truss);
    expect(w).toHaveLength(2);
    expect(w[0]!.max.reaction).toBeCloseTo(981, 0);
    expect(w[1]!.max.reaction).toBeCloseTo(799, 0);
    expect(mostLoadedWall(w)!.name).toBe('Left wall');
    const d = designWall(run, truss, { ...defaultWallInput(), wall: w[1]!.node });
    expect(d.selected!.name).toBe('Right wall');
    expect(designWall(run, truss, defaultWallInput()).selected!.name).toBe('Left wall');
  });
});

describe('NDS 12.3 bolts, wood to wood in double shear', () => {
  it('reproduces the Caltrans Falsework Manual example D-11 (3/4 in bolt, DF-L 2x8 sides, 12 in pole)', () => {
    // Main: equivalent square 10.63 in, load at 53.13 deg to the grain; sides 1.5 in, parallel; G = 0.50; Fyb = 45,000.
    const r = woodBoltZ({ D: 0.75, lm: 10.63, ls: 1.5, Gm: 0.5, Gs: 0.5, thetaM: 53.13, thetaS: 0 });
    expect(r.Fem).toBeCloseTo(3200, -1);
    expect(r.Fes).toBeCloseTo(5600, 0);
    expect(r.Kth).toBeCloseTo(1.15, 2);
    expect(r.modes.Im).toBeCloseTo(5558, -2); // 5,558 lb in the example
    expect(r.modes.Is).toBeCloseTo(2745, -1); // 2,745
    expect(r.modes.IIIs).toBeCloseTo(1826, -1); // 1,826
    expect(r.modes.IV).toBeCloseTo(2394, -1); // 2,394
    expect(r.mode).toBe('IIIs');
    expect(r.Z).toBeCloseTo(1826, -1);
  });

  it('hand calculation: 5/8 in bolt, 6x6 post (parallel), one 1-1/2 in SPF ply each side (perpendicular)', () => {
    const r = woodBoltZ({ D: 0.625, lm: 5.5, ls: 1.5, Gm: 0.5, Gs: 0.42, thetaM: 0, thetaS: 90 });
    expect(r.Fem).toBeCloseTo(5600, 0);
    expect(r.Fes).toBeCloseTo((6100 * 0.42 ** 1.45) / Math.sqrt(0.625), 0); // 2,193 psi
    expect(r.Kth).toBeCloseTo(1.25, 6); // 90 degrees
    expect(r.modes.Im).toBeCloseTo(3850, 0);
    expect(r.modes.Is).toBeCloseTo(822.4, 0);
    expect(r.modes.IIIs).toBeCloseTo(950.7, 0);
    expect(r.modes.IV).toBeCloseTo(1343, -1);
    expect(r.mode).toBe('Is'); // the ply bearing perpendicular to its grain (Fes 2,193 psi) governs
    expect(r.Z).toBeCloseTo(822.4, 0);
  });

  it('doubleShearZ with steel side members equals the existing steel plate value', () => {
    const { Fes } = getBoltData().sidePlates;
    const a = doubleShearZ({ D: 0.5, lm: 1.5, ls: 0.25, Fem: femAtAngle(0.42, 0.5, 0), Fes, Fyb: 45000, thetaMax: 0 });
    expect(a.Z).toBeGreaterThan(0);
    expect(a.Re).toBeCloseTo(femAtAngle(0.42, 0.5, 0) / Fes, 9);
  });

  it('group action with wood side members: Cg is 1 for one bolt, falls as bolts are added', () => {
    const base = { D: 0.625, s: 2.5, Em: 1.3e6, Am: 30.25, As: 27, Es: 1.4e6, gammaCoefficient: getBoltData().woodGroupAction.gammaCoefficient };
    expect(groupActionFactor({ ...base, n: 1 })).toBe(1);
    const c2 = groupActionFactor({ ...base, n: 2 });
    const c4 = groupActionFactor({ ...base, n: 4 });
    expect(c2).toBeLessThan(1);
    expect(c4).toBeLessThan(c2);
    expect(c4).toBeGreaterThan(0.5);
  });

  it('spacing, end and edge distances (Tables 12.5.1A-D)', () => {
    const s = sandwichSpacing(0.625, 5.5, 1.5);
    expect(s.row).toBeCloseTo(2.5, 9); // 4D
    expect(s.top).toBeCloseTo(2.5, 9); // 4D loaded edge / compression end
    expect(s.bottom).toBeCloseTo(0.9375, 9); // 1.5D unloaded edge
    // l/D = 1.5/0.625 = 2.4 between 2 and 6: (5 l + 10 D) / 8 = 1.7188 D... in diameters: (5 x 2.4 + 10) / 8 = 2.75 D
    expect(s.col).toBeCloseTo(2.75 * 0.625, 9);
  });
});

describe('column (NDS 3.7)', () => {
  it('2x4 SPF No. 2 stud, 92-5/8 in, CD 1.15: CP 0.355', () => {
    // Fc* = 1150 x 1.15 x 1.15 = 1520.9; FcE = 0.822 x 510000 / (92.625/3.5)^2 = 598.6; CP from c = 0.8.
    const c = columnCapacity({ Fc: 1150, Emin: 510000, CD: 1.15, CF: 1.15, le: 92.625, d: 3.5, A: 5.25 });
    expect(c.FcStar).toBeCloseTo(1520.9, 1);
    expect(c.FcE).toBeCloseTo(598.6, 0);
    expect(c.CP).toBeCloseTo(0.3547, 3);
    expect(c.Fcp).toBeCloseTo(539.4, 0);
    expect(c.capacity).toBeCloseTo(2831.4, 0);
  });
});

describe('simple span under a train of trusses', () => {
  it('uniform load only: wL^2/8, wL/2, 5wL^4/384EI', () => {
    const e = spanEnvelope({ L: 100, spacing: 24, P: 0, w: 2 });
    expect(e.M).toBeCloseTo(2500, 0);
    expect(e.R).toBeCloseTo(100, 6);
    expect(spanDeflection({ L: 100, spacing: 24, P: 0, w: 2 }, 1e9)).toBeCloseTo((5 * 2 * 100 ** 4) / (384 * 1e9), 8);
  });

  it('trusses at 24 in o.c. on a 96 in span, 1,000 lb each: worst placement has loads at 6, 30, 54, 78 in', () => {
    // Loads centered on the span (24, 48, 72) give M = 48,000; shifted by s/4 = 6 in they give
    // R = 2,250 and M(54) = 2,250 x 54 - 1,000 x (48 + 24) = 49,500 in-lb, the worst of all placements.
    const e = spanEnvelope({ L: 96, spacing: 24, P: 1000, w: 0 });
    expect(e.M).toBeCloseTo(49500, 0);
    // load just inside the support gives the largest end reaction (~ 4 x P x (1 - ...)): 2,492 lb
    const v = spanEnvelope({ L: 96, spacing: 24, P: 1000, w: 0 }, { d: 11.25, face: 0, reduceShear: false });
    expect(v.V).toBeGreaterThan(2480);
    expect(v.V).toBeLessThan(2500);
  });

  it('single load: midspan PL/4, shear at d from the face, deflection PL^3/48EI', () => {
    const p = { L: 14.5, spacing: 24, P: 1598, w: 0 };
    expect(spanEnvelope(p).M).toBeCloseTo((1598 * 14.5) / 4, 0); // 5,793 in-lb: truss at midspan between studs
    // worst shear: the load just beyond d = 3 in from the stud: V = P (L - d) / L
    const v = spanEnvelope(p, { d: 3, face: 0, reduceShear: true });
    expect(v.V).toBeCloseTo((1598 * (14.5 - 3)) / 14.5, -1);
    expect(spanDeflection({ L: 100, spacing: 1e6, P: 1000, w: 0 }, 1e9)).toBeCloseTo((1000 * 100 ** 3) / (48 * 1e9), 7);
  });

  it('a post carries about one beam span of the line load', () => {
    expect(supportLoad(96, 24, 1000, 0)).toBeCloseTo(4000, 0); // 96/24 trusses x 1,000 lb
    expect(supportLoad(96, 24, 1000, 1)).toBeCloseTo(4096, 0);
  });
});

describe('beam sections and factors', () => {
  it('dimension lumber: 3-ply 2x12 SPF', () => {
    const b = dimensionBeam('spf-no2', '2x12', 3);
    expect(b.b).toBe(4.5);
    expect(b.d).toBe(11.25);
    expect(b.S).toBeCloseTo((4.5 * 11.25 ** 2) / 6, 6);
    expect(b.sizeFactor(8)).toBe(1);
    expect(dimensionBeam('spf-no2', '2x10', 2).sizeFactor(8)).toBe(1.1);
    expect(b.weight * 12).toBeCloseTo((35 * 4.5 * 11.25) / 144, 6);
  });

  it('LVL: depth adjustment (12/d)^0.136 and no Cb', () => {
    const lvl = getEngineeredProduct('lvl-2.0e');
    const b = lvlBeam(lvl, 3, 11.875);
    expect(b.b).toBeCloseTo(5.25, 6);
    expect(b.sizeFactor(8)).toBeCloseTo((12 / 11.875) ** 0.136, 9);
    expect(lvlBeam(lvl, 3, 18).sizeFactor(8)).toBeCloseTo(0.9465, 3);
    expect(b.Cb).toBe(false);
    expect(b.Fb).toBe(2600);
    expect(b.Fv).toBe(285);
    expect(b.FcPerp).toBe(750);
    expect(b.E).toBe(2e6);
  });

  it('glulam: volume factor CV = (5.125/b)^0.1 (12/d)^0.1 (21/L)^0.1, at most 1', () => {
    const g = getEngineeredProduct('glulam-24f-v4');
    expect(glulamBeam(g, 5.125, 12).sizeFactor(21)).toBeCloseTo(1, 9);
    expect(glulamBeam(g, 5.125, 12).sizeFactor(8)).toBe(1); // capped
    expect(glulamBeam(g, 5.125, 18).sizeFactor(30)).toBeCloseTo(((12 / 18) * (21 / 30)) ** 0.1, 9); // 0.9266
    expect(glulamBeam(g, 5.125, 18).sizeFactor(30)).toBeCloseTo(0.9266, 4);
    expect(glulamBeam(g, 3.125, 12).Fb).toBe(2400);
  });

  it('inch text', () => {
    expect(inchesText(11.875)).toBe('11-7/8');
    expect(inchesText(1.75)).toBe('1-3/4');
    expect(inchesText(97.125)).toBe('97-1/8');
    expect(inchesText(8)).toBe('8');
    expect(inchesText(0.5)).toBe('1/2');
  });
});

describe('beam checks against hand calculations', () => {
  const input = { ...defaultWallInput().postBeam, postSpacing: 96, connection: 'top' as const };
  const post = postSections('dfl-no2').find((p) => p.id === '6x6')!;
  // one combination, 1,000 lb per truss, CD 1, trusses at 24 in o.c. (worst placement: M = 49,500 in-lb from the trusses)
  const load = wall(1000);

  /** The beam's weight adds between w x 54 x 42 / 2 (at the worst truss position) and w L^2 / 8 to the 49,500 in-lb of the trusses. */
  const bounds = (w: number, S: number, Fb: number): [number, number] => [(49500 + (w * 54 * 42) / 2) / S / Fb, (49500 + (w * 96 * 96) / 8) / S / Fb];

  it('3-ply 2x12 SPF: bending about 50,000 in-lb / S 94.92 against Fb 875 psi (CF 1.0, CD 1)', () => {
    const b = dimensionBeam('spf-no2', '2x12', 3);
    const a = evaluateAssembly(b, post, load, input);
    const w = (35 * 4.5 * 11.25) / 144 / 12; // lb/in
    const bending = a.items.find((i) => i.id === 'bending')!;
    const [lo, hi] = bounds(w, b.S, 875);
    expect(bending.ratio).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(bending.ratio).toBeLessThanOrEqual(hi + 1e-9);
    expect(bending.ratio).toBeCloseTo(0.61, 2);
  });

  it('3-ply 1-3/4 x 11-7/8 LVL: bending with the depth factor', () => {
    const b = lvlBeam(getEngineeredProduct('lvl-2.0e'), 3, 11.875);
    const a = evaluateAssembly(b, post, load, input);
    const w = (42 * 5.25 * 11.875) / 144 / 12;
    const Fb = 2600 * (12 / 11.875) ** 0.136;
    const [lo, hi] = bounds(w, b.S, Fb);
    const r = a.items.find((i) => i.id === 'bending')!.ratio;
    expect(r).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(r).toBeLessThanOrEqual(hi + 1e-9);
  });

  it('glulam 5-1/8 x 12 at 8 ft: Fb 2,400 psi (CV capped at 1)', () => {
    const b = glulamBeam(getEngineeredProduct('glulam-24f-v4'), 5.125, 12);
    const a = evaluateAssembly(b, post, load, input);
    const w = (36 * 5.125 * 12) / 144 / 12;
    const [lo, hi] = bounds(w, b.S, 2400);
    const r = a.items.find((i) => i.id === 'bending')!.ratio;
    expect(r).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(r).toBeLessThanOrEqual(hi + 1e-9);
  });

  it('shear at d from the post face for a beam on top; full end reaction for the sandwich', () => {
    const b = dimensionBeam('spf-no2', '2x12', 3);
    const top = evaluateAssembly(b, post, load, input).items.find((i) => i.id === 'shear')!;
    const sand = evaluateAssembly(dimensionBeam('spf-no2', '2x12', 4), post, load, { ...input, connection: 'sandwich' }).items.find((i) => i.id === 'shear')!;
    expect(top.ratio).toBeGreaterThan(0);
    // sandwich: V ~ 2,540 lb over A = 4 x 1.5 x 11.25 = 67.5 in2: fv = 1.5 x 2540 / 67.5 = 56 psi against Fv 135
    expect(sand.ratio).toBeCloseTo((1.5 * 2541) / 67.5 / 135, 1);
    // for the 3-ply beam on top V at (post half-width 2.75 + d 11.25) = 14 in from the post center is lower than the end reaction
    const full = (1.5 * 2541) / b.A / 135;
    expect(top.ratio).toBeLessThan(full);
  });

  it('deflection: live and total against L/240 and L/180', () => {
    const b = dimensionBeam('spf-no2', '2x12', 3);
    const a = evaluateAssembly(b, post, load, input);
    const live = a.items.find((i) => i.id === 'deflection-live')!;
    const dl = spanDeflection({ L: 96, spacing: 24, P: 1000, w: 0 }, 1.4e6 * b.I);
    expect(live.ratio).toBeCloseTo(dl / (96 / 240), 6);
    expect(a.items.find((i) => i.id === 'deflection-total')!.ratio).toBeGreaterThan(live.ratio * 0.75);
  });
});

describe('connections', () => {
  const post66 = postSections('dfl-no2').find((p) => p.id === '6x6')!;
  const combos: PostCombo[] = [{ id: 'X', label: 'X', CD: 1, load: 6000 }];

  it('saddle: bearing on the shoulders, end grain, and the net section of the post', () => {
    const beam = dimensionBeam('spf-no2', '2x10', 2); // one ply each side
    const c = checkConnection('saddle', 0.625, post66, beam, combos, { notchDepth: 1.5, lateralPercent: 5 });
    const area = 2 * 1.5 * 5.5; // 16.5 in2
    const ply = c.items.find((i) => i.id === 'ply-bearing')!;
    expect(ply.ratio).toBeCloseTo(6000 / area / (425 * (5.5 + 0.375) / 5.5), 3); // 0.80
    const end = c.items.find((i) => i.id === 'shoulder-bearing')!;
    expect(end.ratio).toBeCloseTo(6000 / area / 700, 3); // 0.52
    const net = c.items.find((i) => i.id === 'post-notch')!;
    // 2.5 x 5.5 in net, le = 9.25 in (the notch height): le/d = 3.7, CP ~ 0.99
    expect(net.ratio).toBeGreaterThan(0.6);
    expect(net.ratio).toBeLessThan(0.66);
    expect(c.detail.kind === 'saddle' && c.detail.netThickness).toBeCloseTo(2.5, 9);
  });

  it('saddle: notches that leave nothing fail', () => {
    const beam = dimensionBeam('spf-no2', '2x10', 2);
    const c = checkConnection('saddle', 0.625, postSections('dfl-no2')[0]!, beam, combos, { notchDepth: 1.75, lateralPercent: 5 });
    expect(c.items.find((i) => i.id === 'post-notch')!.ratio).toBe(Infinity);
  });

  it('top: beam bearing on the post end grain', () => {
    const beam = dimensionBeam('spf-no2', '2x10', 3); // 4.5 in wide
    const c = checkConnection('top', 0.625, post66, beam, combos, { notchDepth: 1.5, lateralPercent: 5 });
    const area = 4.5 * 5.5;
    expect(c.items.find((i) => i.id === 'beam-bearing')!.ratio).toBeCloseTo(6000 / area / (425 * (5.5 + 0.375) / 5.5), 3);
    expect(c.items.find((i) => i.id === 'post-end-bearing')!.ratio).toBeCloseTo(6000 / area / 700, 3);
    const d = c.detail;
    expect(d.kind).toBe('top');
    if (d.kind === 'top') expect(d.beamBolts.n).toBeGreaterThanOrEqual(2);
  });

  it('sandwich: bolt count follows the load, and more bolts are needed for a bigger load', () => {
    const beam = dimensionBeam('spf-no2', '2x12', 2);
    const small = checkConnection('sandwich', 0.625, post66, beam, [{ id: 'X', label: 'X', CD: 1, load: 1500 }], { notchDepth: 1.5, lateralPercent: 5 });
    const big = checkConnection('sandwich', 0.625, post66, beam, [{ id: 'X', label: 'X', CD: 1, load: 3000 }], { notchDepth: 1.5, lateralPercent: 5 });
    const n = (c: typeof small): number => (c.detail.kind === 'sandwich' ? c.detail.bolts.n : 0);
    expect(n(small)).toBeGreaterThanOrEqual(2);
    expect(n(big)).toBeGreaterThan(n(small));
    expect(small.items[0]!.ratio).toBeLessThanOrEqual(1);
  });

  it('sandwich: 1 in bolts do not fit a 4x4 post', () => {
    const beam = dimensionBeam('spf-no2', '2x12', 2);
    const p44 = postSections('dfl-no2')[0]!;
    const c = checkConnection('sandwich', 1, p44, beam, combos, { notchDepth: 1.5, lateralPercent: 5 });
    expect(c.items[0]!.ratio).toBeGreaterThan(1);
  });
});

describe('stud wall, default truss', () => {
  const { run, truss } = pipeline();
  const base = defaultWallInput();

  it('2x6 at 16 in o.c. passes; the top plate shear governs', () => {
    const d = designWall(run, truss, base);
    expect(d.ok).toBe(true);
    const c = d.stud!.chosen;
    expect(c.ok).toBe(true);
    expect(c.ratio).toBeCloseTo(0.69, 2);
    expect(c.governing.id).toBe('plate-shear');
    expect(d.summary).toContain('2x6 studs at 16 in o.c. are fine');
    expect(d.stud!.maxSpacing).toBe(24);
  });

  /** Hand calculation of the default 2x4 plate: P = 1,597.8 lb (D + S, CD 1.15), 1-1/2 in truss bearing, two plates 3 in deep x 3-1/2 in wide. */
  const P = 1597.8;
  const S = (3.5 * 3 ** 2) / 6; // 5.25 in3
  const A = 3.5 * 3; // 10.5 in2
  const FbAdj = 875 * 1.15 * 1.5 * 1.1; // Fb x CD x CF x Cfu = 1,660.3 psi (no Cr)
  const FvAdj = 135 * 1.15; // Fv x CD = 155.25 psi (no Cfu)
  /** Largest moment of a uniform pressure patch b wide, centered c from the left support of a span L (resultant P). */
  const patchMoment = (L: number, c: number, b: number): number => {
    const RA = (P * (L - c)) / L;
    const x0 = c - b / 2;
    const xs = x0 + (RA * b) / P; // zero shear
    return RA * xs - (P * (xs - x0) ** 2) / (2 * b);
  };

  it('2x4 at 16 in o.c. (trusses anywhere): bending 63%, shear 109%, so the plate fails in shear', () => {
    const w = wallLoads(run, truss)[0]!;
    const d = designStudWall(w, { ...base.stud, size: '2x4', spacing: 16 });
    const c = d.chosen;
    expect(c.placement.kind).toBe('anywhere');
    const L = 14.5;
    // mid-bay patch: M = P L/4 - P b/8 = 5,492 in-lb
    const M = patchMoment(L, L / 2, 1.5);
    expect(M).toBeCloseTo((P * L) / 4 - (P * 1.5) / 8, 0);
    expect(c.items.find((i) => i.id === 'plate-bending')!.ratio).toBeCloseTo(M / S / FbAdj, 2); // 0.630
    // worst shear: the patch starts at d = 3 in (its center 3.75 in out): V = P (L - 3.75) / L = 1,185 lb, fv = 1.5 V / A = 169 psi
    const V = (P * (L - 3.75)) / L;
    const shear = c.items.find((i) => i.id === 'plate-shear')!;
    expect(shear.ratio).toBeCloseTo((1.5 * V) / A / FvAdj, 2); // 1.09
    expect(shear.ratio).toBeGreaterThan(1);
    expect(c.items.find((i) => i.id === 'stud-column')!.ratio).toBeCloseTo(0.59, 1);
    expect(c.ok).toBe(false);
  });

  it('2x4 at 24 in o.c.: IRC R602.3.3 puts each truss within 5 in of a stud; shear still fails (123%), bending is 69%', () => {
    const w = wallLoads(run, truss)[0]!;
    const d = designStudWall(w, { ...base.stud, size: '2x4', spacing: 24 });
    const c = d.chosen;
    expect(c.placement.kind).toBe('irc');
    const L = 22.5;
    // within 5 in of the face the worst shear is the patch just beyond d (center 3.75 in), the worst moment the center at 5 in
    const V = (P * (L - 3.75)) / L; // 1,331 lb
    expect(c.items.find((i) => i.id === 'plate-shear')!.ratio).toBeCloseTo((1.5 * V) / A / FvAdj, 2); // 1.225
    expect(c.items.find((i) => i.id === 'plate-bending')!.ratio).toBeCloseTo(patchMoment(L, 5, 1.5) / S / FbAdj, 2); // 0.69
    // the same plate with the trusses anywhere (no IRC window) would be loaded no worse in shear: the window only limits the moment
    expect(c.ok).toBe(false);
  });

  it('2x4 plates pass at 12 in o.c. (95%) and fail at 16, 19.2 and 24: largest passing spacing 12', () => {
    const w = wallLoads(run, truss)[0]!;
    const d = designStudWall(w, { ...base.stud, size: '2x4', spacing: 16 });
    expect(d.options.filter((o) => o.size === '2x4').map((o) => o.ok)).toEqual([true, false, false, false]);
    expect(d.options.find((o) => o.size === '2x4' && o.spacing === 12)!.ratio).toBeCloseTo(0.95, 2);
    expect(d.maxSpacing).toBe(12);
    expect(studSummary(d)).toContain('2x4 studs at 16 in o.c. are overstressed');
    expect(studSummary(d)).toContain('2x4 studs work at 12 in o.c. or closer');
  });

  it('2x6 at 24 in o.c.: two 2x6 plates are exempt from the within-5-in rule (R602.3.3 exception 1), 78%', () => {
    const w = wallLoads(run, truss)[0]!;
    const d = designStudWall(w, { ...base.stud, size: '2x6', spacing: 24 });
    expect(d.chosen.placement.kind).toBe('exempt');
    expect(d.chosen.ok).toBe(true);
    expect(d.chosen.items.find((i) => i.id === 'plate-shear')!.ratio).toBeCloseTo(0.78, 2);
  });

  it('the IRC rule needs trusses more than 16 in o.c. over studs at 24 in o.c.', () => {
    expect(platePlacement(wall(1000, 1, 24), '2x4', 24).kind).toBe('irc');
    expect(platePlacement(wall(1000, 1, 16), '2x4', 24).kind).toBe('anywhere'); // trusses at 16 or closer
    expect(platePlacement(wall(1000, 1, 24), '2x4', 16).kind).toBe('anywhere'); // studs not at 24
    expect(platePlacement(wall(1000, 1, 19.2), '2x4', 24).kind).toBe('anywhere'); // cannot all be within 5 in of a stud: 19.2 < clear 22.5
    expect(platePlacement(wall(1000, 1, 48), '2x4', 24).kind).toBe('irc');
  });

  it('IRC Table R602.3(5) note: 2x4 and 2x6 at 16 and 24 in under a roof only; 2x4 at 24 under a floor is outside', () => {
    expect(ircNote('2x4', 16, 97.125).permitted).toBe(true);
    expect(ircNote('2x4', 24, 97.125).permitted).toBe(true);
    expect(ircNote('2x4', 24, 97.125).text).toContain('IRC Table R602.3(5) permits 2x4');
    expect(ircNote('2x6', 24, 97.125).permitted).toBe(true);
    expect(ircNote('2x4', 24, 130).permitted).toBe(false); // taller than 10 ft
    expect(ircNote('2x4', 24, 97.125).rule).toContain('within 5 inches');
    const { run: r, truss: t } = pipeline();
    expect(designWall(r, t, defaultWallInput()).stud!.irc.permitted).toBe(true);
  });

  it('stud load: wall weight and the larger of line load x spacing and one truss reaction', () => {
    const w = wall(1000, 1, 24);
    const d = designStudWall(w, { ...base.stud, size: '2x6', spacing: 16, wallWeightPsf: 0 });
    // line load x 16 in = 667 lb < one truss 1,000 lb
    expect(d.chosen.studLoad).toBeCloseTo(1000, 6);
    const d12 = designStudWall(wall(1000, 1, 12), { ...base.stud, size: '2x6', spacing: 24, wallWeightPsf: 0 });
    expect(d12.chosen.studLoad).toBeCloseTo(2000, 6); // trusses at 12 in on studs at 24 in
  });

  it('stud bearing and truss bearing use Fc,perp x Cb with Cb = 1.25 for a 1-1/2 in length', () => {
    const w = wall(1000, 1, 24);
    const d = designStudWall(w, { ...base.stud, size: '2x4', spacing: 24, wallWeightPsf: 0 });
    const tb = d.chosen.items.find((i) => i.id === 'truss-bearing')!;
    expect(tb.ratio).toBeCloseTo(1000 / (1.5 * 3.5) / (425 * 1.25), 3);
    const sb = d.chosen.items.find((i) => i.id === 'stud-bearing')!;
    expect(sb.ratio).toBeCloseTo(1000 / 5.25 / (425 * 1.25), 3);
  });

  it('top plate bending: two 2x4 plates laid flat, truss at midspan between studs', () => {
    const w = wall(1000, 1, 48); // one truss per bay
    const d = designStudWall(w, { ...base.stud, size: '2x4', spacing: 16, wallWeightPsf: 0 });
    // L = 16 - 1.5 = 14.5 in; the 1-1/2 in bearing patch lowers the moment: M = P (L/4 - b/8) = 1000 (3.625 - 0.1875) = 3,437.5 in-lb;
    // S = 3.5 x 3^2 / 6 = 5.25; Fb' = 875 x 1.5 x 1.1 = 1,443.75 (CD 1, no Cr)
    expect(d.chosen.items.find((i) => i.id === 'plate-bending')!.ratio).toBeCloseTo(3437.5 / 5.25 / 1443.75, 3);
  });
});

describe('post and beam sizing, default truss', () => {
  const { run, truss } = pipeline();
  const base = defaultWallInput();
  const wl = wallLoads(run, truss)[0]!;
  const input = (connection: 'sandwich' | 'saddle' | 'top', postSpacing: number, material: 'any' | 'dimension' | 'lvl' | 'glulam' = 'any') => ({
    ...base.postBeam,
    connection,
    postSpacing,
    material,
  });

  it('picks the smallest passing beam: every smaller candidate fails', () => {
    for (const c of ['sandwich', 'saddle', 'top'] as const) {
      const d = designPostBeam(wl, input(c, 96));
      expect(d.recommended, c).not.toBeNull();
      const rec = d.recommended!;
      expect(rec.ok).toBe(true);
      for (const r of d.rows) if (r.beam.A < rec.beam.A) expect(r.ok, `${c}: ${beamName(r.beam, c === 'top' ? 'top' : 'sandwich')}`).toBe(false);
      // and the post is the smallest that passes with that beam
      const smaller = d.posts.filter((p) => p.post.A < rec.assembly.post.A);
      for (const p of smaller) expect(p.ok).toBe(false);
    }
  });

  it('the beam on top at 8 ft: dimension lumber 3-ply 2x12 on 4x6 posts (84%)', () => {
    const d = designPostBeam(wl, input('top', 96, 'dimension'));
    const r = d.recommended!;
    expect(r.beam.nominal).toBe('2x12');
    expect(r.beam.plies).toBe(3);
    expect(r.assembly.post.nominal).toBe('4x6');
    expect(r.assembly.ratio).toBeCloseTo(0.84, 1);
  });

  it('larger spans need larger or equal beams', () => {
    for (const c of ['sandwich', 'saddle', 'top'] as const) {
      let prev = 0;
      for (const sp of [72, 96, 120, 144]) {
        const d = designPostBeam(wl, input(c, sp));
        const a = d.recommended?.beam.A ?? Infinity;
        expect(a, `${c} ${sp}`).toBeGreaterThanOrEqual(prev);
        prev = a;
      }
    }
  });

  it('dimension lumber cannot span 12 ft with these loads; LVL can', () => {
    expect(designPostBeam(wl, input('top', 144, 'dimension')).recommended).toBeNull();
    expect(designPostBeam(wl, input('top', 144, 'lvl')).recommended).not.toBeNull();
  });

  it('glulam is offered only on top of the post', () => {
    expect(designPostBeam(wl, input('sandwich', 96, 'glulam')).rows).toHaveLength(0);
    expect(designPostBeam(wl, input('top', 96, 'glulam')).rows.length).toBeGreaterThan(0);
  });

  it('summary is plain language', () => {
    const d = designWall(run, truss, { ...base, option: 'postBeam', postBeam: input('top', 96) });
    expect(d.ok).toBe(true);
    expect(d.summary).toMatch(/^Use .* on [0-9]x[0-9] posts at 8 ft/);
    expect(d.postCount).toBe(6);
  });

  it('every post size, material and connection yields numbers (no NaN)', () => {
    for (const c of ['sandwich', 'saddle', 'top'] as const) {
      const d = designPostBeam(wl, input(c, 120));
      for (const r of d.rows) for (const i of r.assembly.items) expect(Number.isNaN(i.ratio), `${c} ${r.beam.label} ${i.id}`).toBe(false);
    }
  });
});

describe('post data', () => {
  it('sizes: dimension 4x4 and 4x6 from Table 4A, timbers from Table 4D', () => {
    const posts = postSections('dfl-no2');
    expect(posts.map((p) => p.nominal)).toEqual(['4x4', '4x6', '6x6', '6x8', '8x8']);
    expect(posts[0]!.table).toBe('Table 4A');
    expect(posts[0]!.Fc).toBe(1350);
    expect(posts[0]!.CFc).toBe(1.15);
    expect(posts[2]!.table).toBe('Table 4D');
    expect(posts[2]!.Fc).toBe(700);
    expect(getPostsFile().sizes.every((s) => s.thicknessIn <= s.widthIn)).toBe(true);
  });
});
