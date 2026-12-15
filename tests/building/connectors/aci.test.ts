import { describe, expect, it } from 'vitest';
import {
  ANCHOR_STEELS,
  basicBreakout,
  checkAnchorGroup,
  concreteBreakoutTension,
  heavyHexBearingArea,
  interactionRatio,
  minimumEdgeAndSpacing,
  phiFactors,
  pryoutStrength,
  pulloutStrength,
  shearBreakout,
  sideFaceBlowout,
  solveEmbedment,
  steelStrength,
  threadedArea,
} from '@/building/connectors/aci';

const F36 = ANCHOR_STEELS['f1554-36']!;

describe('ACI 318-19 Chapter 17 hand calculations', () => {
  it('Ncb of a single cast-in anchor, hef = 7 in, f\'c = 3000 psi, far from edges (17.6.2)', () => {
    // Nb = kc lambda sqrt(f'c) hef^1.5 = 24 x 1 x sqrt(3000) x 7^1.5 = 24 x 54.7723 x 18.5203 = 24,345 lb
    const Nb = basicBreakout(7, 3000);
    expect(Nb).toBeCloseTo(24 * Math.sqrt(3000) * 7 ** 1.5, 6);
    expect(Nb).toBeGreaterThan(24344);
    expect(Nb).toBeLessThan(24347);
    const cb = concreteBreakoutTension({ hef: 7, fc: 3000, anchors: [{ x: 0, y: 0 }] });
    // ANc = ANco = 9 hef^2 = 441 in^2, psi_ed = psi_cp = 1, psi_c = 1.0 (cracked)
    expect(cb.ANco).toBe(441);
    expect(cb.ANc).toBe(441);
    expect(cb.psiEd).toBe(1);
    expect(cb.Ncb).toBeCloseTo(Nb, 6);
    expect(cb.phi).toBe(0.7);
    expect(cb.equation).toContain('Nb = 24 sqrt');
  });

  it('uncracked concrete raises the breakout by 1.25 (17.6.2.5)', () => {
    const c = concreteBreakoutTension({ hef: 7, fc: 3000, anchors: [{ x: 0, y: 0 }], cracked: true });
    const u = concreteBreakoutTension({ hef: 7, fc: 3000, anchors: [{ x: 0, y: 0 }], cracked: false });
    expect(u.Ncb / c.Ncb).toBeCloseTo(1.25, 9);
  });

  it('an edge closer than 1.5 hef cuts ANc and applies psi_ed', () => {
    // anchor 4 in from one edge, hef 7: ANc = (4 + 10.5) x 21 = 304.5; psi_ed = 0.7 + 0.3 x 4 / 10.5
    const cb = concreteBreakoutTension({ hef: 7, fc: 3000, anchors: [{ x: 0, y: 0 }], edges: { left: 4, right: Infinity, bottom: Infinity, top: Infinity } });
    expect(cb.ANc).toBeCloseTo(14.5 * 21, 9);
    expect(cb.psiEd).toBeCloseTo(0.7 + (0.3 * 4) / 10.5, 9);
    expect(cb.Ncb).toBeCloseTo((14.5 * 21) / 441 * (0.7 + (0.3 * 4) / 10.5) * basicBreakout(7, 3000), 6);
  });

  it('a group of two anchors in tension: ANc from the overlapped squares', () => {
    const cb = concreteBreakoutTension({ hef: 7, fc: 3000, anchors: [{ x: -3, y: 0 }, { x: 3, y: 0 }] });
    expect(cb.ANc).toBeCloseTo((6 + 21) * 21, 9);
  });

  it('uses 16 hef^(5/3) for 11 <= hef <= 25 (17.6.2.2.3)', () => {
    expect(basicBreakout(12, 4000)).toBeCloseTo(16 * Math.sqrt(4000) * 12 ** (5 / 3), 6);
  });

  it('steel strength of a 5/8 in F1554 Gr 36 rod (17.6.1)', () => {
    // Ase = pi/4 (0.625 - 0.9743/11)^2 = 0.2260 in^2 (AISC Manual 0.226); Nsa = 0.2260 x 58,000 = 13,108 lb
    expect(threadedArea(0.625)).toBeCloseTo(0.226, 3);
    const s = steelStrength(0.625, F36);
    expect(s.Nsa).toBeCloseTo(0.226 * 58000, -2);
    expect(s.Nsa).toBeGreaterThan(13000);
    expect(s.Nsa).toBeLessThan(13200);
    expect(s.phiNsa).toBeCloseTo(0.75 * s.Nsa, 6);
    expect(s.Vsa).toBeCloseTo(0.6 * s.Nsa, 6);
    expect(s.phiVsa).toBeCloseTo(0.65 * 0.6 * s.Nsa, 6);
    expect(steelStrength(0.625, F36, true).Vsa).toBeCloseTo(0.8 * s.Vsa, 6);
  });

  it('futa is limited by 1.9 fya and 125 ksi: Gr 36 futa 58 ksi, Gr 105 futa 125 ksi', () => {
    expect(steelStrength(1, ANCHOR_STEELS['f1554-105']!).Nsa / threadedArea(1)).toBeCloseTo(125000, 6);
    expect(steelStrength(1, F36).Nsa / threadedArea(1)).toBeCloseTo(58000, 6);
  });

  it('pullout of a heavy hex nut (17.6.3)', () => {
    // 3/4 in heavy hex nut: 1-1/4 AF -> 0.866 x 1.25^2 = 1.353 in^2 less 0.442 = 0.911 in^2
    expect(heavyHexBearingArea(0.75)).toBeCloseTo(0.911, 2);
    const p = pulloutStrength(0.75, 3000);
    expect(p.Np).toBeCloseTo(8 * heavyHexBearingArea(0.75) * 3000, 6);
    expect(pulloutStrength(0.75, 3000, false).Npn).toBeCloseTo(1.4 * p.Np, 6);
  });

  it('side-face blowout only when hef > 2.5 ca1 (17.6.4)', () => {
    expect(sideFaceBlowout(0.75, 8, 3000, 3).applies).toBe(true);
    expect(sideFaceBlowout(0.75, 7, 3000, 3).applies).toBe(false);
    const sb = sideFaceBlowout(0.75, 8, 3000, 3);
    expect(sb.Nsb).toBeCloseTo(13 * 3 * Math.sqrt(heavyHexBearingArea(0.75)) * Math.sqrt(3000), 6);
  });

  it('shear breakout: Vb is the lesser of the two expressions and AVc/AVco applies (17.7.2)', () => {
    const r = shearBreakout({ ca1: 6, ha: 20, da: 0.75, hef: 8, fc: 3000 });
    const vb2 = 9 * Math.sqrt(3000) * 6 ** 1.5;
    const vb1 = 7 * (8 / 0.75) ** 0.2 * Math.sqrt(0.75) * Math.sqrt(3000) * 6 ** 1.5;
    expect(r.Vb).toBeCloseTo(Math.min(vb1, vb2), 6);
    // single anchor, no side edges, deep member: AVc = (3 x 6) x (1.5 x 6) = 162 = AVco = 4.5 x 6^2
    expect(r.AVc).toBeCloseTo(162, 9);
    expect(r.AVco).toBeCloseTo(162, 9);
  });

  it('pryout kcp = 1 for hef < 2.5 in else 2 (17.7.3)', () => {
    expect(pryoutStrength(10000, 2).kcp).toBe(1);
    expect(pryoutStrength(10000, 6).Vcp).toBe(20000);
  });

  it('tension-shear interaction (17.8)', () => {
    expect(interactionRatio(0.9, 1, 0.15, 1)).toBeCloseTo(0.9, 9); // V <= 0.2 phiVn
    expect(interactionRatio(0.15, 1, 0.9, 1)).toBeCloseTo(0.9, 9); // N <= 0.2 phiNn
    expect(interactionRatio(0.6, 1, 0.6, 1)).toBeCloseTo(1.0, 9); // (0.6 + 0.6) / 1.2
  });

  it('minimum edge distance and spacing of torqued cast-in anchors are 6 da (17.9)', () => {
    expect(minimumEdgeAndSpacing(0.75)).toMatchObject({ caMin: 4.5, spacing: 4.5 });
  });

  it('phi factors: ductile steel 0.75 / 0.65, concrete 0.70 (B) or 0.75 (A)', () => {
    expect(phiFactors('B', true)).toEqual({ steelTension: 0.75, steelShear: 0.65, concrete: 0.7 });
    expect(phiFactors('A', true).concrete).toBe(0.75);
  });
});

describe('f\'c changes the anchor capacity', () => {
  const base = { da: 0.75, steel: F36, hef: 9, ha: 14, rods: [{ x: 0, y: 0 }], edges: { left: 8, right: 8, bottom: 8, top: 8 }, Tu: 9000, Vu: 0 };
  const solveBase = { da: 0.75, steel: F36, rods: [{ x: 0, y: 0 }], edges: { left: 30, right: 30, bottom: 30, top: 30 }, Tu: 9000, Vu: 0 };
  it('breakout strength scales with sqrt(f\'c)', () => {
    const a = concreteBreakoutTension({ hef: 9, fc: 3000, anchors: [{ x: 0, y: 0 }], edges: base.edges });
    const b = concreteBreakoutTension({ hef: 9, fc: 5000, anchors: [{ x: 0, y: 0 }], edges: base.edges });
    expect(b.Ncb / a.Ncb).toBeCloseTo(Math.sqrt(5000 / 3000), 9);
  });
  it('the governing ratio of a group falls and the required embedment shrinks as f\'c rises', () => {
    const r3 = checkAnchorGroup({ ...base, fc: 3000 });
    const r5 = checkAnchorGroup({ ...base, fc: 5000 });
    expect(r5.ratio).toBeLessThan(r3.ratio);
    const e3 = solveEmbedment({ ...solveBase, fc: 3000, Tu: 14000 }, 36);
    const e4 = solveEmbedment({ ...solveBase, fc: 5000, Tu: 14000 }, 36);
    expect(e3).not.toBeNull();
    expect(e4).not.toBeNull();
    expect(e4!.hef).toBeLessThanOrEqual(e3!.hef);
  });
  it('SDC C-F applies 0.75 to the concrete strengths and raises the ratio', () => {
    const plain = checkAnchorGroup({ ...base, fc: 3000, Tu: 12000, hef: 7 });
    const seismic = checkAnchorGroup({ ...base, fc: 3000, Tu: 12000, hef: 7, sdcCtoF: true });
    expect(seismic.tensionRatio).toBeGreaterThan(plain.tensionRatio);
    expect(seismic.seismicFactor).toBe(0.75);
  });
  it('returns null when no embedment up to the maximum works', () => {
    expect(solveEmbedment({ ...solveBase, fc: 3000, Tu: 5e6 }, 20)).toBeNull();
  });
  it('reports every check of 17.6, 17.7 and 17.8', () => {
    const r = checkAnchorGroup({ ...base, fc: 3000, Tu: 4000, Vu: 2000 });
    const sections = r.checks.map((c) => c.section);
    for (const s of ['17.6.1', '17.6.2', '17.6.3', '17.7.1', '17.7.2', '17.7.3', '17.8']) expect(sections).toContain(s);
  });
});
