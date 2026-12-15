/**
 * Wood structural panel shear walls of one wall line (AWC SDPWS 2021 4.3), segmented design.
 *
 *  - Full-height segments: the whole line less the opening allowance (stud walls: one segment, or two end
 *    segments when there are openings), or the sheathed post bays (post and beam).
 *  - Aspect ratio h / bs: at most 3.5 (blocked, Table 4.3.4); above 2 the segment capacity is multiplied by
 *    2 bs / h and the line shear is shared in proportion to capacity (4.3.5.5.1 Exception 1).
 *  - Unit shear: v = F / sum(bs x factor), ASD: seismic 0.7 rho QE against v_n / 2.8, wind 0.6 W against v_n / 2.0.
 *  - Hold-down at each segment end (ASD): T = V_seg h / bs - (0.6 D or (0.6 - 0.14 SDS) D) w b / 2, with w the
 *    dead line load on the segment (for the long walls less the 0.6 W roof uplift).
 *  - Sill anchorage: the ASD unit shear per foot; bolts at most 6 ft apart (IBC 2308.3.1 prescriptive spacing;
 *    the connectors design sizes them).
 *  - Drift: SDPWS Eq. 4.3-1 at the strength-level seismic shear (rho = 1 for drift, 12.3.4.1), amplified by
 *    Cd / Ie (12.8-15), against Table 12.12-1.
 * The widest panel edge nail spacing that passes strength and drift is reported (and used when 'auto').
 */
import type { SeismicDemand } from '@/building/contract';
import { itemOk, type CheckItem } from '@/design/walls/types';
import { trimNumber, withThousands } from '@/units';
import { ASD_SEISMIC, ASD_WIND, aspectFactor, MAX_ASPECT_BLOCKED, NAIL_SPACINGS, nominalShear, shearWallDeflection, type NailSpacing, type ShearWallSheathing } from './sdpws';
import { allowableDrift } from './systems';
import type { HoldDown, LineDemand, NailSpacingChoice, ShearWallLine, ShearWallSegment, WallLineGeometry } from './types';

/** IBC 2308.3.1: anchor bolts at most 6 ft on centre (prescriptive). */
export const SILL_BOLT_MAX_SPACING = 72;

/** Full-height segments of a stud wall line: the whole length, or two end segments sharing the length left by the openings. */
export function studSegments(length: number, openingPercent: number, h: number): ShearWallSegment[] {
  const p = Math.min(Math.max(openingPercent, 0), 95) / 100;
  const seg = (s0: number, s1: number): ShearWallSegment => ({ s0, s1, length: s1 - s0, aspect: h / (s1 - s0), aspectFactor: aspectFactor(h, s1 - s0) });
  if (p <= 0) return [seg(0, length)];
  const each = (length * (1 - p)) / 2;
  return [seg(0, each), seg(length - each, length)];
}

/** Post bays of a sheathed post-and-beam line: n even bays, the sheathed ones from both ends inward. */
export function postBaySegments(length: number, postSpacing: number, openingPercent: number, h: number): ShearWallSegment[] {
  const n = Math.max(1, Math.ceil(length / postSpacing - 1e-9));
  const w = length / n;
  const open = Math.min(n - 1, Math.round((n * Math.min(Math.max(openingPercent, 0), 100)) / 100));
  const sheathed = n - open;
  const idx: number[] = [];
  for (let k = 0; idx.length < sheathed; k++) {
    idx.push(k % 2 === 0 ? k / 2 : n - 1 - (k - 1) / 2);
  }
  return idx
    .sort((a, b) => a - b)
    .map((i) => ({ s0: i * w, s1: (i + 1) * w, length: w, aspect: h / w, aspectFactor: aspectFactor(h, w) }));
}

export interface ShearWallLineInput {
  line: WallLineGeometry;
  demand: LineDemand;
  segments: ShearWallSegment[];
  /** Wall (shear wall) height, in. */
  height: number;
  sheathing: ShearWallSheathing;
  nailSpacing: NailSpacingChoice;
  framingG: number;
  /** End post (chord) modulus psi and area in^2 for Eq. 4.3-1. */
  chordE: number;
  chordA: number;
  /** Dead line load on the line, plf, and the nominal roof uplift on it, plf (wind). */
  deadPlf: number;
  upliftPlf: number;
  seismic: SeismicDemand | null;
  Cd: number;
  /** Redundancy factor in the line's direction (strength-level E includes it; drift does not). */
  rho: number;
  holddownSlip: number;
}

const plf = (v: number): string => `${withThousands(trimNumber(v, 0))} plf`;
const lb = (v: number): string => `${withThousands(trimNumber(v, 0))} lb`;

/** Plan position of a point s along the line, in. */
export function alongLine(l: WallLineGeometry, s: number): { x: number; y: number } {
  const ux = (l.x1 - l.x0) / l.length;
  const uy = (l.y1 - l.y0) / l.length;
  return { x: l.x0 + ux * s, y: l.y0 + uy * s };
}

interface SpacingResult {
  spacing: NailSpacing;
  vNominal: number;
  ratioSeismic: number;
  ratioWind: number;
  drift: ShearWallLine['drift'];
  driftRatio: number;
  windDrift: number;
  ok: boolean;
}

export function designShearWallLine(inp: ShearWallLineInput): ShearWallLine {
  const { line, demand, segments, height: h, sheathing, seismic } = inp;
  const hFt = h / 12;
  const effective = segments.reduce((s, g) => s + g.length * g.aspectFactor, 0);
  const effFt = effective / 12;
  const vSeis = effFt > 0 ? demand.seismicAsd / effFt : Infinity;
  const vWind = effFt > 0 ? demand.windAsd / effFt : Infinity;
  const Ie = seismic?.Ie ?? 1;
  const limit = allowableDrift(h, Ie);
  const evaluate = (spacing: NailSpacing): SpacingResult => {
    const vn = nominalShear(sheathing, spacing, inp.framingG);
    const ratioSeismic = demand.seismicAsd > 0 ? vSeis / (vn / ASD_SEISMIC) : 0;
    const ratioWind = demand.windAsd > 0 ? vWind / (vn / ASD_WIND) : 0;
    const Ga = sheathing.Ga[spacing];
    let drift: ShearWallLine['drift'] = null;
    let driftRatio = 0;
    let windDrift = 0;
    for (const g of segments) {
      if (g.aspectFactor <= 0) continue;
      // Share in proportion to capacity: unit shear in the segment = F factor / effective length.
      if (seismic && demand.E > 0) {
        const vE = ((demand.E / inp.rho) * g.aspectFactor) / effFt;
        const d = shearWallDeflection(vE, hFt, g.length / 12, inp.chordE, inp.chordA, Ga, inp.holddownSlip);
        const dx = (inp.Cd * d.total) / Ie;
        if (!drift || dx > drift.deltaX) drift = { deltaXe: d.total, deltaX: dx, allowable: limit.limit, terms: { bending: d.bending, shear: d.shear, anchorage: d.anchorage } };
      }
      if (demand.W > 0) {
        const vW = (demand.W * g.aspectFactor) / effFt;
        windDrift = Math.max(windDrift, shearWallDeflection(vW, hFt, g.length / 12, inp.chordE, inp.chordA, Ga, inp.holddownSlip).total);
      }
    }
    if (drift) driftRatio = drift.deltaX / drift.allowable;
    const ok = ratioSeismic <= 1 + 1e-9 && ratioWind <= 1 + 1e-9 && driftRatio <= 1 + 1e-9 && effective > 0;
    return { spacing, vNominal: vn, ratioSeismic, ratioWind, drift, driftRatio, windDrift, ok };
  };
  const all = NAIL_SPACINGS.map(evaluate);
  const passing = all.find((r) => r.ok) ?? null;
  const chosen = inp.nailSpacing === 'auto' ? (passing ?? all[all.length - 1]!) : (all.find((r) => r.spacing === Number(inp.nailSpacing)) ?? all[0]!);

  // Hold-downs (ASD), per segment end; both directions give the same magnitude at each end.
  const holdDowns: HoldDown[] = [];
  const SDS = seismic?.SDS ?? 0;
  for (const g of segments) {
    if (g.aspectFactor <= 0) continue;
    const share = g.aspectFactor / effFt;
    const bFt = g.length / 12;
    const cases: { combo: string; ot: number; credit: number }[] = [];
    if (demand.seismicAsd > 0) {
      const V = demand.seismicAsd * share * bFt;
      cases.push({ combo: '(0.6 - 0.14 SDS) D + 0.7 rho QE', ot: (V * hFt) / bFt, credit: ((0.6 - 0.14 * SDS) * inp.deadPlf * bFt) / 2 });
    }
    if (demand.windAsd > 0) {
      const V = demand.windAsd * share * bFt;
      cases.push({ combo: '0.6 D + 0.6 W', ot: (V * hFt) / bFt, credit: ((0.6 * inp.deadPlf - 0.6 * inp.upliftPlf) * bFt) / 2 });
    }
    const worst = cases.reduce<{ combo: string; ot: number; credit: number } | null>((a, c) => (!a || c.ot - c.credit > a.ot - a.credit ? c : a), null);
    for (const [k, s] of [g.s0, g.s1].entries()) {
      const p = alongLine(line, s);
      holdDowns.push({
        id: `hd-${line.id}-${Math.round(s)}-${k}`,
        line: line.id,
        x: p.x,
        y: p.y,
        T: worst ? Math.max(0, worst.ot - worst.credit) : 0,
        combo: worst?.combo ?? '',
        overturning: worst?.ot ?? 0,
        deadCredit: worst?.credit ?? 0,
      });
    }
  }
  // Anchor bolts in the full-height segments transfer the segment unit shear (the largest segment share).
  const maxFactor = segments.reduce((m, g) => Math.max(m, g.aspectFactor), 0);
  const sillSeis = effFt > 0 ? (demand.seismicAsd * maxFactor) / effFt : 0;
  const sillWind = effFt > 0 ? (demand.windAsd * maxFactor) / effFt : 0;
  const sillShear = Math.max(sillSeis, sillWind);
  const sillCombo = sillSeis >= sillWind ? '0.7 rho QE' : '0.6 W';

  const worstAspect = segments.reduce((m, g) => Math.max(m, g.aspect), 0);
  const items: CheckItem[] = [];
  const allowS = chosen.vNominal / ASD_SEISMIC;
  const allowW = chosen.vNominal / ASD_WIND;
  items.push({
    id: 'sw-aspect',
    label: 'Segment aspect ratio h / bs (SDPWS Table 4.3.4)',
    ratio: worstAspect / MAX_ASPECT_BLOCKED,
    detail: `largest h / bs ${worstAspect.toFixed(2)} against 3.5 (blocked); above 2.0 the capacity is multiplied by 2 bs / h`,
  });
  if (demand.seismicAsd > 0) {
    items.push({ id: 'sw-seismic', label: 'Shear wall unit shear, seismic (SDPWS 4.3, v / 2.8)', ratio: chosen.ratioSeismic, combo: '0.7 rho QE', detail: `${plf(vSeis)} (${lb(demand.seismicAsd)} over ${trimNumber(effFt, 1)} ft) against ${plf(allowS)} (${sheathing.label} at ${chosen.spacing} in edges: v ${plf(chosen.vNominal)})` });
  }
  if (demand.windAsd > 0) {
    items.push({ id: 'sw-wind', label: 'Shear wall unit shear, wind (SDPWS 4.3, v / 2.0)', ratio: chosen.ratioWind, combo: '0.6 W', detail: `${plf(vWind)} (${lb(demand.windAsd)} over ${trimNumber(effFt, 1)} ft) against ${plf(allowW)}` });
  }
  if (chosen.drift) {
    const d = chosen.drift;
    items.push({
      id: 'sw-drift',
      label: 'Story drift Cd delta_xe / Ie (ASCE 7-22 12.8.6, Table 12.12-1)',
      ratio: d.deltaX / d.allowable,
      combo: 'E (rho = 1)',
      detail: `${trimNumber(d.deltaX, 3)} in (delta_xe ${trimNumber(d.deltaXe, 3)} in: bending ${trimNumber(d.terms.bending, 3)}, nail slip and panel shear ${trimNumber(d.terms.shear, 3)}, anchorage ${trimNumber(d.terms.anchorage, 3)}) against ${trimNumber(limit.ratio, 3)} hsx = ${trimNumber(d.allowable, 2)} in (Risk Category ${limit.riskCategory})`,
    });
  }
  if (effective <= 0) items.push({ id: 'sw-length', label: 'Full-height shear wall length', ratio: Infinity, detail: 'No segment with h / bs of 3.5 or less: the line has no shear wall.' });
  return {
    line: line.id,
    name: line.name,
    segments,
    effectiveLength: effective,
    nailSpacing: chosen.spacing,
    minimumNailSpacing: passing?.spacing ?? null,
    vNominal: chosen.vNominal,
    allowableSeismic: allowS,
    allowableWind: allowW,
    vSeismic: demand.seismicAsd > 0 ? vSeis : 0,
    vWind: demand.windAsd > 0 ? vWind : 0,
    holdDowns,
    sill: { shearPlf: sillShear, combo: sillCombo, maxSpacingIn: SILL_BOLT_MAX_SPACING, boltForceAtMax: sillShear * (SILL_BOLT_MAX_SPACING / 12) },
    drift: chosen.drift,
    windDrift: chosen.windDrift,
    items,
    ok: items.every(itemOk),
  };
}
