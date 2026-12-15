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
import { COVER, PHI, bar, devLength, flexureAs, flexureCapacity, minSteelFooting, oneWayVc, oneWayVcWithStirrups, plainFlexureCapacity, plainShearCapacity } from './codes';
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
/** Vertical dowels between the footing and a stem poured on it, in: IRC 2024 R403.1.3.1 (#4 at not more than 4 ft). */
const DOWEL_SPACING = 48;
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

/** A length of the footing that needs stirrups (Vu above phi Vc), from x0 to x1 along the line, in. */
interface StirrupZone {
  x0: number;
  x1: number;
  spacing: number;
  vu: number;
  name: string;
  sMax: number;
  count: number;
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
  zones: StirrupZone[];
  whyBot: string;
  whyTop: string;
  stirrupLen: number;
  phiVc: number;
  weightLb: number;
  volIn3: number;
  cost: number;
  /** Soil pressure along the line, for the notes. */
  qMax: number;
  /** Share of the governing soil pressure that is the tilt of the whole line (0 to 1). */
  tilt: number;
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
  const need = connectorNeeds(inp.connectors, pts.map((p) => p.id));
  const postW = Math.max(6, need.footprint.width, need.footprint.length);
  // Steel post bases: the concrete under the plate must be at least 2 x the edge distance the base plate was designed for (the plate and the
  // rod edge distances, or the anchor strength). Where the stem is narrower than that, the stem is widened locally: a pilaster W x W.
  const baseNeeds = pts.map((p) => {
    const cs = inp.connectors.filter((c) => c.at === p.id && c.kind === 'base-plate' && (c.edge ?? 0) > 0);
    const worst = cs.sort((a, b) => (b.edge ?? 0) - (a.edge ?? 0))[0];
    return worst ? { id: p.id, width: Math.ceil(2 * worst.edge! - 1e-9), why: worst.edgeSetBy ?? '', label: worst.label } : null;
  });
  const wBase = Math.max(0, ...baseNeeds.map((n) => n?.width ?? 0));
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

  const sumOf = (xs: number[]): number => xs.reduce((a, v) => a + v, 0);

  /**
   * Transverse tilt of the whole line as a rigid body (ASD or strength set `c`): the vertical load N on the soil is the posts' downward
   * load plus the factored footing weight; the overturning moment M about the centre of the base is the net shear across the line at the
   * top of the concrete (height H above the base) plus the net moments of the posts about the line, less the moment of the passive
   * pressure on the embedded side about the base (the shear is taken by passive pressure first, up to its capacity, its resultant one third
   * of the embedded depth above the base; friction at the base takes the rest and has no arm). Both are statically admissible, which is
   * the usual lower-bound argument; the sliding check separately requires friction plus passive to cover the shear. e = M/N; the pressure over the b x L footing is the trapezoid (e <= b/6) or the triangle
   * (b/6 < e < b/2) of a rigid footing; its increment over the uniform N/(b L) is added to the Winkler peak. A line in net uplift
   * (N <= 0) has no tilt pressure: the uplift check governs it.
   */
  const lineTilt = (c: ComboSet, b: number, H: number, wBeamLb: number): { N: number; M: number; e: number; incPsf: number } => {
    const N = -sumOf(c.fz) + c.dFac * wBeamLb;
    if (N <= 0) return { N, M: 0, e: 0, incPsf: 0 };
    const V = Math.abs(sumOf(alongX ? c.fy : c.fx));
    const mAx = Math.abs(sumOf(alongX ? c.mx : c.my));
    const bottomDepth = Math.max(0, H - input.reveal);
    let relief = 0;
    if (c.hasLateral && V > 0 && bottomDepth > 0) {
      const passiveCap = slidingResistance(input, { n: 0, area: 0, faceWidth: L, bottomDepth, topDepth: 0 });
      relief = Math.min(passiveCap, V) * (bottomDepth / 3);
    }
    const M = Math.max(0, V * H + mAx - relief);
    const e = M / N;
    const uniform = N / (b * L);
    let inc: number;
    if ((6 * e) / b <= 1) inc = uniform * ((6 * e) / b);
    else if (e >= b / 2) inc = Infinity;
    else inc = (2 * N) / (3 * L * (b / 2 - e)) - uniform;
    return { N, M, e, incPsf: inc * 144 };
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

  // Footing tie (ASCE 7-22 12.13 in SDC D to F): tension of SDS/10 times the larger factored gravity post load, in the continuous bars.
  const pGrav = Math.max(0, ...lrfdSets.filter((c) => !c.hasLateral).flatMap((c) => c.fz.map((f) => -f)));
  const tieT = highSeismic(ctx) && ctx.sds > 0 ? (ctx.sds / 10) * pGrav : 0;
  // Dowels at a construction joint between the footing and the stem: IRC prescriptive layout in SDC D to F (a stem poured with the footing needs none).
  const dowelsOn = input.stemJoint && min.id === 'irc' && highSeismic(ctx);

  const evalCand = (b: number, bw: number, H: number): Cand => {
    const base = { b, bw, H, t: min.thickness, checks: [] as FoundationCheck[], pass: false, nBot: 2, nTop: 2, size: 4, zones: [] as StirrupZone[], whyBot: '', whyTop: '', stirrupLen: 0, phiVc: 0, weightLb: 0, volIn3: 0, cost: Infinity, qMax: 0, tilt: 0 };
    let t = min.thickness;
    let flange: Flange | undefined;
    let strengthSolutions: { set: ComboSet; r: WinklerResult }[] = [];
    let qLast = 0;
    let tiltLast = 0;
    let asdChecks: FoundationCheck[] = [];
    for (let iter = 0; iter < 4; iter++) {
      if (H < t + 4) return { ...base, t, checks: [minimum('beam-depth', 'Total depth at least the footing thickness plus 4 in', 'IRC 2024 R403.1.4', t + 4, H, 'in')] };
      const sec = section(b, bw, t, H);
      const wBeam = (sec.wPlf * L) / 12;
      // ---- ASD: bearing, uplift, sliding
      const checks: FoundationCheck[] = [];
      let q = { d: 0, name: '', node: 0 };
      let tiltShare = 0;
      let tiltNote = '';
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
        let peak = 0;
        r.q.forEach((qq) => {
          peak = Math.max(peak, (qq / b) * 144);
        });
        const tl = lineTilt(c, b, H, wBeam);
        const pr = peak + tl.incPsf;
        if (pr > q.d) {
          q = { d: pr, name: comboName0(c), node: 0 };
          tiltShare = pr > 0 && Number.isFinite(pr) ? tl.incPsf / pr : 1;
          tiltNote = tl.N > 0 ? `peak ${peak.toFixed(0)} psf + tilt ${Number.isFinite(tl.incPsf) ? tl.incPsf.toFixed(0) : 'inf'} psf (N ${tl.N.toFixed(0)} lb, M ${tl.M.toFixed(0)} in-lb, e ${tl.e.toFixed(1)} in)` : '';
        }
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
      checks.push(check('bearing', 'Soil bearing under the footing (Winkler peak under the posts plus the transverse tilt of the whole line)', 'IBC 2024 1806.1; ASCE 7-22 2.4', q.d, ctx.qa, 'psf', q.name, `${b} in wide, k = ${ks.toFixed(0)} pci${unsolved ? ' (a case lost all contact)' : ''}${tiltNote ? `; ${tiltNote}` : ''}`));
      if (upD > 0) checks.push(check('uplift', 'Net uplift of the whole line against 0.6D of the footing (local uplift is held by the weight along the line and the bending checks)', 'ASCE 7-22 2.4.1 combinations 7 and 8', upD, upC, 'lb', upName));
      if (sl.d > 0) checks.push(check('sliding', 'Sliding of the whole line (friction or cohesion, plus passive on its side)', 'IBC 2024 1806.3', sl.d, sl.c, 'lb', sl.name));
      asdChecks = checks;
      qLast = q.d;
      tiltLast = tiltShare;
      if (!checks.every((x) => x.ok)) return { ...base, t, checks, qMax: q.d, tilt: tiltShare };

      // ---- Strength: moments and shears of the beam, pressure on the slab
      strengthSolutions = [];
      let quPsi = 0;
      for (const c of lrfdSets) {
        const r = solve(c, b, bw, t, H);
        if (!r) return { ...base, t, checks: [...checks, minimum('beam-contact', 'Soil contact under the factored loads', 'ASCE 7-22 2.3', 1, 0, 'springs')] };
        strengthSolutions.push({ set: c, r });
        // slab pressure: the Winkler pressure plus the tilt of the whole line (a line that cannot tilt within its width is already rejected by the ASD check)
        const tiltInc = lineTilt(c, b, H, wBeam);
        const inc = Number.isFinite(tiltInc.incPsf) ? tiltInc.incPsf / 144 : 0;
        r.q.forEach((qq) => {
          quPsi = Math.max(quPsi, qq / b + inc);
        });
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
    // Shear along the line: the largest |Vu| in every element of the mesh over the strength cases.
    const nEl = mesh.xs.length - 1;
    const vEl: { v: number; name: string }[] = [];
    for (let e = 0; e < nEl; e++) {
      let best = { v: 0, name: '' };
      for (const { set, r } of strengthSolutions) if (Math.abs(r.v[e]!) > best.v) best = { v: Math.abs(r.v[e]!), name: comboName0(set) };
      vEl.push(best);
    }
    const xMidEl = strengthSolutions[0]?.r.xmid ?? [];

    // Longitudinal bars (the same size top and bottom): the strength need, then the larger of that and the minimum that applies; stirrups only where Vu > phi Vc.
    let choice: Cand | undefined;
    const topRoom = bw - 2 * (COVER_STEM + STIRRUP.db);
    const irc = min.id === 'irc';
    const asFootMin = irc ? 0 : minSteelFooting(sec.area);
    const asTie = tieT > 0 ? tieT / (PHI.flexure * ctx.fy) : 0;
    for (const size of [4, 5, 6, 7]) {
      const dbar = bar(size).db;
      const ab = bar(size).area;
      const dBot = H - COVER - STIRRUP.db - dbar / 2;
      const dTop = H - COVER_STEM - STIRRUP.db - dbar / 2;
      const d = Math.min(dBot, dTop);
      if (d < 6) continue;
      const asReqBot = flexureAs(mPos, bw, dBot, ctx.fc);
      const asReqTop = flexureAs(mNeg, b, dTop, ctx.fc);
      if (!Number.isFinite(asReqBot) || !Number.isFinite(asReqTop)) continue;
      const nStrBot = Math.ceil(asReqBot / ab - 1e-9);
      const nStrTop = Math.ceil(asReqTop / ab - 1e-9);
      // IRC: one bar at the top (in the stem) and one at the bottom (R403.1.3). ACI: bars only where the moment needs them, then the total to reach 0.0018 Ag and the tie force.
      const floorBar = irc ? 1 : 0;
      let nBot = Math.max(nStrBot, floorBar);
      let nTop = Math.max(nStrTop, floorBar);
      const nTotMin = Math.ceil(Math.max(asFootMin, asTie) / ab - 1e-9);
      const tieGoverns = asTie > asFootMin;
      let addedBot = 0;
      let addedTop = 0;
      while (nBot + nTop < nTotMin) {
        if (nBot <= nTop) {
          nBot++;
          addedBot++;
        } else {
          nTop++;
          addedTop++;
        }
      }
      const gap = Math.max(1, dbar);
      const nTopMax = Math.floor((topRoom - dbar) / (dbar + gap)) + 1;
      const nBotMax = Math.floor((b - 2 * (COVER + STIRRUP.db) - dbar) / (dbar + gap)) + 1;
      if (nTop > nTopMax || nBot > nBotMax) continue;
      const asB = nBot * ab;
      const asT = nTop * ab;
      // Why this many bars on a face: the strength need if it asks for more than the minimum would give, else the minimum that applies.
      const nMinFace = irc ? 1 : Math.ceil(nTotMin / 2);
      const reasonOf = (n: number, nStr: number, asReq: number, added: number): string => {
        const need = `strength needs ${asReq.toFixed(2)} in2`;
        if (n === 0) return 'none: no tension on this face under any combination';
        const minText = irc
          ? `IRC 2024 R403.1.3 minimum, one bar top and one bottom (${need})`
          : tieGoverns
            ? `footing tie force ${tieT.toFixed(0)} lb needs ${asTie.toFixed(2)} in2 in all the bars (ASCE 7-22 12.13; ${need} on this face)`
            : `ACI 318-19 7.6.1.1 / 24.4.3.2 minimum 0.0018 Ag = ${asFootMin.toFixed(2)} in2 in all the bars (${need} on this face)`;
        if (added > 0 && tieGoverns) return `${n} ${barLabel(size)} continuous: footing tie force ${tieT.toFixed(0)} lb needs ${asTie.toFixed(2)} in2 in all the bars (ASCE 7-22 12.13; ${need} on this face)`;
        if (added > 0 || nStr <= nMinFace) return `${n} ${barLabel(size)} continuous: ${minText}`;
        return `${n} ${barLabel(size)}: flexure, ${need} (ACI 318-19 22.3)`;
      };
      const whyBot = reasonOf(nBot, nStrBot, asReqBot, addedBot);
      const whyTop = reasonOf(nTop, nStrTop, asReqTop, addedTop);

      // Shear: no stirrups where Vu <= phi Vc; stirrups, with the minimum area, only over the length where it is exceeded.
      const rho = Math.max(asB, ab) / (bw * dBot);
      const vcPlain = oneWayVc(ctx.fc, rho, bw, d);
      const phiVc = PHI.shear * vcPlain;
      const flagged: number[] = [];
      let vUn = { v: 0, name: '' };
      for (let e = 0; e < nEl; e++) {
        const nearest = Math.min(...xp.map((x) => Math.abs(xMidEl[e]! - x)));
        if (nearest < postW / 2 + d) continue;
        if (vEl[e]!.v > phiVc) flagged.push(e);
        else if (vEl[e]!.v > vUn.v) vUn = vEl[e]!;
      }
      const vcS = oneWayVcWithStirrups(ctx.fc, rho, bw, d);
      const avFyt = STIRRUP.area * ctx.fy;
      const avMinPerS = Math.max((0.75 * Math.sqrt(ctx.fc) * bw) / ctx.fy, (50 * bw) / ctx.fy);
      const sMinSteel = STIRRUP.area / avMinPerS;
      const zones: StirrupZone[] = [];
      let run: number[] = [];
      const flush = (): void => {
        if (!run.length) return;
        const top = run.map((e) => vEl[e]!).sort((x, y) => y.v - x.v)[0]!;
        const vu = top.v;
        const vsReq = Math.max(0, vu / PHI.shear - vcS);
        const sShear = vsReq > 0 ? (avFyt * d) / vsReq : Infinity;
        const sMax = vsReq > 4 * Math.sqrt(ctx.fc) * bw * d ? Math.min(d / 4, 12) : Math.min(d / 2, 24);
        const sZone = Math.max(3, Math.floor(Math.min(sMinSteel, sShear, sMax)));
        const x0 = Math.max(0, mesh.xs[run[0]!]! - d);
        const x1 = Math.min(L, mesh.xs[run[run.length - 1]! + 1]! + d);
        zones.push({ x0, x1, spacing: sZone, vu, name: top.name, sMax, count: Math.floor((x1 - x0) / sZone) + 1 });
        run = [];
      };
      for (const e of flagged) {
        if (run.length && e !== run[run.length - 1]! + 1) flush();
        run.push(e);
      }
      flush();
      // Zones a foot apart or less (across a post, where the critical section is not at the post) are one run of stirrups at the closer spacing.
      for (let i = 1; i < zones.length; ) {
        const prev = zones[i - 1]!;
        const next = zones[i]!;
        if (next.x0 - prev.x1 > 12) {
          i++;
          continue;
        }
        const spacing = Math.min(prev.spacing, next.spacing);
        const x1 = next.x1;
        zones.splice(i - 1, 2, { x0: prev.x0, x1, spacing, vu: Math.max(prev.vu, next.vu), name: prev.vu >= next.vu ? prev.name : next.name, sMax: Math.min(prev.sMax, next.sMax), count: Math.floor((x1 - prev.x0) / spacing) + 1 });
      }
      const zoneCap = (z: StirrupZone): number => PHI.shear * (vcS + (avFyt * d) / z.spacing);
      const shearItems = [{ v: vUn.v, cap: phiVc, name: vUn.name }, ...zones.map((z) => ({ v: z.vu, cap: zoneCap(z), name: z.name }))].sort((x, y) => y.v / y.cap - x.v / x.cap);
      const shearDemand = shearItems[0]!.v;
      const shearCap = shearItems[0]!.cap;
      const shearName = shearItems[0]!.name;
      const stirrupLen = zones.reduce((a, z) => a + (z.x1 - z.x0), 0);

      const ch: FoundationCheck[] = [];
      ch.push(check('beam-flexure', 'Flexure along the footing, bottom bars (sagging, compression in the stem)', 'ACI 318-19 22.3; Winkler moments', mPos, flexureCapacity(asB, bw, dBot, ctx.fc), 'in-lb', mPosName, `${nBot} ${barLabel(size)} bottom`));
      ch.push(check('beam-flexure-top', 'Flexure along the footing, top bars (hogging at the posts and over uplift)', 'ACI 318-19 22.3; Winkler moments', mNeg, flexureCapacity(asT, b, dTop, ctx.fc), 'in-lb', mNegName, `${nTop} ${barLabel(size)} top`));
      if (irc) ch.push(minimum('long-steel', 'Continuous bars: one #4 or larger at the top (in the stem) and one at the bottom of the footing', 'IRC 2024 R403.1.3 (required in SDC D0 to D2; kept in every category)', 0.2, Math.min(asB, asT), 'in2', `${nBot} ${barLabel(size)} bottom, ${nTop} ${barLabel(size)} top`));
      else ch.push(minimum('long-steel', 'Minimum flexural steel of a footing, 0.0018 Ag in the span direction, in the continuous bars', 'ACI 318-19 7.6.1.1, 24.4.3.2 (one-way footing, 13.3)', Math.max(asFootMin, asTie), asB + asT, 'in2', `${nBot} ${barLabel(size)} bottom, ${nTop} ${barLabel(size)} top`));
      if (tieT > 0) ch.push(check('footing-tie', 'Footing tie: tension SDS/10 x the larger factored post load carried by the continuous bars (phi 0.9 fy As)', 'ASCE 7-22 12.13 (12.13.9.2 as cited); IBC 2024 1809.13', tieT, PHI.flexure * ctx.fy * (asB + asT), 'lb', '', `SDS ${ctx.sds}, larger factored post load ${pGrav.toFixed(0)} lb`));
      ch.push(check('beam-shear', zones.length ? `Shear at d from the post face: #3 closed stirrups where Vu exceeds phi Vc` : 'Shear at d from the post face: no stirrups, Vu within phi Vc (a footing)', 'ACI 318-19 22.5.1, 22.5.5.1, 13.2.6; 9.6.3.1 as read', shearDemand, shearCap, 'lb', shearName, zones.length ? zones.map((z) => `#3 at ${z.spacing} in over ${(z.x1 - z.x0).toFixed(0)} in`).join('; ') : `phi Vc ${phiVc.toFixed(0)} lb`));
      if (zones.length) {
        ch.push(check('shear-limit', "Vs not more than 8 sqrt(fc') bw d", 'ACI 318-19 22.5.1.2', Math.max(...zones.map((z) => (avFyt * d) / z.spacing)), 8 * Math.sqrt(ctx.fc) * bw * d, 'lb'));
        ch.push(minimum('min-stirrups', 'Stirrups provided where needed carry at least the minimum Av/s', 'ACI 318-19 9.6.3.4', avMinPerS, Math.min(...zones.map((z) => STIRRUP.area / z.spacing)), 'in2/in'));
        const widest = zones.slice().sort((x, y) => y.spacing / y.sMax - x.spacing / x.sMax)[0]!;
        ch.push(check('stirrup-spacing', 'Maximum stirrup spacing', 'ACI 318-19 9.7.6.2.2', widest.spacing, widest.sMax, 'in'));
      }
      const pass = ch.every((x) => x.ok);
      const lenBar = L - 2 * COVER;
      const ld = devLength(size, ctx.fc, 3, COVER);
      const perBar = lenBar + spliceAllowance(lenBar, ld);
      const tieLen = 2 * (bw - 2 * COVER_STEM) + 2 * (H - COVER - COVER_STEM) + 6;
      const wLong = ((nBot + nTop) * perBar * bar(size).lbPerFt) / 12;
      const wTie = (zones.reduce((a, z) => a + z.count, 0) * tieLen * bar(STIRRUP.size).lbPerFt) / 12;
      const wFl = flange.plain ? 0 : (Math.floor(L / flange.spacing) + 1) * (b - 2 * COVER) * bar(flange.size).lbPerFt / 12;
      const wDowel = dowelsOn ? (Math.floor(L / DOWEL_SPACING) + 1) * (H - COVER - COVER_STEM + 12 * bar(4).db) * bar(4).lbPerFt / 12 : 0;
      const weightLb = wLong + wTie + wFl + wDowel;
      const volIn3 = sec.area * L;
      const cand: Cand = { b, bw, H, t, flange, checks: [], pass, nBot, nTop, size, zones, whyBot, whyTop, stirrupLen, phiVc, weightLb, volIn3, cost: volIn3 + BAR_COST * weightLb, qMax: qLast, tilt: tiltLast };
      cand.checks = [...asdChecks, ...ch];
      if (pass && (!choice || !choice.pass || cand.cost < choice.cost)) choice = cand;
      else choice ??= cand;
    }
    if (!choice) return { ...base, t, flange, checks: [...asdChecks, minimum('eff-depth', 'Effective depth at least 6 in with room for the bars', 'ACI 318-19 13.3.1.2', 6, H - COVER - 1, 'in')], qMax: qLast };
    return choice;
  };

  const hMin = Math.max(input.frostDepth + input.reveal, need.embedment + COVER, min.thickness + 4);
  // The footing slab extends past a pilaster by at least the projection minimum.
  const bMin = Math.max(min.width, min.stem + 2 * min.projection, wBase > min.stem ? wBase + 2 * min.projection : 0);
  let best: Cand | undefined;
  // The screening depth is the deepest stem tried: a width that fails bearing, sliding or uplift even then is skipped, but a narrow width that passes with a deeper stem (weight against uplift) is kept.
  const hRef = 60;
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
  // Pilasters: only the posts whose base needs more concrete than the stem has.
  const pilasters = baseNeeds.flatMap((n, i) => (n && n.width > bw + 1e-9 ? [{ at: n.id, along: xp[i]!, width: n.width, length: n.width, height: H - t, why: n.why }] : []));
  if (wBase > 0) {
    const have = Math.max(bw, ...pilasters.map((q) => q.width));
    checks.push(minimum('post-stem', 'Stem or pilaster under each steel post at least the plate width plus its clearance and the rod edge distances', 'ACI 318-19 17.9.2 (ca,min), 20.5.1.3; base plate design', wBase, have, 'in', pilasters.length ? `${pilasters.length} pilaster${pilasters.length > 1 ? 's' : ''} ${Math.max(...pilasters.map((q) => q.width))} in x ${Math.max(...pilasters.map((q) => q.length))} in, ${pilasters[0]!.why}` : `the ${bw} in stem holds the base plates (${baseNeeds.find((n) => n)?.why ?? ''})`));
  }
  // Pilasters: a plain pedestal while its height is at most 3 times its least dimension (ACI 318-19 Ch. 14, pedestals); a taller one is reinforced as a column (10.6.1.1, 10.7.3.1: at least 4 bars, 0.005 Ag, ties 25.7.2.1).
  const slender = pilasters.filter((q) => q.height > 3 * Math.min(q.width, q.length) + 1e-9);
  const pilBars: { size: number; count: number; tieSpacing: number; tiesEach: number; tieLen: number; n: number } | undefined = slender.length
    ? (() => {
        const q = slender.slice().sort((x, y) => y.height / Math.min(y.width, y.length) - x.height / Math.min(x.width, x.length))[0]!;
        const ag = q.width * q.length;
        const count = Math.max(4, Math.ceil((0.005 * ag) / bar(4).area - 1e-9));
        const tieSpacing = Math.floor(Math.min(16 * bar(4).db, 48 * STIRRUP.db, Math.min(q.width, q.length)));
        return { size: 4, count, tieSpacing, tiesEach: Math.floor(q.height / tieSpacing) + 1, tieLen: 2 * (q.width - 2 * COVER_STEM) + 2 * (q.length - 2 * COVER_STEM) + 6, n: slender.length };
      })()
    : undefined;
  if (pilasters.length && !pilBars) {
    const worst = pilasters.slice().sort((x, y) => y.height / Math.min(y.width, y.length) - x.height / Math.min(x.width, x.length))[0]!;
    checks.push(minimum('pilaster-ratio', 'Plain pilaster: height not more than 3 times its least dimension', 'ACI 318-19 Ch. 14, pedestals (as read; numbering not confirmed)', worst.height / 3, Math.min(worst.width, worst.length), 'in', `${pilasters.length} pilaster${pilasters.length > 1 ? 's' : ''}, plain concrete`));
  }
  if (pilBars) checks.push(minimum('pilaster-bars', 'Pilaster taller than 3 times its least dimension: reinforced, at least 4 bars and 0.005 Ag', 'ACI 318-19 10.6.1.1, 10.7.3.1, 22.4', 0.005 * Math.max(...slender.map((q) => q.width * q.length)), pilBars.count * bar(4).area, 'in2', `${pilBars.count} #4 with #3 ties at ${pilBars.tieSpacing} in`));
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
    return bad ? (bad.id === 'bearing' ? (smaller.tilt > 0.3 ? 'the transverse tilt of the whole line (shear and moments of the posts over the footing width)' : 'soil bearing under the post loads') : bad.id === 'sliding' ? 'sliding' : bad.id === 'uplift' ? 'uplift: needs the weight of the line (a wider footing)' : 'flexure and shear of the footing slab') : 'least concrete: a narrower footing would need a thicker slab or a deeper stem';
  };
  const depthWhyOf = (): string => {
    if (failed) return 'no depth passes';
    if (H <= Math.ceil(hMin)) return input.frostDepth + input.reveal >= need.embedment + COVER ? `frost depth (IRC R403.1.4) plus ${input.reveal} in above grade` : 'anchor embedment plus cover';
    const shallower = evalCand(b, bw, H - 1);
    const bad = shallower.checks.filter((x) => !x.ok && !x.isMinimum).sort((x, y) => y.ratio - x.ratio)[0];
    return bad ? (bad.id.startsWith('beam-flexure') ? 'flexure along the footing between and over the posts' : bad.id === 'beam-shear' ? 'shear along the footing' : bad.id === 'uplift' ? 'uplift: needs the weight of the line (a deeper stem)' : bad.id === 'bearing' && shallower.tilt > 0.3 ? 'the transverse tilt of the whole line' : bad.name.toLowerCase()) : 'bar spacing';
  };
  const widthWhy = widthWhyOf();
  const depthWhy = depthWhyOf();
  const slabWhy = t <= min.thickness ? `minimum (${min.source}, ${min.thickness} in)` : flange?.plain ? 'flexure, shear or projection of the plain slab' : 'transverse flexure and development of the slab bars';
  const sizeSetBy: SizeSetBy = {
    width: widthWhy,
    depth: depthWhy,
    text: `Size set by: width ${b} in set by ${widthWhy}; slab thickness ${t} in set by ${slabWhy}; total depth ${H} in (stem ${H - t} in, ${bw} in thick) set by ${depthWhy}.${pilasters.length ? ` Under ${pilasters.length === pts.length ? 'every post' : `${pilasters.length} of ${pts.length} posts`} the stem widens to a ${Math.max(...pilasters.map((q) => q.width))} x ${Math.max(...pilasters.map((q) => q.length))} in pilaster, set by ${pilasters[0]!.why}.` : ''}`,
  };

  const bars: BarGroup[] = [];
  const ld = devLength(fin.size, ctx.fc, 3, COVER);
  const barLen = L - 2 * COVER;
  const perBar = barLen + spliceAllowance(barLen, ld);
  if (fin.nBot > 0) bars.push({ ...barGroup('B1', 'Longitudinal, bottom (in the footing)', fin.size, fin.nBot, perBar), why: fin.whyBot });
  if (fin.nTop > 0) bars.push({ ...barGroup('B2', 'Longitudinal, top (in the stem)', fin.size, fin.nTop, perBar), why: fin.whyTop });
  const tieLen = 2 * (bw - 2 * COVER_STEM) + 2 * (H - COVER - COVER_STEM) + 6;
  const zoneText = fin.zones.map((z) => `${(z.x0 / 12).toFixed(1)} to ${(z.x1 / 12).toFixed(1)} ft at ${z.spacing} in`).join('; ');
  if (fin.zones.length) bars.push({ ...barGroup('S1', 'Closed stirrups, only where Vu > phi Vc', 3, fin.zones.reduce((n, z) => n + z.count, 0), tieLen, Math.min(...fin.zones.map((z) => z.spacing))), zones: fin.zones.map((z) => ({ from: z.x0, to: z.x1, spacing: z.spacing })), why: `#3 stirrups over ${(fin.stirrupLen / 12).toFixed(1)} ft in ${fin.zones.length} zone${fin.zones.length > 1 ? 's' : ''}: Vu up to ${Math.max(...fin.zones.map((z) => z.vu)).toFixed(0)} lb exceeds phi Vc ${fin.phiVc.toFixed(0)} lb (ACI 318-19 22.5.5.1); elsewhere no stirrups (a footing, 9.6.3.1). Zones along the line: ${zoneText}` });
  if (flange && !flange.plain) bars.push(barGroup('T1', 'Transverse, bottom of the slab', flange.size, Math.floor(L / flange.spacing) + 1, b - 2 * COVER, flange.spacing));
  if (dowelsOn) bars.push({ ...barGroup('V1', 'Vertical dowels, footing to stem (hooked into the footing)', 4, Math.floor(L / DOWEL_SPACING) + 1, H - COVER - COVER_STEM + 12 * bar(4).db, DOWEL_SPACING), why: '#4 at 48 in, standard hook in the footing, 14 in into the stem: IRC 2024 R403.1.3.1 (stem poured on the footing, SDC D0 to D2)' });
  if (pilBars) {
    const h = Math.max(...slender.map((q) => q.height));
    bars.push({ ...barGroup('P1', 'Pilaster vertical bars (hooked into the footing)', pilBars.size, pilBars.count * pilBars.n, h - COVER_STEM + 12 * bar(pilBars.size).db), why: `${pilBars.count} #4 per pilaster: taller than 3 times its least dimension, reinforced as a column (ACI 318-19 10.7.3.1, 10.6.1.1)` });
    bars.push({ ...barGroup('P2', 'Pilaster ties', 3, pilBars.tiesEach * pilBars.n, pilBars.tieLen, pilBars.tieSpacing), why: `#3 ties at ${pilBars.tieSpacing} in (ACI 318-19 25.7.2.1)` });
  }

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
    stem: { width: bw, height: H - t },
    ...(pilasters.length ? { pilasters: pilasters.map((q) => ({ x: pts[xp.indexOf(q.along)]!.x, y: pts[xp.indexOf(q.along)]!.y, sx: alongX ? q.length : q.width, sy: alongX ? q.width : q.length, height: q.height })) } : {}),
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
    concreteCuYd: cuYd(section(b, bw, t, H).area * L + pilasters.reduce((a, q) => a + (q.width - bw) * q.length * q.height, 0)),
    ...(pilasters.length ? { pilasters: pilasters.map(({ at, along, width, length, height }) => ({ at, along, width, length, height })) } : {}),
    bars,
    rebarLb: bars0,
    reinforcement: `${[fin.nBot ? `${fin.nBot} ${barLabel(fin.size)} bottom` : '', fin.nTop ? `${fin.nTop} ${barLabel(fin.size)} top` : ''].filter(Boolean).join(', ')} continuous, ${fin.zones.length ? `#3 stirrups over ${(fin.stirrupLen / 12).toFixed(1)} ft where Vu > phi Vc` : 'no stirrups'}${dowelsOn ? ', #4 dowels at 48 in' : ''}${flange?.plain ? ', plain slab' : `, ${barLabel(flange?.size ?? 4)} at ${flange?.spacing ?? 12} in across`}`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: need.footprint,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !failed,
    notes: [
      `Beam on an elastic foundation (Winkler): subgrade modulus ${ks.toFixed(0)} pci${input.subgradeModulus > 0 ? '' : ' from the allowable bearing (k = 40 x 3 x qa, Bowles)'}, springs in compression only, posts as point loads, footing weight uniform, footing stiffness 0.5 Ec Ig.`,
      `Inverted T: footing ${b} x ${t} in, stem ${bw} x ${(H - t).toFixed(0)} in, top of the stem ${input.reveal} in above grade; ${pts.length} posts at ${spans.map((v) => Math.round((v / 12) * 10) / 10).join(', ')} ft.`,
      ...(pilasters.length ? [`Pilasters: under ${pilasters.map((q) => q.at).join(', ')} the ${bw} in stem widens locally to ${Math.max(...pilasters.map((q) => q.width))} in across and ${Math.max(...pilasters.map((q) => q.length))} in along the line (${pilasters[0]!.why}), so the plate sits wholly on concrete and the rods have their edge distance; the closed ties go round the thickened part. The rest of the stem stays at the minimum.`] : []),
      `Reinforcement is the larger of the strength need and the minimum of the setting (${min.id === 'irc' ? 'IRC R403.1.3: one #4 top, one #4 bottom' : 'ACI 318-19 footing minimum 0.0018 Ag'}), not a beam's 9.6.1.2 steel: a footing needs no minimum stirrups, so closed stirrups appear only where Vu exceeds phi Vc.${highSeismic(ctx) ? ` In SDC ${ctx.sdc} the footing is the footing tie (ASCE 7-22 12.13): the bars carry SDS/10 x the larger factored post load (${tieT.toFixed(0)} lb) in tension; the ACI 318-19 18.13 grade beam tie detailing (smallest dimension ln/20, closed ties at 12 in) is for separate ties between footings and piles, not for a continuous footing, so it is not applied.` : ''}`,
      ...(input.stemJoint && !dowelsOn ? ['Stem poured on the footing (a construction joint): the IRC dowels apply only under the IRC minimums in SDC D to F; the joint shear transfer (ACI 318-19 22.9) is not checked.'] : []),
      'Base moments about the line are carried as a tilt of the soil pressure over each post\'s tributary length; moments in the plane of the line and the torsion of the footing are not carried.',
    ],
  };
}

const comboName0 = (c: { name: string }): string => c.name;
