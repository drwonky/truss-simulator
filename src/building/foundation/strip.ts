/**
 * Strip footing under a stud wall line. Width from the soil bearing under the ASD combinations (footing,
 * stem and soil weight included) and the IRC R403.1.1 minimum; thickness from plain concrete (ACI 318-19
 * Chapter 14) when that works, otherwise reinforced (Chapter 13, minimum steel 0.0018 b h); the bottom at
 * least the frost depth below grade and deep enough for the anchors. Two or more continuous bars run the
 * length (IBC 1905.6.2, IRC R403.1.3). Hold-down points on the wall get an uplift check; a local pad is
 * requested where the strip's weight is not enough.
 */
import type { BaseReactionLine, BaseReactionPoint, FoundationConnector, FootingShape, LoadsByType } from '../contract';
import { asdCombos, comboName, evaluate, lrfdCombos, sumLoads, type ComboLoad } from './combos';
import { COVER, PHI, bar, devLength, flexureAs, flexureCapacity, oneWayVc, plainFlexureCapacity, plainShearCapacity } from './codes';
import { barGroup, barLabel, check, connectorNeeds, cuYd, highSeismic, lineLength, maxRatio, minimum, slidingResistance, spliceAllowance, type Ctx } from './common';
import type { BarGroup, FoundationCheck, FootingDesign } from './types';

export const STEM_WIDTH = 8;
const T30 = Math.tan((30 * Math.PI) / 180);

interface Profile {
  id: string;
  loads: LoadsByType;
  reversed?: LoadsByType;
}

interface PointPos {
  p: BaseReactionPoint;
  s: number;
  leff: number;
}

export interface StripOutput {
  footing: FootingDesign;
  /** Points whose uplift the strip alone cannot hold: they get a local pad (with what the strip adds). */
  padPointIds: string[];
  padInfo: Map<string, { weightPlf: number; deadPlf: number; leff: number }>;
}

function scaleLoads(l: LoadsByType, k: number): LoadsByType {
  return sumLoads([l], k);
}

function worst<T>(items: T[], f: (t: T) => { d: number; c: number }): { d: number; c: number; item: T | undefined } {
  let best: { d: number; c: number; item: T | undefined } = { d: 0, c: 1, item: undefined };
  let bestR = -Infinity;
  for (const it of items) {
    const { d, c } = f(it);
    const r = c > 0 ? d / c : d > 0 ? Infinity : -Infinity;
    if (r > bestR) {
      bestR = r;
      best = { d, c, item: it };
    }
  }
  return best;
}

interface Section {
  t: number;
  b: number;
  db: number;
  stem: number;
  soilDepth: number;
  wFt: number;
  wSoil: number;
}

function section(ctx: Ctx, embed: number, t: number, b: number): Section {
  const { frostDepth, reveal, soilUnitWeight } = ctx.input;
  const db = Math.max(frostDepth, t, embed + COVER - reveal);
  const stem = db - t + reveal;
  const soilDepth = db - t;
  return { t, b, db, stem, soilDepth, wFt: ((b * t + STEM_WIDTH * stem) * 150) / 144, wSoil: ((b - STEM_WIDTH) * soilDepth * soilUnitWeight) / 144 };
}

export function designStrip(line: BaseReactionLine, points: BaseReactionPoint[], connectors: FoundationConnector[], ctx: Ctx): StripOutput {
  const Lf = lineLength(line);
  const dx = (line.x1 - line.x0) / (Lf || 1);
  const dy = (line.y1 - line.y0) / (Lf || 1);
  const need = connectorNeeds(connectors, [line.id, ...points.map((p) => p.id)]);
  const asd = asdCombos(ctx.sds);
  const lrfd = lrfdCombos(ctx.sds);

  // Positions of the points along the wall and the length of strip each can call on.
  const pos: PointPos[] = points
    .map((p) => ({ p, s: Math.max(0, Math.min(Lf, (p.x - line.x0) * dx + (p.y - line.y0) * dy)), leff: 0 }))
    .sort((a, b) => a.s - b.s);
  pos.forEach((q, i) => {
    const prev = i > 0 ? pos[i - 1]!.s : q.s - 72;
    const next = i < pos.length - 1 ? pos[i + 1]!.s : q.s + 72;
    const left = Math.min(72, (q.s - prev) / 2, q.s);
    const right = Math.min(72, (next - q.s) / 2, Lf - q.s);
    q.leff = Math.max(24, left + right);
  });

  // Load profiles: the wall alone, and the wall with each point's compression spread over its length of strip.
  const profiles: Profile[] = [{ id: 'wall', loads: line.loadsPlf }];
  for (const q of pos) {
    const k = 12 / q.leff;
    profiles.push({
      id: q.p.id,
      loads: sumLoads([line.loadsPlf, scaleLoads(q.p.loads, k)]),
      reversed: q.p.loadsReversed ? sumLoads([line.loadsPlf, scaleLoads(q.p.loadsReversed, k)]) : undefined,
    });
  }
  const asdC: { profile: string; c: ComboLoad }[] = [];
  const lrfdC: { profile: string; c: ComboLoad }[] = [];
  for (const pr of profiles) {
    for (const c of evaluate(asd, pr.loads, pr.reversed)) asdC.push({ profile: pr.id, c });
    for (const c of evaluate(lrfd, pr.loads, pr.reversed)) lrfdC.push({ profile: pr.id, c });
  }

  const soilPressure = (s: Section): { d: number; c: number; name: string } => {
    const w = worst(asdC, ({ c }) => {
      const p = -c.fz + c.dFac * (s.wFt + s.wSoil);
      return { d: p > 0 ? (p / s.b) * 12 : 0, c: ctx.qa };
    });
    return { d: w.d, c: w.c, name: w.item ? comboName(w.item.c) + (w.item.profile === 'wall' ? '' : ` at ${w.item.profile}`) : '' };
  };

  // Width from bearing and the IRC minimum, for a slab thickness t.
  const widthFor = (t: number): Section => {
    for (let b = Math.max(12, STEM_WIDTH + 4); b <= 96; b += 1) {
      const s = section(ctx, need.embedment, t, b);
      if (soilPressure(s).d <= ctx.qa) return s;
    }
    return section(ctx, need.embedment, t, 96);
  };

  // Transverse flexure and shear demands (per ft of wall, factored net soil pressure).
  const transverse = (s: Section): { mu: number; muCombo: string; vuAt: (x: number) => { v: number; combo: string } } => {
    const p = (s.b - STEM_WIDTH) / 2;
    const mu = (c: ComboLoad): number => 12 * (Math.max(0, -c.fz) / 12 / s.b) * (p * p) / 2;
    let best = 0;
    let bestId = '';
    for (const it of lrfdC) {
      const m = mu(it.c);
      if (m > best) {
        best = m;
        bestId = comboName(it.c);
      }
    }
    return {
      mu: best,
      muCombo: bestId,
      vuAt: (x: number) => {
        let bv = 0;
        let id = '';
        for (const it of lrfdC) {
          const v = 12 * (Math.max(0, -it.c.fz) / 12 / s.b) * Math.max(0, p - x);
          if (v > bv) {
            bv = v;
            id = comboName(it.c);
          }
        }
        return { v: bv, combo: id };
      },
    };
  };

  type Choice = { s: Section; plain: boolean; size: number; spacing: number; as: number; d: number };
  let pick: Choice | undefined;
  // Plain concrete first: thickness 8 in (ACI 318-19 plain minimum) to 12 in, projection 2 in to t (IRC R403.1.1).
  for (let t = 8; t <= 12 && !pick; t += 1) {
    const s = widthFor(t);
    const proj = (s.b - STEM_WIDTH) / 2;
    if (proj < 2 || proj > t) continue;
    const tr = transverse(s);
    if (tr.mu <= plainFlexureCapacity(ctx.fc, 12, t) && tr.vuAt(t).v <= plainShearCapacity(ctx.fc, 12, t)) pick = { s, plain: true, size: 0, spacing: 0, as: 0, d: 0 };
  }
  // Reinforced: bars across the strip.
  for (let t = 10; t <= 36 && !pick; t += 1) {
    const s = widthFor(t);
    const proj = (s.b - STEM_WIDTH) / 2;
    if (proj < 2) continue;
    const tr = transverse(s);
    for (const size of [4, 5, 6]) {
      const db = bar(size).db;
      const d = t - COVER - db / 2;
      if (d < 6) continue;
      const asReq = Math.max(flexureAs(tr.mu, 12, d, ctx.fc), 0.0018 * 12 * t);
      if (!Number.isFinite(asReq)) continue;
      const maxSp = Math.min(3 * t, 18);
      let spacing = Math.min(maxSp, Math.floor((12 * bar(size).area) / asReq));
      if (spacing < 4) continue;
      spacing = Math.max(4, spacing);
      const asProv = (12 * bar(size).area) / spacing;
      const rho = asProv / (12 * d);
      const vcap = PHI.shear * oneWayVc(ctx.fc, rho, 12, d);
      const ld = devLength(size, ctx.fc, spacing - db, COVER);
      if (tr.vuAt(d).v <= vcap && ld <= proj - COVER) pick = { s, plain: false, size, spacing, as: asProv, d };
      if (pick) break;
    }
  }
  const failedToFit = !pick;
  const fin: Choice = pick ?? (() => {
    const s = widthFor(36);
    return { s, plain: false, size: 6, spacing: 4, as: (12 * bar(6).area) / 4, d: 36 - COVER - bar(6).db / 2 };
  })();
  const { s } = fin;
  const tr = transverse(s);
  const proj = (s.b - STEM_WIDTH) / 2;

  // Longitudinal bars: at least two, 0.002 b t of steel (IBC 1905.6.2 item 3).
  const asLongReq = 0.002 * s.b * s.t;
  let longSize = 4;
  let nLong = Math.max(2, Math.ceil(asLongReq / bar(4).area));
  if (nLong > 4) {
    longSize = 5;
    nLong = Math.max(2, Math.ceil(asLongReq / bar(5).area));
  }
  if (nLong % 2 === 1 && s.t > 8) nLong += 1;
  const asLong = nLong * bar(longSize).area;

  const checks: FoundationCheck[] = [];
  const q = soilPressure(s);
  checks.push(check('bearing', 'Soil bearing under the strip (footing, stem and soil weight included)', 'IBC 2024 1806.1; ASCE 7-22 2.4', q.d, ctx.qa, 'psf', q.name, `width ${s.b} in`));
  checks.push(minimum('irc-width', 'Footing width at least 12 in', 'IRC 2024 R403.1.1 (Table R403.1(1) minimum)', 12, s.b, 'in'));
  checks.push(minimum('irc-thickness', 'Thickness at least 6 in (8 in for plain concrete)', 'IRC 2024 R403.1.1; ACI 318-19 Ch. 14', fin.plain ? 8 : 6, s.t, 'in'));
  checks.push(minimum('projection', 'Projection beyond the stem at least 2 in', 'IRC 2024 R403.1.1', 2, proj, 'in'));
  if (fin.plain) checks.push(check('projection-max', 'Projection not more than the thickness (plain footing)', 'IRC 2024 R403.1.1', proj, s.t, 'in'));
  checks.push(minimum('frost', 'Bottom of footing below grade at least the frost depth', 'IRC 2024 R403.1.4', ctx.input.frostDepth, s.db, 'in'));
  checks.push(minimum('embed', 'Total depth covers the anchor embedment plus 3 in cover', 'ACI 318-19 20.5.1.3; connector', need.embedment + COVER, s.db + ctx.input.reveal, 'in', need.labels.join('; ')));
  if (fin.plain) {
    checks.push(check('flexure', 'Plain concrete transverse flexure at the stem face', 'ACI 318-19 14.5.2 (5 sqrt(fc\') Sm, phi 0.60)', tr.mu, plainFlexureCapacity(ctx.fc, 12, s.t), 'in-lb/ft', tr.muCombo));
    const v = tr.vuAt(s.t);
    checks.push(check('shear', 'Plain concrete one-way shear at h from the stem face', 'ACI 318-19 14.5.5 ((4/3) sqrt(fc\') b h, phi 0.60)', v.v, plainShearCapacity(ctx.fc, 12, s.t), 'lb/ft', v.combo));
  } else {
    checks.push(check('flexure', 'Transverse flexure at the stem face', 'ACI 318-19 13.2.7, 22.3', tr.mu, flexureCapacity(fin.as, 12, fin.d, ctx.fc), 'in-lb/ft', tr.muCombo));
    checks.push(minimum('min-steel', 'Minimum transverse steel 0.0018 b h', 'ACI 318-19 7.6.1.1, 24.4.3.2', 0.0018 * 12 * s.t, fin.as, 'in2/ft'));
    const v = tr.vuAt(fin.d);
    checks.push(check('shear', 'One-way shear at d from the stem face', 'ACI 318-19 22.5.5.1, 7.4.3.2', v.v, PHI.shear * oneWayVc(ctx.fc, fin.as / (12 * fin.d), 12, fin.d), 'lb/ft', v.combo));
    checks.push(check('devlen', 'Development length of the transverse bars beyond the stem face', 'ACI 318-19 25.4.2.3', devLength(fin.size, ctx.fc, fin.spacing - bar(fin.size).db, COVER), proj - COVER, 'in'));
    checks.push(minimum('eff-depth', 'Effective depth at least 6 in', 'ACI 318-19 13.3.1.2', 6, fin.d, 'in'));
  }
  checks.push(minimum('long-steel', 'Continuous longitudinal steel at least 0.002 b t, 2 bars minimum', 'IBC 2024 1905.6.2 item 3; IRC R403.1.3', asLongReq, asLong, 'in2', `${nLong} ${barLabel(longSize)}${highSeismic(ctx) ? ' (SDC D or higher)' : ''}`));

  // Sliding, per ft of wall.
  const slide = worst(asdC.filter((x) => x.c.hasLateral), ({ c }) => {
    const n = Math.max(0, -c.fz + c.dFac * (s.wFt + s.wSoil));
    const resist = slidingResistance(ctx.input, { n, area: s.b * 12, faceWidth: 12, bottomDepth: s.db, topDepth: s.soilDepth });
    return { d: Math.hypot(c.fx, c.fy), c: resist };
  });
  if (slide.item) checks.push(check('sliding', 'Sliding (friction or cohesion, plus passive on the side)', 'IBC 2024 1806.3', slide.d, slide.c, 'lb/ft', comboName(slide.item.c)));

  // Hold-down uplift: the strip weight over the length each point can call on, with the wall's own dead load.
  const padPointIds: string[] = [];
  const padInfo = new Map<string, { weightPlf: number; deadPlf: number; leff: number }>();
  const notes: string[] = [];
  const dWall = Math.max(0, -(line.loadsPlf.D?.fz ?? 0));
  for (const q of pos) {
    const cs = evaluate(asd, q.p.loads, q.p.loadsReversed);
    const lenFt = q.leff / 12;
    const soilWedge = ctx.input.soilWedge ? ((s.b * s.soilDepth + s.soilDepth * s.soilDepth * T30 - STEM_WIDTH * s.soilDepth) * ctx.input.soilUnitWeight) / 144 : 0;
    const w = worst(cs, (c) => ({ d: Math.max(0, c.fz), c: c.dFac * ((s.wFt + soilWedge) * lenFt + dWall * lenFt) }));
    if (w.d > 0 && w.item) {
      const chk = check(`uplift-${q.p.id}`, `Uplift at ${q.p.id} (0.6D of the strip over ${(q.leff / 12).toFixed(1)} ft${ctx.input.soilWedge ? ', soil wedge' : ''})`, 'ASCE 7-22 2.4.1 (0.6D + 0.6W, 0.6D + 0.7E)', w.d, w.c, 'lb', comboName(w.item));
      if (chk.ok) checks.push(chk);
      else {
        padPointIds.push(q.p.id);
        padInfo.set(q.p.id, { weightPlf: s.wFt + soilWedge, deadPlf: dWall, leff: q.leff });
        notes.push(`Uplift at ${q.p.id} is ${Math.round(chk.demand)} lb against ${Math.round(chk.capacity)} lb from the strip: a local pad is designed there.`);
      }
    }
  }

  // Bars and quantities.
  const bars: BarGroup[] = [];
  const barLen = Lf + s.b - 2 * COVER;
  const ldLong = devLength(longSize, ctx.fc, s.b / 2, COVER);
  bars.push(barGroup('L1', s.t > 8 ? 'Longitudinal, top and bottom' : 'Longitudinal, bottom', longSize, nLong, barLen + spliceAllowance(barLen, ldLong)));
  if (!fin.plain) {
    const count = Math.floor(Lf / fin.spacing) + 1;
    bars.push(barGroup('T1', 'Transverse, bottom', fin.size, count, s.b - 2 * COVER, fin.spacing));
  }
  const volIn3 = (s.b * s.t + STEM_WIDTH * s.stem) * Lf;
  const reinforcement = `${nLong} ${barLabel(longSize)} continuous${fin.plain ? ', plain concrete across' : `, ${barLabel(fin.size)} at ${fin.spacing} in across`}`;

  const shape: FootingShape = { id: line.id, kind: 'strip', x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1, width: s.b, length: Lf, depth: s.t };
  const loadsTotal = sumLoads([line.loadsPlf], Lf / 12);
  const footing: FootingDesign = {
    id: line.id,
    label: `Strip footing, wall ${line.id}`,
    kind: 'strip',
    carries: [line.id, ...points.map((p) => p.id).filter((id) => !padPointIds.includes(id))],
    shape,
    dims: { width: s.b, length: Lf, thickness: s.t, bottomBelowGrade: s.db, stemHeight: s.stem, stemWidth: STEM_WIDTH, totalDepth: s.db + ctx.input.reveal },
    plain: fin.plain,
    concreteCuYd: cuYd(volIn3),
    bars,
    rebarLb: bars.reduce((a, g) => a + g.weightLb, 0),
    reinforcement,
    checks,
    loads: loadsTotal,
    embedment: need.embedment,
    footprint: need.footprint,
    ratio: maxRatio(checks),
    ok: checks.every((c) => c.ok) && !failedToFit,
    notes: [
      ...notes,
      fin.plain ? 'Plain concrete across the strip; the continuous bars satisfy IBC 1905.6.2 for plain footings under walls in any seismic design category.' : 'Reinforced across the strip because a plain section would not carry the cantilever.',
      `Stem wall ${STEM_WIDTH} in thick, ${s.stem.toFixed(0)} in high from the top of the slab (${ctx.input.reveal} in above grade).`,
    ],
  };
  // Points that landed on pads carry their loads there: their loads are assigned by the caller.
  // Points kept on the strip are added to its load total.
  const kept = pos.filter((q) => !padPointIds.includes(q.p.id)).map((q) => q.p.loads);
  footing.loads = sumLoads([footing.loads, ...kept]);
  return { footing, padPointIds, padInfo };
}
