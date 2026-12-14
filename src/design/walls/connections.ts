/**
 * Beam-to-post connections (NDS 2024). Three styles, each sized for the loads the post carries.
 *
 * sandwich   One or two plies on each side of the post, through-bolted, no notch. All of the post
 *            load passes through the bolts (NDS 12.3 double shear, wood to wood): the post is the
 *            main member with the load parallel to its grain, the beam plies are the side members
 *            with the load perpendicular to theirs. Z from Table 12.3.1A with Rd from 12.3.1B
 *            (Ktheta for the larger angle, 90 degrees); Cg from 11.3.6 with wood side members for a
 *            vertical column of bolts; spacing, end and edge distances from Tables 12.5.1A-D.
 * saddle     The same plies sit in notches cut in both faces of the post and bear on the shoulders.
 *            The load goes into the post by bearing: ply Fc,perp (Cb from 3.10.4) and the end grain
 *            of the post (Fc, no CP). The bolts only hold the plies: sized for a nominal lateral
 *            force along the beam. The reduced (net) section left between the notches is checked as
 *            a short column of the notch height carrying the whole load, which is conservative
 *            (the load enters at the shoulders, below the notch).
 * top        The beam sits on the post. Bearing of the beam on the post top: Fc,perp of the beam
 *            over (contact width x post width), and the post end grain in Fc. Steel T / cap plates
 *            on both faces, bolted through the beam and the post, restrain it against a nominal
 *            lateral force along the beam (steel side plates, NDS 12.3 double shear). Uplift is not
 *            checked here: the post bases and truss ties are designed with the connectors.
 */
import { getBoltData, getWallDesignData } from '@/data';
import { groupActionFactor, singleBoltZ, woodBoltZ, type SingleBoltResult } from '@/design/bolted';
import { beamFcPerp, type BeamSection } from './beams';
import { columnRatio } from './column';
import type { PostSection } from './posts';
import { inchesText, type CheckItem } from './types';

/** The load on a post under one combination. */
export interface PostCombo {
  id: string;
  label: string;
  CD: number;
  /** Load the post carries (two spans of beam, with the beam's weight), lb. */
  load: number;
}

export interface BoltSpacing {
  /** Vertical spacing of bolts in a column, in. */
  row: number;
  /** Horizontal spacing of the columns, in. */
  col: number;
  /** Distance from the loaded top edge of the beam (and the end of the post) to the first bolt, in. */
  top: number;
  /** Distance from the last bolt to the bottom (unloaded) edge of the beam, in. */
  bottom: number;
  /** Distance from the side edge of the post to the nearest column, in. */
  edge: number;
}

export interface SandwichBolts {
  /** Bolt diameter, in. */
  D: number;
  /** Bolts in total, columns x rows (0 when none fit). */
  n: number;
  columns: number;
  rows: number;
  /** Largest layout that fits in the beam depth and post width. */
  maxRows: number;
  maxColumns: number;
  spacing: BoltSpacing;
  /** Reference single-bolt value Z (lb), its yield mode, and the factors. */
  Z: number;
  mode: SingleBoltResult['mode'];
  Fem: number;
  Fes: number;
  Kth: number;
  Cg: number;
  /** Steel shear limit of one bolt (two planes), lb. */
  steel: number;
  /** Allowable load of the group at CD = 1 (n x Z x Cg, limited by steel), lb. */
  capacity: number;
  /** True when the chosen layout carries every combination. */
  ok: boolean;
}

export interface LateralBolts {
  D: number;
  /** Bolts needed (at least 2). */
  n: number;
  Z: number;
  mode: SingleBoltResult['mode'];
  Cg: number;
  /** Largest force along the beam to carry, lb, and the combination. */
  force: number;
  capacity: number;
  /** Width of the post the bolts need, in (loaded edge distance 4D each way). */
  widthNeeded: number;
  fits: boolean;
}

export type ConnectionDetail =
  | { kind: 'sandwich'; bolts: SandwichBolts }
  | {
      kind: 'saddle';
      notch: number;
      netThickness: number;
      bearingArea: number;
      bolts: LateralBolts;
    }
  | {
      kind: 'top';
      bearingLength: number;
      contactWidth: number;
      plate: number;
      beamBolts: LateralBolts;
      postBolts: LateralBolts;
    };

export interface ConnectionResult {
  items: CheckItem[];
  detail: ConnectionDetail;
}

const lbText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;
const psiText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} psi`;

function boltSteelShear(D: number): number {
  return 2 * getBoltData().bolts.allowableShear * ((Math.PI * D * D) / 4);
}

/** Spacing, end and edge distances for a column of bolts through a post (parallel) and beam plies (perpendicular). */
export function sandwichSpacing(D: number, lm: number, ls: number): BoltSpacing {
  const sp = getBoltData().spacing;
  const ratio = ls / D;
  const b = sp.perpendicular.betweenRows;
  const perpBetween = ratio <= b.lowRatio ? b.lowD : ratio >= b.highRatio ? b.highD : (5 * ratio + 10) / 8;
  const row = Math.max(sp.parallel.inRowD, sp.perpendicular.inRowD) * D;
  const col = Math.max(sp.parallel.betweenRowsD, perpBetween) * D;
  const edge = lm / D > 6 ? Math.max(sp.parallel.edgeD * D, col / 2) : sp.parallel.edgeD * D;
  return {
    row,
    col,
    top: Math.max(sp.perpendicular.loadedEdgeD, sp.parallel.endCompressionD) * D,
    bottom: sp.perpendicular.unloadedEdgeD * D,
    edge,
  };
}

/**
 * Bolts of a sandwich connection: the smallest number of bolts (columns x rows) that carries every
 * combination and fits; if none does, the largest layout that fits (and ok = false).
 */
export function sandwichBolts(D: number, post: PostSection, beam: BeamSection, combos: PostCombo[]): SandwichBolts {
  const data = getWallDesignData().postBeam;
  const ls = beam.b / 2;
  const single = woodBoltZ({ D, lm: post.t, ls, Gm: post.G, Gs: beam.G, thetaM: 0, thetaS: 90 });
  const spacing = sandwichSpacing(D, post.t, ls);
  const maxRows = Math.min(data.maxBoltsPerRow, Math.max(0, Math.floor((beam.d - spacing.top - spacing.bottom) / spacing.row + 1e-9) + 1));
  const maxColumns = Math.min(data.maxBoltColumns, Math.max(0, Math.floor((post.w - 2 * spacing.edge) / spacing.col + 1e-9) + 1));
  const steel = boltSteelShear(D);
  const gamma = getBoltData().woodGroupAction.gammaCoefficient;
  const cg = (rows: number): number =>
    groupActionFactor({ n: rows, D, s: spacing.row, Em: post.E, Am: post.A, As: beam.b * beam.d, Es: beam.E, gammaCoefficient: gamma });
  const worst = (rows: number, cols: number): number => {
    const g = cg(rows);
    return Math.max(...combos.map((c) => c.load / (rows * cols * Math.min(single.Z * g * c.CD, steel))), 0);
  };
  let rows = 0;
  let columns = 0;
  if (maxRows > 0 && maxColumns > 0) {
    let best: { r: number; c: number; ratio: number } | null = null;
    // Fewest bolts first; among equals the fewer rows (the shallower group).
    for (let n = 1; n <= maxRows * maxColumns && !best; n++) {
      for (let r = 1; r <= maxRows; r++) {
        if (n % r !== 0 || n / r > maxColumns) continue;
        const ratio = worst(r, n / r);
        if (ratio <= 1 + 1e-9) {
          best = { r, c: n / r, ratio };
          break;
        }
      }
    }
    if (best) ({ r: rows, c: columns } = best);
    else {
      rows = maxRows;
      columns = maxColumns;
    }
  }
  const g = rows > 0 ? cg(rows) : 1;
  const n = rows * columns;
  return {
    D,
    n,
    columns,
    rows,
    maxRows,
    maxColumns,
    spacing,
    Z: single.Z,
    mode: single.mode,
    Fem: single.Fem,
    Fes: single.Fes,
    Kth: single.Kth,
    Cg: g,
    steel,
    capacity: n * Math.min(single.Z * g, steel),
    ok: n > 0 && worst(rows, columns) <= 1 + 1e-9,
  };
}

function sandwich(D: number, post: PostSection, beam: BeamSection, combos: PostCombo[]): ConnectionResult {
  const b = sandwichBolts(D, post, beam, combos);
  const need = combos.map((c) => ({ c, cap: b.n * Math.min(b.Z * b.Cg * c.CD, b.steel) }));
  const w = need.reduce((a, x) => (x.cap > 0 && x.c.load / x.cap > (a ? a.c.load / a.cap : 0) ? x : a), need[0] as (typeof need)[number] | undefined);
  let ratio: number;
  let detail: string;
  if (b.n === 0) {
    // Nothing fits: report how much too small the beam or the post is for even one bolt.
    const depth = b.spacing.top + b.spacing.bottom;
    const width = 2 * b.spacing.edge;
    ratio = Math.max(depth / beam.d, width / post.w, 1.0001);
    detail = `a ${inchesText(D)} in bolt needs a beam ${inchesText(depth)} in deep and a post ${inchesText(width)} in wide; this beam is ${inchesText(beam.d)} in, the post ${inchesText(post.w)} in`;
  } else {
    ratio = w ? w.c.load / w.cap : 0;
    detail = `${b.n} x ${inchesText(D)} in bolts (${b.columns} column${b.columns > 1 ? 's' : ''} of ${b.rows}) carry ${lbText(w ? w.cap : 0)} at CD ${w?.c.CD}; Z ${lbText(b.Z)} per bolt (mode ${b.mode}), Cg ${b.Cg.toFixed(2)}; load ${lbText(w?.c.load ?? 0)}${b.ok ? '' : `; most that fit is ${b.maxColumns} x ${b.maxRows}`}`;
  }
  return {
    items: [{ id: 'bolts', label: 'Through-bolts (NDS 12.3 double shear)', ratio, ...(w ? { combo: w.c.label } : {}), detail }],
    detail: { kind: 'sandwich', bolts: b },
  };
}

/** Bolts that hold a notched beam to the post against a nominal lateral force along the beam. */
function lateralWood(D: number, post: PostSection, beam: BeamSection, tongue: number, combos: PostCombo[], pct: number): LateralBolts {
  const data = getWallDesignData().postBeam;
  const sp = getBoltData().spacing;
  const steel = boltSteelShear(D);
  const widthNeeded = 2 * sp.perpendicular.loadedEdgeD * D;
  if (tongue <= 0) {
    return { D, n: 0, Z: 0, mode: 'Im', Cg: 1, force: 0, capacity: 0, widthNeeded, fits: false };
  }
  const z = woodBoltZ({ D, lm: tongue, ls: beam.b / 2, Gm: post.G, Gs: beam.G, thetaM: 90, thetaS: 0 });
  const per = Math.min(z.Z, steel);
  let n = 2;
  const force = Math.max(...combos.map((c) => (pct / 100) * c.load), 0);
  const ratio = (k: number): number => Math.max(...combos.map((c) => ((pct / 100) * c.load) / (k * Math.min(z.Z * c.CD, steel))), 0);
  while (ratio(n) > 1 + 1e-9 && n < data.maxBoltsPerRow) n++;
  return { D, n, Z: z.Z, mode: z.mode, Cg: 1, force, capacity: n * per, widthNeeded, fits: post.w >= widthNeeded - 1e-9 };
}

function lateralItem(label: string, id: string, b: LateralBolts, combos: PostCombo[], pct: number, beam: BeamSection): CheckItem {
  if (b.n === 0) return { id, label, ratio: Infinity, detail: 'no post is left between the notches' };
  const steel = boltSteelShear(b.D);
  let worst = { r: 0, c: '' };
  for (const c of combos) {
    const r = ((pct / 100) * c.load) / (b.n * Math.min(b.Z * b.Cg * c.CD, steel));
    if (r > worst.r) worst = { r, c: c.label };
  }
  const ratio = b.fits ? worst.r : Math.max(worst.r, 1.0001);
  const depthNeeded = 1.5 * b.D * 2 + (b.n - 1) * 4 * b.D;
  const depthOk = depthNeeded <= beam.d;
  return {
    id,
    label,
    ratio: depthOk ? ratio : Math.max(ratio, depthNeeded / beam.d),
    combo: worst.c,
    detail: `${b.n} x ${inchesText(b.D)} in bolts for a nominal lateral force of ${lbText(b.force)} (${pct}% of the post load); Z ${lbText(b.Z)} each (mode ${b.mode})${b.fits ? '' : `; the post needs to be ${inchesText(b.widthNeeded)} in wide for the 4D edge distance`}`,
  };
}

function saddle(D: number, post: PostSection, beam: BeamSection, combos: PostCombo[], notchDepth: number, pct: number): ConnectionResult {
  const items: CheckItem[] = [];
  const side = beam.b / 2;
  const seat = Math.min(notchDepth, side);
  const net = post.t - 2 * notchDepth;
  const area = 2 * seat * post.w;
  // Ply bearing on the shoulders (Fc,perp of the beam, Cb for a bearing length along its grain = post width).
  const FcPerp = beamFcPerp(beam, post.w);
  const maxLoad = combos.reduce((a, c) => (c.load > a.load ? c : a), combos[0] ?? { id: '', label: '', CD: 1, load: 0 });
  items.push({
    id: 'ply-bearing',
    label: 'Beam bearing on the notch shoulders (Fc,perp)',
    ratio: area > 0 ? maxLoad.load / area / FcPerp : Infinity,
    combo: maxLoad.label,
    detail: `${psiText(area > 0 ? maxLoad.load / area : Infinity)} on ${area.toFixed(1)} in2 (${inchesText(seat)} in x ${inchesText(post.w)} in each side) against Fc,perp' ${psiText(FcPerp)}`,
  });
  // Post end grain at the shoulders: Fc with CD and CF, no CP.
  let sh = { r: 0, c: '', s: 0, F: 0 };
  for (const c of combos) {
    const F = post.Fc * c.CD * post.CFc;
    const r = area > 0 ? c.load / area / F : Infinity;
    if (r > sh.r) sh = { r, c: c.label, s: c.load / area, F };
  }
  items.push({
    id: 'shoulder-bearing',
    label: 'Post end grain at the shoulders (Fc)',
    ratio: sh.r,
    combo: sh.c,
    detail: `${psiText(sh.s)} against Fc* ${psiText(sh.F)} (CD, CF; no column factor)`,
  });
  // Net section between the notches as a short column of the notch height.
  if (net > 0) {
    let w = { r: 0, c: '', t: '' };
    const dmin = Math.min(net, post.w);
    for (const c of combos) {
      const col = columnRatio(c.load, { Fc: post.Fc, Emin: post.Emin, CD: c.CD, CF: post.CFc, le: beam.d, d: dmin, A: net * post.w });
      if (col.ratio > w.r) w = { r: col.ratio, c: c.label, t: `${psiText(c.load / (net * post.w))} against Fc' ${psiText(col.result.Fcp)} (CP ${col.result.CP.toFixed(2)}, le/d ${col.result.slenderness.toFixed(1)})` };
    }
    items.push({
      id: 'post-notch',
      label: 'Post net section at the notch (column)',
      ratio: w.r,
      combo: w.c,
      detail: `${inchesText(net)} x ${inchesText(post.w)} in left over ${inchesText(beam.d)} in: ${w.t}`,
    });
  } else {
    items.push({ id: 'post-notch', label: 'Post net section at the notch (column)', ratio: Infinity, detail: `two ${inchesText(notchDepth)} in notches leave nothing of a ${inchesText(post.t)} in post` });
  }
  const bolts = lateralWood(D, post, beam, net, combos, pct);
  items.push(lateralItem('Holding bolts (nominal lateral force)', 'bolts', bolts, combos, pct, beam));
  return { items, detail: { kind: 'saddle', notch: notchDepth, netThickness: net, bearingArea: area, bolts } };
}

function lateralSteel(D: number, lm: number, G: number, theta: number, member: { E: number; A: number; d: number }, plate: number, combos: PostCombo[], pct: number, row: boolean): LateralBolts {
  const data = getWallDesignData().postBeam;
  const sp = getBoltData().spacing;
  const z = singleBoltZ({ D, lm, ls: plate, G, theta });
  const steel = boltSteelShear(D);
  const cg = (n: number): number =>
    row ? groupActionFactor({ n, D, s: 4 * D, Em: member.E, Am: member.A, As: 2 * plate * member.d }) : 1;
  const ratio = (k: number): number =>
    Math.max(...combos.map((c) => ((pct / 100) * c.load) / (k * Math.min(z.Z * cg(k) * c.CD, steel))), 0);
  let n = 2;
  while (ratio(n) > 1 + 1e-9 && n < data.maxCapBolts) n++;
  const force = Math.max(...combos.map((c) => (pct / 100) * c.load), 0);
  return {
    D,
    n,
    Z: z.Z,
    mode: z.mode,
    Cg: cg(n),
    force,
    capacity: n * Math.min(z.Z * cg(n), steel),
    widthNeeded: 2 * sp.perpendicular.loadedEdgeD * D,
    fits: true,
  };
}

function top(D: number, post: PostSection, beam: BeamSection, combos: PostCombo[], pct: number): ConnectionResult {
  const data = getWallDesignData().postBeam;
  const plate = data.steelCapThicknessIn;
  const contact = Math.min(beam.b, post.t);
  const area = contact * post.w;
  const FcPerp = beamFcPerp(beam, post.w);
  const maxLoad = combos.reduce((a, c) => (c.load > a.load ? c : a), combos[0] ?? { id: '', label: '', CD: 1, load: 0 });
  const items: CheckItem[] = [];
  items.push({
    id: 'beam-bearing',
    label: 'Beam bearing on the post (Fc,perp)',
    ratio: maxLoad.load / area / FcPerp,
    combo: maxLoad.label,
    detail: `${psiText(maxLoad.load / area)} on ${area.toFixed(1)} in2 (${inchesText(contact)} in x ${inchesText(post.w)} in) against Fc,perp' ${psiText(FcPerp)}${beam.Cb ? '' : ' (Cb = 1 for LVL)'}`,
  });
  let sh = { r: 0, c: '', s: 0, F: 0 };
  for (const c of combos) {
    const F = post.Fc * c.CD * post.CFc;
    const r = c.load / area / F;
    if (r > sh.r) sh = { r, c: c.label, s: c.load / area, F };
  }
  items.push({
    id: 'post-end-bearing',
    label: 'Post end grain under the beam (Fc)',
    ratio: sh.r,
    combo: sh.c,
    detail: `${psiText(sh.s)} against Fc* ${psiText(sh.F)} (CD, CF; no column factor)`,
  });
  const beamBolts = lateralSteel(D, beam.b, beam.G, 0, { E: beam.E, A: beam.A, d: beam.d }, plate, combos, pct, true);
  const postBolts = lateralSteel(D, post.t, post.G, 90, { E: post.E, A: post.A, d: post.w }, plate, combos, pct, false);
  postBolts.fits = post.w >= postBolts.widthNeeded - 1e-9;
  const fitsBeam = beam.d >= 3 * D;
  const ratioOf = (b: LateralBolts): number => {
    let r = 0;
    for (const c of combos) r = Math.max(r, ((pct / 100) * c.load) / (b.n * Math.min(b.Z * b.Cg * c.CD, boltSteelShear(D))));
    return r;
  };
  const fit = Math.max(postBolts.fits ? 0 : postBolts.widthNeeded / post.w, fitsBeam ? 0 : (3 * D) / beam.d);
  items.push({
    id: 'bolts',
    label: 'T-cap bolts (nominal lateral force)',
    ratio: Math.max(ratioOf(beamBolts), ratioOf(postBolts), fit),
    detail: `${beamBolts.n} x ${inchesText(D)} in bolts through the beam and ${postBolts.n} through the post with ${inchesText(plate)} in steel plates, for a nominal lateral force of ${lbText(beamBolts.force)} (${pct}% of the post load); Z ${lbText(beamBolts.Z)} (beam), ${lbText(postBolts.Z)} (post)${fit > 0 ? `; the ${postBolts.fits ? 'beam' : 'post'} is too small for ${inchesText(D)} in bolts (4D edge distance)` : ''}`,
  });
  return { items, detail: { kind: 'top', bearingLength: post.w, contactWidth: contact, plate, beamBolts, postBolts } };
}

/** Checks and layout of one connection style. `style` is the connection choice of the UI. */
export function checkConnection(
  style: 'sandwich' | 'saddle' | 'top',
  D: number,
  post: PostSection,
  beam: BeamSection,
  combos: PostCombo[],
  opts: { notchDepth: number; lateralPercent: number },
): ConnectionResult {
  if (style === 'sandwich') return sandwich(D, post, beam, combos);
  if (style === 'saddle') return saddle(D, post, beam, combos, opts.notchDepth, opts.lateralPercent);
  return top(D, post, beam, combos, opts.lateralPercent);
}
