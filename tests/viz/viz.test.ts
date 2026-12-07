import { beforeAll, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import type { AnalysisRun, LoadInput } from '@/analysis/types';
import { vizModeRegistry } from '@/core/registries';
import type { TrussModel } from '@/model/types';
import {
  NEUTRAL_COLOR,
  autoExaggeration,
  buildVizFrame,
  forceLabel,
  forceSense,
  getVizMode,
  registerVizModes,
  relativeLuminance,
  trussSpan,
  type Pt,
  type VizFrame,
  type VizModeId,
  type VizSettings,
} from '@/viz';
import { COMPRESSION_ORANGES, SEQ_GREENS, SEQ_PURPLES, SEQ_REDS, TENSION_BLUES } from '@/viz/palette';

const loads: LoadInput[] = [
  { id: 'd1', type: 'tcdl', psf: 10 },
  { id: 'd2', type: 'bcdl', psf: 10 },
  { id: 's', type: 'snow', psf: 30, unbalanced: true },
  { id: 'lr', type: 'roofLive', psf: 20 },
  { id: 'p', type: 'person', lb: 250, x: 100, chord: 'bottom' },
];

function pipeline(
  templateId: string,
  inputs: LoadInput[] = loads,
  params: Record<string, number> = {},
): { truss: TrussModel; run: AnalysisRun } {
  const out = runPipeline({ templateId, params, loads: inputs });
  if (!out.ok) throw new Error(out.error);
  return { truss: out.truss, run: out.run };
}

const settings = (over: Partial<VizSettings> = {}): VizSettings => ({
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: true,
  showUndeformedGhost: true,
  showLoads: true,
  showReactions: true,
  showForceLabels: false,
  loadFactor: 1,
  selected: null,
  ...over,
});

const member = (f: VizFrame, id: string) => {
  const m = f.members.find((x) => x.member === id);
  if (!m) throw new Error(`no member ${id}`);
  return m;
};
const near = (a: Pt, b: Pt, tol = 1e-6): boolean => Math.hypot(a.x - b.x, a.y - b.y) < tol;

let fink: { truss: TrussModel; run: AnalysisRun };
let scissor: { truss: TrussModel; run: AnalysisRun };
beforeAll(() => {
  fink = pipeline('fink');
  scissor = pipeline('scissor');
});

describe('mode registry and palette', () => {
  it('registers the five modes, idempotently', () => {
    registerVizModes();
    registerVizModes();
    const ids = vizModeRegistry.list().map((m) => m.id);
    for (const id of ['tensionCompression', 'axial', 'bending', 'combined', 'none']) expect(ids).toContain(id);
    expect(ids.filter((i) => i === 'axial')).toHaveLength(1);
    expect(getVizMode('nope')).toBeUndefined();
  });

  it('tension blues are darker than compression oranges at every strength, and both darken with strength', () => {
    for (let k = 0; k < 3; k++) {
      const t = relativeLuminance(TENSION_BLUES[k]!);
      const c = relativeLuminance(COMPRESSION_ORANGES[k]!);
      expect((c + 0.05) / (t + 0.05)).toBeGreaterThanOrEqual(1.3);
      if (k > 0) {
        expect(t).toBeLessThan(relativeLuminance(TENSION_BLUES[k - 1]!));
        expect(c).toBeLessThan(relativeLuminance(COMPRESSION_ORANGES[k - 1]!));
      }
    }
    expect(() => relativeLuminance('red')).toThrow();
  });

  it('sequential palettes get darker with magnitude', () => {
    for (const p of [SEQ_PURPLES, SEQ_GREENS, SEQ_REDS]) {
      expect(p).toHaveLength(5);
      for (let k = 1; k < p.length; k++) {
        expect(relativeLuminance(p[k]!)).toBeLessThan(relativeLuminance(p[k - 1]!));
      }
    }
  });
});

describe('tension / compression mode', () => {
  it('Fink: bottom chord is blue (tension), top chord orange (compression)', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings());
    const bc = member(f, 'BC.2');
    const tc = member(f, 'TCL.2');
    expect(bc.segmentColors.every((c) => c.band >= 4 && TENSION_BLUES.includes(c.color))).toBe(true);
    expect(tc.segmentColors.every((c) => c.band <= 2 && COMPRESSION_ORANGES.includes(c.color))).toBe(true);
  });

  it('colour sign matches the sign of the governing force for every member (Fink and scissor)', () => {
    for (const { run, truss } of [fink, scissor]) {
      const f = buildVizFrame(run, truss, settings());
      for (const row of run.envelope) {
        const band = member(f, row.member).segmentColors[0]!.band;
        if (band > 3) expect(row.axial).toBeGreaterThan(0);
        if (band < 3) expect(row.axial).toBeLessThan(0);
      }
    }
  });

  it('the most heavily loaded member gets the strongest band; zero-force members are neutral', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings());
    const biggest = [...fink.run.envelope].sort((a, b) => Math.abs(b.axial) - Math.abs(a.axial))[0]!;
    const band = member(f, biggest.member).segmentColors[0]!.band;
    expect(band === 0 || band === 6).toBe(true);
    expect(member(f, biggest.member).intensity).toBeCloseTo(1, 9);
    const tc = getVizMode('tensionCompression')!;
    expect(tc.colorFor({ axial: 1e-9, fa: 0, fb: 0 }, 1000)).toEqual({ band: 3, color: NEUTRAL_COLOR });
    expect(tc.colorFor({ axial: 5, fa: 0, fb: 0 }, 0).band).toBe(3);
  });

  it('quantizes magnitude into three bands per hue', () => {
    const tc = getVizMode('tensionCompression')!;
    const b = (n: number) => tc.colorFor({ axial: n, fa: 0, fb: 0 }, 900).band;
    expect([b(100), b(400), b(800)]).toEqual([4, 5, 6]);
    expect([b(-100), b(-400), b(-800)]).toEqual([2, 1, 0]);
    expect(b(900)).toBe(6);
    expect(b(5000)).toBe(6);
  });

  it('legend has 7 monotonic bands: compression strong -> neutral -> tension strong', () => {
    const legend = getVizMode('tensionCompression')!.legend(fink.run, 'envelope')!;
    expect(legend.units).toBe('lb');
    expect(legend.bands).toHaveLength(7);
    expect(legend.bands.map((b) => b.color)).toEqual([
      ...[...COMPRESSION_ORANGES].reverse(),
      NEUTRAL_COLOR,
      ...TENSION_BLUES,
    ]);
    const num = (s: string) => Number(/([\d,.]+)/.exec(s.replace(/^\S+ \S+\s+/, ''))![1]!.replace(/,/g, ''));
    const c = legend.bands.slice(0, 3).map((b) => num(b.label));
    const t = legend.bands.slice(4).map((b) => num(b.label));
    expect(c[0]!).toBeGreaterThan(c[1]!);
    expect(c[1]!).toBeGreaterThan(c[2]!);
    expect(t[0]!).toBeLessThan(t[1]!);
    expect(t[1]!).toBeLessThan(t[2]!);
    expect(legend.bands[0]!.label).toMatch(/^→ ← .* lb - .* lb$/);
    expect(legend.bands[6]!.label).toMatch(/^← → .* lb - .* lb$/);
  });
});

describe('sequential modes', () => {
  const modes: [VizModeId, readonly string[]][] = [
    ['axial', SEQ_PURPLES],
    ['bending', SEQ_GREENS],
    ['combined', SEQ_REDS],
  ];

  it.each(modes)('%s: 5 monotonic legend bands in psi', (id, palette) => {
    const legend = getVizMode(id)!.legend(fink.run, 'envelope')!;
    expect(legend.units).toBe('psi');
    expect(legend.bands.map((b) => b.color)).toEqual([...palette]);
    const hi = legend.bands.map((b) => Number(/- ([\d,.]+) psi$/.exec(b.label)![1]!.replace(/,/g, '')));
    for (let k = 1; k < hi.length; k++) expect(hi[k]!).toBeGreaterThan(hi[k - 1]!);
    expect(legend.bands[0]!.label).toMatch(/^0 psi - /);
  });

  it('combined legend says it stands in for the CSI', () => {
    expect(getVizMode('combined')!.legend(fink.run, 'envelope')!.note).toMatch(/Phase 7/);
  });

  it('quantizes into 5 bands and the maximum lands in the darkest', () => {
    const m = getVizMode('axial')!;
    const b = (fa: number) => m.colorFor({ axial: 0, fa, fb: 0 }, 100).band;
    expect([b(0), b(19), b(21), b(50), b(79), b(81), b(100), b(500), b(-100)]).toEqual([0, 0, 1, 2, 3, 4, 4, 4, 4]);
    expect(m.colorFor({ axial: 0, fa: 0, fb: 0 }, 0).band).toBe(0);
  });

  it('bending: gradient along a top chord, flat on a web; axial: constant per member', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ mode: 'bending', view: 'D+S' }));
    const bands = member(f, 'TCL.2').segmentColors.map((c) => c.band);
    expect(new Set(bands).size).toBeGreaterThanOrEqual(2);
    expect(member(f, 'TCL.2').segmentColors).toHaveLength(member(f, 'TCL.2').centerline.length - 1);
    // Pinned ends carry no moment: the lightest band at a panel end, darker towards mid-panel.
    expect(Math.max(...bands)).toBeGreaterThan(bands[0]!);
    expect(new Set(member(f, 'W2').segmentColors.map((c) => c.band))).toEqual(new Set([0]));
    const fa = buildVizFrame(fink.run, fink.truss, settings({ mode: 'axial', view: 'D+S' }));
    expect(new Set(member(fa, 'TCL.2').segmentColors.map((c) => c.band)).size).toBe(1);
  });

  it('bending envelope: some chord segment reaches the top band; combined too', () => {
    for (const mode of ['bending', 'combined'] as const) {
      const f = buildVizFrame(fink.run, fink.truss, settings({ mode }));
      const top = Math.max(...f.members.flatMap((m) => m.segmentColors.map((c) => c.band)));
      expect(top).toBe(4);
    }
  });
});

describe('none mode and degenerate inputs', () => {
  it('everything neutral, no legend', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ mode: 'none' }));
    expect(f.legend).toBeNull();
    for (const m of f.members) {
      expect(m.intensity).toBe(0);
      for (const c of m.segmentColors) expect(c.color).toBe(NEUTRAL_COLOR);
    }
  });

  it('no run: the undeformed truss drawn neutral', () => {
    const f = buildVizFrame(null, fink.truss, settings());
    expect(f.members).toHaveLength(fink.truss.members.length);
    expect(f.legend).toBeNull();
    expect(f.arrows).toHaveLength(0);
    for (const m of f.members) {
      expect(m.centerline).toEqual(m.undeformed);
      expect(m.segmentColors[0]!.color).toBe(NEUTRAL_COLOR);
      expect(m.depth).toBeGreaterThan(0);
    }
    expect(f.exaggeration).toBe(1);
  });

  it('no truss and no run: an empty frame with a message', () => {
    const f = buildVizFrame(null, null, settings({ exaggeration: 25 }));
    expect(f.members).toHaveLength(0);
    expect(f.message).toBeDefined();
    expect(f.exaggeration).toBe(25);
  });

  it('uses the run truss when none is passed; unknown view falls back to the envelope with a message', () => {
    const f = buildVizFrame(fink.run, null, settings({ view: 'nope' }));
    expect(f.members).toHaveLength(fink.truss.members.length);
    expect(f.message).toMatch(/nope/);
    expect(f.maxDeflection).toBeGreaterThan(0);
  });

  it('a run with no combinations reports it', () => {
    const empty = pipeline('fink', []);
    expect(empty.run.combos).toHaveLength(0);
    const f = buildVizFrame(empty.run, empty.truss, settings());
    expect(f.message).toMatch(/No load combinations/);
    expect(f.members[0]!.centerline).toHaveLength(2);
  });

  it('a bad numeric exaggeration falls back to 1; a numeric one is used as given', () => {
    expect(buildVizFrame(fink.run, fink.truss, settings({ exaggeration: -3 })).exaggeration).toBe(1);
    expect(buildVizFrame(fink.run, fink.truss, settings({ exaggeration: 20 })).exaggeration).toBe(20);
    expect(buildVizFrame(fink.run, fink.truss, settings({ exaggeration: 1000 })).exaggeration).toBe(1000);
  });

  it('marks the selected member', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ selected: 'W2' }));
    expect(f.members.filter((m) => m.selected).map((m) => m.member)).toEqual(['W2']);
  });
});

describe('deflected shape', () => {
  const combo = () => fink.run.combos.find((c) => c.combo.id === 'D+S')!;
  const disp = (id: string) => {
    const o = combo().outcome;
    if (!o.ok) throw new Error('unsolved');
    return o.displacements.find((d) => d.node === id)!;
  };

  it('bottom chord midspan moves down by uy x exaggeration', () => {
    const exag = 25;
    const f = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+S', exaggeration: exag }));
    const bc = member(f, 'BC.2');
    // BC.2 has 4 elements of 11 stations; point 20 is the middle subdivision node.
    const u = disp('BC.2#2');
    expect(u.uy).toBeLessThan(0);
    expect(bc.centerline[20]!.y - bc.undeformed[20]!.y).toBeCloseTo(u.uy * exag, 9);
    expect(bc.centerline[20]!.x - bc.undeformed[20]!.x).toBeCloseTo(u.ux * exag, 9);
    expect(bc.undeformed[20]).toEqual({ x: 168, y: 3.5 });
  });

  it('centreline has no duplicate points and runs start -> end', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+S' }));
    for (const m of f.members) {
      for (let i = 1; i < m.centerline.length; i++) {
        expect(near(m.centerline[i]!, m.centerline[i - 1]!, 1e-12)).toBe(false);
      }
      expect(m.segmentColors).toHaveLength(m.centerline.length - 1);
      expect(m.undeformed).toHaveLength(m.centerline.length);
    }
    expect(member(f, 'BC.2').centerline).toHaveLength(41);
    expect(member(f, 'W1').centerline).toHaveLength(2);
  });

  it('centreline endpoints match the deflected node positions', () => {
    for (const { run, truss } of [fink, scissor]) {
      const f = buildVizFrame(run, truss, settings({ exaggeration: 40 }));
      const shown = run.combos.reduce((a, b) => (b.maxDeflection > a.maxDeflection ? b : a));
      const at = new Map(
        truss.nodes.map((n) => {
          const d = shown.nodes.find((x) => x.node === n.id)!;
          return [n.id, { x: n.x + d.ux * f.exaggeration, y: n.y + d.uy * f.exaggeration }] as const;
        }),
      );
      for (const tm of truss.members) {
        const m = member(f, tm.id);
        expect(near(m.centerline[0]!, at.get(tm.start)!, 1e-5), `${tm.id} start`).toBe(true);
        expect(near(m.centerline[m.centerline.length - 1]!, at.get(tm.end)!, 1e-5), `${tm.id} end`).toBe(true);
      }
      for (const j of f.joints) expect(near(j.at, at.get(j.node)!)).toBe(true);
    }
  });

  it("auto exaggeration draws the max deflection as 2.5% of the span", () => {
    for (const { run, truss } of [fink, scissor]) {
      const f = buildVizFrame(run, truss, settings());
      const span = trussSpan(truss);
      const worst = Math.max(...run.combos.map((c) => c.maxDeflection));
      expect(f.maxDeflection).toBeCloseTo(worst, 12);
      expect(f.exaggeration).toBeGreaterThanOrEqual(1);
      expect(f.exaggeration).toBeLessThanOrEqual(500);
      if (f.exaggeration > 1 && f.exaggeration < 500) expect(f.exaggeration * f.maxDeflection).toBeCloseTo(0.025 * span, 9);
    }
    expect(trussSpan(fink.truss)).toBe(336);
  });

  it('autoExaggeration: 2.5% of span, clamped to [1, 500], 1 for ~zero deflection', () => {
    expect(autoExaggeration(1, 200)).toBeCloseTo(5, 12);
    expect(autoExaggeration(100, 200)).toBe(1);
    expect(autoExaggeration(0.001, 200)).toBe(500);
    expect(autoExaggeration(0, 200)).toBe(1);
    expect(autoExaggeration(1e-12, 200)).toBe(1);
    expect(autoExaggeration(1, 0)).toBe(1);
  });

  it('trussSpan falls back to the x extent without two supports', () => {
    expect(trussSpan({ ...fink.truss, supports: [] })).toBe(384);
    expect(trussSpan({ ...fink.truss, nodes: [], supports: [] })).toBe(0);
  });

  it('envelope shows the combination with the largest deflection', () => {
    const worst = fink.run.combos.reduce((a, b) => (b.maxDeflection > a.maxDeflection ? b : a));
    const env = buildVizFrame(fink.run, fink.truss, settings({ view: 'envelope', exaggeration: 10 }));
    const one = buildVizFrame(fink.run, fink.truss, settings({ view: worst.combo.id, exaggeration: 10 }));
    expect(env.maxDeflection).toBeCloseTo(worst.maxDeflection, 12);
    for (const m of env.members) expect(m.centerline).toEqual(member(one, m.member).centerline);
    const smaller = fink.run.combos.find((c) => c.maxDeflection < worst.maxDeflection)!;
    const other = buildVizFrame(fink.run, fink.truss, settings({ view: smaller.combo.id }));
    expect(other.maxDeflection).toBeCloseTo(smaller.maxDeflection, 12);
  });

  it('loadFactor 0 gives the undeformed geometry, neutral colours and no arrows of size', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ loadFactor: 0, showForceLabels: true }));
    for (const m of f.members) {
      expect(m.centerline).toEqual(m.undeformed);
      expect(m.segmentColors.every((c) => c.band === 3)).toBe(true);
    }
    expect(f.maxDeflection).toBe(0);
    for (const a of f.arrows) expect(near(a.from, a.to)).toBe(true);
    expect(member(f, 'BC.2').label).toBe('0');
  });

  it('half load: half the deflection, same exaggeration', () => {
    const full = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+S' }));
    const half = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+S', loadFactor: 0.5 }));
    expect(half.exaggeration).toBeCloseTo(full.exaggeration, 12);
    const a = member(full, 'BC.2');
    const b = member(half, 'BC.2');
    expect(b.centerline[20]!.y - b.undeformed[20]!.y).toBeCloseTo((a.centerline[20]!.y - a.undeformed[20]!.y) / 2, 9);
    expect(half.maxDeflection).toBeCloseTo(full.maxDeflection / 2, 12);
  });

  it('showDeflected false keeps the centreline on the undeformed shape', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ showDeflected: false }));
    for (const m of f.members) expect(m.centerline).toEqual(m.undeformed);
    expect(f.exaggeration).toBeGreaterThan(1);
  });
});

describe('failed combination', () => {
  it('draws the members undeformed and neutral, with a message', () => {
    const bad: AnalysisRun = {
      ...fink.run,
      combos: fink.run.combos.map((c, i) =>
        i === 0
          ? { ...c, outcome: { ok: false, reason: 'mechanism', message: 'singular stiffness' }, members: [], nodes: [], reactions: [], maxDeflection: 0 }
          : c,
      ),
    };
    const id = bad.combos[0]!.combo.id;
    const f = buildVizFrame(bad, fink.truss, settings({ view: id, mode: 'bending' }));
    expect(f.message).toMatch(/singular stiffness/);
    expect(f.legend).toBeNull();
    expect(f.maxDeflection).toBe(0);
    expect(f.arrows.filter((a) => a.kind === 'reaction')).toHaveLength(0);
    for (const m of f.members) {
      expect(m.centerline).toEqual(m.undeformed);
      expect(m.segmentColors).toEqual([{ band: 0, color: NEUTRAL_COLOR }]);
    }
    // The envelope ignores the failed combination.
    const env = buildVizFrame(bad, fink.truss, settings());
    expect(env.message).toBeUndefined();
    expect(env.maxDeflection).toBeGreaterThan(0);
    // All combinations failed.
    const allBad: AnalysisRun = { ...bad, combos: bad.combos.map((c) => ({ ...c, outcome: bad.combos[0]!.outcome })), envelope: [] };
    expect(buildVizFrame(allBad, fink.truss, settings()).message).toMatch(/could be solved/);
  });
});

describe('overlays', () => {
  it('reaction arrows point up into the supports with "840 lb" labels (Fink, snow only)', () => {
    const snow = pipeline('fink', [{ id: 's', type: 'snow', psf: 30 }], { overhang: 0 });
    const f = buildVizFrame(snow.run, snow.truss, settings({ view: 'S', showLoads: false }));
    expect(f.supports).toHaveLength(2);
    expect(f.arrows).toHaveLength(2);
    for (const a of f.arrows) {
      expect(a.kind).toBe('reaction');
      expect(a.label).toBe('840 lb');
      expect(a.to.y).toBeGreaterThan(a.from.y);
      expect(a.to.x).toBeCloseTo(a.from.x, 6);
      expect(f.supports.some((s) => near(s.at, a.to))).toBe(true);
    }
    expect(f.arrows[0]!.label).toBe('840 lb');
    expect(f.arrows[0]!.to.y - f.arrows[0]!.from.y).toBeCloseTo(0.15 * 336, 6);
  });

  it('respects showReactions / showLoads', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ showReactions: false, showLoads: false }));
    expect(f.arrows).toHaveLength(0);
    expect(f.loadBands).toHaveLength(0);
  });

  it('point loads draw as arrows whose head touches the member; distributed loads as bands with plf labels', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+L', showReactions: false }));
    const person = f.arrows.filter((a) => a.kind === 'load');
    expect(person).toHaveLength(1);
    expect(person[0]!.label).toBe('250 lb');
    const bc = member(f, 'BC.1');
    // The 250 lb person stands at x = 100 on BC.1; the head is on the deflected centreline.
    const onChord = bc.centerline.some((p, i) => {
      const q = bc.centerline[i + 1];
      if (!q) return false;
      const h = person[0]!.to;
      const t = ((h.x - p.x) * (q.x - p.x) + (h.y - p.y) * (q.y - p.y)) / ((q.x - p.x) ** 2 + (q.y - p.y) ** 2);
      return t >= 0 && t <= 1 && Math.hypot(p.x + t * (q.x - p.x) - h.x, p.y + t * (q.y - p.y) - h.y) < 1e-6;
    });
    expect(onChord).toBe(true);
    expect(f.loadBands.length).toBeGreaterThan(0);
    for (const b of f.loadBands) {
      expect(b.label).toMatch(/ plf$/);
      expect(b.along.length).toBeGreaterThanOrEqual(2);
      expect(b.height).not.toBe(0);
    }
    const tallest = Math.max(...f.loadBands.map((b) => Math.abs(b.height)));
    expect(tallest).toBeCloseTo(0.1 * 336, 6);
  });

  it('bands on the top chord combine dead (per length along) and roof live (projected) per horizontal foot', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+Lr', showReactions: false }));
    // tcdl 10 psf @ 24" = 20 plf along a 2:1... slope 6/12 -> 20/cos + live 20 psf*2 ft = 40 plf
    const cos = Math.cos(Math.atan(6 / 12));
    // Labels are rounded to whole plf.
    const expected = Math.round(20 / cos + 40);
    const labels = f.loadBands.map((b) => Number(b.label!.replace(/[^\d.]/g, '')));
    expect(labels).toContain(expected);
    // Bands carry the loaded member's role and depth, so the renderer can keep arrows off the lumber.
    expect(f.loadBands.every((b) => b.member && b.role && (b.depth ?? 0) > 0)).toBe(true);
    // adjacent equal-load elements are merged: far fewer bands than elements
    expect(f.loadBands.length).toBeLessThan(fink.truss.members.length * 2);
  });

  it('force labels show the magnitude, with compression / tension as a separate sense', () => {
    expect(forceLabel(-1409.4)).toBe('1,409');
    expect(forceLabel(1260.2)).toBe('1,260');
    expect(forceLabel(0.2)).toBe('0');
    expect(forceSense(-1409.4)).toBe('compression');
    expect(forceSense(1260.2)).toBe('tension');
    expect(forceSense(0.2)).toBeUndefined();
    const f = buildVizFrame(fink.run, fink.truss, settings({ showForceLabels: true }));
    for (const row of fink.run.envelope) {
      const m = member(f, row.member);
      expect(m.label!).toMatch(/^[\d,]+$/);
      if (Math.abs(row.axial) > 1) expect(m.force).toBe(row.axial > 0 ? 'tension' : 'compression');
    }
    expect(buildVizFrame(fink.run, fink.truss, settings()).members[0]!.label).toBeUndefined();
  });

  it('joints are at the deflected nodes, supports at the undeformed nodes', () => {
    const f = buildVizFrame(fink.run, fink.truss, settings({ view: 'D+S', exaggeration: 100 }));
    expect(f.joints).toHaveLength(fink.truss.joints.length);
    const peak = f.joints.find((j) => j.node === 'peak')!;
    expect(peak.connection).toBe('plate');
    expect(peak.at.y).toBeLessThan(87.5);
    const heel = f.supports.find((s) => s.node === 'heelL')!;
    expect(heel.at).toEqual({ x: 0, y: 3.5 });
    expect(heel.type).toBe('pin');
  });
});

describe('bounds', () => {
  it('contain every centreline point, ghost, joint, support, arrow and load band', () => {
    for (const { run, truss } of [fink, scissor]) {
      for (const over of [{}, { exaggeration: 300 as const }, { view: 'D+S', mode: 'bending' as const }]) {
        const f = buildVizFrame(run, truss, settings(over));
        const pts: Pt[] = [
          ...f.members.flatMap((m) => [...m.centerline, ...m.undeformed]),
          ...f.joints.map((j) => j.at),
          ...f.supports.map((s) => s.at),
          ...f.arrows.flatMap((a) => [a.from, a.to]),
          ...f.loadBands.flatMap((b) => b.along.flatMap((p) => [p, { x: p.x, y: p.y + b.height }])),
        ];
        expect(pts.length).toBeGreaterThan(0);
        for (const p of pts) {
          expect(p.x).toBeGreaterThanOrEqual(f.bounds.x0 - 1e-9);
          expect(p.x).toBeLessThanOrEqual(f.bounds.x1 + 1e-9);
          expect(p.y).toBeGreaterThanOrEqual(f.bounds.y0 - 1e-9);
          expect(p.y).toBeLessThanOrEqual(f.bounds.y1 + 1e-9);
        }
        expect(f.bounds.x1).toBeGreaterThan(f.bounds.x0);
        expect(f.bounds.y1).toBeGreaterThan(f.bounds.y0);
      }
    }
  });
});
