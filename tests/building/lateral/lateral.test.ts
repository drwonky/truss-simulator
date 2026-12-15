import { describe, expect, it } from 'vitest';
import {
  analyzeFrame,
  aspectFactor,
  ASD_SEISMIC,
  ASD_WIND,
  designGusset,
  designShearWallLine,
  getSheathing,
  GUSSET_THICKNESSES,
  nominalShear,
  portalBraceForce,
  redundancy,
  selectSeismicSystem,
  shearWallDeflection,
  studSegments,
  sumReactions,
  whitmoreWidth,
  type LineDemand,
  type WallLineGeometry,
} from '@/building/lateral';
import { defaultWallInput, designWall } from '@/design/walls';
import { building, lateral, seismicDemand, wallsOf, windDemand } from './fixtures';

describe('SDPWS shear walls', () => {
  it('7/16 in OSB, 8d at 6 in: nominal 670 plf, times 1 - (0.5 - G) for SPF, ASD v / 2.8 seismic and v / 2.0 wind', () => {
    const sh = getSheathing('osb-7/16');
    expect(sh.v[6]).toBe(670);
    expect(nominalShear(sh, 6, 0.5)).toBe(670);
    const v = nominalShear(sh, 6, 0.42);
    expect(v).toBeCloseTo(670 * 0.92, 6);
    expect(v / ASD_SEISMIC).toBeCloseTo(220.1, 1);
    expect(v / ASD_WIND).toBeCloseTo(308.2, 1);
  });

  it('aspect ratio factor 2 bs / h above 2:1, none beyond 3.5:1', () => {
    expect(aspectFactor(96, 48)).toBe(1);
    expect(aspectFactor(96, 36)).toBeCloseTo(0.75, 9);
    expect(aspectFactor(96, 24)).toBe(0);
  });

  it('deflection, SDPWS Eq. 4.3-1: 8 v h^3 / (E A b) + v h / (1000 Ga) + h da / b', () => {
    const d = shearWallDeflection(300, 8, 10, 1.4e6, 19.25, 15, 0.125);
    expect(d.bending).toBeCloseTo((8 * 300 * 512) / (1.4e6 * 19.25 * 10), 9);
    expect(d.shear).toBeCloseTo(0.16, 9);
    expect(d.anchorage).toBeCloseTo(0.1, 9);
    expect(d.total).toBeCloseTo(d.bending + 0.26, 9);
  });

  it('hold-down T = v h - (0.6 - 0.14 SDS) D b / 2 for one 10 ft segment', () => {
    const line: WallLineGeometry = { id: 'left', name: 'Left', direction: 'longitudinal', x0: 0, y0: 0, x1: 0, y1: 120, length: 120 };
    const demand: LineDemand = { line: 'left', direction: 'longitudinal', E: 1000 / 0.7, seismicAsd: 1000, W: 0, windAsd: 0, governs: 'seismic' };
    const r = designShearWallLine({
      line,
      demand,
      segments: studSegments(120, 0, 96),
      height: 96,
      sheathing: getSheathing('osb-7/16'),
      nailSpacing: 'auto',
      framingG: 0.5,
      chordE: 1.4e6,
      chordA: 10.5,
      deadPlf: 100,
      upliftPlf: 0,
      seismic: seismicDemand({ SDS: 1 }),
      Cd: 4,
      rho: 1,
      holddownSlip: 0.125,
    });
    // v = 1000 / 10 = 100 plf, overturning v h = 800 lb; dead credit 0.46 x 100 plf x 10 ft / 2 = 230 lb.
    expect(r.holdDowns).toHaveLength(2);
    expect(r.holdDowns[0]!.overturning).toBeCloseTo(800, 6);
    expect(r.holdDowns[0]!.deadCredit).toBeCloseTo(230, 6);
    expect(r.holdDowns[0]!.T).toBeCloseTo(570, 6);
    expect(r.vSeismic).toBeCloseTo(100, 6);
    expect(r.nailSpacing).toBe(6);
    expect(r.ok).toBe(true);
  });
});

describe('ASCE 7-22 seismic', () => {
  it('base shear Cs W with R = 6.5 for light-frame wood shear walls (A.15)', () => {
    const { design } = lateral({ seismic: seismicDemand({ SDS: 1, SD1: 0.6, weight: 20000 }), wind: null }, wallsOf('stud'));
    expect(design.system?.row).toBe('A.15');
    expect(design.system?.R).toBe(6.5);
    expect(design.system?.Cd).toBe(4);
    // Ta = 0.02 x 12^0.75 = 0.129 s; Cs = SDS / R = 0.1538 (the SD1 / (T R) bound is larger).
    expect(design.forces.transverse.Cs).toBeCloseTo(1 / 6.5, 9);
    expect(design.forces.transverse.V).toBeCloseTo(20000 / 6.5, 6);
  });

  it('redundancy rho: 1.0 in SDC A to C; in D to F 1.0 with two bays per side, else 1.3', () => {
    expect(redundancy('C', [0.5], 'shear walls').rho).toBe(1);
    expect(redundancy('D', [2, 3], 'shear walls').rho).toBe(1);
    expect(redundancy('D', [1.5, 3], 'shear walls').rho).toBe(1.3);
    expect(redundancy('E', [1], 'frames').rho).toBe(1.3);
  });

  it('system rows: open wood timber frame (not listed), steel H in SDC C and C.4 in D', () => {
    const wood = selectSeismicSystem({ wallSystem: 'post-beam-open', material: 'wood', sdc: 'D', heightFt: 10, roofDeadPsf: 15 });
    expect(wood.notListed).toBe(true);
    expect(wood.R).toBe(1.5);
    expect(selectSeismicSystem({ wallSystem: 'post-beam-open', material: 'steel', sdc: 'C', heightFt: 10, roofDeadPsf: 15 }).R).toBe(3);
    const omf = selectSeismicSystem({ wallSystem: 'post-beam-open', material: 'steel', sdc: 'D', heightFt: 10, roofDeadPsf: 15 });
    expect(omf.row).toBe('C.4');
    expect(omf.permitted).toBe(true);
    expect(selectSeismicSystem({ wallSystem: 'post-beam-open', material: 'steel', sdc: 'D', heightFt: 10, roofDeadPsf: 25 }).permitted).toBe(false);
  });
});

describe('knee-braced frames', () => {
  const post = { E: 1.6e6, A: 30.25, I: 76.26 };
  it('single bay: the frame solver brace force equals the portal value sqrt(2) h / (2 n a)', () => {
    const a = analyzeFrame({ bays: 1, bayWidth: 96, height: 120, leg: 30, post, beam: post, brace: { E: 1.6e6, A: 12.25 } });
    expect(portalBraceForce(120, 30, 1)).toBeCloseTo(2.8284, 4);
    expect(Math.abs(a.braceForce)).toBeCloseTo(portalBraceForce(120, 30, 1), 3);
    // Horizontal base reactions balance the unit load.
    expect(a.base.reduce((s, b) => s + b.h, 0)).toBeCloseTo(1, 6);
    expect(a.base.reduce((s, b) => s + b.v, 0)).toBeCloseTo(0, 6);
  });

  it('steel gusset: Whitmore width B + 2 L tan 30, thickness grows with the force', () => {
    expect(whitmoreWidth(2, 3)).toBeCloseTo(2 + 6 * Math.tan(Math.PI / 6), 9);
    const g = designGusset(10, 2, 0.116, 0.125, 62, 0.25, 'test');
    expect(GUSSET_THICKNESSES).toContain(g.tg);
    expect(g.tg).toBe(0.25);
    expect(g.whitmore).toBeCloseTo(whitmoreWidth(2, g.Lw), 9);
    expect(g.ok).toBe(true);
    const big = designGusset(80, 4, 0.233, 0.25, 62, 0.375, 'test');
    expect(big.tg).toBeGreaterThan(g.tg);
    expect(big.items.every((i) => i.ratio <= 1)).toBe(true);
  });
});

describe('base reactions', () => {
  const demand = { seismic: seismicDemand(), wind: windDemand({ uplift: 10 }) };
  for (const kind of ['stud', 'post-sheathed', 'post-open', 'steel'] as const) {
    it(`${kind}: each direction sums to rho V and the wind base shear; gravity sums agree`, () => {
      const { design, geometry } = lateral(demand, wallsOf(kind));
      const area = ((geometry.span + geometry.overhangLeft + geometry.overhangRight) * geometry.length) / 144;
      const along = { transverse: 'fx', longitudinal: 'fy' } as const;
      const across = { transverse: 'fy', longitudinal: 'fx' } as const;
      let dead: number | null = null;
      for (const dir of ['transverse', 'longitudinal'] as const) {
        const r = design.reactionsByDirection[dir];
        const f = design.forces[dir];
        const E = sumReactions(r, 'E');
        const W = sumReactions(r, 'W');
        expect(E[along[dir]]).toBeCloseTo(f.rho * f.V, 3);
        expect(E[across[dir]]).toBeCloseTo(0, 6);
        expect(E.fz).toBeCloseTo(0, 3);
        expect(W[along[dir]]).toBeCloseTo(f.windBase, 3);
        expect(W.fz).toBeCloseTo(10 * area, 3);
        const D = sumReactions(r, 'D');
        expect(D.fx).toBeCloseTo(0, 9);
        expect(D.fz).toBeLessThan(0);
        dead ??= D.fz;
        expect(D.fz).toBeCloseTo(dead, 6);
        // Reversed loads: the lateral part flips, the roof uplift does not.
        for (const p of r.points) {
          if (p.loadsReversed?.E && p.loads.E) expect(p.loadsReversed.E.fx).toBeCloseTo(-p.loads.E.fx, 9);
        }
      }
      expect(sumReactions(design.baseReactions, 'D').fz).toBeCloseTo(dead!, 6);
      expect(design.bracing.length).toBeGreaterThan(0);
      expect(design.response.driftIn.transverse).toBeGreaterThan(0);
    });
  }

  it('stud walls give line loads (sill) and hold-down points; open frames give post points', () => {
    const stud = lateral(demand, wallsOf('stud')).design;
    expect(stud.kind).toBe('shear-walls');
    expect(stud.baseReactions.lines.length).toBe(4);
    expect(stud.baseReactions.points.every((p) => p.kind === 'holddown')).toBe(true);
    const open = lateral(demand, wallsOf('post-open')).design;
    expect(open.kind).toBe('knee-braced-frames');
    expect(open.baseReactions.points.some((p) => p.kind === 'post')).toBe(true);
    expect(open.bracing.some((b) => b.kind === 'knee-brace')).toBe(true);
    expect(open.bracing.some((b) => b.kind === 'gusset')).toBe(true);
  });
});

describe('no lateral demand and the gravity design', () => {
  it('existing wall designs are unchanged without wind', () => {
    for (const kind of ['stud', 'post-sheathed', 'post-open', 'steel'] as const) {
      const b = building(wallsOf(kind));
      const again = designWall(b.run, b.truss, wallsOf(kind), {});
      expect(JSON.stringify(again)).toBe(JSON.stringify(b.wallDesign));
      expect(JSON.stringify(again)).not.toContain('-wind');
    }
  });

  it('defaults: post-and-beam walls are open; the lateral input has defaults', () => {
    const w = defaultWallInput();
    expect(w.postBeam.sheathing).toBe('open');
    expect(w.lateral?.nailSpacing).toBe('auto');
    expect(w.lateral?.braceLeg).toBe(30);
  });

  it('wind bends the studs and the posts of a sheathed wall (NDS 3.9.2)', () => {
    const b = building(wallsOf('stud'));
    const d = designWall(b.run, b.truss, wallsOf('stud'), { windPressurePsf: 20 });
    expect(d.stud?.chosen.items.some((i) => i.id === 'stud-wind')).toBe(true);
    const ps = building(wallsOf('post-sheathed'));
    const dp = designWall(ps.run, ps.truss, wallsOf('post-sheathed'), { windPressurePsf: 20 });
    expect(dp.postBeam?.recommended?.assembly.items.some((i) => i.id === 'post-wind')).toBe(true);
    const po = building(wallsOf('post-open'));
    const dpo = designWall(po.run, po.truss, wallsOf('post-open'), { windPressurePsf: 20 });
    expect(JSON.stringify(dpo)).not.toContain('post-wind');
    const st = building(wallsOf('steel'));
    const steelSheathed = wallsOf('steel');
    steelSheathed.postBeam.sheathing = 'sheathed';
    const ds = designWall(st.run, st.truss, steelSheathed, { windPressurePsf: 20 });
    expect(ds.steelPostBeam?.recommended?.assembly.items.some((i) => i.id === 'post-wind')).toBe(true);
  });

  it('with no seismic and no wind the lateral design has no load and no drift', () => {
    const { design } = lateral({ seismic: null, wind: null }, wallsOf('stud'));
    expect(design.system).toBeNull();
    expect(design.forces.transverse.V).toBe(0);
    expect(design.response.source).toBe('none');
    expect(sumReactions(design.baseReactions, 'E').fx).toBe(0);
  });
});
