/**
 * Round pier cast in a cardboard form (Sonotube) under a post. Three arrangements, the smallest that passes is chosen
 * (or the user fixes the form diameter and what sits under it):
 *  - a straight pier: bears on its own end area, resists the lateral load by the embedment of IBC 2024 1807.3.2.1
 *    (nonconstrained) or 1807.3.2.2 (constrained by a slab at grade), uplift by its weight and, if the user allows it, skin friction;
 *  - a pier on a square pad, and a pier on a round (bell) footing: the footing is sized by the pad solver (spread.ts:
 *    plain concrete when it passes, otherwise bars with hooks) with the round pier as the pedestal.
 * The pier is a short column: plain concrete only where the code allows it (SDC A or B, no uplift, height up to 3 times
 * the diameter, within the plain strength), otherwise at least 4 vertical bars, ties, and the IBC 1810.3.9.4 limits in
 * SDC C to F. The form diameter also has to hold the post base and give the anchors their edge distance.
 */
import type { BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, evaluate, lrfdCombos, comboName, type ComboLoad } from './combos';
import { COVER, bar } from './codes';
import {
  COVER_TUBE,
  TUBE_DIAMETERS,
  TUBE_STOCK_LENGTH,
  circleArea,
  circularColumn,
  compressionDevLength,
  embedmentConstrained,
  embedmentNonconstrained,
  equivalentSquare,
  hookDevLength,
  hookTail,
  lateralMomentBelowGrade,
  plainPierCapacity,
} from './codes2';
import { barGroup, check, connectorNeeds, cuYd, highSeismic, maxRatio, minimum, seismicC, limitingCheck, type Ctx } from './common';
import { solvePad } from './spread';
import type { BarGroup, FoundationCheck, FootingDesign, PierInfo, PointMoment, SizeSetBy } from './types';

const BAR_COST = 150;
const ROUND = Math.sqrt(Math.PI) / 2;

export interface PierInput {
  id: string;
  label: string;
  point: BaseReactionPoint;
  moment?: PointMoment;
  connectors: FoundationConnector[];
}

interface Shaft {
  plain: boolean;
  n: number;
  size: number;
  radius: number;
  tieSize: number;
  spTop: number;
  spBelow: number;
  zone: number;
  /** Development needed into the footing (hook or dowel), in; 0 for a plain pier or a straight pier. */
  dowel: number;
  checks: FoundationCheck[];
  pass: boolean;
}

interface Anchor {
  edge: number;
  caMin: number;
  rodRadius: number;
  da: number;
}

function anchorNeeds(connectors: FoundationConnector[], ids: string[]): Anchor {
  const mine = connectors.filter((c) => ids.includes(c.at));
  let edge = 0;
  let caMin = 0;
  let rod = 0;
  let da = 0;
  for (const c of mine) {
    edge = Math.max(edge, c.edge ?? 0);
    caMin = Math.max(caMin, c.caMin ?? 0);
    rod = Math.max(rod, c.rodRadius ?? 0);
    if (c.rodDiameter) da = Math.max(da, c.rodDiameter);
    else if (c.caMin) da = Math.max(da, c.caMin / 6);
  }
  return { edge, caMin: caMin || 3.75, rodRadius: rod, da: da || 0.625 };
}

interface ShaftArgs {
  ctx: Ctx;
  D: number;
  /** Height of the shaft above the footing (moment arm of the lateral load), in; for a straight pier the free height above grade. */
  arm: number;
  straight: boolean;
  /** Length of shaft the ties and bars run, in. */
  length: number;
  asd: ComboLoad[];
  lrfd: ComboLoad[];
  anchor: Anchor;
}

function shaftDemands(a: ShaftArgs): { pu: number; mu: number; name: string }[] {
  const passive = a.ctx.input.passivePsfPerFt;
  return a.lrfd.map((c) => {
    const v = Math.hypot(c.fx, c.fy);
    const mb = Math.hypot(c.mx, c.my);
    const mu = a.straight ? lateralMomentBelowGrade(v, a.D, a.ctx.input.reveal, passive) + mb : v * a.arm + mb;
    return { pu: -c.fz, mu, name: comboName(c) };
  });
}

function designShaft(a: ShaftArgs): Shaft {
  const { ctx, D } = a;
  const dem = shaftDemands(a);
  const checks: FoundationCheck[] = [];
  const ag = circleArea(D);
  const upliftAsd = a.asd.some((c) => c.fz > 0);
  const h = a.arm;
  // ---- Plain pier
  const plainCap = plainPierCapacity(D, ctx.fc, h);
  let plainRatio = 0;
  let plainName = '';
  let tensionOk = true;
  for (const x of dem) {
    const r = x.pu <= 0 ? Infinity : x.pu / plainCap.phiPn + x.mu / plainCap.phiMn;
    if (r > plainRatio) {
      plainRatio = r;
      plainName = x.name;
    }
    if (x.mu / plainCap.sm - x.pu / ag > 0.6 * 5 * Math.sqrt(ctx.fc)) tensionOk = false;
  }
  const heightOk = h <= 3 * D;
  const plainAllowed = !seismicC(ctx) && !upliftAsd && heightOk && plainRatio <= 1 && tensionOk;
  if (plainAllowed) {
    checks.push(check('pier-column', 'Plain concrete pier: axial plus bending (Pu / phiPn + Mu / phiMn)', 'ACI 318-19 Ch. 14 (pedestal, as read; numbering not confirmed)', plainRatio, 1, 'ratio', plainName, `height ${h.toFixed(0)} in <= 3 x ${D} in`));
    return { plain: true, n: 0, size: 0, radius: 0, tieSize: 0, spTop: 0, spBelow: 0, zone: 0, dowel: 0, checks, pass: true };
  }
  const why: string[] = [];
  if (seismicC(ctx)) why.push(`SDC ${ctx.sdc} (IBC 1905.6.2 and 1810.3.9.4)`);
  if (upliftAsd) why.push('uplift');
  if (!heightOk) why.push('height over 3 times the diameter');
  if (plainRatio > 1 || !tensionOk) why.push('bending or axial load beyond plain concrete');

  // ---- Reinforced pier: bars, ties
  const tieSize = highSeismic(ctx) && D > 20 ? 4 : 3;
  const dt = bar(tieSize).db;
  const asMin = 0.005 * ag;
  let best: Shaft | undefined;
  let bestW = Infinity;
  for (const size of [4, 5, 6]) {
    const dbar = bar(size).db;
    const radius = D / 2 - COVER_TUBE - dt - dbar / 2;
    if (radius <= 0.5) continue;
    for (let n = Math.max(4, Math.ceil(asMin / bar(size).area)); n <= 12; n++) {
      const clear = 2 * radius * Math.sin(Math.PI / n) - dbar;
      const needClear = Math.max(1.5, 1.5 * dbar);
      if (clear < needClear) break;
      const rodClear = radius - a.anchor.rodRadius - a.anchor.da / 2 - dbar / 2;
      const bars = { size, count: n, radius };
      let utilization = 0;
      let name = '';
      let ok = true;
      const col = circularColumn(D, ctx.fc, bars);
      for (const x of dem) {
        const cap = { phiMn: col.phiMn(x.pu), phiPnMax: col.phiPnMax, phiTn: col.phiTn };
        if (x.pu > cap.phiPnMax || x.pu < -cap.phiTn || x.mu > cap.phiMn + 1e-9) ok = false;
        const u = Math.max(x.pu > 0 ? x.pu / cap.phiPnMax : -x.pu / cap.phiTn, cap.phiMn > 0 ? x.mu / cap.phiMn : x.mu > 0 ? Infinity : 0);
        if (u > utilization) {
          utilization = u;
          name = x.name;
        }
      }
      if (!ok) continue;
      const w = n * bar(size).lbPerFt;
      if (w >= bestW) continue;
      const sACI = Math.min(16 * dbar, 48 * dt, D);
      let spTop: number;
      let spBelow: number;
      let zone: number;
      if (highSeismic(ctx)) {
        spTop = Math.min(sACI, 6, 8 * dbar);
        spBelow = Math.min(sACI, 12 * dbar, D / 2, 12);
        zone = Math.min(a.length, 3 * D);
      } else if (seismicC(ctx)) {
        spTop = Math.min(sACI, 6, 8 * dbar);
        spBelow = sACI;
        zone = Math.min(a.length, 3 * D);
      } else {
        spTop = Math.min(sACI, 3);
        spBelow = sACI;
        zone = Math.min(a.length, 6);
      }
      // Development of the bars into the footing: a hook where the pier carries tension or bending, a dowel in compression only (25.4.10.1 reduction by the utilization).
      const tension = dem.some((x) => x.pu < 0) || dem.some((x) => x.mu > 0);
      const u = Math.min(1, Math.max(0.01, utilization));
      const dowel = a.straight ? 0 : tension ? Math.max(8 * dbar, 6, hookDevLength(size, ctx.fc) * u) : Math.max(8, compressionDevLength(size, ctx.fc) * u);
      const ch: FoundationCheck[] = [];
      ch.push(check('pier-column', 'Pier as a short tied column: axial load and bending (strain compatibility, round section)', 'ACI 318-19 22.4, 22.2, 10.5', utilization, 1, 'ratio', name, `${n} ${`#${size}`} on a ${(2 * radius).toFixed(1)} in circle; plain concrete not allowed: ${why.join(', ') || 'reinforcement chosen'}`));
      ch.push(minimum('pier-min-bars', 'At least 4 longitudinal bars in a round tied column', 'ACI 318-19 10.7.3.1; IBC 2024 1810.3.9.4.1', 4, n, 'bars'));
      ch.push(minimum('pier-min-steel', 'Minimum longitudinal steel 0.01 x half the gross area (reduced-area clause) = 0.005 Ag; IBC 0.0025 (SDC C), 0.005 (SDC D to F) Ag', 'ACI 318-19 10.6.1.1, 10.3.1.2; IBC 2024 1810.3.9.4', asMin, n * bar(size).area, 'in2'));
      ch.push(minimum('pier-bar-spacing', 'Clear spacing between the bars at least the larger of 1.5 in and 1.5 db', 'ACI 318-19 25.8.1', needClear, clear, 'in'));
      ch.push(minimum('rod-clearance', 'Clearance between the anchor rod and the pier bars at least 1.5 in', 'ACI 318-19 25.8.1 (rod treated as a bar)', 1.5, rodClear, 'in'));
      ch.push(check('pier-tie-spacing', `Ties #${tieSize}: spacing ${spTop} in over the top ${zone.toFixed(0)} in, ${spBelow} in below`, `ACI 318-19 25.7.2.1 (16 db, 48 db of the tie, least dimension)${seismicC(ctx) ? '; IBC 2024 1810.3.9.4' : ''}`, Math.max(spTop, spBelow), sACI, 'in'));
      best = { plain: false, n, size, radius, tieSize, spTop, spBelow, zone, dowel, checks: ch, pass: ch.every((c) => c.ok) };
      bestW = w;
      break;
    }
  }
  if (!best) {
    checks.push(check('pier-column', 'Pier as a short tied column: no bar arrangement fits this diameter and carries the loads', 'ACI 318-19 22.4, 25.8.1', 2, 1, 'ratio'));
    return { plain: false, n: 4, size: 4, radius: D / 2 - COVER_TUBE - dt - 0.25, tieSize, spTop: 3, spBelow: 8, zone: 6, dowel: 0, checks, pass: false };
  }
  return best;
}

interface Try {
  kind: 'straight' | 'pad' | 'bell';
  D: number;
  ok: boolean;
  checks: FoundationCheck[];
  cost: number;
  shaft: Shaft;
  /** Concrete, in3 (footing and pier). */
  volIn3: number;
  pierBarsLb: number;
  tubeLen: number;
  depth: number;
  setBy: string;
  ratio: number;
  footingSize: number;
  footingThickness: number;
  padBars?: { size: number; n: number; spacing: number; hooked: boolean; weightLb: number; plain: boolean };
  lateralEmbedment: number;
  shaftLen: number;
}

export function designPier(inp: PierInput, ctx: Ctx): FootingDesign {
  const { point } = inp;
  const input = ctx.input;
  const need = connectorNeeds(inp.connectors, [point.id]);
  const anchor = anchorNeeds(inp.connectors, [point.id]);
  const fp = { width: need.footprint.width || 6, length: need.footprint.length || 6 };
  const baseDiag = Math.hypot(fp.width, fp.length);
  const asd = evaluate(asdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  const lrfd = evaluate(lrfdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  // Smallest form: the post base fits inside it and the anchors have their edge distance.
  const dEdge = 2 * Math.max(anchor.edge, anchor.rodRadius + anchor.caMin);
  const dMin = Math.max(baseDiag, dEdge);
  const sizes = input.tubeDiameter > 0 ? [input.tubeDiameter] : TUBE_DIAMETERS.filter((d) => d >= dMin - 1e-9);
  const dbMin = Math.max(input.frostDepth, need.embedment + COVER - input.reveal);

  const straightTry = (D: number): Try => {
    const A = circleArea(D);
    const passive = input.passivePsfPerFt;
    let last: Try | undefined;
    for (let db = Math.ceil(dbMin); db <= 144; db += 3) {
      const T = db + input.reveal;
      const W = (A * T * 150) / 1728;
      const checks: FoundationCheck[] = [];
      let q = { d: 0, name: '' };
      let up = { d: 0, c: 1, name: '' };
      let upR = -Infinity;
      let lat = { d: 0, name: '' };
      const fric = (input.skinFriction * Math.PI * D * Math.max(0, db - input.frostDepth)) / 144;
      for (const c of asd) {
        const p = -c.fz + c.dFac * W;
        if (p > 0 && (p / A) * 144 > q.d) q = { d: (p / A) * 144, name: comboName(c) };
        if (c.fz > 0) {
          const cap = c.dFac * W + fric;
          const r = cap > 0 ? c.fz / cap : Infinity;
          if (r > upR) {
            upR = r;
            up = { d: c.fz, c: cap, name: comboName(c) };
          }
        }
        const v = Math.hypot(c.fx, c.fy);
        if (c.hasLateral && v > 0) {
          const d = 12 * (input.pierConstrained ? embedmentConstrained(v, D / 12, input.reveal / 12, passive) : embedmentNonconstrained(v, D / 12, input.reveal / 12, passive));
          if (d > lat.d) lat = { d, name: comboName(c) };
        }
      }
      checks.push(check('end-bearing', 'Soil bearing on the end of the pier (pier weight included)', 'IBC 2024 1806.1; ASCE 7-22 2.4', q.d, ctx.qa, 'psf', q.name, `${D} in diameter, area ${A.toFixed(0)} in2`));
      if (up.d > 0) checks.push(check('uplift', `Uplift against 0.6D of the pier${input.skinFriction > 0 ? ' and skin friction below the frost depth' : ' (skin friction ignored)'}`, 'ASCE 7-22 2.4.1; IBC 2024 1810.3.3.1.5 (skin friction is a geotechnical value)', up.d, up.c, 'lb', up.name));
      if (lat.d > 0) checks.push(check('pier-lateral', `Lateral load: embedment required by the ${input.pierConstrained ? 'constrained' : 'nonconstrained'} formula, depth below grade provided`, input.pierConstrained ? 'IBC 2024 1807.3.2.2' : 'IBC 2024 1807.3.2.1; Table 1806.2 lateral bearing', lat.d, Math.min(db, 144), 'in', lat.name, `load at ${input.reveal} in above grade, lateral bearing ${passive} psf per ft`));
      const arm = input.reveal;
      if (!checks.every((c) => c.ok)) {
        const stub: Shaft = { plain: true, n: 0, size: 0, radius: 0, tieSize: 0, spTop: 0, spBelow: 0, zone: 0, dowel: 0, checks: [], pass: true };
        last = { kind: 'straight', D, ok: false, checks, cost: Infinity, shaft: stub, volIn3: A * T, pierBarsLb: 0, tubeLen: T, depth: db, setBy: '', ratio: maxRatio(checks), footingSize: 0, footingThickness: 0, lateralEmbedment: lat.d, shaftLen: T };
        if (checks.some((c) => !c.ok && c.id === 'end-bearing' && c.ratio > 1.05)) break;
        continue;
      }
      const shaft = designShaft({ ctx, D, arm, straight: true, length: T, asd, lrfd, anchor });
      const all = [...checks, ...shaft.checks];
      const ok = all.every((c) => c.ok);
      const bars = shaft.plain ? 0 : (shaft.n * (T - COVER_TUBE - COVER) * bar(shaft.size).lbPerFt) / 12 + tiesWeight(shaft, T, D);
      const volIn3 = A * T;
      last = { kind: 'straight', D, ok, checks: all, cost: volIn3 + BAR_COST * bars, shaft, volIn3, pierBarsLb: bars, tubeLen: T, depth: db, setBy: '', ratio: maxRatio(all), footingSize: 0, footingThickness: 0, lateralEmbedment: lat.d, shaftLen: T };
      if (ok) return last;
      // Only deeper helps with uplift, lateral and the weight; stop when bearing or the shaft itself cannot pass.
      if (checks.some((c) => !c.ok && c.id === 'end-bearing' && c.ratio > 1.05)) break;
    }
    return last!;
  };

  const footingTry = (D: number, kind: 'pad' | 'bell'): Try => {
    const eq = equivalentSquare(D);
    const hMin = ctx.min.thickness;
    const total0 = Math.max(input.frostDepth, hMin, need.embedment + COVER - input.reveal) + input.reveal;
    const arm = total0 - hMin;
    const shaft = designShaft({ ctx, D, arm, straight: false, length: arm, asd, lrfd, anchor });
    const sol = solvePad({ ctx, asd, lrfd, ped: { w: eq, area: circleArea(D) }, embed: need.embedment, baseArea: fp.width * fp.length, roundPlan: kind === 'bell', plainOnly: kind === 'bell', minThickness: shaft.plain ? 0 : shaft.dowel + COVER });
    const { fin, B } = sol;
    const g = fin.g;
    const anchorChecks: FoundationCheck[] = [];
    const all = [...sol.checks, ...shaft.checks, ...anchorChecks];
    const ok = all.every((c) => c.ok) && !sol.failed;
    const A = circleArea(D);
    const barsPad = fin.plain ? 0 : fin.weightLb;
    const barsPier = shaft.plain ? 0 : (shaft.n * (g.S - COVER_TUBE + (g.h - COVER) + hookTail(shaft.size)) * bar(shaft.size).lbPerFt) / 12 + tiesWeight(shaft, g.S, D);
    const volIn3 = B * B * g.h + A * g.S;
    return {
      kind,
      D,
      ok,
      checks: all,
      cost: volIn3 + BAR_COST * (barsPad + barsPier),
      shaft,
      volIn3,
      pierBarsLb: barsPier,
      tubeLen: g.S,
      depth: g.db,
      setBy: sol.setBy.text,
      ratio: maxRatio(all),
      footingSize: kind === 'bell' ? sol.round : B,
      footingThickness: g.h,
      padBars: { size: fin.size, n: fin.n, spacing: fin.spacing, hooked: fin.hooked, weightLb: fin.weightLb, plain: fin.plain },
      lateralEmbedment: 0,
      shaftLen: g.S,
    };
  };

  // Try the arrangements allowed, in order of the form diameter.
  const allowStraight = input.pierFooting === 'auto' || input.pierFooting === 'none';
  const allowPad = input.pierFooting === 'auto' || input.pierFooting === 'pad';
  const allowBell = input.pierFooting === 'auto' || input.pierFooting === 'bell';
  const tries: Try[] = [];
  let passedFooting = 0;
  for (const D of sizes) {
    if (allowStraight) tries.push(straightTry(D));
    if ((allowPad || allowBell) && (input.tubeDiameter > 0 || passedFooting < 2)) {
      if (allowPad) tries.push(footingTry(D, 'pad'));
      if (allowBell) tries.push(footingTry(D, 'bell'));
      if (tries.slice(-2).some((t) => t.ok && t.kind !== 'straight')) passedFooting += 1;
    }
  }
  const passing = tries.filter((t) => t.ok);
  const fin = passing.length ? passing.reduce((a, b) => (b.cost < a.cost ? b : a)) : tries.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const failed = passing.length === 0;
  const D = fin.D;
  const checks = fin.checks.slice();
  checks.push(minimum('anchor-edge', 'Form diameter at least twice the anchor edge distance and the post base footprint diagonal', 'ACI 318-19 17.9.2 (ca,min); connector design', dMin, D, 'in', `edge ${anchor.edge ? anchor.edge.toFixed(1) : 'not set'} in, rod radius ${anchor.rodRadius.toFixed(1)} in, ca,min ${anchor.caMin.toFixed(2)} in, base ${fp.width} x ${fp.length} in`));
  checks.push(minimum('frost', 'Bottom of the footing below grade at least the frost depth', 'IRC 2024 R403.1.4', input.frostDepth, fin.depth, 'in'));
  checks.push(minimum('embed', 'Total depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', need.embedment + COVER, fin.depth + input.reveal, 'in'));

  // What set the diameter: the check that stopped the next smaller form of the same arrangement, or the anchor minimum.
  const smaller = sizes.filter((s) => s < D);
  let diameterWhy = 'fixed by the setting';
  if (input.tubeDiameter === 0) {
    if (!smaller.length) diameterWhy = dMin > 0 ? 'post base footprint and anchor edge distance (the smallest standard form that holds them)' : 'smallest standard form';
    else {
      const prev = smaller[smaller.length - 1]!;
      const t = fin.kind === 'straight' ? straightTry(prev) : footingTry(prev, fin.kind);
      diameterWhy = limitingCheck(t.checks) || 'a smaller form costs more once its footing is added';
    }
  }
  const arrangement = fin.kind === 'straight' ? 'Straight pier (bears on its own end area)' : fin.kind === 'pad' ? 'Pier on a square pad' : 'Pier on a round (bell) footing';
  const sizeSetBy: SizeSetBy = {
    width: diameterWhy,
    depth: fin.kind === 'straight' ? (fin.lateralEmbedment > 12 * 0 && fin.depth > Math.ceil(dbMin) ? 'lateral load, uplift or bearing' : 'frost depth and anchor embedment') : fin.setBy,
    text: `${arrangement}. ${D} in form set by: ${diameterWhy}.${fin.kind === 'straight' ? ` Depth ${fin.depth} in set by: ${fin.depth > Math.ceil(dbMin) ? 'lateral embedment (IBC 1807.3.2), uplift or bearing' : 'frost depth and anchor embedment'}.` : ` ${fin.setBy}`}`,
  };

  const sh = fin.shaft;
  const bars: BarGroup[] = [];
  const g = fin.padBars;
  if (g && !g.plain) bars.push(barGroup('P1', g.hooked ? 'Footing, each way (90 degree hooks up)' : 'Footing, each way', g.size, g.n * 2, fin.footingSize - 2 * COVER + (g.hooked ? 2 * hookTail(g.size) : 0), g.spacing));
  if (!sh.plain) {
    const len = fin.kind === 'straight' ? fin.tubeLen - COVER_TUBE - COVER : fin.shaftLen - COVER_TUBE + (fin.footingThickness - COVER) + hookTail(sh.size);
    bars.push(barGroup('V1', fin.kind === 'straight' ? 'Pier, vertical' : 'Pier, vertical (hooked into the footing)', sh.size, sh.n, len));
    const dTie = D - 2 * COVER_TUBE - bar(sh.tieSize).db;
    const tieCount = Math.floor(sh.zone / sh.spTop) + 1 + Math.ceil(Math.max(0, fin.shaftLen - sh.zone) / sh.spBelow);
    bars.push(barGroup('T1', 'Pier, circular ties', sh.tieSize, tieCount, Math.PI * dTie + 8, sh.spBelow));
  }
  const tubeLen = fin.tubeLen;
  const layout = sh.plain ? 'plain concrete pier (no bars)' : `${sh.n} #${sh.size} vertical, #${sh.tieSize} ties at ${sh.spTop} in over the top ${sh.zone.toFixed(0)} in then ${sh.spBelow} in${fin.kind === 'straight' ? '' : `, bars hooked into the footing (${sh.dowel.toFixed(0)} in)`}`;
  const pier: PierInfo = {
    diameter: D,
    footing: fin.kind,
    tubeLength: tubeLen,
    footingSize: fin.footingSize,
    plain: sh.plain,
    bars: { count: sh.plain ? 0 : sh.n, size: sh.plain ? 0 : sh.size },
    ties: { size: sh.tieSize, spacingTop: sh.spTop, spacingBelow: sh.spBelow, zone: sh.zone, count: sh.plain ? 0 : Math.floor(sh.zone / sh.spTop) + 1 + Math.ceil(Math.max(0, fin.shaftLen - sh.zone) / sh.spBelow), spiral: false },
    layout,
    coverIn: COVER_TUBE,
    dowel: sh.dowel,
    lateralEmbedment: fin.lateralEmbedment,
  };
  const reinforcementPad = g ? (g.plain ? 'plain footing' : `${g.n} #${g.size} each way at ${g.spacing.toFixed(1)} in${g.hooked ? ', hooked' : ''}`) : '';
  const width = fin.kind === 'straight' ? D : fin.footingSize;
  const thickness = fin.kind === 'straight' ? fin.tubeLen : fin.footingThickness;
  const shape: FootingShape = {
    id: inp.id,
    kind: 'pier',
    x0: point.x,
    y0: point.y,
    x1: point.x,
    y1: point.y,
    width,
    length: width,
    depth: fin.depth + input.reveal,
    diameter: D,
    height: fin.kind === 'straight' ? fin.tubeLen : fin.shaftLen,
    base: fin.kind === 'straight' ? { shape: 'none', width: D, depth: 0 } : { shape: fin.kind === 'bell' ? 'bell' : 'square', width: fin.footingSize, depth: fin.footingThickness },
  };
  const loads: LoadsByType = {};
  for (const [k, v] of Object.entries(point.loads)) loads[k as keyof LoadsByType] = { ...v };
  const out: FootingDesign = {
    id: inp.id,
    label: inp.label,
    kind: 'pier',
    sizeSetBy,
    pier,
    carries: [point.id],
    shape,
    dims: { width, length: width, thickness, bottomBelowGrade: fin.depth, stemHeight: fin.kind === 'straight' ? fin.tubeLen : fin.shaftLen, stemWidth: D, totalDepth: fin.depth + input.reveal },
    plain: sh.plain && (!g || g.plain),
    concreteCuYd: cuYd(fin.volIn3),
    bars,
    rebarLb: bars.reduce((a, b) => a + b.weightLb, 0),
    reinforcement: `${arrangementShort(fin.kind)}; ${layout}${reinforcementPad ? `; ${reinforcementPad}` : ''}`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: fp,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !failed,
    notes: [
      `${D} in cardboard form (Sonotube), ${tubeLen.toFixed(0)} in long, top ${input.reveal} in above grade. The concrete is placed against the form, not against the earth, so the 3 in cover of cast-against-earth concrete does not apply: ${COVER_TUBE} in to the ties (ACI 318-19 20.5.1.3.1).`,
      fin.kind === 'straight'
        ? `Straight pier: ${fin.depth} in below grade.${fin.lateralEmbedment > 0 ? ` Lateral embedment required ${fin.lateralEmbedment.toFixed(0)} in (IBC 2024 ${input.pierConstrained ? '1807.3.2.2' : '1807.3.2.1'}).` : ''}`
        : `Pier on ${fin.kind === 'pad' ? 'a square pad' : 'a round footing (poured in a bell form, treated as a flat disc of the same area)'}: the pad is designed like a spread footing with the pier as the pedestal.`,
      sh.plain ? 'Plain concrete pier: allowed because the building is in SDC A or B, there is no uplift, the pier is no taller than 3 times its diameter and it carries the loads unreinforced.' : `Reinforced pier: ${layout}. If the pier is poured on a hardened footing the same bars are dowels lapped with the pier bars (Class B, 1.3 ld).`,
    ],
  };
  return out;
}

const arrangementShort = (k: 'straight' | 'pad' | 'bell'): string => (k === 'straight' ? 'straight pier' : k === 'pad' ? 'pier on a square pad' : 'pier on a bell footing');

function tiesWeight(sh: Shaft, length: number, D: number): number {
  const dTie = D - 2 * COVER_TUBE - bar(sh.tieSize).db;
  const count = Math.floor(Math.min(sh.zone, length) / sh.spTop) + 1 + Math.ceil(Math.max(0, length - sh.zone) / sh.spBelow);
  return (count * (Math.PI * dTie + 8) * bar(sh.tieSize).lbPerFt) / 12;
}

export { ROUND, TUBE_STOCK_LENGTH };
