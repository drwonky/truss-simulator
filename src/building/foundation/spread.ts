/**
 * Square spread (pad) footing at a post, hold-down or brace base, with a concrete pedestal up to the top of
 * the concrete. The plan size and thickness are searched for the smallest volume that passes:
 *  - ASD: bearing (with the eccentricity of any base moment and of the lateral load acting at the top of the
 *    concrete), overturning, uplift against 0.6D, sliding by friction / cohesion plus passive pressure;
 *  - strength: two-way (punching) shear at d/2 around the pedestal, one-way shear at d, flexure with the
 *    minimum steel 0.0018 b h, bar development from the pedestal face (ACI 318-19 Chapter 13, 22, 25).
 */
import type { BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, comboName, evaluate, lrfdCombos, type ComboLoad } from './combos';
import { COVER, CONCRETE_PCF, PHI, bar, bearingCapacity, ceilTo, devLength, flexureAs, flexureCapacity, maxSoilPressure, oneWayVc, punchingVc } from './codes';
import { barGroup, barLabel, check, connectorNeeds, cuYd, maxRatio, minimum, slidingResistance, spliceAllowance, type Ctx } from './common';
import type { BarGroup, FoundationCheck, FootingDesign, PointMoment } from './types';

const T30 = Math.tan((30 * Math.PI) / 180);
const B_MIN = 18;
const B_MAX = 168;
const H_MAX = 60;

interface PadGeom {
  B: number;
  h: number;
  pedW: number;
  db: number;
  S: number;
  zs: number;
  /** Weights at a dead load factor of 1, lb. */
  wSlab: number;
  wPed: number;
  wSoil: number;
}

function geom(ctx: Ctx, embed: number, pedW: number, B: number, h: number): PadGeom {
  const { frostDepth, reveal, soilUnitWeight } = ctx.input;
  const db = Math.max(frostDepth, h, embed + COVER - reveal);
  const S = db - h + reveal;
  const zs = db - h;
  return {
    B,
    h,
    pedW,
    db,
    S,
    zs,
    wSlab: (B * B * h * CONCRETE_PCF) / 1728,
    wPed: (pedW * pedW * S * CONCRETE_PCF) / 1728,
    wSoil: ((B * B - pedW * pedW) * zs * soilUnitWeight) / 1728,
  };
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
  const N = 200;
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
      const n = 100;
      const h = (x1 - a) / n;
      let v = 0;
      for (let i = 0; i < n; i++) v += q(a + (i + 0.5) * h) * h * B;
      return v;
    },
  };
}

interface Choice {
  g: PadGeom;
  size: number;
  n: number;
  spacing: number;
  as: number;
  d: number;
  checks: FoundationCheck[];
  pass: boolean;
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
  const pedW = Math.max(12, ceilTo(c2 + 6, 2));
  const asd = evaluate(asdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  const lrfd = evaluate(lrfdCombos(ctx.sds), point.loads, point.loadsReversed, inp.moment);
  const input = ctx.input;

  const evalAt = (B: number, h: number, full = false): Choice => {
    const g = geom(ctx, need.embedment, pedW, B, h);
    const H = g.S + g.h;
    const checks: FoundationCheck[] = [];
    const wTot = g.wSlab + g.wPed + g.wSoil;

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
    checks.push(check('bearing', 'Soil bearing (footing, pedestal and soil weight included, base moment and shear at the top)', 'IBC 2024 1806.1; ASCE 7-22 2.4', qWorst.d, ctx.qa, 'psf', qWorst.name, `${B} x ${B} in`));
    checks.push(check('overturning', 'Overturning: eccentricity within the base', 'IBC 2024 1807.2.3; ASCE 7-22 2.4.1', eRatio.d, 1, 'e / (B/2)', eRatio.name));

    // ---- ASD: uplift
    const wedge = input.soilWedge ? ((B * B * g.zs + 2 * B * T30 * g.zs * g.zs + (4 / 3) * T30 * T30 * g.zs * g.zs * g.zs - pedW * pedW * g.zs) * input.soilUnitWeight) / 1728 : 0;
    const extra = inp.strip ? (inp.strip.weightPlf * Math.max(0, inp.strip.leff - B) + inp.strip.deadPlf * inp.strip.leff) / 12 : 0;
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
    if (up.d > 0) checks.push(check('uplift', `Uplift against 0.6D of the footing and pedestal${inp.strip ? ', the strip and the wall' : ''}${input.soilWedge ? ' and the soil wedge' : ''}`, 'ASCE 7-22 2.4.1 combinations 7 and 8', up.d, up.c, 'lb', up.name));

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

    // ---- Strength: soil pressure under the factored loads, punching, shear, flexure
    if (!full && !checks.every((c) => c.ok)) return { g, size: 4, n: 2, spacing: 0, as: 0, d: 0, checks, pass: false };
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
    let best: Choice | undefined;
    for (const size of [4, 5, 6, 7, 8]) {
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
      // Steel: flexure, minimum, spacing.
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
      if (spacing < 6) continue;
      const asProv = n * bar(size).area;
      // ACI 318-19 25.4.10.1: development may be reduced by As required / As provided where the steel is in excess; not below 12 in.
      const ldNeed = Math.max(12, devLength(size, ctx.fc, spacing - dbar, COVER) * Math.min(1, asFlex / asProv));
      const avail = (B - pedW) / 2 - COVER;
      const rho = asProv / (B * d);
      const vcap = PHI.shear * oneWayVc(ctx.fc, rho, B, d);
      const ch: FoundationCheck[] = [];
      ch.push(check('punching', 'Two-way (punching) shear at d/2 around the pedestal', 'ACI 318-19 22.6.5.2 (vc = 4 lambda sqrt(fc\') for beta 1), 22.6.4.1, 8.4.4.2', vpMax, PHI.shear * vcP, 'psi', vpName, `Vu net ${Math.round(vpDemand)} lb, d ${d.toFixed(2)} in`));
      ch.push(check('shear', 'One-way shear at d from the pedestal face', 'ACI 318-19 22.5.5.1, 13.2.6', vuMax, vcap, 'lb', vuName));
      ch.push(check('flexure', 'Flexure at the pedestal face', 'ACI 318-19 13.2.7, 22.3', muMax, flexureCapacity(asProv, B, d, ctx.fc), 'in-lb', muName));
      ch.push(minimum('min-steel', 'Minimum steel 0.0018 b h each way', 'ACI 318-19 7.6.1.1, 24.4.3.2', asMin, asProv, 'in2'));
      ch.push(check('devlen', 'Development length from the pedestal face', 'ACI 318-19 25.4.2.3', ldNeed, avail, 'in'));
      ch.push(minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, d, 'in'));
      const a1 = fp.width * fp.length;
      ch.push(check('base-bearing', 'Bearing of the post base on the concrete', 'ACI 318-19 22.8.3.2', puMax, bearingCapacity(ctx.fc, Math.max(a1, 36), pedW * pedW), 'lb'));
      const pass = ch.every((x) => x.ok);
      const choice: Choice = { g, size, n, spacing, as: asProv, d, checks: ch, pass };
      if (pass) {
        best = choice;
        break;
      }
      best ??= choice;
    }
    const pass0 = checks.every((c) => c.ok);
    if (!best) {
      return { g, size: 8, n: 2, spacing: 0, as: 0, d: 0, checks: [...checks, minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, h - COVER - 1, 'in')], pass: false };
    }
    return { ...best, checks: [...checks, ...best.checks], pass: best.pass && pass0 };
  };

  // Search plan size and thickness for the smallest concrete volume.
  let bestC: Choice | undefined;
  let bestVol = Infinity;
  for (let B = Math.max(B_MIN, pedW + 4); B <= B_MAX; B += 3) {
    for (let h = 10; h <= H_MAX; h += 1) {
      const dbHere = Math.max(input.frostDepth, h, need.embedment + COVER - input.reveal);
      const vol = B * B * h + pedW * pedW * (dbHere - h + input.reveal);
      if (vol >= bestVol) break;
      const ch = evalAt(B, h);
      if (ch.pass) {
        bestC = ch;
        bestVol = vol;
        break;
      }
    }
  }
  const failed = !bestC;
  const fin = bestC ?? evalAt(B_MAX, H_MAX, true);
  const { g } = fin;

  const checks = fin.checks.slice();
  checks.push(minimum('frost', 'Bottom of footing below grade at least the frost depth', 'IRC 2024 R403.1.4', input.frostDepth, g.db, 'in'));
  checks.push(minimum('embed', 'Total depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', need.embedment + COVER, g.db + input.reveal, 'in', need.labels.join('; ')));
  checks.push(minimum('projection', 'Projection beyond the pedestal at least 2 in', 'IRC 2024 R403.1.1', 2, (g.B - pedW) / 2, 'in'));
  checks.push(minimum('pedestal', 'Pedestal holds the connector footprint with 3 in edge', 'Connector footprint (edge distance of the anchors is the connector design\'s)', c2 + 6, pedW, 'in'));

  const bars: BarGroup[] = [];
  const barLen = g.B - 2 * COVER;
  const ld = devLength(fin.size, ctx.fc, fin.spacing - bar(fin.size).db, COVER);
  bars.push(barGroup('P1', 'Bottom, each way', fin.size, fin.n * 2, barLen + spliceAllowance(barLen, ld), fin.spacing));
  const volIn3 = g.B * g.B * g.h + g.pedW * g.pedW * g.S;
  const shape: FootingShape = { id: inp.id, kind: 'spread', x0: point.x, y0: point.y, x1: point.x, y1: point.y, width: g.B, length: g.B, depth: g.h };
  const loads: LoadsByType = {};
  for (const [k, v] of Object.entries(point.loads)) loads[k as keyof LoadsByType] = { ...v };
  const out: FootingDesign = {
    id: inp.id,
    label: inp.label,
    kind: 'spread',
    carries: [point.id],
    shape,
    dims: { width: g.B, length: g.B, thickness: g.h, bottomBelowGrade: g.db, stemHeight: g.S, stemWidth: g.pedW, totalDepth: g.db + input.reveal },
    plain: false,
    concreteCuYd: cuYd(volIn3),
    bars,
    rebarLb: bars.reduce((a, b) => a + b.weightLb, 0),
    reinforcement: `${fin.n} ${barLabel(fin.size)} each way at ${fin.spacing.toFixed(1)} in`,
    checks,
    loads,
    embedment: need.embedment,
    footprint: fp,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !failed,
    notes: [
      `Pedestal ${g.pedW} in square, ${g.S.toFixed(0)} in high from the top of the slab (${input.reveal} in above grade).`,
      'Reinforced pad: isolated plain pads are not used under posts (IBC 1905.6.2 limits plain concrete in SDC C and higher).',
    ],
  };
  return out;
}

export function padPlanSize(f: FootingDesign): number {
  return f.dims.width;
}

export type { ComboLoad, Choice };
