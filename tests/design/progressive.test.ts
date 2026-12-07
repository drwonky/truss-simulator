import { describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import type { PipelineInput } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { checkMembers, checkStress, demand, failureLoadFactor, memberContext, memberGeometry, memberStations, runProgressive, runProgressiveAll, DEFAULT_BOLT_SPEC, type BoltSpec } from '@/design';
import { splitLoads } from '@/design/progressive';
import type { AnalysisLoad, ElementResult } from '@/model/types';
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
    // The two mirror-image heels tie (ratios equal to ~1e-14), so either may go first.
    expect([['C1-2', 'C2-3'], ['C5-6', 'C6-7']]).toContainEqual(first.members.map((m) => memberName(out.truss, m)));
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
    expect(first.atLoadFactor).toBeCloseTo(0.228, 3);
  });

  it('the first member failure is the load factor at which the full member check (the Checks tab) reaches use = 1', () => {
    const out = run({ loads: heavySnow(200) });
    const combo = out.run.combos.find((c) => c.combo.id === 'D+S')!;
    const first = out.progressive.byCombo['D+S']!.events[0]!;
    const id = first.members[0]!;
    const info = out.run.ctx.members[id]!;
    const geom = memberGeometry(out.run, out.truss)[id]!;
    const els = (combo.outcome as { elements: ElementResult[] }).elements
      .filter((e) => e.member === id)
      .map((el) => ({ el, s0: out.run.ctx.elements[el.element]!.sStart }));
    const stations = memberStations(els);
    const ctx = memberContext(info, out.truss.spacing, combo.combo.CD, geom, demand(info, geom, stations));
    const lambda = Math.min(...stations.map((p) => failureLoadFactor(info, ctx, p)));
    expect(first.atLoadFactor).toBeCloseTo(lambda, 6);
    // and the Checks tab says the same member is overstressed at full load
    const check = checkMembers(out.run, out.truss).envelope.find((m) => m.member === id)!;
    expect(check.ok).toBe(false);
    expect(check.ratio).toBeGreaterThan(1);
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

describe('failure sequence and the Checks tab agree', () => {
  it('the plated default Fink passes the member checks and nothing fails; 45 psf snow fails them and a board breaks below the full load', () => {
    const ok = run();
    expect(checkMembers(ok.run, ok.truss).envelope.every((m) => m.ok)).toBe(true);
    expect(ok.progressive.envelope.events).toEqual([]);
    const heavy = run({ loads: heavySnow(45) });
    expect(checkMembers(heavy.run, heavy.truss).envelope.some((m) => !m.ok)).toBe(true);
    const first = heavy.progressive.envelope.events[0]!;
    expect(first.kind).toBe('member');
    expect(first.atLoadFactor).toBeLessThan(1);
    expect(first.atLoadFactor).toBeGreaterThan(0.8);
  });

  it('the load factor is exactly the member use reaching 1: scaling the stresses by it gives use 1', () => {
    const out = run({ loads: heavySnow(100) });
    const combo = out.run.combos.find((c) => c.combo.id === 'D+S')!;
    const geom = memberGeometry(out.run, out.truss);
    const id = 'TCL.2';
    const info = out.run.ctx.members[id]!;
    const els = (combo.outcome as { elements: ElementResult[] }).elements
      .filter((e) => e.member === id)
      .map((el) => ({ el, s0: out.run.ctx.elements[el.element]!.sStart }));
    const stations = memberStations(els);
    const ctx = memberContext(info, out.truss.spacing, combo.combo.CD, geom[id]!, demand(info, geom[id]!, stations));
    const worst = stations.reduce((a, p) => (failureLoadFactor(info, ctx, p) < failureLoadFactor(info, ctx, a) ? p : a));
    const lambda = failureLoadFactor(info, ctx, worst);
    expect(lambda).toBeLessThan(1);
    const scaled = { ...worst, N: worst.N * lambda, M: worst.M * lambda, V: worst.V * lambda };
    const r = checkStress(info, ctx, scaled.N, scaled.M, scaled.V, scaled.s <= 1e-6 || scaled.s >= info.length - 1e-6);
    expect(Math.max(r.combined, r.shear)).toBeCloseTo(1, 6);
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
