/**
 * Grade beam along a line of posts. Model (one of the two the task allowed, chosen for being the simplest
 * honest one): a reinforced concrete beam that bears continuously on the soil, loaded upward by a uniform
 * soil reaction (rigid beam, reaction = post loads / beam length) and downward by the posts, treated as a
 * continuous beam on the posts with the ACI 318-19 6.5.2 approximate moment coefficient wu ln^2 / 10 (wu ln^2 / 8
 * for a single span) at the posts and between them. The top of the beam is the top of the concrete (the
 * reveal above grade) and its bottom is at least the frost depth below grade. Stirrups are always provided.
 */
import type { BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, comboName, evaluate, lrfdCombos, sumLoads } from './combos';
import { COVER, PHI, bar, devLength, flexureAs, flexureCapacity, minSteelBeam, oneWayVcWithStirrups } from './codes';
import { barGroup, barLabel, check, connectorNeeds, cuYd, highSeismic, maxRatio, minimum, slidingResistance, spliceAllowance, type Ctx } from './common';
import type { BarGroup, FoundationCheck, FootingDesign } from './types';

const T30 = Math.tan((30 * Math.PI) / 180);
const STIRRUP = { size: 3, area: 0.11 * 2, db: 0.375 };
/** Beam extends this far past the end posts, in. */
export const BEAM_OVERHANG = 12;

export interface BeamInput {
  id: string;
  label: string;
  /** Posts on the line (at least two). */
  points: BaseReactionPoint[];
  connectors: FoundationConnector[];
}

interface BeamChoice {
  b: number;
  h: number;
  size: number;
  n: number;
  d: number;
  s: number;
  checks: FoundationCheck[];
  pass: boolean;
}

export function designBeam(inp: BeamInput, ctx: Ctx): FootingDesign {
  const input = ctx.input;
  const alongX = Math.abs(inp.points[0]!.x - inp.points[inp.points.length - 1]!.x) >= Math.abs(inp.points[0]!.y - inp.points[inp.points.length - 1]!.y);
  const pts = inp.points.slice().sort((a, b) => (alongX ? a.x - b.x : a.y - b.y));
  const s = pts.map((p) => (alongX ? p.x : p.y));
  const L = s[s.length - 1]! - s[0]! + 2 * BEAM_OVERHANG;
  const spans = s.slice(1).map((v, i) => v - s[i]!);
  const lSpan = Math.max(...spans);
  const need = connectorNeeds(inp.connectors, pts.map((p) => p.id));
  const postW = Math.max(6, need.footprint.width, need.footprint.length);
  const ln = Math.max(12, lSpan - postW);
  const multi = pts.length >= 3;

  const sumAs = sumLoads(pts.map((p) => p.loads));
  const anyRev = pts.some((p) => p.loadsReversed);
  const sumRev = anyRev ? sumLoads(pts.map((p) => ({ ...p.loads, ...p.loadsReversed }))) : undefined;
  const asd = evaluate(asdCombos(ctx.sds), sumAs, sumRev);
  const lrfd = evaluate(lrfdCombos(ctx.sds), sumAs, sumRev);

  // Tributary length of each post for uplift.
  const trib = pts.map((_, i) => {
    const left = i > 0 ? (s[i]! - s[i - 1]!) / 2 : BEAM_OVERHANG;
    const right = i < pts.length - 1 ? (s[i + 1]! - s[i]!) / 2 : BEAM_OVERHANG;
    return left + right;
  });
  const perPost = pts.map((p) => evaluate(asdCombos(ctx.sds), p.loads, p.loadsReversed));

  const evalAt = (b: number, h: number): BeamChoice => {
    const db = h - input.reveal;
    const wBeamPlf = (b * h * 150) / 144;
    const wBeam = (wBeamPlf * L) / 12;
    const checks: FoundationCheck[] = [];
    // Bearing.
    let q = { d: 0, name: '' };
    for (const c of asd) {
      const p = -c.fz + c.dFac * wBeam;
      if (p <= 0) continue;
      const v = (p / (b * L)) * 144;
      if (v > q.d) q = { d: v, name: comboName(c) };
    }
    checks.push(check('bearing', 'Soil bearing under the beam (beam weight included)', 'IBC 2024 1806.1; ASCE 7-22 2.4', q.d, ctx.qa, 'psf', q.name, `${b} in wide`));
    // Uplift at each post.
    const wedgePlf = input.soilWedge ? (db * db * T30 * input.soilUnitWeight) / 144 : 0;
    let up = { d: 0, c: 1, name: '', id: '' };
    let upR = -Infinity;
    pts.forEach((p, i) => {
      for (const c of perPost[i]!) {
        if (c.fz <= 0) continue;
        const cap = c.dFac * ((wBeamPlf + wedgePlf) * (trib[i]! / 12));
        const r = cap > 0 ? c.fz / cap : Infinity;
        if (r > upR) {
          upR = r;
          up = { d: c.fz, c: cap, name: comboName(c), id: p.id };
        }
      }
    });
    if (up.d > 0) checks.push(check('uplift', `Uplift at ${up.id} against 0.6D of the beam over its tributary length`, 'ASCE 7-22 2.4.1 combinations 7 and 8', up.d, up.c, 'lb', up.name));
    // Sliding of the whole line.
    let sl = { d: 0, c: 1, name: '' };
    let slR = -Infinity;
    for (const c of asd) {
      if (!c.hasLateral) continue;
      const hh = Math.hypot(c.fx, c.fy);
      const n = Math.max(0, -c.fz + c.dFac * wBeam);
      const cap = slidingResistance(input, { n, area: b * L, faceWidth: L, bottomDepth: db, topDepth: 0 });
      const r = cap > 0 ? hh / cap : hh > 0 ? Infinity : 0;
      if (r > slR) {
        slR = r;
        sl = { d: hh, c: cap, name: comboName(c) };
      }
    }
    if (sl.d > 0) checks.push(check('sliding', 'Sliding of the beam (friction or cohesion, plus passive on its side)', 'IBC 2024 1806.3', sl.d, sl.c, 'lb', sl.name));
    if (!checks.every((c) => c.ok)) return { b, h, size: 5, n: 2, d: 0, s: 12, checks, pass: false };

    // Strength: reaction wu per in, moment and shear.
    let wuMax = 0;
    let wuName = '';
    for (const c of lrfd) {
      const w = Math.max(0, -c.fz) / L;
      if (w > wuMax) {
        wuMax = w;
        wuName = comboName(c);
      }
    }
    const mu = (wuMax * ln * ln) / (multi ? 10 : 8);
    const vuFace = ((multi ? 1.15 : 1) * wuMax * ln) / 2;
    let choice: BeamChoice | undefined;
    for (const size of [5, 6, 7, 8]) {
      const dbar = bar(size).db;
      const d = h - COVER - STIRRUP.db - dbar / 2;
      if (d < 6) continue;
      const asReq = Math.max(flexureAs(mu, b, d, ctx.fc), minSteelBeam(ctx.fc, b, d));
      if (!Number.isFinite(asReq)) continue;
      const n = Math.max(2, Math.ceil(asReq / bar(size).area));
      const clear = (b - 2 * (COVER + STIRRUP.db) - n * dbar) / (n - 1);
      if (clear < Math.max(1, dbar)) continue;
      const asProv = n * bar(size).area;
      const rho = asProv / (b * d);
      const vc = oneWayVcWithStirrups(ctx.fc, rho, b, d);
      const vuD = Math.max(0, vuFace - wuMax * d);
      const vsReq = Math.max(0, vuD / PHI.shear - vc);
      const avFyt = STIRRUP.area * ctx.fy;
      const avMinPerS = Math.max((0.75 * Math.sqrt(ctx.fc) * b) / ctx.fy, (50 * b) / ctx.fy);
      const sMinSteel = STIRRUP.area / avMinPerS;
      const sShear = vsReq > 0 ? (avFyt * d) / vsReq : Infinity;
      const sMaxCode = vsReq > 4 * Math.sqrt(ctx.fc) * b * d ? Math.min(d / 4, 12) : Math.min(d / 2, 24);
      let sTie = Math.min(sMinSteel, sShear, sMaxCode);
      if (highSeismic(ctx)) sTie = Math.min(sTie, 12, Math.min(b, h) / 2);
      const sProv = Math.max(3, Math.floor(sTie));
      const vs = (avFyt * d) / sProv;
      const vn = PHI.shear * (vc + vs);
      const ch: FoundationCheck[] = [];
      ch.push(check('flexure', 'Flexure at the posts and between them (wu ln2 / 10, top and bottom bars)', 'ACI 318-19 6.5.2, 9.5.2, 22.3', mu, flexureCapacity(asProv, b, d, ctx.fc), 'in-lb', wuName, `${n} ${barLabel(size)} top and bottom`));
      ch.push(minimum('min-steel', 'Minimum flexural steel', 'ACI 318-19 9.6.1.2', minSteelBeam(ctx.fc, b, d), asProv, 'in2'));
      ch.push(check('shear', 'Shear at d from the post face with #3 stirrups', 'ACI 318-19 9.5.1, 22.5.1, 22.5.10', vuD, vn, 'lb', wuName, `#3 closed stirrups at ${sProv} in`));
      ch.push(check('shear-limit', 'Vs not more than 8 sqrt(fc\') b d', 'ACI 318-19 22.5.1.2', vs, 8 * Math.sqrt(ctx.fc) * b * d, 'lb'));
      ch.push(minimum('min-stirrups', 'Minimum shear reinforcement Av/s', 'ACI 318-19 9.6.3.4', avMinPerS, STIRRUP.area / sProv, 'in2/in'));
      ch.push(check('stirrup-spacing', 'Maximum stirrup spacing', 'ACI 318-19 9.7.6.2.2', sProv, sMaxCode, 'in'));
      if (highSeismic(ctx)) {
        ch.push(minimum('seismic-dimension', 'Grade beam tie: smallest dimension at least ln / 20 (not more than 18 in)', 'ACI 318-19 18.13.3 (as recalled, see docs)', Math.min(ln / 20, 18), Math.min(b, h), 'in'));
        ch.push(check('seismic-ties', 'Closed ties at most the smaller of half the smallest dimension and 12 in', 'ACI 318-19 18.13.3 (as recalled, see docs)', sProv, Math.min(12, Math.min(b, h) / 2), 'in'));
      }
      const pass = ch.every((x) => x.ok);
      choice = { b, h, size, n, d, s: sProv, checks: ch, pass };
      if (pass) break;
    }
    if (!choice) return { b, h, size: 8, n: 2, d: 0, s: 12, checks: [...checks, minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, h - COVER - 1, 'in')], pass: false };
    return { ...choice, checks: [...checks, ...choice.checks], pass: choice.pass };
  };

  const hMin = Math.max(input.frostDepth + input.reveal, need.embedment + COVER, 12);
  let best: BeamChoice | undefined;
  let bestVol = Infinity;
  for (let b = 12; b <= 60; b += 2) {
    for (let h = Math.ceil(hMin); h <= 60; h += 1) {
      if (b * h >= bestVol) break;
      const c = evalAt(b, h);
      if (c.pass) {
        best = c;
        bestVol = b * h;
        break;
      }
    }
  }
  const fin = best ?? evalAt(60, 60);
  const checks = fin.checks.slice();
  checks.push(minimum('frost', 'Bottom of beam below grade at least the frost depth', 'IRC 2024 R403.1.4', input.frostDepth, fin.h - input.reveal, 'in'));
  checks.push(minimum('embed', 'Beam depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', need.embedment + COVER, fin.h, 'in', need.labels.join('; ')));

  const bars: BarGroup[] = [];
  const ld = devLength(fin.size, ctx.fc, 3, COVER);
  const barLen = L - 2 * COVER;
  const perBar = barLen + spliceAllowance(barLen, ld);
  bars.push(barGroup('B1', 'Longitudinal, bottom', fin.size, fin.n, perBar));
  bars.push(barGroup('B2', 'Longitudinal, top', fin.size, fin.n, perBar));
  const tieLen = 2 * (fin.b - 2 * COVER) + 2 * (fin.h - 2 * COVER) + 6;
  bars.push(barGroup('S1', 'Closed stirrups', 3, Math.floor(L / fin.s) + 1, tieLen, fin.s));

  const a = pts[0]!;
  const z = pts[pts.length - 1]!;
  const dirX = alongX ? Math.sign(z.x - a.x) || 1 : 0;
  const dirY = alongX ? 0 : Math.sign(z.y - a.y) || 1;
  const shape: FootingShape = {
    id: inp.id,
    kind: 'grade-beam',
    x0: a.x - dirX * BEAM_OVERHANG,
    y0: a.y - dirY * BEAM_OVERHANG,
    x1: z.x + dirX * BEAM_OVERHANG,
    y1: z.y + dirY * BEAM_OVERHANG,
    width: fin.b,
    length: L,
    depth: fin.h,
  };
  const loads: LoadsByType = sumLoads(pts.map((p) => p.loads));
  const bars0 = bars.reduce((t, g) => t + g.weightLb, 0);
  return {
    id: inp.id,
    label: inp.label,
    kind: 'grade-beam',
    carries: pts.map((p) => p.id),
    shape,
    dims: { width: fin.b, length: L, thickness: fin.h, bottomBelowGrade: fin.h - input.reveal, stemHeight: 0, stemWidth: fin.b, totalDepth: fin.h },
    plain: false,
    concreteCuYd: cuYd(fin.b * fin.h * L),
    bars,
    rebarLb: bars0,
    reinforcement: `${fin.n} ${barLabel(fin.size)} top and bottom, #3 closed stirrups at ${fin.s} in`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: need.footprint,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !!best,
    notes: [
      'Model: beam bearing continuously on the soil under the posts; uniform soil reaction; posts as supports; wu ln2 / 10 (ln2 / 8 for a single span).',
      `Top of the beam ${input.reveal} in above grade; ${pts.length} posts at ${spans.map((v) => Math.round(v / 12 * 10) / 10).join(', ')} ft.`,
      'Base moments at the posts are not carried into the beam (pinned post bases assumed).',
    ],
  };
}
