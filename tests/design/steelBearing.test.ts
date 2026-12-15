import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { runChecks, walls, type BearingSupport } from '@/design';
import { hssWallBearing } from '@/design/steel/bearing';
import { hssSection } from '@/steel';

const SQRT_EFY = Math.sqrt(29000 * 50); // 1204.16 sqrt(ksi^2)

describe('AISC 360-22 J10 on the side walls of an HSS chord at a support, hand calculation', () => {
  it('HSS 1x2x16ga (t = 0.93 x 0.065 = 0.06045 in, H = 2 in), 2 in bearing at the end of the chord', () => {
    const s = hssSection(2, 1, 0.065);
    expect(s.t).toBeCloseTo(0.06045, 5);
    const w = hssWallBearing(s, 50, 2, true);
    const by = (id: string) => w.limits.find((l) => l.id === id)!;
    // J10.2 end (J10-3): 2 Fy t (3.75 t + lb) = 2 (50)(0.06045)(0.22669 + 2) = 13.46 kips, / 1.50 = 8.97 kips
    expect(by('wall-yielding').Rn).toBeCloseTo(2 * 50 * 0.06045 * (3.75 * 0.06045 + 2) * 1000, 3);
    expect(by('wall-yielding').Rn / 1000).toBeCloseTo(13.46, 2);
    expect(by('wall-yielding').Ra / 1000).toBeCloseTo(8.974, 2);
    // J10.3 end, lb / H = 1 > 0.2 (J10-5b): 0.8 t^2 [1 + (4 lb/H - 0.2)] sqrt(E Fy) = 0.8 (0.003654)(4.8)(1204.16) = 16.90 kips, / 2.00
    expect(by('wall-crippling').Rn / 1000).toBeCloseTo(0.8 * 0.06045 ** 2 * 4.8 * SQRT_EFY, 3);
    expect(by('wall-crippling').Rn / 1000).toBeCloseTo(16.90, 2);
    expect(by('wall-crippling').Ra / 1000).toBeCloseTo(8.449, 2);
    // J10.5 end: 24 t^3 sqrt(E Fy) / (H - 3 t) = 24 (2.209e-4)(1204.16) / 1.8187 = 3.510 kips, / 1.67
    expect(by('wall-buckling').Rn / 1000).toBeCloseTo(3.510, 2);
    expect(by('wall-buckling').Ra / 1000).toBeCloseTo(2.102, 2);
  });

  it('HSS 2x2x11ga (t = 0.1116 in), 2 in bearing at the end: yielding 17.99, crippling 28.79, buckling 14.44 kips', () => {
    const w = hssWallBearing(hssSection(2, 2, 0.12), 50, 2, true);
    const ra = Object.fromEntries(w.limits.map((l) => [l.id, l.Ra / 1000]));
    expect(ra['wall-yielding']).toBeCloseTo((2 * 50 * 0.1116 * (3.75 * 0.1116 + 2)) / 1.5, 2);
    expect(ra['wall-yielding']).toBeCloseTo(17.99, 2);
    expect(ra['wall-crippling']).toBeCloseTo((0.8 * 0.1116 ** 2 * 4.8 * SQRT_EFY) / 2, 2);
    expect(ra['wall-crippling']).toBeCloseTo(28.79, 2);
    expect(ra['wall-buckling']).toBeCloseTo((24 * 0.1116 ** 3 * SQRT_EFY) / (2 - 3 * 0.1116) / 1.67, 2);
    expect(ra['wall-buckling']).toBeCloseTo(14.44, 2);
  });

  it('along the chord (not at its end): 7.5 t, 1.6 t^2 and 48 t^3 (twice the end values of the crippling and buckling terms)', () => {
    const s = hssSection(2, 1, 0.065);
    const w = hssWallBearing(s, 50, 1, false);
    const rn = Object.fromEntries(w.limits.map((l) => [l.id, l.Rn / 1000]));
    const t = 0.06045;
    expect(rn['wall-yielding']).toBeCloseTo(2 * 50 * t * (7.5 * t + 1), 3);
    expect(rn['wall-crippling']).toBeCloseTo(1.6 * t * t * (1 + 3 * 0.5) * SQRT_EFY, 3);
    expect(rn['wall-buckling']).toBeCloseTo((48 * t ** 3 * SQRT_EFY) / (2 - 3 * t), 3);
    // end crippling with lb / H <= 0.2 uses J10-5a: 0.8 t^2 (1 + 3 lb/H)
    const short = hssWallBearing(s, 50, 0.4, true);
    expect(short.limits.find((l) => l.id === 'wall-crippling')!.Rn / 1000).toBeCloseTo(0.8 * t * t * (1 + 3 * 0.2) * SQRT_EFY, 3);
  });

  it('A1085 (design wall = nominal wall) is stronger than A500 of the same size; a bearing longer than the depth has no buckling term', () => {
    const a500 = hssWallBearing(hssSection(2, 1, 0.083), 50, 2, true);
    const a1085 = hssWallBearing(hssSection(2, 1, 0.083, 1), 50, 2, true);
    expect(a1085.t).toBe(0.083);
    expect(a1085.limits[0]!.Ra).toBeGreaterThan(a500.limits[0]!.Ra);
    expect(hssWallBearing(hssSection(2, 1, 0.083), 50, 3, true).limits.map((l) => l.id)).toEqual(['wall-yielding', 'wall-crippling']);
  });
});

/** The user's case: steel dual pitch, 30 psf snow, HSS 2x2 top chord, HSS 1x2 bottom chord (lightest wall), 2 in bearing, 2 in heel. */
function userCase(span = 252, snow = 30) {
  const loads = defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf: snow } : l));
  const out = runPipeline({
    templateId: 'dual-pitch',
    params: { material: 'steel', span, topChordSteelSize: '2x2', topChordSteelWall: '0.12', bottomChordSteelSize: '1x2', bottomChordSteelWall: '0.065', bearingWidth: 2, heelHeight: 2 },
    loads,
  });
  if (!out.ok) throw new Error(out.error);
  return out;
}

describe('steel truss bearing depends on what it sits on (the user case)', () => {
  const out = userCase();
  const on = (support?: BearingSupport) => runChecks(out.run, out.truss, { ...(out.steelJoints ? { steelJoints: out.steelJoints } : {}), ...(support ? { support } : {}) });

  it('the two supports carry the same reaction, 1,276 lb, on 1 x 2 in of contact', () => {
    const c = on();
    expect(c.bearing).toHaveLength(2);
    expect(c.bearing.every((b) => Math.abs(b.reaction - 1276) < 5 && b.length === 2 && b.thickness === 1 && b.truss === 'steel' && b.chordEnd)).toBe(true);
    expect(c.bearing[0]!.stress).toBeCloseTo(c.bearing[0]!.reaction / 2, 6);
  });

  it('on a steel beam nothing crushes: only the tube walls are checked, and they pass', () => {
    const c = on({ kind: 'steel-beam', label: 'steel' });
    const ids = c.bearing[0]!.limits.map((l) => l.id);
    expect(ids).toEqual(['wall-yielding', 'wall-crippling', 'wall-buckling']);
    expect(c.bearing.every((b) => b.ok)).toBe(true);
    expect(c.summary.issues.filter((i) => i.kind === 'bearing')).toHaveLength(0);
    expect(c.summary.headline).not.toMatch(/crush/);
    expect(c.bearing[0]!.allowable).toBe(Infinity);
    // buckling is the closest: 1,276 lb against 2,102 lb
    expect(c.bearing[0]!.limit.id).toBe('wall-buckling');
    expect(c.bearing[0]!.limit.allowable).toBeCloseTo(2102, -1);
    expect(c.bearing[0]!.ratio).toBeCloseTo(c.bearing[0]!.reaction / c.bearing[0]!.limit.allowable, 9);
  });

  it('on the default stud wall (SPF No. 2 plate) the plate crushes: 638 psi against 425 x Cb 1.375 = 584 psi, one problem for both ends, with the wall lumber named', () => {
    const support = walls.bearingSupportOf(out.run, out.truss, walls.defaultWallInput());
    expect(support).toMatchObject({ kind: 'plate', FcPerp: 425 });
    const c = on(support);
    const b = c.bearing[0]!;
    expect(b.limit.id).toBe('plate-crushing');
    expect(b.limit.demand).toBeCloseTo(b.reaction / 2, 6);
    expect(b.limit.allowable).toBeCloseTo(425 * (1 + 0.375), 6);
    const issues = c.summary.issues.filter((i) => i.kind === 'bearing');
    expect(issues).toHaveLength(1);
    expect(issues[0]!.text).toMatch(/^Bearing at joints 8 and 11 crushes the wall top plate \(Spruce-Pine-Fir No. 1\/No. 2, Fc,perp 425 psi\): 638 psi against 584 psi allowed/);
    expect(issues[0]!.text).toMatch(/bearing plate/);
    expect(issues[0]!.text).not.toMatch(/assumed/);
    expect(c.summary.headline).not.toMatch(/more problem/);
  });

  it('without a wall the SPF No. 2 plate is assumed, and the message says so', () => {
    const c = on();
    expect(c.bearingSupport).toMatchObject({ kind: 'plate', assumed: true });
    expect(c.summary.issues.find((i) => i.kind === 'bearing')!.text).toMatch(/plate is assumed/);
  });

  it('a stud wall of another lumber uses that lumber\'s Fc,perp: Douglas fir-larch 625 psi passes, hem-fir 405 psi fails at 405 x 1.375 = 557 psi', () => {
    const w = walls.defaultWallInput();
    w.stud.lumber = 'dfl-no2';
    const df = walls.bearingSupportOf(out.run, out.truss, w);
    expect(df).toMatchObject({ kind: 'plate', FcPerp: 625 });
    const ok = on(df);
    expect(ok.bearing.every((b) => b.ok)).toBe(true);
    expect(ok.bearing[0]!.limit.id).toBe('plate-crushing');
    expect(ok.bearing[0]!.limit.allowable).toBeCloseTo(625 * 1.375, 6);
    w.stud.lumber = 'hf-no2';
    const hf = on(walls.bearingSupportOf(out.run, out.truss, w));
    expect(hf.bearing.every((b) => !b.ok)).toBe(true);
    expect(hf.bearing[0]!.limit.allowable).toBeCloseTo(405 * 1.375, 6);
    expect(hf.summary.issues.find((i) => i.kind === 'bearing')!.text).toMatch(/Hem-Fir.*Fc,perp 405 psi/);
  });

  it('a wood beam is checked with its own Fc,perp (glulam 650 psi, Cb for the 1 in tube width), on 1 x 2 in of its width', () => {
    const w = walls.defaultWallInput();
    w.option = 'postBeam';
    w.postBeam.material = 'glulam';
    const sup = walls.bearingSupportOf(out.run, out.truss, w);
    expect(sup.kind).toBe('wood-beam');
    if (sup.kind !== 'wood-beam') return;
    expect(sup.FcPerp).toBe(650);
    const c = on(sup);
    const l = c.bearing[0]!.limits.find((x) => x.id === 'beam-crushing')!;
    expect(l.allowable).toBeCloseTo(650 * 1.375, 6);
    expect(l.demand).toBeCloseTo(c.bearing[0]!.reaction / (1 * Math.min(2, sup.width)), 6);
  });

  it('a steel post and beam wall gives a steel beam support; the beam web under the truss is the wall design\'s check (J10)', () => {
    const w = walls.defaultWallInput();
    w.option = 'postBeam';
    w.postBeam.system = 'steel';
    expect(walls.bearingSupportOf(out.run, out.truss, w)).toEqual({ kind: 'steel-beam', label: 'steel' });
    const d = walls.designWall(out.run, out.truss, w);
    expect(d.steelPostBeam!.recommended!.assembly.items.some((i) => i.id === 'truss-bearing-web')).toBe(true);
  });

  it('a heavy snow load fails the tube wall buckling: the limit state, the section and the fix are named (a longer bearing does not help)', () => {
    const heavy = userCase(252, 120);
    const c = runChecks(heavy.run, heavy.truss, { support: { kind: 'steel-beam', label: 'steel' } });
    const text = c.summary.issues.find((i) => i.kind === 'bearing')!.text;
    expect(c.bearing[0]!.ok).toBe(false);
    expect(text).toMatch(/^Bearing at joints 8 and 11: chord side wall compression buckling \(AISC 360-22 J10\.5/);
    expect(text).toMatch(/HSS 1x2x16ga A500C/);
    expect(text).toMatch(/lb reaction against .* lb allowed/);
    expect(text).toMatch(/stiffener or cap plate in the tube under the load, or use a heavier chord wall/);
    // J10.5 does not depend on the bearing length (lb <= H); yielding and crippling do and still pass here
    const longer = runChecks(heavy.run, heavy.truss, { bearingWidth: 2, support: { kind: 'steel-beam', label: 'steel' } });
    expect(longer.bearing[0]!.limit.id).toBe('wall-buckling');
  });
});

describe('wood truss bearing is unchanged by the support', () => {
  it('on a steel beam, a wood beam or a plate the bottom chord Fc,perp is what is checked (SPF No. 2: 425 psi)', () => {
    const o = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!o.ok) throw new Error(o.error);
    for (const support of [{ kind: 'steel-beam', label: 'steel' }, { kind: 'wood-beam', label: 'glulam', FcPerp: 650, cb: true, width: 3.125 }, { kind: 'plate', label: 'DF', FcPerp: 625 }] as BearingSupport[]) {
      const c = runChecks(o.run, o.truss, { support });
      for (const b of c.bearing) {
        expect(b.truss).toBe('wood');
        expect(b.limits.map((l) => l.id)).toEqual(['chord-crushing']);
        expect(b.allowable).toBe(425);
        expect(b.limit.ref).toBe('NDS 3.10');
      }
    }
    // a failing wood bearing says the wood chord crushes and names its grade
    const short = runChecks(o.run, o.truss, { bearingWidth: 1 });
    expect(short.summary.issues.find((i) => i.kind === 'bearing')!.text).toMatch(/^Bearing at joints 8 and 11 crushes the bottom chord \(Spruce-Pine-Fir No\. 1\/No\. 2, Fc,perp 425 psi\)/);
  });
});
