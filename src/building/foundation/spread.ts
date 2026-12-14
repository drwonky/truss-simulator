/**
 * Spread footing (pad) at a post, hold-down or brace base, with a pedestal or pier up to the top of the concrete.
 * The plan size and thickness are searched for the least cost (concrete plus bars) that passes:
 *  - ASD: bearing (with the eccentricity of any base moment and of the lateral load acting at the top of the
 *    concrete), overturning, uplift against 0.6D, sliding by friction / cohesion plus passive pressure;
 *  - strength: a plain concrete pad (ACI 318-19 Chapter 14: flexure 5 lambda sqrt(fc') Sm, one-way and two-way
 *    shear, phi 0.60, thickness reduced by 2 in for concrete cast against soil) when it passes, otherwise a reinforced
 *    pad (Chapter 13: punching at d/2, one-way shear at d, flexure with the minimum steel 0.0018 b h) whose bars are
 *    developed with a standard 90 degree hook where a straight bar does not fit.
 * The minimum plan size is the pedestal plus the 2 in projection of IRC R403.1.1 (and 12 in); the minimum thickness is the
 * footing minimum of the setting. The same solver sizes the footing under a round tube pier (pier.ts).
 */
import type { BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, comboName, evaluate, lrfdCombos, type ComboLoad } from './combos';
import { COVER, CONCRETE_PCF, PHI, bar, bearingCapacity, ceilTo, devLength, flexureAs, flexureCapacity, maxSoilPressure, oneWayVc, plainFlexureCapacity, plainShearCapacity, punchingVc } from './codes';
import { hookDevLength, hookTail, plainEffectiveThickness, plainPunchingCapacity } from './codes2';
import { barGroup, barLabel, check, connectorNeeds, cuYd, limitingCheck, maxRatio, minimum, slidingResistance, spliceAllowance, type Ctx } from './common';
import type { BarGroup, FoundationCheck, FootingDesign, PointMoment, SizeSetBy } from './types';

const T30 = Math.tan((30 * Math.PI) / 180);
const B_MAX = 168;
const H_MAX = 60;
/** Practical minimum plan size of a pad, in. */
export const PAD_MIN_PLAN = 12;
/** A bar pound is valued like this many cubic inches of concrete when two designs are compared. */
const BAR_COST = 150;
const ROUND = Math.sqrt(Math.PI) / 2;

interface PadGeom {
  B: number;
  h: number;
  pedW: number;
  pedArea: number;
  db: number;
  S: number;
  zs: number;
  /** Weights at a dead load factor of 1, lb. */
  wSlab: number;
  wPed: number;
  wSoil: number;
}

/** Pressure at x from the centre along the width B for a load pu with eccentricity e: linear, or triangular outside the kern. Pounds per in2. */
function pressureAt(pu: number, B: number, e: number): (x: number) => number {
  if (e <= B / 6) return (x) => (pu / (B * B)) * (1 + (12 * e * x) / B);
  const a = 3 * (B / 2 - e);
  if (a <= 0) return () => Infinity;
  const qmax = (2 * pu) / (a * B);
  const x0 = B / 2 - a;
  return (x) => (x <= x0 ? 0 : (qmax * (x - x0)) / a);
}

/** Moment and shear of the cantilever from the pedestal face to the footing edge, per full width B, at distance `from` the face for shear. */
function cantilever(q: (x: number) => number, B: number, ped: number): { mu: number; vu: (d: number) => number } {
  const N = 120;
  const x0 = ped / 2;
  const x1 = B / 2;
  const dx = (x1 - x0) / N;
  let mu = 0;
  for (let i = 0; i < N; i++) {
    const x = x0 + (i + 0.5) * dx;
    mu += q(x) * (x - x0) * dx * B;
  }
  return {
    mu,
    vu: (d: number) => {
      const a = x0 + d;
      if (a >= x1) return 0;
      const n = 60;
      const h = (x1 - a) / n;
      let v = 0;
      for (let i = 0; i < n; i++) v += q(a + (i + 0.5) * h) * h * B;
      return v;
    },
  };
}

export interface Choice {
  g: PadGeom;
  plain: boolean;
  size: number;
  n: number;
  spacing: number;
  as: number;
  d: number;
  hooked: boolean;
  checks: FoundationCheck[];
  pass: boolean;
  weightLb: number;
}

/** What the pad solver needs: the combinations at the top of the concrete, the pedestal or pier, and the options. */
export interface PadCore {
  ctx: Ctx;
  asd: ComboLoad[];
  lrfd: ComboLoad[];
  /** Pedestal or pier: side of the square of the same area (equal to the side for a square pedestal), and the plan area. */
  ped: { w: number; area: number };
  /** Anchor embedment to cover, in. */
  embed: number;
  /** Plan area of the post base on the concrete, in2. */
  baseArea: number;
  /** Plan of the footing is round (bell footing): the sizes are stepped as diameters. */
  roundPlan?: boolean;
  /** Plain concrete only (a bell footing form has no mat of bars). */
  plainOnly?: boolean;
  /** Minimum thickness beyond the footing minimum (development of the pier bars), in. */
  minThickness?: number;
  /** Hold-down pad on a strip: the strip's weight per ft (lb/ft), its dead load per ft, and the length of strip engaged, in. */
  strip?: { weightPlf: number; deadPlf: number; leff: number };
}

export interface PadSolution {
  fin: Choice;
  /** Side of the square pad (or of the square of the same area for a round footing), in. */
  B: number;
  /** Diameter of a round footing, in (0 for a square pad). */
  round: number;
  failed: boolean;
  checks: FoundationCheck[];
  setBy: SizeSetBy;
}

function geom(core: PadCore, B: number, h: number): PadGeom {
  const { frostDepth, reveal, soilUnitWeight } = core.ctx.input;
  const db = Math.max(frostDepth, h, core.embed + COVER - reveal);
  const S = db - h + reveal;
  const zs = db - h;
  const padArea = B * B;
  return {
    B,
    h,
    pedW: core.ped.w,
    pedArea: core.ped.area,
    db,
    S,
    zs,
    wSlab: (padArea * h * CONCRETE_PCF) / 1728,
    wPed: (core.ped.area * S * CONCRETE_PCF) / 1728,
    wSoil: ((padArea - core.ped.area) * zs * soilUnitWeight) / 1728,
  };
}

type Mode = 'auto' | 'plain' | 'steel';

function evalAt(core: PadCore, B: number, h: number, full = false, mode: Mode = 'auto'): Choice {
  const { ctx, asd, lrfd, ped } = core;
  const input = ctx.input;
  const pedW = ped.w;
  const g = geom(core, B, h);
  const H = g.S + g.h;
  const checks: FoundationCheck[] = [];
  const wTot = g.wSlab + g.wPed + g.wSoil;
  const fail = (): Choice => ({ g, plain: false, size: 4, n: 2, spacing: 0, as: 0, d: 0, hooked: false, checks, pass: false, weightLb: 0 });

  // ---- ASD: bearing and overturning
  let qWorst = { d: 0, name: '' };
  let eRatio = { d: 0, name: '' };
  for (const c of asd) {
    const p = -c.fz + c.dFac * wTot;
    if (p <= 0) continue;
    const ex = (Math.abs(c.my) + Math.abs(c.fx) * H) / p;
    const ey = (Math.abs(c.mx) + Math.abs(c.fy) * H) / p;
    const q = maxSoilPressure(p, B, B, ex, ey);
    if (q > qWorst.d) qWorst = { d: q, name: comboName(c) };
    const er = (ex + ey) / (B / 2);
    if (er > eRatio.d) eRatio = { d: er, name: comboName(c) };
  }
  checks.push(check('bearing', 'Soil bearing (footing, pedestal and soil weight included, base moment and shear at the top)', 'IBC 2024 1806.1; ASCE 7-22 2.4', qWorst.d, ctx.qa, 'psf', qWorst.name, `${B.toFixed(1)} in plan`));
  checks.push(check('overturning', 'Overturning: eccentricity within the base', 'IBC 2024 1807.2.3; ASCE 7-22 2.4.1', eRatio.d, 1, 'e / (B/2)', eRatio.name));

  // ---- ASD: uplift
  const wedge = input.soilWedge ? ((B * B * g.zs + 2 * B * T30 * g.zs * g.zs + (4 / 3) * T30 * T30 * g.zs * g.zs * g.zs - ped.area * g.zs) * input.soilUnitWeight) / 1728 : 0;
  const strip = core.strip;
  const extra = strip ? (strip.weightPlf * Math.max(0, strip.leff - B) + strip.deadPlf * strip.leff) / 12 : 0;
  let up = { d: 0, c: 1, name: '' };
  let upR = -Infinity;
  for (const c of asd) {
    if (c.fz <= 0) continue;
    const cap = c.dFac * (g.wSlab + g.wPed + wedge + extra);
    const r = cap > 0 ? c.fz / cap : Infinity;
    if (r > upR) {
      upR = r;
      up = { d: c.fz, c: cap, name: comboName(c) };
    }
  }
  if (up.d > 0) checks.push(check('uplift', `Uplift against 0.6D of the footing and pedestal${strip ? ', the strip and the wall' : ''}${input.soilWedge ? ' and the soil wedge' : ''}`, 'ASCE 7-22 2.4.1 combinations 7 and 8', up.d, up.c, 'lb', up.name));

  // ---- ASD: sliding
  let slide = { d: 0, c: 1, name: '' };
  let slideR = -Infinity;
  for (const c of asd) {
    if (!c.hasLateral) continue;
    const hh = Math.hypot(c.fx, c.fy);
    const n = Math.max(0, -c.fz + c.dFac * wTot);
    const cap = slidingResistance(input, { n, area: B * B, faceWidth: B, bottomDepth: g.db, topDepth: g.zs });
    const r = cap > 0 ? hh / cap : hh > 0 ? Infinity : 0;
    if (r > slideR) {
      slideR = r;
      slide = { d: hh, c: cap, name: comboName(c) };
    }
  }
  if (slideR > -Infinity && slide.d > 0) checks.push(check('sliding', 'Sliding (friction or cohesion, plus passive on the footing edge)', 'IBC 2024 1806.3', slide.d, slide.c, 'lb', slide.name));

  if (!full && !checks.every((c) => c.ok)) return fail();

  // ---- Strength: soil pressure under the factored loads
  const demands = lrfd
    .filter((c) => c.fz < 0)
    .map((c) => {
      const pu = -c.fz;
      const e = (Math.abs(c.mx) + Math.abs(c.fy) * H + Math.abs(c.my) + Math.abs(c.fx) * H) / pu;
      const cant = cantilever(pressureAt(pu, B, Math.min(e, B / 2 - 0.01)), B, pedW);
      return { c, pu, cant, name: comboName(c) };
    });
  let muMax = 0;
  let muName = '';
  for (const x of demands) {
    if (x.cant.mu > muMax) {
      muMax = x.cant.mu;
      muName = x.name;
    }
  }
  const puMax = demands.reduce((m, x) => Math.max(m, x.pu), 0);
  const projection = (B - pedW) / 2;
  const a1 = Math.max(core.baseArea, 36);
  const baseCheck = check('base-bearing', 'Bearing of the post base on the concrete', 'ACI 318-19 22.8.3.2', puMax, bearingCapacity(ctx.fc, a1, ped.area), 'lb');
  const thkMin = Math.max(ctx.min.thickness, core.minThickness ?? 0);

  // ---- Plain concrete pad (ACI 318-19 Chapter 14)
  if (mode !== 'steel') {
    const heff = plainEffectiveThickness(h);
    const ch: FoundationCheck[] = [];
    let vuMax = 0;
    let vuName = '';
    let vpMax = 0;
    let vpName = '';
    for (const x of demands) {
      const v = x.cant.vu(heff);
      if (v > vuMax) {
        vuMax = v;
        vuName = x.name;
      }
      const b1 = pedW + heff;
      const vNet = Math.max(0, x.pu - (x.pu / (B * B)) * b1 * b1);
      if (vNet > vpMax) {
        vpMax = vNet;
        vpName = x.name;
      }
    }
    ch.push(minimum('min-thickness', `Footing thickness at least ${thkMin} in`, core.minThickness && core.minThickness > ctx.min.thickness ? 'Pier bar development into the footing' : `${ctx.min.source}`, thkMin, h, 'in'));
    ch.push(check('flexure', 'Plain concrete flexure at the pedestal face (thickness less 2 in, cast against soil)', 'ACI 318-19 Ch. 14 (5 lambda sqrt(fc\') Sm, phi 0.60; 14.5.1.7 as read)', muMax, plainFlexureCapacity(ctx.fc, B, heff), 'in-lb', muName, `h - 2 = ${heff} in`));
    ch.push(check('shear', 'Plain concrete one-way shear at h from the pedestal face', 'ACI 318-19 Ch. 14 ((4/3) lambda sqrt(fc\') b h, phi 0.60)', vuMax, plainShearCapacity(ctx.fc, B, heff), 'lb', vuName));
    ch.push(check('punching', 'Plain concrete two-way shear at h/2 around the pedestal', 'ACI 318-19 Ch. 14 (conservative (4/3) lambda sqrt(fc\') bo h, phi 0.60)', vpMax, plainPunchingCapacity(ctx.fc, 4 * (pedW + heff), heff), 'lb', vpName));
    ch.push(check('projection-max', 'Projection not more than the thickness (plain footing)', 'IRC 2024 R403.1.1; IBC 2024 1905.6.2 item 2', projection, h, 'in'));
    ch.push(baseCheck);
    const pass = ch.every((x) => x.ok);
    if (pass || mode === 'plain' || core.plainOnly) return { g, plain: true, size: 0, n: 0, spacing: 0, as: 0, d: 0, hooked: false, checks: [...checks, ...ch], pass, weightLb: 0 };
  }
  if (core.plainOnly) return fail();

  // ---- Reinforced pad (ACI 318-19 Chapter 13)
  let best: Choice | undefined;
  for (const size of [3, 4, 5, 6]) {
    const dbar = bar(size).db;
    const d = h - COVER - dbar; // average of the two layers
    if (d < 6) continue;
    let vuMax = 0;
    let vuName = '';
    let vpMax = 0;
    let vpName = '';
    let vpDemand = 0;
    for (const x of demands) {
      const { c, pu } = x;
      const v = x.cant.vu(d);
      if (v > vuMax) {
        vuMax = v;
        vuName = x.name;
      }
      // Two-way shear: net shear on the perimeter plus the stress from the moment passed to the pedestal.
      const b1 = pedW + d;
      const vNet = Math.max(0, pu - (pu / (B * B)) * b1 * b1);
      const mt = Math.abs(c.mx) + Math.abs(c.my) + (Math.abs(c.fx) + Math.abs(c.fy)) * g.S;
      const gammaV = 1 - 1 / (1 + (2 / 3) * Math.sqrt(1));
      const jc = (d * b1 ** 3) / 6 + (b1 * d ** 3) / 6 + (d * b1 * b1 ** 2) / 2;
      const vu = vNet / (4 * b1 * d) + (gammaV * mt * (b1 / 2)) / jc;
      if (vu > vpMax) {
        vpMax = vu;
        vpName = x.name;
        vpDemand = vNet;
      }
    }
    const boP = 4 * (pedW + d);
    const vcP = punchingVc(ctx.fc, 1, 40, d, boP);
    const asFlex = flexureAs(muMax, B, d, ctx.fc);
    const asMin = 0.0018 * B * h;
    const asReq = Math.max(asFlex, asMin);
    if (!Number.isFinite(asReq)) continue;
    const maxSp = Math.min(3 * h, 18);
    const room = B - 2 * COVER - dbar;
    let n = Math.max(2, Math.ceil(asReq / bar(size).area));
    let spacing = room / (n - 1);
    if (spacing > maxSp) {
      n = Math.ceil(room / maxSp) + 1;
      spacing = room / (n - 1);
    }
    if (spacing < 4) continue;
    const asProv = n * bar(size).area;
    // Development from the pedestal face: a straight bar, or a standard 90 degree hook where the straight bar does not fit.
    // ACI 318-19 25.4.10.1: the length may be reduced by As required / As provided; not below 12 in (straight), 8 db or 6 in (hook).
    const red = Math.min(1, asFlex / asProv);
    const ldStraight = Math.max(12, devLength(size, ctx.fc, spacing - dbar, COVER) * red);
    const tailFits = hookTail(size) + COVER + 1.5 <= h;
    const ldHook = Math.max(8 * dbar, 6, hookDevLength(size, ctx.fc) * red);
    const avail = projection - COVER;
    const useHook = tailFits && ldHook < ldStraight && ldStraight > avail;
    const ldNeed = useHook ? ldHook : ldStraight;
    const rho = asProv / (B * d);
    const vcap = PHI.shear * oneWayVc(ctx.fc, rho, B, d);
    const ch: FoundationCheck[] = [];
    ch.push(minimum('min-thickness', `Footing thickness at least ${thkMin} in`, core.minThickness && core.minThickness > ctx.min.thickness ? 'Pier bar development into the footing' : `${ctx.min.source}`, thkMin, h, 'in'));
    ch.push(check('punching', 'Two-way (punching) shear at d/2 around the pedestal', 'ACI 318-19 22.6.5.2 (vc = 4 lambda sqrt(fc\') for beta 1), 22.6.4.1, 8.4.4.2', vpMax, PHI.shear * vcP, 'psi', vpName, `Vu net ${Math.round(vpDemand)} lb, d ${d.toFixed(2)} in`));
    ch.push(check('shear', 'One-way shear at d from the pedestal face', 'ACI 318-19 22.5.5.1, 13.2.6', vuMax, vcap, 'lb', vuName));
    ch.push(check('flexure', 'Flexure at the pedestal face', 'ACI 318-19 13.2.7, 22.3', muMax, flexureCapacity(asProv, B, d, ctx.fc), 'in-lb', muName));
    ch.push(minimum('min-steel', 'Minimum steel 0.0018 b h each way', 'ACI 318-19 7.6.1.1, 24.4.3.2', asMin, asProv, 'in2'));
    ch.push(check('devlen', useHook ? 'Development length of the bars from the pedestal face (standard 90 degree hook)' : 'Development length from the pedestal face (straight bar)', useHook ? 'ACI 318-19 25.4.3 (hook), 25.4.10.1' : 'ACI 318-19 25.4.2.3, 25.4.10.1', ldNeed, avail, 'in'));
    ch.push(minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, d, 'in'));
    ch.push(baseCheck);
    const pass = ch.every((x) => x.ok);
    const lenIn = B - 2 * COVER + (useHook ? 2 * hookTail(size) : 0);
    const weightLb = (n * 2 * lenIn * bar(size).lbPerFt) / 12;
    const choice: Choice = { g, plain: false, size, n, spacing, as: asProv, d, hooked: useHook, checks: [...checks, ...ch], pass, weightLb };
    if (pass && (!best || !best.pass || choice.weightLb < best.weightLb)) best = choice;
    else best ??= choice;
  }
  if (!best) return { ...fail(), checks: [...checks, minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, h - COVER - 1, 'in')] };
  return best;
}

const cost = (core: PadCore, c: Choice): number => c.g.B * c.g.B * c.g.h + core.ped.area * c.g.S + BAR_COST * c.weightLb;

/** Search the plan size and thickness for the least cost that passes. */
export function solvePad(core: PadCore): PadSolution {
  const { ctx } = core;
  const step = 2;
  const planMin = Math.max(PAD_MIN_PLAN, core.ped.w + 2 * ctx.min.projection);
  const hStart = Math.max(ctx.min.thickness, core.minThickness ?? 0);
  // The sizes tried: side B of a square pad, or the square of the same area as a round footing of diameter D.
  const sizes: number[] = [];
  if (core.roundPlan) for (let D = ceilTo(planMin / ROUND, step); D * ROUND <= B_MAX; D += step) sizes.push(D * ROUND);
  else for (let B = ceilTo(planMin, step); B <= B_MAX; B += step) sizes.push(B);
  let bestC: Choice | undefined;
  let bestCost = Infinity;
  for (const B of sizes) {
    if (B * B * hStart + core.ped.area * Math.max(0, ctx.input.frostDepth + ctx.input.reveal - hStart) >= bestCost) break;
    for (let h = hStart; h <= H_MAX; h += 1) {
      const lower = B * B * h + core.ped.area * (geom(core, B, h).S);
      if (lower >= bestCost) break;
      const ch = evalAt(core, B, h);
      if (ch.pass) {
        const c = cost(core, ch);
        if (c < bestCost) {
          bestC = ch;
          bestCost = c;
        }
        break;
      }
    }
  }
  const failed = !bestC;
  const Bfail = sizes[sizes.length - 1] ?? B_MAX;
  const fin = bestC ?? evalAt(core, Bfail, H_MAX, true);
  const { g } = fin;
  const checks = fin.checks.slice();
  const { input } = ctx;
  checks.push(minimum('frost', 'Bottom of footing below grade at least the frost depth', 'IRC 2024 R403.1.4', input.frostDepth, g.db, 'in'));
  checks.push(minimum('embed', 'Total depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', core.embed + COVER, g.db + input.reveal, 'in'));
  checks.push(minimum('projection', `Projection beyond the pedestal at least ${ctx.min.projection} in`, 'IRC 2024 R403.1.1', ctx.min.projection, (g.B - g.pedW) / 2, 'in'));

  // What set the size: the check that stopped the next smaller plan size and the next thinner slab, or the minimum.
  const mode: Mode = fin.plain ? 'plain' : 'steel';
  const idx = sizes.indexOf(g.B);
  let widthWhy: string;
  const planMinNote = `minimum plan size (${core.ped.w < 11.9 ? 'pedestal' : core.roundPlan ? 'pier' : 'pedestal'} plus ${ctx.min.projection} in projection each side, IRC R403.1.1)`;
  if (failed) widthWhy = limitingCheck(checks) || 'no size passes';
  else if (idx > 0) {
    const smaller = evalAt(core, sizes[idx - 1]!, g.h, true, mode);
    widthWhy = limitingCheck(smaller.checks) || 'practical size steps';
  } else widthWhy = planMinNote;
  let depthWhy = `minimum thickness (${core.minThickness && core.minThickness > ctx.min.thickness ? 'pier bar development' : ctx.min.source + ', ' + ctx.min.thickness + ' in'})`;
  if (!failed && g.h > hStart) {
    const thinner = evalAt(core, g.B, g.h - 1, true, mode);
    depthWhy = limitingCheck(thinner.checks) || 'frost depth and anchor embedment';
  }
  const dia = core.roundPlan ? `${Math.round(g.B / ROUND)} in diameter` : `${Math.round(g.B)} in square`;
  const setBy: SizeSetBy = {
    width: widthWhy,
    depth: depthWhy,
    text: `Size set by: ${widthWhy} (${dia}); thickness set by: ${depthWhy} (${g.h} in${fin.plain ? ', plain concrete' : ', reinforced'}).`,
  };
  return { fin, B: g.B, round: core.roundPlan ? g.B / ROUND : 0, failed, checks, setBy };
}

export interface PadInput {
  id: string;
  label: string;
  point: BaseReactionPoint;
  moment?: PointMoment;
  connectors: FoundationConnector[];
  /** Other ids the connectors may be attached to (a line, for a hold-down pad). */
  alsoIds?: string[];
  /** Hold-down pad on a strip: the strip's weight per ft (lb/ft), its dead load per ft, and the length of strip engaged, in. */
  strip?: { weightPlf: number; deadPlf: number; leff: number };
}

export function designPad(inp: PadInput, ctx: Ctx): FootingDesign {
  const { point } = inp;
  const need = connectorNeeds(inp.connectors, [point.id, ...(inp.alsoIds ?? [])]);
  const fp = { width: need.footprint.width || 6, length: need.footprint.length || 6 };
  const c2 = Math.max(fp.width, fp.length);
  // A steel base plate comes with its own edge distance (the plate and its rods, and the anchor strength): the pedestal is twice that from the post centre. Other connectors: the footprint and 3 in either side.
  const pedNeed = need.edge > 0 ? Math.max(2 * need.edge, c2 + 2) : c2 + 6;
  const pedW = Math.max(8, ceilTo(pedNeed, 2));
  const asd = evaluate(asdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  const lrfd = evaluate(lrfdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  const core: PadCore = { ctx, asd, lrfd, ped: { w: pedW, area: pedW * pedW }, embed: need.embedment, baseArea: fp.width * fp.length, strip: inp.strip };
  const sol = solvePad(core);
  const { fin } = sol;
  const { g } = fin;
  const input = ctx.input;
  const checks = sol.checks.slice();
  checks.push(minimum('pedestal', need.edge > 0 ? 'Pedestal holds the base plate and the anchor edge distance' : 'Pedestal holds the connector footprint with 3 in edge', "Connector footprint and edge distance (the connector design's)", pedNeed, pedW, 'in'));
  checks.push(minimum('pedestal-ratio', 'Plain pedestal height not more than 3 times its least dimension', 'ACI 318-19 Ch. 14 (pedestal, as read; numbering not confirmed)', g.S / 3, pedW, 'in'));

  const bars: BarGroup[] = [];
  if (!fin.plain) {
    const barLen = g.B - 2 * COVER + (fin.hooked ? 2 * hookTail(fin.size) : 0);
    const ld = devLength(fin.size, ctx.fc, fin.spacing - bar(fin.size).db, COVER);
    bars.push(barGroup('P1', fin.hooked ? 'Bottom, each way (90 degree hooks up)' : 'Bottom, each way', fin.size, fin.n * 2, barLen + spliceAllowance(barLen, ld), fin.spacing));
  }
  const volIn3 = g.B * g.B * g.h + g.pedArea * g.S;
  const shape: FootingShape = { id: inp.id, kind: 'spread', x0: point.x, y0: point.y, x1: point.x, y1: point.y, width: g.B, length: g.B, depth: g.h };
  const loads: LoadsByType = {};
  for (const [k, v] of Object.entries(point.loads)) loads[k as keyof LoadsByType] = { ...v };
  const out: FootingDesign = {
    id: inp.id,
    label: inp.label,
    kind: 'spread',
    sizeSetBy: sol.setBy,
    carries: [point.id],
    shape,
    dims: { width: g.B, length: g.B, thickness: g.h, bottomBelowGrade: g.db, stemHeight: g.S, stemWidth: g.pedW, totalDepth: g.db + input.reveal },
    plain: fin.plain,
    concreteCuYd: cuYd(volIn3),
    bars,
    rebarLb: bars.reduce((a, b) => a + b.weightLb, 0),
    reinforcement: fin.plain ? 'plain concrete (no bars)' : `${fin.n} ${barLabel(fin.size)} each way at ${fin.spacing.toFixed(1)} in${fin.hooked ? ', 90 degree hooks' : ''}`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: fp,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !sol.failed,
    notes: [
      `Pedestal ${g.pedW} in square, ${g.S.toFixed(0)} in high from the top of the slab (${input.reveal} in above grade): it carries the post base up to the top of the concrete and holds the anchors; where the slab reached the top of the concrete the post base would sit on the pad.`,
      fin.plain
        ? 'Plain concrete pad: it passes flexure and shear unreinforced (ACI 318-19 Chapter 14, thickness less 2 in against soil), the projection is not more than the thickness (IBC 1905.6.2 item 2, IRC R403.1.1).'
        : 'Reinforced pad: a plain pad would not carry the cantilever, shear or the projection limit.',
    ],
  };
  return out;
}

export function padPlanSize(f: FootingDesign): number {
  return f.dims.width;
}

export type { ComboLoad };
