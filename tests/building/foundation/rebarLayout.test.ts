import { describe, expect, it } from 'vitest';
import { classifyRole, coverMargin, layoutRebar, runFit, type RebarBar, type RebarFooting, type RebarLayout } from '@/building/foundation/rebarLayout';
import { sideView, stirrupsBetween } from '@/building/foundation/rebarSide';
import { barGroup } from '@/building/foundation/common';
import type { BarGroup, FootingDesign } from '@/building/foundation/types';
import { chain } from '../../buildingChain';

/** A footing design with only what the layout reads. */
function design(over: Partial<FootingDesign> & Pick<FootingDesign, 'kind' | 'shape' | 'bars'>): FootingDesign {
  const s = over.shape;
  return {
    id: s.id,
    label: `${over.kind} ${s.id}`,
    carries: [],
    dims: { width: s.width, length: s.length, thickness: s.depth, bottomBelowGrade: 12, stemHeight: s.stem?.height ?? 0, stemWidth: s.stem?.width ?? 0, totalDepth: s.depth + (s.stem?.height ?? 0) },
    plain: false,
    concreteCuYd: 0,
    rebarLb: 0,
    reinforcement: '',
    checks: [],
    loads: {},
    embedment: 7,
    footprint: { width: 6, length: 6 },
    ratio: 0,
    ok: true,
    notes: [],
    ...over,
  } as FootingDesign;
}

const beam = (over: Partial<FootingDesign> = {}, id = 'beam-x'): FootingDesign =>
  design({
    kind: 'grade-beam',
    shape: { id, kind: 'grade-beam', x0: 0, y0: 0, x1: 480, y1: 0, width: 12, length: 480, depth: 6, stem: { width: 6, height: 14 } },
    bars: [barGroup('B1', 'Longitudinal, bottom', 4, 2, 520), barGroup('B2', 'Longitudinal, top (in the stem)', 4, 2, 520), barGroup('S1', 'Closed stirrups', 3, 61, 43, 8)],
    ...over,
  });

const distinct = (bars: RebarBar[], mark: string): number => new Set(bars.filter((b) => b.mark === mark).map((b) => b.index)).size;

/** Points along every segment, every 2 in (the cover is checked along the bar, not only at its corners). */
function samples(b: RebarBar): [number, number, number][] {
  const pts = b.closed ? [...b.local, b.local[0]!] : b.local;
  const out: [number, number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const e = pts[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(e[0] - a[0], e[1] - a[1], e[2] - a[2]) / 2));
    for (let k = 0; k <= n; k++) out.push([a[0] + ((e[0] - a[0]) * k) / n, a[1] + ((e[1] - a[1]) * k) / n, a[2] + ((e[2] - a[2]) * k) / n]);
  }
  return out;
}

/** The smallest margin to the cover of every bar of a footing that has to have its own cover (bars inside a stirrup have the stirrup's). */
function worstMargin(f: RebarFooting): { margin: number; bar?: RebarBar } {
  const stirrups = f.bars.some((b) => b.role === 'stirrup');
  let worst = Infinity;
  let at: RebarBar | undefined;
  for (const b of f.bars) {
    if (b.role === 'anchor' || b.joint) continue;
    if (stirrups && (b.role === 'longBottom' || b.role === 'longTop')) continue;
    if (b.role === 'dowel') continue;
    // A pier bar passes the junction of the shaft and its base at its distance from the form: its cover is the form's (checked by radius); well below the junction the base's.
    const footed = f.kind === 'pier' && b.role === 'pierVertical' && f.section.depth > f.section.stemHeight;
    for (const p of samples(b)) {
      if (footed && p[2] > -f.section.stemHeight - 2.7) continue;
      const m = coverMargin(f, p, b.diameter);
      if (m < worst) {
        worst = m;
        at = b;
      }
    }
  }
  return { margin: worst, ...(at ? { bar: at } : {}) };
}

describe('role mapping', () => {
  it('maps the roles the designs use, and the ones the footing agent may add', () => {
    const k = (r: string): string | undefined => classifyRole(r)?.role;
    expect(k('Longitudinal, bottom')).toBe('longBottom');
    expect(k('Longitudinal, top (in the stem)')).toBe('longTop');
    expect(k('Longitudinal, top and bottom')).toBe('longBottom');
    expect(classifyRole('Longitudinal, top and bottom')?.both).toBe(true);
    expect(k('Closed stirrups')).toBe('stirrup');
    expect(k('Local stirrups at the posts')).toBe('stirrup');
    expect(k('Transverse, bottom of the slab')).toBe('transverse');
    expect(k('Transverse, bottom')).toBe('transverse');
    expect(k('Bottom, each way (90 degree hooks up)')).toBe('padMat');
    expect(k('Footing, each way')).toBe('padMat');
    expect(k('Pier, vertical')).toBe('pierVertical');
    expect(k('Pier, circular ties')).toBe('pierTie');
    expect(k('Vertical dowels into the footing')).toBe('dowel');
    expect(k('Pilaster ties')).toBe('pilasterTie');
    expect(k('Pilaster vertical bars')).toBe('pilasterVertical');
    expect(k('Mystery steel')).toBeUndefined();
  });
});

describe('layout of the default building (continuous footings, wood posts)', () => {
  const c = chain();
  const layout = layoutRebar(c.b.foundation.footings, { connectors: c.b.connectors.connectors, reactions: c.b.lateral.baseReactions });

  it('places every group and draws as many bars as the schedule counts, per group', () => {
    expect(layout.unplaced).toEqual([]);
    for (const d of c.b.foundation.footings) {
      const rf = layout.footings.find((x) => x.id === d.id)!;
      for (const g of d.bars) expect(distinct(rf.bars, g.mark), `${d.id} ${g.mark} ${g.role}`).toBe(g.count);
    }
  });

  it('keeps every bar inside the concrete with its cover (3 in on the earth, 1.5 in formed), within 0.05 in', () => {
    for (const f of layout.footings) {
      const w = worstMargin(f);
      expect(w.margin, `${f.id} ${w.bar?.mark}`).toBeGreaterThanOrEqual(-0.05);
    }
  });

  it('encloses the longitudinal bars in every stirrup (a line with stirrups: 2 and 3 bars on a face)', () => {
    const wide = design({
      kind: 'grade-beam',
      shape: { id: 'beam-t', kind: 'grade-beam', x0: 0, y0: 0, x1: 480, y1: 0, width: 16, length: 480, depth: 8, stem: { width: 8, height: 12 } },
      bars: [barGroup('B1', 'Longitudinal, bottom', 4, 3, 520), barGroup('B2', 'Longitudinal, top (in the stem)', 4, 3, 520), barGroup('S1', 'Closed stirrups', 3, 61, 47, 8)],
    });
    for (const f of layoutRebar([beam(), wide]).footings) {
      const stirrups = f.bars.filter((b) => b.role === 'stirrup');
      expect(stirrups.length).toBeGreaterThan(0);
      const longs = f.bars.filter((b) => b.role === 'longBottom' || b.role === 'longTop');
      for (const s of stirrups) {
        const u = s.local[0]![0];
        const vs = s.local.map((p) => p[1]);
        const zs = s.local.map((p) => p[2]);
        const ds = s.diameter;
        const vh = Math.max(...vs);
        const zTop = Math.max(...zs);
        const zBot = Math.min(...zs);
        for (const l of longs) {
          const a = Math.min(l.local[0]![0], l.local[l.local.length - 1]![0]);
          const e = Math.max(l.local[0]![0], l.local[l.local.length - 1]![0]);
          if (u < a || u > e) continue;
          const v = l.local[0]![1];
          const z = l.local[0]![2];
          expect(Math.abs(v) + l.diameter / 2).toBeLessThanOrEqual(vh - ds / 2 + 1e-6);
          expect(z + l.diameter / 2).toBeLessThanOrEqual(zTop - ds / 2 + 1e-6);
          expect(z - l.diameter / 2).toBeGreaterThanOrEqual(zBot + ds / 2 - 1e-6);
        }
      }
    }
  });

  it('draws anchor rods with a head at every post base, beside the bars', () => {
    const rods = layout.bars.filter((b) => b.role === 'anchor' && b.piece === 0);
    expect(rods.length).toBe(c.b.connectors.connectors.filter((x) => x.kind === 'post-base').length);
    for (const r of rods) {
      expect(r.local[0]![2]).toBeLessThan(-6);
      expect(r.local[1]![2]).toBeGreaterThanOrEqual(0);
    }
    expect(layout.bars.filter((b) => b.role === 'anchor' && b.piece === 1).length).toBe(rods.length);
  });

  it('lays the longitudinal bars in stock lengths with lap splices', () => {
    const long = layout.footings.find((f) => f.id === 'beam-1')!;
    const b0 = long.bars.filter((b) => b.mark === 'B1' && b.index === 0).sort((p, q) => p.piece - q.piece);
    expect(b0.length).toBe(3);
    for (const p of b0) expect(Math.abs(p.local[1]![0] - p.local[0]![0])).toBeLessThanOrEqual(240);
    for (let i = 0; i + 1 < b0.length; i++) {
      const lap = b0[i]!.local[1]![0] - b0[i + 1]!.local[0]![0];
      expect(lap).toBeGreaterThan(20);
    }
    expect(long.laps.length).toBe(4);
    expect(b0[0]!.local[0]![0]).toBeCloseTo(3.25, 6);
    expect(b0[2]!.local[1]![0]).toBeCloseTo(long.frame.length - 3.25, 6);
  });

  it('puts the building coordinates on the footing centre line', () => {
    const f = layout.footings.find((x) => x.id === 'beam-3')!;
    const s = c.b.foundation.footings.find((x) => x.id === 'beam-3')!.shape;
    for (const b of f.bars.filter((x) => x.role !== 'anchor')) {
      for (const p of b.points) {
        expect(Math.abs(p[1] - s.y0)).toBeLessThan(6); // the beam runs along x: v is across y
        expect(p[0]).toBeGreaterThanOrEqual(s.x0 - 1e-6);
        expect(p[0]).toBeLessThanOrEqual(s.x1 + 1e-6);
      }
    }
  });
});

describe('what the layout cannot place is listed, not lost', () => {
  it('lists an unknown role and a role that does not fit the footing, and still draws the rest', () => {
    const d = beam({ bars: [...beam().bars, barGroup('X1', 'Mystery steel, sideways', 4, 3, 40), barGroup('V9', 'Pier, vertical', 5, 4, 30)] });
    const l = layoutRebar([d]);
    expect(l.unplaced.map((u) => u.mark).sort()).toEqual(['V9', 'X1']);
    expect(l.unplaced.find((u) => u.mark === 'X1')!.why).toMatch(/not one the layout knows/);
    expect(l.unplaced.find((u) => u.mark === 'V9')!.why).toMatch(/does not belong/);
    expect(l.notes.join(' ')).toMatch(/Not drawn: X1/);
    expect(distinct(l.footings[0]!.bars, 'B1')).toBe(2);
    expect(distinct(l.footings[0]!.bars, 'X1')).toBe(0);
  });
});

describe('stirrup placement', () => {
  it('spreads stirrups that fill the line over the line', () => {
    const l = layoutRebar([beam()]);
    const f = l.footings[0]!;
    const us = f.bars.filter((b) => b.role === 'stirrup').map((b) => b.local[0]![0]).sort((a, b) => a - b);
    expect(us.length).toBe(61);
    expect(us[0]!).toBeGreaterThan(3);
    expect(us[60]!).toBeLessThan(477);
    expect(f.stirrupZones.length).toBe(1);
  });

  it('puts fewer stirrups in clusters centred on the posts, and says so', () => {
    const reactions = { points: [96, 240, 384].map((x) => ({ id: `p${x}`, x, y: 0, kind: 'post' as const, loads: {} })), lines: [] };
    const d = beam({ carries: ['p96', 'p240', 'p384'], bars: [beam().bars[0]!, beam().bars[1]!, barGroup('S1', 'Local stirrups', 3, 36, 43, 8)] });
    const l = layoutRebar([d], { reactions });
    const f = l.footings[0]!;
    expect(f.stirrupZones.length).toBe(3);
    for (const [i, p] of [96, 240, 384].entries()) {
      const z = f.stirrupZones[i]!;
      expect(z.count).toBe(12);
      expect((z.fromU + z.toU) / 2).toBeCloseTo(p, 6);
      expect(z.toU - z.fromU).toBeCloseTo(11 * 8, 6);
    }
    expect(distinct(f.bars, 'S1')).toBe(36);
    expect(l.notes.join(' ')).toMatch(/clusters centred on the 3 posts/);
    expect(worstMargin(f).margin).toBeGreaterThanOrEqual(-0.05);
  });

  it('honours the zones of a bar group that gives them', () => {
    const g: BarGroup = { ...barGroup('S1', 'Closed stirrups', 3, 22, 43, 6), zones: [{ from: 20, to: 80, spacing: 6 }, { from: 400, to: 460, spacing: 6 }] };
    const l = layoutRebar([beam({ bars: [beam().bars[0]!, beam().bars[1]!, g] })]);
    const f = l.footings[0]!;
    expect(f.stirrupZones.map((z) => z.count)).toEqual([11, 11]);
    for (const b of f.bars.filter((x) => x.role === 'stirrup')) {
      const u = b.local[0]![0];
      expect((u >= 20 && u <= 80) || (u >= 400 && u <= 460)).toBe(true);
    }
  });

  it('widens the stirrups round a pilaster', () => {
    const d = beam({
      shape: { id: 'beam-p', kind: 'grade-beam', x0: 0, y0: 0, x1: 480, y1: 0, width: 16, length: 480, depth: 6, stem: { width: 6, height: 14 }, pilasters: [{ x: 240, y: 0, sx: 12, sy: 12, height: 14 }] },
      bars: [beam().bars[0]!, beam().bars[1]!, barGroup('S1', 'Closed stirrups', 3, 61, 43, 8)],
    });
    const f = layoutRebar([d]).footings[0]!;
    const wide = f.bars.filter((b) => b.role === 'stirrup' && Math.abs(b.local[0]![0] - 240) < 4);
    const narrow = f.bars.find((b) => b.role === 'stirrup' && Math.abs(b.local[0]![0] - 100) < 4)!;
    expect(wide.length).toBeGreaterThan(0);
    for (const w of wide) expect(Math.max(...w.local.map((p) => p[1]))).toBeGreaterThan(Math.max(...narrow.local.map((p) => p[1])) + 2);
    expect(worstMargin(f).margin).toBeGreaterThanOrEqual(-0.05);
  });
});

describe('dowels', () => {
  it('stand at their spacing with a 90 degree hook into the slab and clear of the stirrups', () => {
    const d = beam({ bars: [...beam().bars, barGroup('D1', 'Vertical dowels, 90 degree hook into the footing', 4, 11, 30, 48)] });
    const f = layoutRebar([d]).footings[0]!;
    const dowels = f.bars.filter((b) => b.role === 'dowel');
    expect(dowels.length).toBe(11);
    for (const b of dowels) {
      expect(b.local.length).toBe(3);
      expect(b.local[0]![2]).toBeCloseTo(b.local[1]![2], 9); // the hook is horizontal at the bottom
      expect(b.local[2]![0]).toBeCloseTo(b.local[1]![0], 9); // then straight up
      expect(b.local[2]![2]).toBeGreaterThan(b.local[1]![2] + 10);
      for (const s of f.bars.filter((x) => x.role === 'stirrup')) expect(Math.abs(s.local[0]![0] - b.local[1]![0])).toBeGreaterThan(0.2);
    }
    const us = dowels.map((b) => b.local[1]![0]).sort((a, e) => a - e);
    expect(Math.abs(us[1]! - us[0]! - 48)).toBeLessThan(5); // a dowel that would stand on a stirrup moves half a stirrup spacing
  });
});

describe('pad, strip and pier', () => {
  const pad = design({
    kind: 'spread',
    shape: { id: 'pad-1', kind: 'spread', x0: 100, y0: 50, x1: 100, y1: 50, width: 48, length: 48, depth: 12 },
    bars: [barGroup('P1', 'Bottom, each way (90 degree hooks up)', 4, 10, 52, 6)],
  });
  it('lays the pad bars as a two-way mat with hooks up, inside the cover', () => {
    const f = layoutRebar([pad]).footings[0]!;
    expect(distinct(f.bars, 'P1')).toBe(10);
    const zs = new Set(f.bars.map((b) => b.local[0]![2].toFixed(3)));
    expect(zs.size).toBeLessThanOrEqual(4); // hook tops and the two layers
    const lowest = f.bars.map((b) => Math.min(...b.local.map((p) => p[2])));
    expect(Math.min(...lowest)).toBeCloseTo(-12 + 3 + 0.25, 6);
    for (const b of f.bars) expect(b.local.length).toBe(4); // a hook at each end
    expect(worstMargin(f).margin).toBeGreaterThanOrEqual(-0.05);
    // building coordinates are about the pad centre
    for (const b of f.bars) for (const p of b.points) expect(Math.abs(p[0] - 100)).toBeLessThanOrEqual(24);
  });

  it('strips: bars of a long strip are lapped, top and bottom, and bend into a strip they meet', () => {
    const strip = (id: string, x0: number, y0: number, x1: number, y1: number): FootingDesign =>
      design({
        kind: 'strip',
        shape: { id, kind: 'strip', x0, y0, x1, y1, width: 16, length: Math.hypot(x1 - x0, y1 - y0), depth: 10 },
        bars: [barGroup('L1', 'Longitudinal, top and bottom', 4, 4, 275), barGroup('T1', 'Transverse, bottom', 4, 21, 10, 12)],
      });
    const a = strip('s-a', 0, 0, 240, 0);
    const b = strip('s-b', 0, 0, 0, 240);
    const l = layoutRebar([a, b]);
    expect(l.unplaced).toEqual([]);
    const fa = l.footings[0]!;
    expect(distinct(fa.bars, 'L1')).toBe(4);
    expect(distinct(fa.bars, 'T1')).toBe(21);
    expect(new Set(fa.bars.filter((x) => x.role === 'longTop').map((x) => x.index)).size).toBe(2);
    expect(fa.bars.filter((x) => x.joint).length).toBe(2); // one bar per layer bends into the other strip
    for (const j of fa.bars.filter((x) => x.joint)) expect(j.local.length).toBe(3);
    const w = worstMargin(fa);
    expect(w.margin, `${w.bar?.mark} ${w.bar?.role} ${JSON.stringify(w.bar?.local)}`).toBeGreaterThanOrEqual(-0.05);
  });

  const pier = (base: 'square' | 'bell' | 'none'): FootingDesign => {
    const withBase = base !== 'none';
    return design({
      kind: 'pier',
      shape: { id: `pier-${base}`, kind: 'pier', x0: 60, y0: 30, x1: 60, y1: 30, width: withBase ? 24 : 12, length: withBase ? 24 : 12, depth: withBase ? 36 : 40, diameter: 12, height: withBase ? 30 : 40, base: withBase ? { shape: base, width: 24, depth: 8 } : { shape: 'none', width: 12, depth: 0 } },
      pier: { diameter: 12, footing: withBase ? (base === 'bell' ? 'bell' : 'pad') : 'straight', tubeLength: 40, footingSize: withBase ? 24 : 0, plain: false, bars: { count: 6, size: 5 }, ties: { size: 3, spacingTop: 4, spacingBelow: 8, zone: 12, count: 7, spiral: false }, layout: '', coverIn: 1.5, dowel: 12, lateralEmbedment: 0 },
      bars: [
        ...(withBase ? [barGroup('P1', 'Footing, each way', 4, 6, 22, 5)] : []),
        barGroup('V1', withBase ? 'Pier, vertical (hooked into the footing)' : 'Pier, vertical', 5, 6, 50),
        barGroup('T1', 'Pier, circular ties', 3, 7, 33, 8),
      ],
    });
  };
  for (const base of ['none', 'square', 'bell'] as const) {
    it(`pier on ${base}: verticals on a circle with the cover, circular ties, hooks into the base`, () => {
      const f = layoutRebar([pier(base)]).footings[0]!;
      const vs = f.bars.filter((b) => b.role === 'pierVertical');
      const ties = f.bars.filter((b) => b.role === 'pierTie');
      expect(vs.length).toBe(6);
      expect(ties.length).toBe(7);
      const rV = 6 - 1.5 - 0.375 - 0.3125;
      for (const v of vs) expect(Math.hypot(v.local[0]![0], v.local[0]![1])).toBeCloseTo(rV, 6);
      for (const t of ties) {
        expect(t.closed).toBe(true);
        for (const p of t.local) expect(Math.hypot(p[0], p[1])).toBeCloseTo(6 - 1.5 - 0.1875, 6);
      }
      // the tie cover to the form is 1.5 in
      for (const t of ties) for (const p of t.local) expect(coverMargin(f, p, t.diameter)).toBeGreaterThanOrEqual(-0.05);
      // closer over the top zone: the first ties are 4 in apart
      const z = ties.map((t) => t.local[0]![2]).sort((a, b) => b - a);
      expect(z[0]! - z[1]!).toBeCloseTo(4, 6);
      if (base === 'none') expect(vs.every((v) => v.local.length === 2)).toBe(true);
      else expect(vs.every((v) => v.local.length === 3)).toBe(true); // hook
      expect(distinct(f.bars, 'V1')).toBe(6);
      expect(distinct(f.bars, 'T1')).toBe(7);
      const w = worstMargin(f);
      expect(w.margin, `${w.bar?.mark}`).toBeGreaterThanOrEqual(-0.05);
    });
  }
});

describe('helpers', () => {
  it('fits stations at the spacing centred, or spreads them', () => {
    expect(runFit(3, 10, 0, 100)).toEqual([40, 50, 60]);
    expect(runFit(3, 100, 0, 100)).toEqual([0, 50, 100]);
    expect(runFit(1, 10, 0, 100)).toEqual([50]);
    expect(runFit(0, 10, 0, 100)).toEqual([]);
  });
});

describe('side view', () => {
  const c = chain();
  const layout: RebarLayout = layoutRebar(c.b.foundation.footings, { connectors: c.b.connectors.connectors, reactions: c.b.lateral.baseReactions });
  const rf = layout.footings.find((f) => f.id === 'beam-1')!;
  // A line with stirrups over its whole length and posts at 8 ft: the layout of a footing whose shear asks for them everywhere.
  const posts = { points: [12, 108, 204, 300, 396, 492].map((y) => ({ id: `q${y}`, x: 0, y, kind: 'post' as const, loads: {} })), lines: [] };
  const withStirrups = layoutRebar(
    [design({ kind: 'grade-beam', shape: { id: 'beam-w', kind: 'grade-beam', x0: 0, y0: 0, x1: 0, y1: 504, width: 12, length: 504, depth: 6, stem: { width: 6, height: 14 } }, carries: posts.points.map((p) => p.id), bars: [barGroup('B1', 'Longitudinal, bottom', 4, 1, 555), barGroup('B2', 'Longitudinal, top (in the stem)', 4, 1, 555), barGroup('S1', 'Closed stirrups', 3, 64, 43, 8)] })],
    { reactions: posts },
  ).footings[0]!;

  it('draws a long footing as its two ends and the first lap with breaks, and every stirrup of the layout inside them', () => {
    const v = sideView(withStirrups)!;
    expect(v.windows.length).toBe(3);
    const inWindows = withStirrups.bars.filter((b) => b.role === 'stirrup' && v.windows.some((w) => b.local[0]![0] >= w.u0 && b.local[0]![0] <= w.u1)).length;
    expect(inWindows).toBeGreaterThan(20);
    expect(v.stirrups.length).toBe(inWindows);
    expect(v.lines.filter((l) => l.style === 'stirrup').length).toBe(inWindows);
    expect(v.lines.some((l) => l.style === 'break')).toBe(true);
  });

  it('draws as many stirrups in one full post bay as the layout has there', () => {
    const v = sideView(withStirrups)!;
    expect(v.bay).not.toBeNull();
    const n = stirrupsBetween(withStirrups, v.bay!.u0, v.bay!.u1);
    expect(n).toBeGreaterThan(5);
    expect(v.bay!.stirrups).toBe(n);
    // the same bay counted from the drawn lines
    expect(v.stirrups.filter((s) => s.u > v.bay!.u0 && s.u < v.bay!.u1).length).toBe(n);
  });

  it('dimensions the stirrups with their spacing', () => {
    expect(sideView(withStirrups)!.texts.map((t) => t.text).join('|')).toMatch(/#3 at 8 in over the length \(64\)/);
  });

  it('shows laps, the anchor rods and the posts of the default building, and no stirrups it does not have', () => {
    const v = sideView(rf)!;
    const text = v.texts.map((t) => t.text).join('|');
    expect(text).toMatch(/lap \d+ in/);
    expect(v.lines.filter((l) => l.style === 'post').length).toBeGreaterThanOrEqual(2);
    expect(v.lines.filter((l) => l.style === 'anchor').length).toBeGreaterThanOrEqual(4);
    expect(text).toMatch(/B1: 1 #4 bottom/);
    expect(v.stirrups.length).toBe(0);
  });

  it('labels local stirrups with the zone length each side of the post', () => {
    const reactions = { points: [96, 240, 384].map((x) => ({ id: `p${x}`, x, y: 0, kind: 'post' as const, loads: {} })), lines: [] };
    const d = beam({ carries: ['p96', 'p240', 'p384'], bars: [beam().bars[0]!, beam().bars[1]!, barGroup('S1', 'Local stirrups', 3, 36, 43, 8)] });
    const f = layoutRebar([d], { reactions }).footings[0]!;
    const v = sideView(f)!;
    expect(v.texts.map((t) => t.text).join('|')).toMatch(/#3 at 8 in, 3 ft 8 in each side of post \(12\)/);
    expect(v.stirrups.length).toBe(36);
  });

  it('is only for continuous footings and strips', () => {
    const l = layoutRebar([design({ kind: 'spread', shape: { id: 'pad-2', kind: 'spread', x0: 0, y0: 0, x1: 0, y1: 0, width: 36, length: 36, depth: 10 }, bars: [] })]);
    expect(sideView(l.footings[0]!)).toBeNull();
  });
});
