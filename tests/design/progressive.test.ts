import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import type { PipelineInput } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { combinedStressIndex, memberAllowables, runProgressive, runProgressiveAll, DEFAULT_BOLT_SPEC, type BoltSpec } from '@/design';
import { splitLoads } from '@/design/progressive';
import type { AnalysisLoad } from '@/model/types';
import type { ProgressiveAnalysis } from '@/design';
import { memberName } from '@/model/numbering';
import { builtInTemplates } from '@/templates';

const weak: BoltSpec = { diameter: 0.5, perPiece: 1, plateThickness: 0.25 };

function run(input: Partial<PipelineInput> & { templateId?: string } = {}) {
  const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), ...input });
  if (!out.ok) throw new Error(out.error);
  return out;
}

const heavySnow = (psf: number) => defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf } : l));

describe('progressive failure: Fink, bolted 1/2 in x 1', () => {
  const out = run({ connection: 'bolted', bolt: weak });
  const seq = out.progressive.envelope;

  it('the first failure is a heel at about 38% of the load: its bolts crush the wood', () => {
    expect(out.progressive.envelope.combo).toBe('D+S');
    const first = seq.events[0]!;
    expect(first.kind).toBe('joint');
    expect(first.node).toMatch(/^heel/);
    expect(out.truss.joints.find((j) => j.node === first.node)?.isHeel).toBe(true);
    expect(first.atLoadFactor).toBeGreaterThan(0.37);
    expect(first.atLoadFactor).toBeLessThan(0.4);
    // 1/lambda is the joint ratio of the ordinary bolt check
    const check = out.joints!.envelope.find((c) => c.node === first.node)!;
    expect(first.atLoadFactor).toBeCloseTo(1 / check.ratio, 9);
    expect(first.reason).toBe('bolts crush the wood: 2,642 lb vs 1,014 lb');
    expect(first.cause).toBe('crush');
    expect(first.members.map((m) => memberName(out.truss, m))).toEqual(['C5-6', 'C6-7']);
  });

  it('then boards break and more joints let go until what is left is a mechanism: collapse', () => {
    expect(seq.events.length).toBeGreaterThan(3);
    expect(seq.events.length).toBeLessThanOrEqual(25);
    expect(seq.events.some((e) => e.kind === 'member')).toBe(true);
    expect(seq.status).toBe('collapse');
    expect(seq.collapse).toBe('mechanism');
    for (const e of seq.events) {
      expect(e.atLoadFactor).toBeGreaterThan(0);
      expect(e.atLoadFactor).toBeLessThanOrEqual(1);
      expect(e.members.length).toBeGreaterThan(0);
      for (const m of e.members) expect(out.truss.members.some((x) => x.id === m)).toBe(true);
    }
    // never goes back down
    for (let i = 1; i < seq.events.length; i++) expect(seq.events[i]!.atLoadFactor).toBeGreaterThanOrEqual(seq.events[i - 1]!.atLoadFactor);
  });

  it('a member break is on the member, with the point and the distance along it, and reads like "bending: CSI 31.8"', () => {
    const brk = seq.events.find((e) => e.kind === 'member')!;
    const m = out.truss.members.find((x) => x.id === brk.members[0])!;
    const a = out.truss.nodes.find((n) => n.id === m.start)!;
    const b = out.truss.nodes.find((n) => n.id === m.end)!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    expect(brk.s).toBeGreaterThanOrEqual(0);
    expect(brk.s).toBeLessThanOrEqual(len + 1e-6);
    const t = brk.s! / len;
    expect(brk.at!.x).toBeCloseTo(a.x + (b.x - a.x) * t, 4);
    expect(brk.at!.y).toBeCloseTo(a.y + (b.y - a.y) * t, 4);
    expect(brk.reason).toMatch(/^bending: CSI \d+(\.\d)?$/);
    expect(brk.cause).toBe('bending');
  });

  it('is deterministic', () => {
    const again = run({ connection: 'bolted', bolt: weak });
    expect(JSON.stringify(again.progressive)).toBe(JSON.stringify(out.progressive));
  });

  it('with 2 bolts the heel holds longer (lambda = 0.76) but the chain is the same', () => {
    const two = run({ connection: 'bolted', bolt: { ...weak, perPiece: 2 } }).progressive.envelope;
    expect(two.events[0]!.atLoadFactor).toBeCloseTo(0.76, 2);
    expect(two.events[0]!.kind).toBe('joint');
    expect(two.status).toBe('collapse');
  });

  it('only the shown combination is followed: every combination that solved has an entry', () => {
    for (const c of out.run.combos) if (c.outcome.ok) expect(out.progressive.byCombo[c.combo.id]).toBeDefined();
  });
});

describe('progressive failure: nothing fails', () => {
  it('default bolted Fink (5/8 in x 3) has no events up to the full load', () => {
    const out = run({ connection: 'bolted', bolt: DEFAULT_BOLT_SPEC });
    expect(out.progressive.envelope).toEqual({ events: [], status: 'stable', combo: null });
    for (const a of Object.values(out.progressive.byCombo)) expect(a).toEqual({ events: [], status: 'stable' });
  });

  it('the plated default Fink has none either', () => {
    expect(run().progressive.envelope.events).toEqual([]);
  });
});

describe('progressive failure: members only (truss plates)', () => {
  it('a very high snow load breaks a board: no joint events with plates', () => {
    const out = run({ loads: heavySnow(200) });
    const seq = out.progressive.envelope;
    expect(seq.events.length).toBeGreaterThan(0);
    expect(seq.events.every((e) => e.kind === 'member')).toBe(true);
    const first = seq.events[0]!;
    expect(first.reason).toMatch(/^bending: CSI \d/);
    expect(first.atLoadFactor).toBeGreaterThan(0.1);
    expect(first.atLoadFactor).toBeLessThan(0.3);
    expect(first.atLoadFactor).toBeCloseTo(0.22, 2);
  });

  it('the first member failure is where the stress index reaches 1 (the member table, using the largest axial and bending stress, is at least that)', () => {
    const out = run({ loads: heavySnow(200) });
    const combo = out.run.combos.find((c) => c.combo.id === 'D+S')!;
    const first = out.progressive.byCombo['D+S']!.events[0]!;
    const info = out.run.ctx.members[first.members[0]!]!;
    const row = combo.members.find((m) => m.member === first.members[0])!;
    const a = memberAllowables(info, out.truss.spacing, combo.combo.CD);
    // at lambda x full load the worst station has CSI = 1; the row's maxima (possibly from other stations) cannot be lower
    const csi = combinedStressIndex(row.fa * first.atLoadFactor, row.fb * first.atLoadFactor, a);
    expect(csi).toBeGreaterThanOrEqual(0.9999);
    expect(csi).toBeLessThan(1.15);
    expect(combinedStressIndex(row.fa, row.fb, a)).toBeGreaterThan(1);
  });

  it('overhang tails snapping off leave the truss standing (stable, with events)', () => {
    const out = run({ templateId: 'howe', params: { overhang: 72 } });
    const seq = out.progressive.envelope;
    expect(seq.events.length).toBeGreaterThan(0);
    expect(seq.status).toBe('stable');
    expect(seq.collapse).toBeUndefined();
    for (const e of seq.events) expect(e.kind).toBe('member');
  });
});

describe('progressive failure: mechanism and limits', () => {
  it('a failure that leaves a mechanism ends the analysis as a collapse; the cap also does', () => {
    const out = run({ connection: 'bolted', bolt: weak });
    const combo = out.run.combos.find((c) => c.combo.id === 'D+S')!.combo;
    const full = runProgressive({ run: out.run, truss: out.truss, combo, bolt: weak });
    expect(full.collapse).toBe('mechanism');
    const capped = runProgressive({ run: out.run, truss: out.truss, combo, bolt: weak, maxEvents: 1 });
    expect(capped.events).toHaveLength(1);
    expect(capped).toMatchObject({ status: 'collapse', collapse: 'cascade' });
  });

  it('what lets go falls: members that lose every connection to a support are listed', () => {
    const out = run({ connection: 'bolted', bolt: weak });
    const fallen = out.progressive.envelope.events.flatMap((e) => e.fallen ?? []);
    expect(fallen.length).toBeGreaterThan(0);
  });

  it('runs on every built-in template, bolted and plated, without throwing; each result is well formed', () => {
    for (const t of builtInTemplates) {
      for (const bolted of [true, false]) {
        const out = run({ templateId: t.id, ...(bolted ? { connection: 'bolted' as const, bolt: weak } : {}) });
        const results: ProgressiveAnalysis[] = Object.values(out.progressive.byCombo);
        for (const a of results) {
          expect(['stable', 'collapse']).toContain(a.status);
          if (a.status === 'collapse') expect(a.events.length).toBeGreaterThan(0);
          for (const e of a.events) {
            expect(e.atLoadFactor, `${t.id} ${bolted}`).toBeLessThanOrEqual(1);
            if (!bolted) expect(e.kind).toBe('member');
          }
        }
      }
    }
  });

  it('runProgressiveAll agrees with runProgressive per combination', () => {
    const out = run({ connection: 'bolted', bolt: weak });
    const all = runProgressiveAll(out.run, out.truss, weak);
    for (const c of out.run.combos) {
      if (!c.outcome.ok) continue;
      expect(all.byCombo[c.combo.id]).toEqual(runProgressive({ run: out.run, truss: out.truss, combo: c.combo, bolt: weak }));
    }
  });
});

describe('member stress check', () => {
  it('allowable stresses: SPF No. 2 2x4, CD 1.15: Fb = 875 x 1.15 x 1.5 x Cr 1.15, Ft = 450 x 1.15 x 1.5, Fc = 1150 x 1.15 x 1.15', () => {
    const out = run();
    const info = out.run.ctx.members['TCL.1']!;
    const a = memberAllowables(info, 24, 1.15);
    expect(a.Fb).toBeCloseTo(875 * 1.15 * 1.5 * 1.15, 6);
    expect(a.Ft).toBeCloseTo(450 * 1.15 * 1.5, 6);
    expect(a.Fc).toBeCloseTo(1150 * 1.15 * 1.15, 6);
    // no repetitive-member increase for wide spacing
    expect(memberAllowables(info, 48, 1.15).Fb).toBeCloseTo(875 * 1.15 * 1.5, 6);
  });

  it('combined stress index: tension is linear, compression squares the axial term', () => {
    const a = { Fb: 1000, Ft: 500, Fc: 800 };
    expect(combinedStressIndex(250, 500, a)).toBeCloseTo(0.5 + 0.5, 12);
    expect(combinedStressIndex(-400, 500, a)).toBeCloseTo(0.25 + 0.5, 12);
    expect(combinedStressIndex(0, 0, a)).toBe(0);
  });
});

describe('splitting the loads of a broken element', () => {
  const total = (loads: AnalysisLoad[], el: string): number =>
    loads.reduce((s, l) => (l.kind === 'distributed' && l.element === el ? s + ((l.wStart + l.wEnd) / 2) * ((l.b ?? 0) - (l.a ?? 0)) : s), 0);

  it('keeps every load: a ramp over part of the element is cut into two ramps with the same total', () => {
    const loads: AnalysisLoad[] = [
      { kind: 'distributed', element: 'E', direction: 'projected', wStart: 2, wEnd: 8, a: 10, b: 70 },
      { kind: 'elementPoint', element: 'E', at: 20, fx: 0, fy: -100 },
      { kind: 'elementPoint', element: 'E', at: 60, fx: 0, fy: -50 },
      { kind: 'nodal', node: 'n', fx: 1, fy: 2 },
      { kind: 'distributed', element: 'other', direction: 'global', wStart: 1, wEnd: 1 },
    ];
    const out = splitLoads(loads, 'E', 80, 40, 'E/a', 'E/b');
    const before = ((2 + 8) / 2) * 60;
    expect(total(out, 'E/a') + total(out, 'E/b')).toBeCloseTo(before, 9);
    expect(total(out, 'E')).toBe(0);
    // the ramp is continuous across the cut: 2 + 6 x 30/60 = 5
    const a = out.find((l) => l.kind === 'distributed' && l.element === 'E/a');
    const b = out.find((l) => l.kind === 'distributed' && l.element === 'E/b');
    expect(a).toMatchObject({ wStart: 2, wEnd: 5, a: 10, b: 40 });
    expect(b).toMatchObject({ wStart: 5, wEnd: 8, a: 0, b: 30 });
    // point loads go to the side they are on, measured from that side's own end i
    expect(out.find((l) => l.kind === 'elementPoint' && l.element === 'E/a')).toMatchObject({ at: 20, fy: -100 });
    expect(out.find((l) => l.kind === 'elementPoint' && l.element === 'E/b')).toMatchObject({ at: 20, fy: -50 });
    // loads on other elements and nodes are untouched
    expect(out.filter((l) => l.kind === 'nodal')).toHaveLength(1);
    expect(out.filter((l) => l.kind === 'distributed' && l.element === 'other')).toHaveLength(1);
  });
});
