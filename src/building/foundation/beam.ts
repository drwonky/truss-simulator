/**
 * Continuous footing (grade beam with a stem wall) along a line of posts: an inverted T, a footing slab with a stem
 * wall on it, running under every post of the line. Model: a beam on an elastic (Winkler) foundation
 * (winkler.ts). The posts load it point by point (down, or up at a hold-down), the soil springs (modulus of subgrade
 * reaction by soil class) push back and carry compression only, its own weight is a uniform load, so uplift at one post
 * is held by the beam's own weight and by bending along the line. The analysis gives the soil pressure (bearing), the
 * moment and shear envelopes (longitudinal bars and stirrups) and the pressure on the footing slab (transverse
 * flexure: plain concrete when it passes, the same footing minimums as a strip).
 *
 * The footing also works as the footing tie of ASCE 7-22 12.13 in SDC D to F.
 */
import type { BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, comboName, lrfdCombos, evaluate, sumLoads, type ComboLoad } from './combos';
import { COVER, PHI, bar, devLength, flexureAs, flexureCapacity, maxSoilPressure, minSteelBeam, oneWayVc, oneWayVcWithStirrups, plainFlexureCapacity, plainShearCapacity } from './codes';
import { plainEffectiveThickness } from './codes2';
import { barGroup, barLabel, check, connectorNeeds, cuYd, highSeismic, maxRatio, minimum, slidingResistance, spliceAllowance, type Ctx } from './common';
import { meshNodes, solveWinkler, type WinklerResult } from './winkler';
import type { BarGroup, FoundationCheck, FootingDesign, SizeSetBy } from './types';

const STIRRUP = { size: 3, area: 0.11 * 2, db: 0.375 };
/** Footing extends this far past the end posts, in. */
export const BEAM_OVERHANG = 12;
/** Cover to the stem's side bars and the top: formed concrete, #5 and smaller (ACI 318-19 20.5.1.3.1), in. */
const COVER_STEM = 1.5;
const BAR_COST = 150;
/** Modulus of subgrade reaction, pci, per psf of allowable bearing: k = 40 x 3 x qa (Bowles) in these units. */
export const SUBGRADE_PER_PSF = 0.0212;

export interface BeamInput {
  id: string;
  label: string;
  /** Posts on the line (at least two). */
  points: BaseReactionPoint[];
  connectors: FoundationConnector[];
}

/** The combinations evaluated at every post, laid out by combination: arrays indexed by post. */
interface ComboSet {
  name: string;
  dFac: number;
  hasLateral: boolean;
  fx: number[];
  fy: number[];
  fz: number[];
  mx: number[];
  my: number[];
}

function transpose(per: ComboLoad[][]): ComboSet[] {
  const n = per[0]?.length ?? 0;
  const out: ComboSet[] = [];
  for (let k = 0; k < n; k++) {
    const c0 = per[0]![k]!;
    out.push({
      name: comboName(c0),
      dFac: c0.dFac,
      hasLateral: c0.hasLateral,
      fx: per.map((p) => p[k]!.fx),
      fy: per.map((p) => p[k]!.fy),
      fz: per.map((p) => p[k]!.fz),
      mx: per.map((p) => p[k]!.mx),
      my: per.map((p) => p[k]!.my),
    });
  }
  return out;
}

interface Sec {
  area: number;
  ig: number;
  wPlf: number;
}

function section(b: number, bw: number, t: number, H: number): Sec {
  const aF = b * t;
  const aS = bw * (H - t);
  const area = aF + aS;
  const yb = (aF * (t / 2) + aS * (t + (H - t) / 2)) / area;
  const ig = (b * t ** 3) / 12 + aF * (yb - t / 2) ** 2 + (bw * (H - t) ** 3) / 12 + aS * (t + (H - t) / 2 - yb) ** 2;
  return { area, ig, wPlf: (area * 150) / 144 };
}

interface Flange {
  t: number;
  plain: boolean;
  size: number;
  spacing: number;
  as: number;
  d: number;
}

interface Cand {
  b: number;
  bw: number;
  H: number;
  t: number;
  flange?: Flange;
  checks: FoundationCheck[];
  pass: boolean;
  nBot: number;
  nTop: number;
  size: number;
  sTie: number;
  weightLb: number;
  volIn3: number;
  cost: number;
  /** Soil pressure along the line, for the notes. */
  qMax: number;
}

export function designBeam(inp: BeamInput, ctx: Ctx): FootingDesign {
  const input = ctx.input;
  const min = ctx.min;
  const alongX = Math.abs(inp.points[0]!.x - inp.points[inp.points.length - 1]!.x) >= Math.abs(inp.points[0]!.y - inp.points[inp.points.length - 1]!.y);
  const pts = inp.points.slice().sort((a, b) => (alongX ? a.x - b.x : a.y - b.y));
  const s = pts.map((p) => (alongX ? p.x : p.y));
  const L = s[s.length - 1]! - s[0]! + 2 * BEAM_OVERHANG;
  const xp = s.map((v) => v - s[0]! + BEAM_OVERHANG);
  const spans = s.slice(1).map((v, i) => v - s[i]!);
  const lSpan = Math.max(...spans);
  const need = connectorNeeds(inp.connectors, pts.map((p) => p.id));
  const postW = Math.max(6, need.footprint.width, need.footprint.length);
  const ln = Math.max(12, lSpan - postW);
  const trib = xp.map((_, i) => ((i > 0 ? xp[i]! - xp[i - 1]! : BEAM_OVERHANG) + (i < xp.length - 1 ? xp[i + 1]! - xp[i]! : BEAM_OVERHANG)) / 2);
  const mesh = meshNodes([0, ...xp, L], 8);
  const postNode = xp.map((x) => mesh.index.get(x)!);
  const ks = input.subgradeModulus > 0 ? input.subgradeModulus : SUBGRADE_PER_PSF * ctx.qa;
  const Ec = 57000 * Math.sqrt(ctx.fc);

  // Loads of the posts, every load type present at any post filled in so the combinations line up.
  const types = new Set<string>();
  for (const p of pts) for (const k of Object.keys(p.loads)) types.add(k);
  const anyRev = pts.some((p) => p.loadsReversed);
  const fill = (l: LoadsByType | undefined, like: LoadsByType): LoadsByType => {
    const o: LoadsByType = {};
    for (const k of types) o[k as keyof LoadsByType] = { ...(l?.[k as keyof LoadsByType] ?? like[k as keyof LoadsByType] ?? { fx: 0, fy: 0, fz: 0 }) };
    return o;
  };
  const filled = pts.map((p) => fill(p.loads, {}));
  const filledRev = pts.map((p, i) => (anyRev ? { ...filled[i]!, ...fill(p.loadsReversed, filled[i]!) } : undefined));
  const asdSets = transpose(pts.map((_, i) => evaluate(asdCombos(ctx.sds), filled[i]!, filledRev[i])));
  const lrfdSets = transpose(pts.map((_, i) => evaluate(lrfdCombos(ctx.sds), filled[i]!, filledRev[i])));
  const perp = (c: ComboSet, i: number): number => (alongX ? Math.abs(c.fy[i]!) : Math.abs(c.fx[i]!));
  const mAxis = (c: ComboSet, i: number): number => (alongX ? Math.abs(c.mx[i]!) : Math.abs(c.my[i]!));

  const solve = (set: ComboSet, b: number, bw: number, t: number, H: number): WinklerResult | null => {
    const sec = section(b, bw, t, H);
    return solveWinkler({
      xs: mesh.xs,
      ei: 0.5 * Ec * sec.ig,
      kb: ks * b,
      point: postNode.map((node, i) => ({ node, p: -set.fz[i]! })),
      w: (set.dFac * sec.wPlf) / 12,
    });
  };

  /** Pressure under the footing at the posts, psf, including the tilt from the lateral load across the line. */
  const pressureAt = (set: ComboSet, r: WinklerResult, b: number, H: number): { psf: number; node: number } => {
    let best = { psf: 0, node: 0 };
    r.q.forEach((q, n) => {
      const v = (q / b) * 144;
      if (v > best.psf) best = { psf: v, node: n };
    });
    for (let i = 0; i < pts.length; i++) {
      const q = r.q[postNode[i]!]!;
      const mt = perp(set, i) * H + mAxis(set, i);
      if (mt <= 0 || q <= 0) continue;
      const p = q * trib[i]!;
      const v = maxSoilPressure(p, b, trib[i]!, mt / p, 0);
      if (v > best.psf) best = { psf: v, node: postNode[i]! };
    }
    return best;
  };

  const pickFlange = (b: number, bw: number, quPsi: number, t0: number, H: number): Flange | undefined => {
    const p = (b - bw) / 2;
    if (p < min.projection) return undefined;
    const mu = 12 * quPsi * (p * p) / 2;
    const vu = (x: number): number => 12 * quPsi * Math.max(0, p - x);
    for (let t = t0; t <= 12 && t <= H - 4; t += 1) {
      const he = plainEffectiveThickness(t);
      if (p <= t && mu <= plainFlexureCapacity(ctx.fc, 12, he) && vu(he) <= plainShearCapacity(ctx.fc, 12, he)) return { t, plain: true, size: 0, spacing: 0, as: 0, d: 0 };
    }
    for (let t = Math.max(t0, 10); t <= 36 && t <= H - 4; t += 1) {
      for (const size of [3, 4, 5, 6]) {
        const db = bar(size).db;
        const d = t - COVER - db / 2;
        const asReq = Math.max(flexureAs(mu, 12, d, ctx.fc), 0.0018 * 12 * t);
        if (!Number.isFinite(asReq)) continue;
        let spacing = Math.min(Math.min(3 * t, 18), Math.floor((12 * bar(size).area) / asReq));
        if (spacing < 4) continue;
        spacing = Math.max(4, spacing);
        const asProv = (12 * bar(size).area) / spacing;
        const vcap = PHI.shear * oneWayVc(ctx.fc, asProv / (12 * d), 12, d);
        const ld = devLength(size, ctx.fc, spacing - db, COVER);
        if (vu(d) <= vcap && ld <= p - COVER) return { t, plain: false, size, spacing, as: asProv, d };
      }
    }
    return undefined;
  };

  const evalCand = (b: number, bw: number, H: number): Cand => {
    const base = { b, bw, H, t: min.thickness, checks: [] as FoundationCheck[], pass: false, nBot: 2, nTop: 2, size: 4, sTie: 12, weightLb: 0, volIn3: 0, cost: Infinity, qMax: 0 };
    let t = min.thickness;
    let flange: Flange | undefined;
    let strengthSolutions: { set: ComboSet; r: WinklerResult }[] = [];
    let qLast = 0;
    let asdChecks: FoundationCheck[] = [];
    for (let iter = 0; iter < 4; iter++) {
      if (H < t + 4) return { ...base, t, checks: [minimum('beam-depth', 'Total depth at least the footing thickness plus 4 in', 'IRC 2024 R403.1.4', t + 4, H, 'in')] };
      const sec = section(b, bw, t, H);
      const wBeam = (sec.wPlf * L) / 12;
      // ---- ASD: bearing, uplift, sliding
      const checks: FoundationCheck[] = [];
      let q = { d: 0, name: '', node: 0 };
      let unsolved = false;
      let upD = 0;
      let upC = 1;
      let upName = '';
      let upR = -Infinity;
      let sl = { d: 0, c: 1, name: '' };
      let slR = -Infinity;
      for (const c of asdSets) {
        const r = solve(c, b, bw, t, H);
        if (!r) {
          unsolved = true;
          q = { d: Infinity, name: comboName0(c), node: 0 };
          continue;
        }
        const pr = pressureAt(c, r, b, H);
        if (pr.psf > q.d) q = { d: pr.psf, name: comboName0(c), node: pr.node };
        const net = c.fz.reduce((a, v) => a + v, 0);
        if (net > 0) {
          const cap = c.dFac * wBeam;
          const ratio = cap > 0 ? net / cap : Infinity;
          if (ratio > upR) {
            upR = ratio;
            upD = net;
            upC = cap;
            upName = comboName0(c);
          }
        }
        if (c.hasLateral) {
          const hx = c.fx.reduce((a, v) => a + v, 0);
          const hy = c.fy.reduce((a, v) => a + v, 0);
          const hh = Math.hypot(hx, hy);
          const nn = Math.max(0, -net + c.dFac * wBeam);
          const cap = slidingResistance(input, { n: nn, area: b * L, faceWidth: L, bottomDepth: H - input.reveal, topDepth: 0 });
          const rr = cap > 0 ? hh / cap : hh > 0 ? Infinity : 0;
          if (rr > slR) {
            slR = rr;
            sl = { d: hh, c: cap, name: comboName0(c) };
          }
        }
      }
      checks.push(check('bearing', 'Soil bearing under the footing (Winkler beam: post loads, footing weight, tilt from the lateral load)', 'IBC 2024 1806.1; ASCE 7-22 2.4', q.d, ctx.qa, 'psf', q.name, `${b} in wide, k = ${ks.toFixed(0)} pci${unsolved ? ' (a case lost all contact)' : ''}`));
      if (upD > 0) checks.push(check('uplift', 'Net uplift of the whole line against 0.6D of the footing (local uplift is held by the weight along the line and the bending checks)', 'ASCE 7-22 2.4.1 combinations 7 and 8', upD, upC, 'lb', upName));
      if (sl.d > 0) checks.push(check('sliding', 'Sliding of the whole line (friction or cohesion, plus passive on its side)', 'IBC 2024 1806.3', sl.d, sl.c, 'lb', sl.name));
      asdChecks = checks;
      qLast = q.d;
      if (!checks.every((x) => x.ok)) return { ...base, t, checks, qMax: q.d };

      // ---- Strength: moments and shears of the beam, pressure on the slab
      strengthSolutions = [];
      let quPsi = 0;
      for (const c of lrfdSets) {
        const r = solve(c, b, bw, t, H);
        if (!r) return { ...base, t, checks: [...checks, minimum('beam-contact', 'Soil contact under the factored loads', 'ASCE 7-22 2.3', 1, 0, 'springs')] };
        strengthSolutions.push({ set: c, r });
        r.q.forEach((qq) => {
          quPsi = Math.max(quPsi, qq / b);
        });
        for (let i = 0; i < pts.length; i++) {
          const qq = r.q[postNode[i]!]!;
          const mt = perp(c, i) * H + mAxis(c, i);
          if (mt > 0 && qq > 0) quPsi = Math.max(quPsi, qq / b + (6 * mt) / (trib[i]! * b * b));
        }
      }
      flange = pickFlange(b, bw, quPsi, t, H);
      if (!flange) return { ...base, t, checks: [...checks, minimum('flange', 'Footing slab (transverse flexure and shear) passes at some thickness', 'ACI 318-19 Ch. 13, Ch. 14', 1, 0, '')], qMax: q.d };
      if (flange.t === t) break;
      t = flange.t;
    }
    if (!flange || flange.t !== t) return { ...base, t, checks: [...asdChecks, minimum('flange', 'Footing slab thickness settles', '', 1, 0, '')] };
    const sec = section(b, bw, t, H);

    // Envelopes of the strength cases.
    let mPos = 0;
    let mNeg = 0;
    let mPosName = '';
    let mNegName = '';
    for (const { set, r } of strengthSolutions) {
      for (const m of r.m) {
        if (m > mPos) {
          mPos = m;
          mPosName = comboName0(set);
        }
        if (-m > mNeg) {
          mNeg = -m;
          mNegName = comboName0(set);
        }
      }
    }
    const shearAt = (d: number): { v: number; name: string } => {
      let best = { v: 0, name: '' };
      for (const { set, r } of strengthSolutions) {
        r.xmid.forEach((xm, e) => {
          const nearest = Math.min(...xp.map((x) => Math.abs(xm - x)));
          if (nearest >= postW / 2 + d && r.v[e]! > best.v) best = { v: r.v[e]!, name: comboName0(set) };
        });
      }
      return best;
    };

    // Longitudinal bars (the same size top and bottom), stirrups.
    let choice: Cand | undefined;
    const topRoom = bw - 2 * (COVER_STEM + STIRRUP.db);
    for (const size of [4, 5, 6, 7]) {
      const dbar = bar(size).db;
      const dBot = H - COVER - STIRRUP.db - dbar / 2;
      const dTop = H - COVER_STEM - STIRRUP.db - dbar / 2;
      const d = Math.min(dBot, dTop);
      if (d < 6) continue;
      const asBot = Math.max(flexureAs(mPos, bw, dBot, ctx.fc), minSteelBeam(ctx.fc, bw, dBot));
      const asTop = Math.max(flexureAs(mNeg, b, dTop, ctx.fc), minSteelBeam(ctx.fc, bw, dTop));
      if (!Number.isFinite(asBot) || !Number.isFinite(asTop)) continue;
      const nBot = Math.max(2, Math.ceil(asBot / bar(size).area));
      const nTop = Math.max(2, Math.ceil(asTop / bar(size).area));
      const gap = Math.max(1, dbar);
      const nTopMax = Math.floor((topRoom - dbar) / (dbar + gap)) + 1;
      const nBotMax = Math.floor((b - 2 * (COVER + STIRRUP.db) - dbar) / (dbar + gap)) + 1;
      if (nTop > nTopMax || nBot > nBotMax) continue;
      const asB = nBot * bar(size).area;
      const asT = nTop * bar(size).area;
      const vs0 = shearAt(d);
      const vuD = vs0.v;
      const rho = asB / (bw * dBot);
      const vc = oneWayVcWithStirrups(ctx.fc, rho, bw, d);
      const vsReq = Math.max(0, vuD / PHI.shear - vc);
      const avFyt = STIRRUP.area * ctx.fy;
      const avMinPerS = Math.max((0.75 * Math.sqrt(ctx.fc) * bw) / ctx.fy, (50 * bw) / ctx.fy);
      const sMinSteel = STIRRUP.area / avMinPerS;
      const sShear = vsReq > 0 ? (avFyt * d) / vsReq : Infinity;
      const sMaxCode = vsReq > 4 * Math.sqrt(ctx.fc) * bw * d ? Math.min(d / 4, 12) : Math.min(d / 2, 24);
      let sTie = Math.min(sMinSteel, sShear, sMaxCode);
      if (highSeismic(ctx)) sTie = Math.min(sTie, 12, Math.min(b, H) / 2);
      const sProv = Math.max(3, Math.floor(sTie));
      const vs = (avFyt * d) / sProv;
      const vn = PHI.shear * (vc + vs);
      const ch: FoundationCheck[] = [];
      ch.push(check('beam-flexure', 'Flexure along the footing, bottom bars (sagging, compression in the stem)', 'ACI 318-19 22.3; Winkler moments', mPos, flexureCapacity(asB, bw, dBot, ctx.fc), 'in-lb', mPosName, `${nBot} ${barLabel(size)} bottom`));
      ch.push(check('beam-flexure-top', 'Flexure along the footing, top bars (hogging at the posts and over uplift)', 'ACI 318-19 22.3; Winkler moments', mNeg, flexureCapacity(asT, b, dTop, ctx.fc), 'in-lb', mNegName, `${nTop} ${barLabel(size)} top`));
      ch.push(minimum('min-steel', 'Minimum flexural steel, top and bottom', 'ACI 318-19 9.6.1.2', minSteelBeam(ctx.fc, bw, Math.min(dBot, dTop)), Math.min(asB, asT), 'in2'));
      ch.push(check('beam-shear', `Shear at d from the post face with #3 stirrups`, 'ACI 318-19 9.5.1, 22.5.1, 22.5.10', vuD, vn, 'lb', vs0.name, `#3 closed stirrups at ${sProv} in`));
      ch.push(check('shear-limit', 'Vs not more than 8 sqrt(fc\') bw d', 'ACI 318-19 22.5.1.2', vs, 8 * Math.sqrt(ctx.fc) * bw * d, 'lb'));
      ch.push(minimum('min-stirrups', 'Minimum shear reinforcement Av/s', 'ACI 318-19 9.6.3.4', avMinPerS, STIRRUP.area / sProv, 'in2/in'));
      ch.push(check('stirrup-spacing', 'Maximum stirrup spacing', 'ACI 318-19 9.7.6.2.2', sProv, sMaxCode, 'in'));
      ch.push(minimum('long-steel', 'Continuous longitudinal bars: at least 2 #4 (IRC R403.1.3 seismic footing reinforcement; IBC 1905.6.2 item 3)', 'IRC 2024 R403.1.3; IBC 2024 1905.6.2', 2 * bar(4).area, Math.min(asB, asT), 'in2', `${nBot} ${barLabel(size)} bottom, ${nTop} ${barLabel(size)} top`));
      if (highSeismic(ctx)) {
        ch.push(minimum('seismic-dimension', 'Footing tie: smallest dimension at least ln / 20 (not more than 18 in)', 'ACI 318-19 18.13.3 (as recalled, see docs)', Math.min(ln / 20, 18), Math.min(b, H), 'in'));
        ch.push(check('seismic-ties', 'Closed ties at most the smaller of half the smallest dimension and 12 in', 'ACI 318-19 18.13.3 (as recalled, see docs)', sProv, Math.min(12, Math.min(b, H) / 2), 'in'));
      }
      const pass = ch.every((x) => x.ok);
      const lenBar = L - 2 * COVER;
      const ld = devLength(size, ctx.fc, 3, COVER);
      const perBar = lenBar + spliceAllowance(lenBar, ld);
      const tieLen = 2 * (bw - 2 * COVER_STEM) + 2 * (H - COVER - COVER_STEM) + 6;
      const wLong = ((nBot + nTop) * perBar * bar(size).lbPerFt) / 12;
      const wTie = ((Math.floor(L / sProv) + 1) * tieLen * bar(STIRRUP.size).lbPerFt) / 12;
      const wFl = flange.plain ? 0 : (Math.floor(L / flange.spacing) + 1) * (b - 2 * COVER) * bar(flange.size).lbPerFt / 12;
      const weightLb = wLong + wTie + wFl;
      const volIn3 = sec.area * L;
      const cand: Cand = { b, bw, H, t, flange, checks: [], pass, nBot, nTop, size, sTie: sProv, weightLb, volIn3, cost: volIn3 + BAR_COST * weightLb, qMax: qLast };
      cand.checks = [...asdChecks, ...ch];
      if (pass && (!choice || !choice.pass || cand.cost < choice.cost)) choice = cand;
      else choice ??= cand;
    }
    if (!choice) return { ...base, t, flange, checks: [...asdChecks, minimum('eff-depth', 'Effective depth at least 6 in with room for the bars', 'ACI 318-19 13.3.1.2', 6, H - COVER - 1, 'in')], qMax: qLast };
    return choice;
  };

  const hMin = Math.max(input.frostDepth + input.reveal, need.embedment + COVER, min.thickness + 4);
  const bMin = Math.max(min.width, min.stem + 2 * min.projection);
  let best: Cand | undefined;
  const hRef = Math.max(Math.ceil(hMin), 30);
  for (let b = bMin; b <= 72; b += 2) {
    // A width that fails soil bearing, sliding or uplift even with a deep, stiff footing is skipped at once.
    if (b > bMin && evalCand(b, min.stem, hRef).checks.some((x) => !x.ok && ['bearing', 'sliding', 'uplift'].includes(x.id))) continue;
    if (best && (b * min.thickness + min.stem * (Math.ceil(hMin) - min.thickness)) * L >= best.cost) break;
    const acc: { found?: Cand } = {};
    for (let bw = min.stem; bw <= Math.min(14, b - 2 * min.projection); bw += 2) {
      if (acc.found) break;
      for (let H = Math.ceil(hMin); H <= 60; H += H < 36 ? 1 : 2) {
        const c = evalCand(b, bw, H);
        if (c.pass) {
          acc.found = c;
          break;
        }
      }
    }
    if (acc.found && (!best || acc.found.cost < best.cost)) best = acc.found;
  }
  const failed = !best;
  const fin = best ?? evalCand(72, min.stem, 60);
  const { b, bw, H, t } = fin;
  const flange = fin.flange;
  const checks = fin.checks.slice();
  const bottom = H - input.reveal;
  checks.push(minimum('irc-width', `Footing width at least ${min.width} in`, 'IRC 2024 R403.1.1', min.width, b, 'in'));
  checks.push(minimum('irc-thickness', `Footing thickness at least ${min.thickness} in`, min.source, min.thickness, t, 'in'));
  checks.push(minimum('stem-width', `Stem wall at least ${min.stem} in thick`, min.stemSource, min.stem, bw, 'in'));
  checks.push(minimum('projection', `Projection beyond the stem at least ${min.projection} in`, 'IRC 2024 R403.1.1', min.projection, (b - bw) / 2, 'in'));
  checks.push(minimum('frost', 'Bottom of footing below grade at least the frost depth', 'IRC 2024 R403.1.4', input.frostDepth, bottom, 'in'));
  checks.push(minimum('embed', 'Depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', need.embedment + COVER, H, 'in', need.labels.join('; ')));
  if (flange) {
    const proj = (b - bw) / 2;
    if (flange.plain) checks.push(check('projection-max', 'Projection not more than the thickness (plain footing slab)', 'IRC 2024 R403.1.1', proj, t, 'in'));
    else checks.push(minimum('slab-steel', 'Transverse bars in the footing slab (plain concrete does not carry the cantilever)', 'ACI 318-19 13.2.7, 7.6.1.1', 0.0018 * 12 * t, flange.as, 'in2/ft', `${barLabel(flange.size)} at ${flange.spacing} in`));
  }

  // What set the size.
  const widthWhyOf = (): string => {
    if (failed) return 'no width passes';
    if (b <= bMin) return `minimum width (${min.source}, ${min.width} in)`;
    const smaller = evalCand(b - 2, bw, H);
    const bad = smaller.checks.filter((x) => !x.ok && !x.isMinimum).sort((x, y) => y.ratio - x.ratio)[0];
    return bad ? (bad.id === 'bearing' ? 'soil bearing under the post loads' : bad.id === 'sliding' ? 'sliding' : bad.id === 'uplift' ? 'uplift' : 'flexure and shear of the footing slab') : 'least concrete: a narrower footing would need a thicker slab or a deeper stem';
  };
  const depthWhyOf = (): string => {
    if (failed) return 'no depth passes';
    if (H <= Math.ceil(hMin)) return input.frostDepth + input.reveal >= need.embedment + COVER ? `frost depth (IRC R403.1.4) plus ${input.reveal} in above grade` : 'anchor embedment plus cover';
    const shallower = evalCand(b, bw, H - 1);
    const bad = shallower.checks.filter((x) => !x.ok && !x.isMinimum).sort((x, y) => y.ratio - x.ratio)[0];
    return bad ? (bad.id.startsWith('beam-flexure') ? 'flexure along the footing between and over the posts' : bad.id === 'beam-shear' ? 'shear along the footing' : bad.name.toLowerCase()) : 'bar spacing';
  };
  const widthWhy = widthWhyOf();
  const depthWhy = depthWhyOf();
  const slabWhy = t <= min.thickness ? `minimum (${min.source}, ${min.thickness} in)` : flange?.plain ? 'flexure, shear or projection of the plain slab' : 'transverse flexure and development of the slab bars';
  const sizeSetBy: SizeSetBy = {
    width: widthWhy,
    depth: depthWhy,
    text: `Size set by: width ${b} in set by ${widthWhy}; slab thickness ${t} in set by ${slabWhy}; total depth ${H} in (stem ${H - t} in, ${bw} in thick) set by ${depthWhy}.`,
  };

  const bars: BarGroup[] = [];
  const ld = devLength(fin.size, ctx.fc, 3, COVER);
  const barLen = L - 2 * COVER;
  const perBar = barLen + spliceAllowance(barLen, ld);
  bars.push(barGroup('B1', 'Longitudinal, bottom', fin.size, fin.nBot, perBar));
  bars.push(barGroup('B2', 'Longitudinal, top (in the stem)', fin.size, fin.nTop, perBar));
  const tieLen = 2 * (bw - 2 * COVER_STEM) + 2 * (H - COVER - COVER_STEM) + 6;
  bars.push(barGroup('S1', 'Closed stirrups', 3, Math.floor(L / fin.sTie) + 1, tieLen, fin.sTie));
  if (flange && !flange.plain) bars.push(barGroup('T1', 'Transverse, bottom of the slab', flange.size, Math.floor(L / flange.spacing) + 1, b - 2 * COVER, flange.spacing));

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
    width: b,
    length: L,
    depth: t,
  };
  const loads: LoadsByType = sumLoads(pts.map((p) => p.loads));
  const bars0 = bars.reduce((tt, g) => tt + g.weightLb, 0);
  return {
    id: inp.id,
    label: inp.label,
    kind: 'grade-beam',
    sizeSetBy,
    carries: pts.map((p) => p.id),
    shape,
    dims: { width: b, length: L, thickness: t, bottomBelowGrade: bottom, stemHeight: H - t, stemWidth: bw, totalDepth: H },
    plain: !!flange?.plain,
    concreteCuYd: cuYd(section(b, bw, t, H).area * L),
    bars,
    rebarLb: bars0,
    reinforcement: `${fin.nBot} ${barLabel(fin.size)} bottom, ${fin.nTop} ${barLabel(fin.size)} top, #3 closed stirrups at ${fin.sTie} in${flange?.plain ? ', plain slab' : `, ${barLabel(flange?.size ?? 4)} at ${flange?.spacing ?? 12} in across`}`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: need.footprint,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !failed,
    notes: [
      `Beam on an elastic foundation (Winkler): subgrade modulus ${ks.toFixed(0)} pci${input.subgradeModulus > 0 ? '' : ' from the allowable bearing (k = 40 x 3 x qa, Bowles)'}, springs in compression only, posts as point loads, footing weight uniform, footing stiffness 0.5 Ec Ig.`,
      `Inverted T: footing ${b} x ${t} in, stem ${bw} x ${(H - t).toFixed(0)} in, top of the stem ${input.reveal} in above grade; ${pts.length} posts at ${spans.map((v) => Math.round((v / 12) * 10) / 10).join(', ')} ft.`,
      'It ties the posts together along the line, so it also serves as the footing tie of ASCE 7-22 12.13 in SDC D to F.',
      'Base moments about the line are carried as a tilt of the soil pressure over each post\'s tributary length; moments in the plane of the line and the torsion of the footing are not carried.',
    ],
  };
}

const comboName0 = (c: { name: string }): string => c.name;
