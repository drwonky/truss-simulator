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
import { memberSizeLabel } from '@/data/lumberLabel';
import { steelAdvisories, steelGoverning, steelStress } from '@/design/steel/check';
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
    if (ctx.steel && info.steel) {
      out[mc.member] = steelCalc(mc, info, ctx.steel, st, panel, combo.combo.label);
      continue;
    }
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

/** The worked AISC 360-22 ASD calculation of a steel member's governing station. */
function steelCalc(
  mc: MemberChecks['envelope'][number],
  info: { section: string; lumber: string; length: number; role: string; steel?: NonNullable<AnalysisRun['ctx']['members'][string]['steel']> },
  sc: NonNullable<ReturnType<typeof memberContext>['steel']>,
  st: Station,
  panel: boolean,
  comboLabel: string,
): MemberCalc {
  const { sec, grade } = info.steel!;
  const r = steelStress(sc, st.N, st.M, st.V, panel);
  const g = steelGoverning(sc, r, st.N);
  const L: string[] = [];
  const kips = (lb: number): string => nd(lb / 1000, 2);
  L.push(`${mc.name}  ${info.role === 'topChord' ? 'top chord' : info.role === 'bottomChord' ? 'bottom chord' : 'web'}, ${memberSizeLabel(info.section, info.lumber)}`);
  L.push(`${grade.label}: Fy = ${grade.Fy} ksi, Fu = ${grade.Fu} ksi${grade.typical ? ' (typical values, not a specification minimum)' : ''}; E = 29,000 ksi; t = ${nd(sec.t, 4)} in (design wall), nominal ${nd(sec.tNom, 4)} in`);
  L.push(`A = ${nd(sec.A, 3)} in2, Ix = ${nd(sec.Ix, 3)} in4, Iy = ${nd(sec.Iy, 3)} in4, Sx = ${nd(sec.Sx, 3)} in3, Zx = ${nd(sec.Zx, 3)} in3, rx = ${nd(sec.rx, 3)} in, ry = ${nd(sec.ry, 3)} in, J = ${nd(sec.J, 2)} in4`);
  L.push(`Governing load: ${comboLabel}. ASD: omega = 1.67 (yield, buckling, flexure, shear), 2.00 (tension rupture)`);
  L.push(`L = ${ftIn(info.length)}; in-plane K L = ${nd(sc.KLx, 1)} in; out-of-plane unbraced length Lb = ${nd(sc.KLy, 1)} in`);
  const c = sc.compression;
  L.push(`Compression (E3, E7): KL/r = ${nd(c.KLr, 1)} (${c.axis === 'x' ? 'in plane' : 'out of plane'}), Fe = pi2 E / (KL/r)2 = ${nd(c.Fe, 1)} ksi, Fcr = ${nd(c.Fcr, 2)} ksi, Ae = ${nd(c.Ae, 3)} in2 (${c.slender ? 'slender wall, E7 effective width' : 'walls not slender'}; b/t = ${nd(c.flangeLambda, 1)}, h/t = ${nd(c.webLambda, 1)}, lambda_r = ${nd(c.lambdaR, 1)}); Pn = Fcr Ae = ${kips(c.Pn * 1000)} kips, Pn/omega = ${kips(sc.Pc)} kips`);
  L.push(`Tension (D2): Pn = Fy Ag = ${nd(sc.tension.Pny, 1)} kips (yield, /1.67), Fu Ae = ${nd(sc.tension.Pnr, 1)} kips (rupture, /2.00); Pn/omega = ${kips(sc.Pt)} kips`);
  const f = sc.flexure;
  L.push(`Flexure (F7): Mp = Fy Zx = ${nd(f.Mp, 1)} kip-in; flange ${f.flangeClass}, web ${f.webClass}; limit state ${f.limit}; Mn = ${nd(f.Mn, 1)} kip-in; Mn/omega = ${nd(f.Mc, 1)} kip-in (Lp = ${nd(f.Lp, 0)} in, Lb = ${nd(f.Lb, 0)} in, Cb = 1)`);
  L.push(`Shear (G4): Aw = 2 h t = ${nd(sc.shear.Aw, 3)} in2, Cv2 = ${nd(sc.shear.Cv2, 3)}, Vn = 0.6 Fy Aw Cv2 = ${nd(sc.shear.Vn, 1)} kips; Vn/omega = ${kips(sc.Vc)} kips`);
  L.push(`Governing station x = ${nd(st.s, 1)} in${panel ? ' (panel point, no P-delta amplification)' : ''}: N = ${n0(st.N)} lb (${st.N >= 0 ? 'tension' : 'compression'}), M = ${n0(st.M)} in-lb, V = ${n0(st.V)} lb`);
  if (st.N < 0 && !panel) L.push(`B1 = Cm / (1 - alpha Pr / Pe1) with Cm = 1, alpha = 1.6, Pe1 = ${kips(sc.Pe1)} kips (in-plane Euler load)`);
  const Pc = st.N >= 0 ? sc.Pt : sc.Pc;
  L.push(`Pr/Pc = ${n0(Math.abs(st.N))}/${n0(Pc)} = ${ratio(Math.abs(st.N) / Pc)};  Mr/Mc = ${r.bending > 0 ? ratio(r.bending) : '0.00'} (Mc = ${n0(sc.Mc)} in-lb);  Vr/Vc = ${n0(Math.abs(st.V))}/${n0(sc.Vc)} = ${ratio(r.shear)}`);
  if (r.equation !== '') {
    const pr = Math.abs(st.N) / Pc;
    L.push(r.equation === 'H1-1a' ? `H1-1a: Pr/Pc + 8/9 (Mr/Mc) = ${ratio(pr + (8 / 9) * r.bending)}` : `H1-1b: Pr/(2 Pc) + Mr/Mc = ${ratio(pr / 2 + r.bending)}`);
  }
  for (const a of steelAdvisories(sc, st.N < 0, st.N > 0)) L.push(`Advisory: ${a}`);
  L.push(`Ratio = ${ratio(mc.ratio)}, governing check: ${g.label} (AISC 360-22 ${g.section}) -> ${mc.ok ? 'OK' : 'FAILS'}`);
  return { station: st, equation: r.equation === '' ? 'AISC 360' : `AISC 360 ${r.equation}`, lines: L };
}
