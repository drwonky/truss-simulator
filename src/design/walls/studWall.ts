/**
 * Stud wall: the studs, plates and bearing under the trusses (NDS 2024, ASD, dry service).
 *
 * Load on a stud: the larger of the line load times the stud spacing (the double top plate spreads
 * the trusses) and one whole truss reaction (a truss may sit right over a stud), plus the wall's own
 * weight. Checked for every load combination with its own CD:
 *   stud column   NDS 3.7: Fc' = Fc CD CF CP. The strong axis is unbraced between the plates
 *                 (le = stud length, d = wall depth); the weak axis is braced by the sheathing.
 *                 Cr (repetitive member, 1.15) applies to Fb only and the studs have no bending
 *                 here, so it does not change anything.
 *   stud on plate  Fc,perp' = Fc,perp Cb (NDS 3.10.4, bearing length 1-1/2 in -> Cb 1.25), no CD
 *   truss on plate the truss reaction over (bottom chord thickness x wall depth), same Fc,perp'
 *   top plate     the double top plate (two plates acting together, laid flat) as a simple beam between
 *                 the faces of two studs. Each truss bears on a patch as wide as its bottom chord
 *                 (a uniform pressure). Position: within 5 in of a stud where IRC R602.3.3 applies
 *                 (studs 24 in o.c., trusses more than 16 in o.c., plates narrower than two 2x6),
 *                 anywhere in the bay otherwise (worst position).
 *                 Bending Fb' = Fb CD CF Cfu (Cfu on Fb only, no Cr: two members, NDS 4.3.9 needs three);
 *                 shear Fv' = Fv CD (no Cfu) with V at d from the stud face (NDS 3.4.3.1: loads within d
 *                 of the support do not count in the shear)
 * Wind (optional, absent when there is no wind demand, so the gravity results are unchanged): the studs span
 * between the plates under the components and cladding wall pressure p (WindDemand.wallPressurePsf),
 * w = 0.6 p x spacing, M = w L^2 / 8, checked for bending and axial compression by NDS 3.9.2,
 *   (fc / Fc')^2 + fb1 / (Fb1' (1 - fc / FcE1)) <= 1,
 * with CD 1.6, Fb1' = Fb CD CF Cr (repetitive member Cr 1.15, NDS 4.3.9: studs 24 in o.c. or less under
 * sheathing) and the strong axis buckling of the column check, for D + 0.6 W and D + 0.75 (0.6 W) + 0.75 (S or Lr).
 */
import { getLumberSizeFactor, getLumberValues, getSection, getWallDesignData } from '@/data';
import { bearingAreaFactor } from '@/design/service';
import { trimNumber } from '@/units';
import { columnRatio } from './column';
import { spanEnvelope } from './span';
import { inchesText, itemOk, itemShort, worstItem, type CheckItem, type WallLoad } from './types';

export interface StudWallInput {
  lumber: string;
  /** '2x4' or '2x6'. */
  size: string;
  /** Stud spacing on center, in. */
  spacing: number;
  /** Wall height from the bottom of the bottom plate to the top of the top plates, in. */
  height: number;
  /** Weight of the wall itself, psf of wall surface. */
  wallWeightPsf: number;
}

/** Wind on the wall (absent: no wind). */
export interface StudWind {
  /** Components and cladding wall pressure, psf. */
  pressurePsf: number;
}

/** NDS 4.3.9 repetitive member factor on Fb. */
export const REPETITIVE_MEMBER_FACTOR = 1.15;
/** NDS 2.3.2 load duration factor for wind and earthquake. */
export const CD_WIND = 1.6;

export interface StudOption {
  size: string;
  spacing: number;
  items: CheckItem[];
  ratio: number;
  governing: CheckItem;
  ok: boolean;
  /** Axial load on a stud under the governing combination, lb. */
  studLoad: number;
  /** How the trusses were placed along the top plate for the plate checks. */
  placement: PlatePlacement;
}

export interface PlatePlacement {
  kind: 'irc' | 'exempt' | 'anywhere';
  text: string;
}

export interface StudWallDesign {
  input: StudWallInput;
  load: WallLoad;
  /** The chosen size and spacing. */
  chosen: StudOption;
  /** Every size at every spacing (for the table of alternatives). */
  options: StudOption[];
  /** Largest listed spacing at which the chosen size passes, or null. */
  maxSpacing: number | null;
  /** Spacings (in) at which the chosen size passes. */
  passingSpacings: number[];
  notes: string[];
  /** The prescriptive IRC provisions for this size and spacing, for display next to the calculation. */
  irc: IrcNote;
}

export interface IrcNote {
  /** True if Table R602.3(5) permits this size at this spacing and height for a roof-ceiling assembly only; null if the size is not in the table. */
  permitted: boolean | null;
  text: string;
  /** The bearing rule (R602.3.3) text. */
  rule: string;
}

const psiText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} psi`;
const lbText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;

/** Stud length between the plates, in. */
export function studLength(height: number): number {
  const d = getWallDesignData().studWall;
  return height - d.plateCount * d.plateThicknessIn;
}

/** Where the trusses sit along the top plate: IRC R602.3.3 (within 5 in of a stud), exempt (wide plates), or anywhere. */
export function platePlacement(load: WallLoad, size: string, spacing: number): PlatePlacement {
  const wall = getWallDesignData().studWall;
  const r = wall.irc.bearingRule;
  const stud = wall.studs.find((x) => x.id === size);
  const clear = spacing - (getSection(size)?.b ?? 1.5);
  if (spacing !== r.studSpacingIn || load.spacing <= r.trussSpacingOverIn) {
    return { kind: 'anywhere', text: `Trusses may fall anywhere along the plate (the ${r.section} rule applies only to studs at ${r.studSpacingIn} in o.c. under trusses more than ${r.trussSpacingOverIn} in o.c.).` };
  }
  if (stud && stud.wallDepthIn >= r.exemptWallDepthIn) {
    return { kind: 'exempt', text: `Trusses may fall anywhere along the plate: ${r.section} Exception 1 (two 2x6 top plates) lifts the within-${r.withinIn} in requirement.` };
  }
  if (load.spacing < clear) {
    return { kind: 'anywhere', text: `Trusses may fall anywhere along the plate: at ${trimNumber(load.spacing, 1)} in o.c. they cannot all bear within ${r.withinIn} in of a stud.` };
  }
  return { kind: 'irc', text: `Each truss bears within ${r.withinIn} in of a stud (${r.section}), measured from the stud face to the center of the truss.` };
}

/** The IRC prescriptive provisions for this wall, shown next to the calculation. */
export function ircNote(size: string, spacing: number, height: number): IrcNote {
  const irc = getWallDesignData().studWall.irc;
  const row = irc.table.find((t) => t.id === size);
  const rule = `${irc.bearingRule.section}: ${irc.bearingRule.text}`;
  if (!row) return { permitted: null, text: `${size} is not in IRC Table R602.3(5).`, rule };
  const heightOk = height <= row.maxHeightFt * 12 + 1e-9;
  const spacingOk = spacing <= row.maxSpacingRoofOnlyIn + 1e-9;
  const permitted = heightOk && spacingOk;
  const base = `IRC Table R602.3(5) permits ${size} bearing studs up to ${row.maxSpacingRoofOnlyIn} in o.c. under a roof and ceiling only (up to ${row.maxSpacingRoofAndOneFloorIn} in with one floor above), for a laterally unsupported height of ${row.maxHeightFt} ft.`;
  const verdict = permitted
    ? ` ${size} at ${trimNumber(spacing, 1)} in o.c. is within it. The table is prescriptive (based on conventional framing, not on this truss's reaction), so a calculated check can be stricter than the table.`
    : ` ${size} at ${trimNumber(spacing, 1)} in o.c. and ${inchesText(height)} in tall is outside it${heightOk ? '' : ' (taller than the table allows)'}.`;
  return { permitted, text: base + verdict, rule };
}

export function checkStudOption(load: WallLoad, input: StudWallInput, size: string, spacing: number, wind?: StudWind): StudOption {
  const wall = getWallDesignData().studWall;
  const stud = wall.studs.find((s) => s.id === size);
  if (!stud) throw new Error(`Unknown stud size "${size}"`);
  const sec = getSection(size);
  const nominalWidth = Number(size.split('x')[1]);
  const v = getLumberValues(input.lumber, nominalWidth);
  const cf = getLumberSizeFactor(input.lumber, nominalWidth);
  const t = wall.plateThicknessIn;
  const plateDepth = (wall.plateCount - 1) * t;
  const le = studLength(input.height);
  const combos = load.combos.filter((c) => c.reaction > 0);
  const wallWeight = (input.wallWeightPsf * (input.height / 12) * spacing) / 12; // lb per stud
  const items: CheckItem[] = [];
  const Fc = v.Fc ?? 0;
  const Emin = v.Emin ?? 0;
  const FcPerp = v.Fc_perp ?? 0;

  let col = { r: -1, c: '', text: '', P: 0 };
  let sb = { r: -1, c: '', text: '' };
  let tb = { r: -1, c: '', text: '' };
  let pb = { r: -1, c: '', text: '' };
  let ps = { r: -1, c: '', text: '' };
  const lbStud = sec.b;
  const CbStud = bearingAreaFactor(lbStud);
  const CbTruss = bearingAreaFactor(load.bearingThickness);
  const clear = spacing - sec.b;
  const placement = platePlacement(load, size, spacing);
  const bearW = load.bearingThickness;
  const area = sec.b * stud.wallDepthIn;
  const plateB = stud.wallDepthIn;
  const S = (plateB * plateDepth ** 2) / 6;
  const A = plateB * plateDepth;
  for (const c of combos) {
    const lineStud = (c.reaction / load.spacing) * spacing;
    const P = Math.max(lineStud, c.reaction) + wallWeight;
    const r = columnRatio(P, { Fc, Emin, CD: c.CD, CF: cf?.Fc ?? 1, le, d: sec.d, A: sec.A });
    if (r.ratio > col.r) {
      col = {
        r: r.ratio,
        c: c.label,
        P,
        text: `fc ${psiText(P / sec.A)} against Fc' ${psiText(r.result.Fcp)} (CP ${r.result.CP.toFixed(2)}, le/d ${r.result.slenderness.toFixed(1)}, CD ${c.CD}); stud load ${lbText(P)}`,
      };
    }
    const fcp = P / area;
    const Fcp = FcPerp * CbStud;
    if (fcp / Fcp > sb.r) sb = { r: fcp / Fcp, c: c.label, text: `${psiText(fcp)} on ${area.toFixed(2)} in2 against Fc,perp' ${psiText(Fcp)} (Cb ${CbStud.toFixed(2)})` };
    const bearing = c.reaction / (load.bearingThickness * stud.wallDepthIn);
    const FcpT = FcPerp * CbTruss;
    if (bearing / FcpT > tb.r) {
      tb = { r: bearing / FcpT, c: c.label, text: `${psiText(bearing)} on ${(load.bearingThickness * stud.wallDepthIn).toFixed(2)} in2 (${inchesText(load.bearingThickness)} x ${inchesText(stud.wallDepthIn)} in) against Fc,perp' ${psiText(FcpT)} (Cb ${CbTruss.toFixed(2)})` };
    }
    // Double top plate between two studs.
    const env = spanEnvelope(
      {
        L: clear,
        spacing: load.spacing,
        P: c.reaction,
        w: 0,
        patch: bearW,
        window: placement.kind === 'irc' ? { min: 0, max: getWallDesignData().studWall.irc.bearingRule.withinIn } : undefined,
      },
      { d: plateDepth, face: 0, reduceShear: true },
    );
    const Fb = (v.Fb ?? 0) * c.CD * (cf?.Fb ?? 1) * stud.flatUseFactor;
    const fb = env.M / S;
    if (fb / Fb > pb.r) pb = { r: fb / Fb, c: c.label, text: `fb ${psiText(fb)} (M ${Math.round(env.M / 12).toLocaleString('en-US')} ft-lb over ${inchesText(clear)} in) against Fb' ${psiText(Fb)} (CD ${c.CD}, CF ${cf?.Fb ?? 1}, Cfu ${stud.flatUseFactor}, no Cr); the two plates are taken as acting together, separate plates would double fb` };
    const Fv = (v.Fv ?? 0) * c.CD;
    const fv = (1.5 * env.V) / A;
    if (fv / Fv > ps.r) ps = { r: fv / Fv, c: c.label, text: `fv ${psiText(fv)} (V ${lbText(env.V)} at d = ${inchesText(plateDepth)} in from the stud face, truss bearing ${inchesText(bearW)} in wide) against Fv' ${psiText(Fv)} (CD ${c.CD}, no Cfu)` };
  }
  items.push({ id: 'stud-column', label: 'Stud as a column (NDS 3.7)', ratio: Math.max(col.r, 0), combo: col.c, detail: col.text });
  items.push({ id: 'stud-bearing', label: 'Stud bearing on the bottom plate', ratio: Math.max(sb.r, 0), combo: sb.c, detail: sb.text });
  items.push({ id: 'truss-bearing', label: 'Truss bearing on the top plate', ratio: Math.max(tb.r, 0), combo: tb.c, detail: tb.text });
  items.push({ id: 'plate-bending', label: 'Double top plate bending', ratio: Math.max(pb.r, 0), combo: pb.c, detail: pb.text });
  items.push({ id: 'plate-shear', label: 'Double top plate shear', ratio: Math.max(ps.r, 0), combo: ps.c, detail: ps.text });
  if (wind && wind.pressurePsf > 0) {
    // Axial load per stud under the wind combinations (dead, and dead plus 0.75 of the larger of snow and roof live).
    const perStud = (R: number): number => Math.max((R / load.spacing) * spacing, R) + wallWeight;
    const cases = [
      { label: 'D + 0.6W', P: perStud(load.dead), k: 0.6 },
      { label: 'D + 0.45W + 0.75(S or Lr)', P: perStud(load.dead + 0.75 * Math.max(load.snow, load.roofLive)), k: 0.45 },
    ];
    const col = columnRatio(1, { Fc, Emin, CD: CD_WIND, CF: cf?.Fc ?? 1, le, d: sec.d, A: sec.A }).result;
    const Fb1 = (v.Fb ?? 0) * CD_WIND * (cf?.Fb ?? 1) * REPETITIVE_MEMBER_FACTOR;
    let ww = { r: -1, c: '', text: '' };
    for (const c of cases) {
      const w = (c.k * wind.pressurePsf * (spacing / 12)) / 12; // lb per in of stud
      const M = (w * le * le) / 8;
      const fb = M / sec.S;
      const fc = c.P / sec.A;
      const r = col.tooSlender || fc >= col.FcE ? Infinity : (fc / col.Fcp) ** 2 + fb / (Fb1 * (1 - fc / col.FcE));
      if (r > ww.r) ww = { r, c: c.label, text: `fb ${psiText(fb)} (${trimNumber(wind.pressurePsf, 1)} psf, M ${Math.round(M / 12).toLocaleString('en-US')} ft-lb) against Fb' ${psiText(Fb1)} (CD 1.6, Cr 1.15); fc ${psiText(fc)} against Fc' ${psiText(col.Fcp)}, FcE ${psiText(col.FcE)}` };
    }
    items.push({ id: 'stud-wind', label: 'Stud bending and compression under wind (NDS 3.9.2)', ratio: Math.max(ww.r, 0), combo: ww.c, detail: ww.text });
  }
  const governing = worstItem(items);
  return { size, spacing, items, ratio: governing.ratio, governing, ok: items.every(itemOk), studLoad: col.P, placement };
}

/** Design a stud wall: the chosen size and spacing, plus every size at every spacing. */
export function designStudWall(load: WallLoad, input: StudWallInput, wind?: StudWind): StudWallDesign {
  const wall = getWallDesignData().studWall;
  const options: StudOption[] = [];
  for (const s of wall.studs) for (const sp of wall.spacingsIn) options.push(checkStudOption(load, input, s.id, sp, wind));
  const chosen = options.find((o) => o.size === input.size && Math.abs(o.spacing - input.spacing) < 1e-9) ?? checkStudOption(load, input, input.size, input.spacing, wind);
  const same = options.filter((o) => o.size === input.size && o.ok).map((o) => o.spacing);
  const chosenPlacement = chosen.placement;
  const maxSpacing = same.length > 0 ? Math.max(...same) : null;
  return {
    input,
    load,
    chosen,
    options,
    maxSpacing,
    passingSpacings: same,
    irc: ircNote(input.size, input.spacing, input.height),
    notes: [
      `Wall height ${inchesText(input.height)} in: a ${inchesText(studLength(input.height))} in stud between a bottom plate and a double top plate. The 97-1/8 in default is the 8 ft ceiling wall with a precut 92-5/8 in stud.`,
      'Stud load is the larger of the line load times the stud spacing and one whole truss reaction (a truss may sit right over a stud), plus the wall weight (' + input.wallWeightPsf + ' psf).',
      wind && wind.pressurePsf > 0
        ? `The weak axis of the stud is braced by the sheathing, so only the strong axis (the wall depth) is checked for buckling. Wind: ${trimNumber(wind.pressurePsf, 1)} psf components and cladding pressure on the wall bends the studs between the plates (NDS 3.9.2, CD 1.6, Cr 1.15).`
        : 'The weak axis of the stud is braced by the sheathing, so only the strong axis (the wall depth) is checked for buckling. There is no wind in the app yet, so the studs carry no bending.',
      'The double top plate is a simple beam between the faces of two studs with its two plates acting together (without nail transfer between the plates the bending stress would double; a plate continuous over several studs would carry less). Each truss bears on a patch as wide as its bottom chord. Cfu (flat use) applies to bending only and there is no repetitive member increase (two plates are fewer than the three members NDS 4.3.9 needs). Shear is taken at d (the plate depth) from the stud face, so a load nearer than d does not count (NDS 3.4.3.1).',
      'Where the trusses sit: ' + chosenPlacement.text + ' Setting each truss directly over a stud (in-line framing) removes the plate bending and shear.',
      'Stud grade lumber is not in the data: the selected lumber grade (usually No. 2) is used for the studs and plates, which is slightly conservative for Stud grade in compression.',
    ],
  };
}

/** One sentence: the verdict for the chosen studs. */
export function studSummary(d: StudWallDesign): string {
  const c = d.chosen;
  const pct = `${Math.round(c.ratio * 100)}%`;
  const spacing = `${trimNumber(c.spacing, 1)} in o.c.`;
  if (c.ok) {
    return `${c.size} studs at ${spacing} are fine (${pct} used, governed by ${itemShort(c.governing)}).`;
  }
  const alt = d.options.filter((o) => o.ok).sort((a, b) => (a.size === c.size ? 0 : 1) - (b.size === c.size ? 0 : 1) || b.spacing - a.spacing);
  const tail = d.maxSpacing
    ? ` ${c.size} studs work at ${trimNumber(d.maxSpacing, 1)} in o.c. or closer.`
    : alt[0]
      ? ` ${alt[0].size} studs at ${trimNumber(alt[0].spacing, 1)} in o.c. would pass (${Math.round(alt[0].ratio * 100)}%).`
      : ' No stud size and spacing in the list passes.';
  return `${c.size} studs at ${spacing} are overstressed (${pct}, ${itemShort(c.governing)}).${tail}`;
}
