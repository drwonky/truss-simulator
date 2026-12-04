/**
 * Worked calculation of each member's governing check, with the numbers substituted into the
 * ANSI/TPI 1 / NDS 2024 equations. It re-derives the governing stress state with the same functions
 * the Checks tab uses (member.ts), so the numbers match the member table by construction.
 */
import { getLumberValues } from '@/data';
import { lumberLabel } from '@/data/lumberLabel';
import type { AnalysisRun } from '@/analysis/types';
import type { ElementResult, TrussModel } from '@/model/types';
import {
  checkStress,
  demand,
  isPanelPoint,
  memberContext,
  memberGeometry,
  memberStations,
  nominalWidth,
  PLAIN_GEOM,
  MAX_SLENDERNESS,
  type MemberChecks,
  type Station,
} from '@/design/member';
import { ftIn, n0, n2, n3, nd, ratio } from './format';

export interface MemberCalc {
  /** Station (distance along the member, in) that gives the highest combined stress, with its forces. */
  station: Station;
  /** Equation set that governs the interaction: 'tension + bending', 'compression + bending', 'bending'. */
  equation: string;
  lines: string[];
}

const times = (...v: number[]): string => v.map((x) => (x >= 100 ? n0(x) : nd(x, 2))).join(' x ');

/** Calculation sheets for every member's governing check, keyed by member id. */
export function memberCalcs(run: AnalysisRun, truss: TrussModel, checks: MemberChecks): Record<string, MemberCalc> {
  const geom = memberGeometry(run, truss);
  const out: Record<string, MemberCalc> = {};
  for (const mc of checks.envelope) {
    const combo = run.combos.find((c) => c.combo.id === mc.combo);
    const info = run.ctx.members[mc.member];
    if (!combo || !info || !combo.outcome.ok) continue;
    const g = geom[mc.member] ?? PLAIN_GEOM;
    const els: { el: ElementResult; s0: number }[] = [];
    for (const e of combo.outcome.elements) if (e.member === mc.member) els.push({ el: e, s0: run.ctx.elements[e.element]?.sStart ?? 0 });
    const stations = memberStations(els);
    const all: Station[] = [...stations];
    for (const { el, s0 } of els) {
      all.push({ s: s0, N: el.axialI, M: el.momentI, V: el.shearI }, { s: s0 + el.length, N: el.axialJ, M: el.momentJ, V: el.shearJ });
    }
    const ctx = memberContext(info, truss.spacing, combo.combo.CD, g, demand(info, g, stations));
    let best: Station | null = null;
    let bestR = -Infinity;
    for (const p of all) {
      const r = checkStress(info, ctx, p.N, p.M, p.V, isPanelPoint(info, p.s));
      if (r.combined > bestR + 1e-12) {
        bestR = r.combined;
        best = p;
      }
    }
    const st: Station = best ?? { s: 0, N: 0, M: 0, V: 0 };
    const panel = isPanelPoint(info, st.s);
    const r = checkStress(info, ctx, st.N, st.M, st.V, panel);
    const v = ctx.vals;
    const base = getLumberValues(info.lumber, nominalWidth(info));
    const fa = st.N / info.A;
    const fb = Math.abs(st.M) / info.S;
    const fv = (1.5 * Math.abs(st.V)) / info.A;
    const web = info.role === 'web';
    const L: string[] = [];
    L.push(`${mc.name}  ${info.role === 'topChord' ? 'top chord' : info.role === 'bottomChord' ? 'bottom chord' : 'web'}, ${info.section} ${lumberLabel(info.lumber)}`);
    L.push(`L = ${ftIn(info.length)} (${nd(info.length, 2)} in), b x d = ${n2(info.b)} x ${n2(info.d)} in, A = ${n2(info.A)} in2, S = ${n3(info.S)} in3, E = ${n0(info.E)} psi`);
    L.push(`Governing load: ${combo.combo.label}, CD = ${nd(v.CD, 2)}.  CM = Ct = Ci = CL = 1 (dry, normal temperature, not incised, fully braced)`);
    L.push(`Reference values (psi): Fb ${n0(base.Fb ?? 0)}, Ft ${n0(base.Ft ?? 0)}, Fc ${n0(base.Fc ?? 0)}, Fv ${n0(base.Fv ?? 0)}, Emin ${n0(base.Emin ?? 0)}`);
    L.push(`Fb* = Fb CD CF Cr Km = ${times(base.Fb ?? 0, v.CD, v.CFb, v.CrFb, ctx.Km)} = ${n0(ctx.Fb)} psi`);
    L.push(`Ft' = Ft CD CF Cr = ${times(base.Ft ?? 0, v.CD, v.CFt, v.CrOther)} = ${n0(v.Ft)} psi`);
    L.push(`Fc* = Fc CD CF Cr = ${times(base.Fc ?? 0, v.CD, v.CFc, v.CrOther)} = ${n0(v.FcStar)} psi`);
    L.push(`Fv' = Fv CD = ${times(base.Fv ?? 0, v.CD)} = ${n0(v.Fv)} psi`);
    L.push(`K = ${n2(mc.K)}, L' = K L = ${n2(mc.K)} x ${nd(info.length, 1)} = ${nd(ctx.effectiveLength, 1)} in${web ? ' (webs: K = 0.8)' : ''}`);
    L.push(`L'/d = ${nd(ctx.slenderness, 1)} (limit ${MAX_SLENDERNESS} for compression members)${web ? ', larger of in-plane and out-of-plane' : ''}`);
    L.push(`CT = ${nd(ctx.CT, 3)}, E'min = Emin Cr CT = ${n0(ctx.Emin)} psi, Km = ${nd(ctx.Km, 2)}`);
    L.push(`FcE = 0.822 E'min / (L'/d)^2 = ${n0(ctx.FcE)} psi (in plane: ${n0(ctx.FcE1)} psi)`);
    L.push(`CP = ${nd(ctx.CP, 3)} (c = 0.8), Fc' = Fc* CP = ${n0(v.FcStar)} x ${nd(ctx.CP, 3)} = ${n0(v.FcStar * ctx.CP)} psi`);
    L.push(`Governing station x = ${nd(st.s, 1)} in${panel ? ' (panel point)' : ''}: N = ${n0(st.N)} lb (${st.N >= 0 ? 'tension' : 'compression'}), M = ${n0(st.M)} in-lb, V = ${n0(st.V)} lb`);
    L.push(`fa = N/A = ${n0(Math.abs(fa))} psi, fb = M/S = ${n0(fb)} psi, fv = 1.5 V/A = ${n0(fv)} psi`);
    let equation: string;
    if (fa > 0) {
      equation = 'tension + bending';
      L.push(`E7.3-5: ft/Ft' + fb/Fb* = ${n0(fa)}/${n0(v.Ft)} + ${n0(fb)}/${n0(ctx.Fb)} = ${ratio(fa / v.Ft + fb / ctx.Fb)}`);
      L.push(`E7.3-6: (fb - ft)/Fb' = (${n0(fb)} - ${n0(fa)})/${n0(ctx.Fb)} = ${ratio((fb - fa) / ctx.Fb)}`);
    } else if (fa < 0) {
      equation = 'compression + bending';
      const fc = -fa;
      L.push(`E7.3-2: fc/Fc' = ${n0(fc)}/${n0(v.FcStar * ctx.CP)} = ${ratio(r.compression)}`);
      if (panel) {
        L.push(`E7.3-7 at a panel point (Fc' = Fc*, no amplification): (fc/Fc*)^2 + fb/Fb* = (${n0(fc)}/${n0(v.FcStar)})^2 + ${n0(fb)}/${n0(ctx.Fb)} = ${ratio((fc / v.FcStar) ** 2 + fb / ctx.Fb)}`);
      } else {
        L.push(`E7.3-7: (fc/Fc')^2 + fb/[Fb'(1 - fc/FcE)] = (${n0(fc)}/${n0(v.FcStar * ctx.CP)})^2 + ${n0(fb)}/[${n0(ctx.Fb)} (1 - ${n0(fc)}/${n0(ctx.FcE1)})] = ${ratio(r.combined)}`);
      }
    } else {
      equation = 'bending';
      L.push(`Bending: fb/Fb* = ${n0(fb)}/${n0(ctx.Fb)} = ${ratio(r.bending)}`);
    }
    L.push(`Shear (E7.3-8): fv/Fv' = ${n0(fv)}/${n0(v.Fv)} = ${ratio(r.shear)}`);
    const slender = mc.compressed && ctx.slenderness > MAX_SLENDERNESS ? `, slenderness L'/d ${nd(ctx.slenderness, 1)} exceeds ${MAX_SLENDERNESS}` : '';
    L.push(`CSI = ${ratio(mc.csi)}, governing check: ${mc.mode}${slender}, use = ${ratio(mc.ratio)} -> ${mc.ok ? 'OK' : 'FAILS'}`);
    out[mc.member] = { station: st, equation, lines: L };
  }
  return out;
}
