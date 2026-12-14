/**
 * The gable end walls of a post and beam building: the posts between the corner posts, the end beam (the top member of the
 * end frame) and the loads on them. Pure.
 *
 * Posts: the Walls & Beams choice (gableEndSpacing): the long-wall spacing, a spacing of its own, or none (corner posts only).
 * Posts are spaced evenly between the corner posts and the count is rounded up so that no bay is wider than the spacing:
 * n bays = ceil(length / spacing), n - 1 posts between the corners (postPositions).
 *
 * Loads on the end beam (ASD, ASCE 7-22 2.4.1 and 2.4.5):
 *   own weight and the gable wall over it: the walls input wall weight (psf) times the gable triangle (span x rise / 2, the rise
 *     taken from the eave to the ridge height of the building geometry, the truss depth included), spread evenly along the beam
 *     as a uniform load on a simple span between posts (conservative, as for the long-wall beam)
 *   the frame forces of the knee braces: the moment at a brace and the axial force the beam carries to the braces (frame
 *     analysis, per lb of line force), for every seismic and wind case of frameCases; both signs are checked
 *   out-of-plane wind as a girt (eave strut): the nominal components and cladding wall pressure of the demand on the wall the beam
 *     supports: for a sheathed wall half the post height below the beam and a quarter of the rise above it, for an open wall
 *     (no cladding between the posts) the quarter of the rise only; a simple span between posts, bending about the weak axis,
 *     with the vertical dead load in the other axis (biaxial). The roof diaphragm is not given credit for bracing the beam.
 *
 * Wood (NDS 2024): bending and axial together (3.9.1 tension, 3.9.2 compression with the in-plane buckling of the beam over its bay
 * and the out-of-plane buckling over the truss spacing: the trusses brace the beam), shear, deflection under the dead load
 * against L / the total load limit of the walls input, and the biaxial wind bending (3.9.3, no axial force). CD 0.9 for the dead
 * load alone, 1.6 for wind and earthquake.
 * Steel (AISC 360-22): H1 with the B1 amplifier of Appendix 8, F2 / F7 strong axis with Lb = the truss spacing, weak axis flexure
 * (F6, or F7 turned through 90 degrees), compression E3 (KL = the bay in plane, the truss spacing out of plane), shear G2 / G4.
 * The beam to post connection and the beam splice are not designed.
 *
 * Posts between the corners: the same post design functions as the long wall (postColumnItem and postWindItem for wood, the E3
 * column and steelPostWindItem for steel), with the load of the gable wall and the end beam over one bay (the wind pressure over
 * one bay when the wall is sheathed: an open wall has no cladding to load the posts).
 */
import type { BuildingGeometry } from '@/building/contract';
import { amplifier, compressionStrength, interaction } from '@/design/steel/member';
import { beamCandidates, beamName, gableEndOf, columnCapacity, postColumnItem, postSections, postWindItem, steelBeamCandidates, steelPostCandidates, steelPostWindItem, type BeamSection, type BeamStyle, type PostSection, type SteelBeam, type SteelPost, type WallInput } from '@/design/walls';
import { getSteelGrade, STEEL_E } from '@/steel/grades';
import { trimNumber } from '@/units';
import type { FrameMember } from './frameAnalysis';
import type { FrameCase } from './frameDesign';
import type { FrameAnalysis, GableEnd, GableEndBeam, GablePosts } from './types';
import { itemOk, type CheckItem } from '@/design/walls/types';

const E_STEEL_PSI = STEEL_E * 1000;
const CD_DEAD = 0.9;
const CD_LATERAL = 1.6;
const psi = (v: number): string => `${Math.round(v).toLocaleString('en-US')} psi`;
const lbs = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;
const ftlb = (inlb: number): string => `${Math.round(inlb / 12).toLocaleString('en-US')} ft-lb`;
const ftIn = (inches: number): string => {
  const ft = Math.floor(inches / 12 + 1e-9);
  const rest = inches - ft * 12;
  return rest < 0.05 ? `${ft} ft` : `${ft} ft ${trimNumber(rest, 1)} in`;
};

/** Bays of a wall line between its corner posts: no bay wider than the spacing (null spacing: one bay). */
export function bayCount(length: number, spacing: number | null): number {
  return spacing === null || !(spacing > 0) ? 1 : Math.max(1, Math.ceil(length / spacing - 1e-9));
}

/* ------------------------------------------------------------------ */
/* Loads                                                               */
/* ------------------------------------------------------------------ */

export interface GableLoads {
  rise: number;
  areaSqFt: number;
  wallPsf: number;
  weightLb: number;
  /** Gable wall weight over the end beam, plf along the beam. */
  wallPlf: number;
  /** Nominal wall pressure (0: no wind) and the height of wall the beam takes it from, ft. */
  windPsf: number;
  tributaryFt: number;
}

/** The gable wall over the end beam and the wind on it. `sheathed`: the wall below the beam is clad (half its height goes to the beam). */
export function gableLoads(g: BuildingGeometry, walls: WallInput, windPsf: number, sheathed: boolean): GableLoads {
  const rise = Math.max(0, g.ridgeHeight - g.eaveHeight);
  const areaSqFt = (g.span * rise) / 2 / 144;
  const wallPsf = walls.stud.wallWeightPsf;
  const weightLb = wallPsf * areaSqFt;
  const below = sheathed ? walls.postBeam.postHeight / 2 : 0;
  return { rise, areaSqFt, wallPsf, weightLb, wallPlf: g.span > 0 ? (weightLb * 12) / g.span : 0, windPsf, tributaryFt: (below + rise / 4) / 12 };
}

/* ------------------------------------------------------------------ */
/* End beam candidates                                                 */
/* ------------------------------------------------------------------ */

export interface EndBeamContext {
  /** Span of the beam between posts, in. */
  bay: number;
  /** Gable wall weight on the beam, plf. */
  wallPlf: number;
  windPsf: number;
  tributaryFt: number;
  trussSpacing: number;
  /** Total load deflection limit, L / n. */
  totalLimit: number;
  /** The frame analysis of the end wall with this beam (null: no knee-braced frame, only the gravity and wind checks). */
  analysis: FrameAnalysis | null;
  /** The ASD cases of the frame (P = the factor on D). */
  cases: FrameCase[];
}

export interface EndBeamCandidate {
  id: string;
  label: string;
  kind: 'wood' | 'steel';
  /** Width across the wall and depth, in. */
  b: number;
  d: number;
  weightPlf: number;
  /** Specific gravity for the bolts into the beam (wood). */
  G: number;
  /** Stiffness in the wall plane, for the frame analysis. */
  member: FrameMember;
  /** Steel: the beam, for the connection of the knee braces to it. */
  steel?: SteelBeam;
  check(ctx: EndBeamContext): CheckItem[];
}

interface Case {
  label: string;
  /** Frame line force, lb, and the factor on D. */
  F: number;
  k: number;
  CD: number;
}

function casesOf(ctx: EndBeamContext): Case[] {
  const out: Case[] = [{ label: 'D', F: 0, k: 1, CD: CD_DEAD }];
  if (ctx.analysis) for (const c of ctx.cases) out.push({ label: c.label, F: c.F, k: c.P, CD: CD_LATERAL });
  return out;
}

interface Worst {
  r: number;
  c: string;
  text: string;
}
const worse = (w: Worst, r: number, c: string, text: string): Worst => (r > w.r ? { r, c, text } : w);

function woodItems(b: BeamSection, ctx: EndBeamContext): CheckItem[] {
  const L = ctx.bay;
  const spanFt = L / 12;
  const wD = b.weight + ctx.wallPlf / 12;
  const sf = b.sizeFactor(spanFt);
  const Lb = Math.min(L, ctx.trussSpacing);
  const fa = ctx.analysis;
  let bend: Worst = { r: 0, c: '', text: '' };
  let shear: Worst = { r: 0, c: '', text: '' };
  for (const c of casesOf(ctx)) {
    const Mg = (c.k * wD * L * L) / 8;
    const Mf = fa ? fa.beamMoment * c.F : 0;
    const N = fa ? fa.beamAxial * c.F : 0;
    const fb = (Mg + Mf) / b.S;
    const Fbp = b.Fb * c.CD * sf;
    let r = fb / Fbp;
    let note = '';
    if (N > 0) {
      const f = N / b.A;
      const rt = f / (b.Ft * c.CD * b.CFt) + r;
      const inP = columnCapacity({ Fc: b.Fc, Emin: b.Emin, CD: c.CD, CF: b.CFc, le: L, d: b.d, A: b.A });
      const outP = columnCapacity({ Fc: b.Fc, Emin: b.Emin, CD: c.CD, CF: b.CFc, le: Lb, d: b.b, A: b.A });
      const Fcp = Math.min(inP.Fcp, outP.Fcp);
      const rc = inP.tooSlender || outP.tooSlender || f >= inP.FcE ? Infinity : (f / Fcp) ** 2 + fb / (Fbp * (1 - f / inP.FcE));
      r = Math.max(rt, rc);
      note = `; axial ${lbs(N)} from the braces (fc ${psi(f)} against Fc' ${psi(Fcp)}, FcE1 ${psi(inP.FcE)}), tension and compression checked`;
    }
    bend = worse(bend, r, c.label, `fb ${psi(fb)} (M ${ftlb(Mg + Mf)}: ${ftlb(Mg)} from the weight over ${trimNumber(spanFt, 1)} ft${fa && c.F > 0 ? ` and ${ftlb(Mf)} from the knee braces` : ''}) against Fb' ${psi(Fbp)} (CD ${c.CD}, ${b.sizeFactorText(spanFt)}, CL 1)${note}`);
    const V = (c.k * wD * L) / 2 + (fa ? (fa.braceForce * c.F) / Math.SQRT2 : 0);
    const fv = (1.5 * V) / b.A;
    shear = worse(shear, fv / (b.Fv * c.CD), c.label, `fv ${psi(fv)} (V ${lbs(V)}${fa && c.F > 0 ? ', with the vertical part of the brace force' : ''}) against Fv' ${psi(b.Fv * c.CD)}`);
  }
  const dD = (5 * wD * L ** 4) / (384 * b.E * b.I);
  const items: CheckItem[] = [
    { id: 'end-beam-bending', label: 'Gable end beam, bending and axial force (NDS 3.9)', ratio: bend.r, combo: bend.c, detail: bend.text },
    { id: 'end-beam-shear', label: 'Gable end beam, shear', ratio: shear.r, combo: shear.c, detail: shear.text },
    { id: 'end-beam-deflection', label: 'Gable end beam, deflection under its dead load', ratio: dD / (L / ctx.totalLimit), combo: 'D', detail: `${dD.toFixed(2)} in = L/${dD > 1e-9 ? Math.round(L / dD).toLocaleString('en-US') : '∞'} against the limit L/${ctx.totalLimit} (${(L / ctx.totalLimit).toFixed(2)} in)` },
  ];
  if (ctx.windPsf > 0) {
    const Mx = (wD * L * L) / 8;
    const q = (0.6 * ctx.windPsf * ctx.tributaryFt) / 12;
    const My = (q * L * L) / 8;
    const Sy = (b.d * b.b * b.b) / 6;
    const fbx = Mx / b.S;
    const fby = My / Sy;
    const Fx = b.Fb * CD_LATERAL * sf;
    const Fy = b.Fb * CD_LATERAL * Math.min(1, sf);
    items.push({
      id: 'end-beam-wind',
      label: 'Gable end beam, out-of-plane wind as a girt (biaxial bending)',
      ratio: fbx / Fx + fby / Fy,
      combo: 'D + 0.6W',
      detail: `weak axis fb ${psi(fby)} (${ctx.windPsf} psf over ${trimNumber(ctx.tributaryFt, 1)} ft, M ${ftlb(My)} over ${trimNumber(spanFt, 1)} ft) against Fb' ${psi(Fy)}; strong axis fb ${psi(fbx)} against ${psi(Fx)} (CD 1.6)`,
    });
  }
  return items;
}

function steelItems(b: SteelBeam, ctx: EndBeamContext): CheckItem[] {
  const L = ctx.bay;
  const Lb = Math.min(L, ctx.trussSpacing);
  const fa = ctx.analysis;
  const wD = b.weightPlf / 12 + ctx.wallPlf / 12;
  const Mcx = b.flexure(Lb).Mc;
  const Mcy = b.weakFlexure(Lb);
  const Pc = b.compression(L, Lb);
  const Pt = b.tension;
  const Pe1 = (Math.PI ** 2 * 0.8 * E_STEEL_PSI * b.I) / (L * L);
  let bend: Worst = { r: 0, c: '', text: '' };
  let shear: Worst = { r: 0, c: '', text: '' };
  for (const c of casesOf(ctx)) {
    const Mg = (c.k * wD * L * L) / 8;
    const Mf = fa ? fa.beamMoment * c.F : 0;
    const N = fa ? fa.beamAxial * c.F : 0;
    const M = Mg + Mf;
    let r = M / Mcx;
    let note = '';
    if (N > 0) {
      const B1 = amplifier(N, Pe1);
      const rc = interaction(N, Pc, B1 * M, Mcx);
      const rt = interaction(N, Pt, M, Mcx);
      r = Math.max(rc.value, rt.value);
      note = `; axial ${lbs(N)} from the braces against Pc ${lbs(Pc)} (KL ${trimNumber(L, 0)} in in plane, ${trimNumber(Lb, 0)} in out of plane) and Pt ${lbs(Pt)}, B1 ${B1.toFixed(2)}, ${rc.equation}`;
    }
    bend = worse(bend, r, c.label, `Mr ${ftlb(M)} (${ftlb(Mg)} from the weight over ${trimNumber(L / 12, 1)} ft${fa && c.F > 0 ? ` and ${ftlb(Mf)} from the knee braces` : ''}) against Mc ${ftlb(Mcx)} (Lb ${trimNumber(Lb, 0)} in, Cb 1)${note}`);
    const V = (c.k * wD * L) / 2 + (fa ? (fa.braceForce * c.F) / Math.SQRT2 : 0);
    shear = worse(shear, V / b.Vc, c.label, `Vr ${lbs(V)}${fa && c.F > 0 ? ' (with the vertical part of the brace force)' : ''} against Vc ${lbs(b.Vc)}`);
  }
  const dD = (5 * wD * L ** 4) / (384 * E_STEEL_PSI * b.I);
  const items: CheckItem[] = [
    { id: 'end-beam-bending', label: 'Gable end beam, bending and axial force (H1)', ratio: bend.r, combo: bend.c, detail: bend.text },
    { id: 'end-beam-shear', label: 'Gable end beam, shear (G2 / G4)', ratio: shear.r, combo: shear.c, detail: shear.text },
    { id: 'end-beam-deflection', label: 'Gable end beam, deflection under its dead load', ratio: dD / (L / ctx.totalLimit), combo: 'D', detail: `${dD.toFixed(2)} in = L/${dD > 1e-9 ? Math.round(L / dD).toLocaleString('en-US') : '∞'} against the limit L/${ctx.totalLimit} (${(L / ctx.totalLimit).toFixed(2)} in)` },
  ];
  if (ctx.windPsf > 0) {
    const Mx = (wD * L * L) / 8;
    const q = (0.6 * ctx.windPsf * ctx.tributaryFt) / 12;
    const My = (q * L * L) / 8;
    items.push({
      id: 'end-beam-wind',
      label: 'Gable end beam, out-of-plane wind as a girt (biaxial bending, H1)',
      ratio: Mx / Mcx + My / Mcy,
      combo: 'D + 0.6W',
      detail: `weak axis Mr ${ftlb(My)} (${ctx.windPsf} psf over ${trimNumber(ctx.tributaryFt, 1)} ft, ${trimNumber(L / 12, 1)} ft span) against Mc ${ftlb(Mcy)}; strong axis Mr ${ftlb(Mx)} against ${ftlb(Mcx)}`,
    });
  }
  return items;
}

/** The beam of the long walls (the eave beam) the gable end beam is matched to. */
export type EaveBeamRef = { kind: 'wood'; beam: BeamSection } | { kind: 'steel'; beam: SteelBeam };

/**
 * The candidate end beams, in the order they are tried (the first that passes is used).
 *
 * Without an eave beam: the long-wall beam lists (wood: the beam material and connection style of the walls input; steel: the beam shape and
 * grade), lightest first.
 *
 * With an eave beam, only its family: wood the same material and product or lumber (so the same species and grade) and the same ply
 * construction (plies; a sandwich or a beam on top as the walls input says), steel the same kind (HSS or W-shape) and grade. The rule of the
 * walls input (gableEnd.beam) orders them: 'same' starts with the eave beam section itself and goes on to the heavier ones of the family
 * (one beam size to buy, heavier only when it fails the gable end checks); 'lightest' starts with the lightest of the family. A wood family
 * with another ply count is the last resort, heavier than the eave beam only for 'same'.
 */
export function endBeamCandidates(walls: WallInput, steel: boolean, eave: EaveBeamRef | null = null): EndBeamCandidate[] {
  const pb = walls.postBeam;
  const rule = gableEndOf(pb).beam;
  if (steel) {
    const all = steelBeamCandidates(pb.steel.beamShape, pb.steel.grade);
    const e = eave?.kind === 'steel' ? eave.beam : null;
    let list = all;
    if (e) {
      list = all.filter((b) => b.kind === e.kind);
      if (rule === 'same') {
        const i = list.findIndex((b) => b.id === e.id);
        list = i >= 0 ? list.slice(i) : list.filter((b) => b.weightPlf >= e.weightPlf - 1e-9);
      }
    }
    return list.map((b): EndBeamCandidate => ({ id: b.id, label: b.label, kind: 'steel', b: b.bw, d: b.d, weightPlf: b.weightPlf, G: 0.42, member: { E: E_STEEL_PSI, A: b.A, I: b.I }, steel: b, check: (ctx) => steelItems(b, ctx) }));
  }
  const style: BeamStyle = pb.connection === 'top' ? 'top' : 'sandwich';
  const all = beamCandidates(pb.lumber, style, pb.material);
  const e = eave?.kind === 'wood' ? eave.beam : null;
  let list = all;
  if (e) {
    const fam = all.filter((b) => b.material === e.material && b.source === e.source);
    const same = fam.filter((b) => e.material === 'glulam' || b.plies === e.plies);
    const other = fam.filter((b) => !same.includes(b));
    const from = (l: BeamSection[]): BeamSection[] => {
      if (rule !== 'same') return l;
      const i = l.findIndex((b) => b.id === e.id);
      return i >= 0 ? l.slice(i) : l.filter((b) => b.A >= e.A - 1e-9);
    };
    list = [...from(same), ...other.filter((b) => rule !== 'same' || b.A >= e.A - 1e-9)];
    if (list.length === 0) list = all;
  }
  return list.map((b): EndBeamCandidate => ({ id: b.id, label: style === 'top' ? b.label : beamName(b, style), kind: 'wood', b: b.b, d: b.d, weightPlf: b.weight * 12, G: b.G, member: { E: b.E, A: b.A, I: b.I }, check: (ctx) => woodItems(b, ctx) }));
}

export interface EndBeamChoice {
  beam: EndBeamCandidate;
  items: CheckItem[];
  ok: boolean;
  analysis: FrameAnalysis | null;
  tried: number;
}

const worstRatio = (items: CheckItem[]): number => items.reduce((m, i) => Math.max(m, Number.isFinite(i.ratio) ? i.ratio : 1e9), 0);

/**
 * The lightest candidate that passes. `analyze` gives the frame analysis of the end wall for a beam (the beam's stiffness changes the
 * frame moments); candidates that fail the gravity and wind checks alone are skipped without it. When none passes, the one with the
 * lowest worst utilization is returned (ok false).
 */
export function selectEndBeam(cands: EndBeamCandidate[], base: Omit<EndBeamContext, 'analysis' | 'cases'>, lateral: { analyze(member: FrameMember, depth: number): FrameAnalysis; cases: FrameCase[] } | null): EndBeamChoice | null {
  let best: EndBeamChoice & { worst: number } | null = null;
  let weakest: { cand: EndBeamCandidate; worst: number } | null = null;
  let tried = 0;
  const full = (cand: EndBeamCandidate): EndBeamChoice & { worst: number } => {
    const analysis = lateral ? lateral.analyze(cand.member, cand.d) : null;
    const items = cand.check({ ...base, analysis, cases: lateral?.cases ?? [] });
    return { beam: cand, items, ok: items.every(itemOk), analysis, tried, worst: worstRatio(items) };
  };
  for (const cand of cands) {
    tried++;
    const pre = worstRatio(cand.check({ ...base, analysis: null, cases: [] }));
    if (!(pre <= 1 + 1e-9)) {
      if (!weakest || pre < weakest.worst) weakest = { cand, worst: pre };
      continue;
    }
    const r = full(cand);
    if (r.ok) return r;
    if (!best || r.worst < best.worst) best = r;
  }
  if (best) return best;
  return weakest ? full(weakest.cand) : null;
}

/** `eave`: the eave beam the end beam is matched to (null: none known) and the rule of the walls input. */
export function gableEndBeam(choice: EndBeamChoice, span: number, eave: { ref: EaveBeamRef; rule: 'same' | 'lightest' } | null = null): GableEndBeam {
  const governing = choice.items.reduce((a, b) => (b.ratio > a.ratio ? b : a), choice.items[0]!);
  const eaveInfo = eave ? { label: eave.ref.beam.label, id: eave.ref.beam.id, d: eave.ref.beam.d, same: choice.beam.id === eave.ref.beam.id, rule: eave.rule } : undefined;
  return { label: choice.beam.label, kind: choice.beam.kind, b: choice.beam.b, d: choice.beam.d, weightPlf: choice.beam.weightPlf, span, items: choice.items, ratio: governing.ratio, governing, ok: choice.ok, tried: choice.tried, ...(eaveInfo ? { eave: eaveInfo } : {}) };
}

/* ------------------------------------------------------------------ */
/* Posts between the corner posts                                      */
/* ------------------------------------------------------------------ */

type GablePost = { wood: PostSection; steel?: undefined } | { steel: SteelPost; wood?: undefined };

const prefixed = (i: CheckItem): CheckItem => ({ ...i, id: `gable-${i.id}`, label: `Gable end post: ${i.label[0]!.toLowerCase()}${i.label.slice(1)}` });

/** Gravity (and wind, when `windPsf` > 0 and the wall is clad) checks of one post between the corners, load `P` lb of dead load over its bay. */
export function gablePostItems(post: GablePost, height: number, P: number, bay: number, windPsf: number): CheckItem[] {
  const wind = windPsf > 0 ? { pressurePsf: windPsf, tributary: bay } : undefined;
  if (post.wood) {
    const items = [postColumnItem(post.wood, height, [{ id: 'D', label: 'D', CD: CD_DEAD, load: P }])];
    if (wind) items.push(postWindItem(post.wood, height, { dead: P, extra: P }, wind));
    return items.map(prefixed);
  }
  const grade = getSteelGrade(post.steel.gradeId);
  const s = compressionStrength(post.steel.sec, grade, height, height);
  const Pc = s.Pc * 1000;
  const items: CheckItem[] = [{ id: 'post-column', label: 'Post as a column (E3, E7)', ratio: P / Pc, combo: 'D', detail: `Pr ${lbs(P)} against Pc ${lbs(Pc)} (KL/r ${s.KLr.toFixed(0)}, Fcr ${trimNumber(s.Fcr, 1)} ksi)` }];
  if (wind) items.push(steelPostWindItem(post.steel, height, { dead: P, extra: P }, wind));
  return items.map(prefixed);
}

/** The lightest post that passes the gable loads alone (the post list of the long wall), or '' when none does. */
export function minimumGablePost(walls: WallInput, steel: boolean, height: number, P: number, bay: number, windPsf: number): string {
  if (steel) {
    for (const p of steelPostCandidates(walls.postBeam.steel.grade)) if (gablePostItems({ steel: p }, height, P, bay, windPsf).every(itemOk)) return p.label;
    return '';
  }
  for (const p of postSections(walls.postBeam.postSpecies)) if (gablePostItems({ wood: p }, height, P, bay, windPsf).every(itemOk)) return p.label;
  return '';
}

export function gablePosts(count: number, installed: string, minimum: string, items: CheckItem[], P: number, windPsf: number): GablePosts {
  return { count, installed, minimum, loadLb: P, windPsf, items, ok: items.every(itemOk) };
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export interface GableSummaryInput {
  mode: GableEnd['mode'];
  spacing: number | null;
  length: number;
  bays: number;
  sheathed: boolean;
  beam: GableEndBeam | null;
  posts: GablePosts | null;
  framesOk: boolean;
}

/** The plain-language line and the advice when the gable end fails. */
export function gableText(i: GableSummaryInput): { text: string; advice: string[]; ok: boolean } {
  const bayWidth = i.length / i.bays;
  const posts = i.bays - 1;
  const layout = posts === 0 ? `corner posts only: one bay ${ftIn(i.length)} wide` : `${posts} post${posts === 1 ? '' : 's'} between the corner posts, ${i.bays} bays of ${ftIn(bayWidth)}`;
  const e = i.beam?.eave;
  const rule = !e ? '' : e.same ? ', the same section as the eave beams' : e.rule === 'lightest' ? `, the lightest section of the eave beams' family that passes (the eave beams are ${e.label})` : `, heavier than the eave beams (${e.label}), which do not pass the gable end checks`;
  const beam = i.beam ? `Gable end beam ${i.beam.label} (${Math.round(i.beam.ratio * 100)}% used, governed by ${i.beam.governing.label.replace(/^Gable end beam, /, '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}${rule}), span ${ftIn(i.beam.span)}` : 'No gable end beam design yet';
  const ok = (i.beam?.ok ?? true) && (i.posts?.ok ?? true) && i.framesOk;
  const advice: string[] = [];
  if (!ok) {
    const why = [!i.framesOk ? (i.sheathed ? 'the gable end shear wall' : 'the gable end knee-braced frame') : '', i.beam && !i.beam.ok ? 'the gable end beam' : '', i.posts && !i.posts.ok ? 'the gable end posts' : ''].filter(Boolean).join(', ');
    const closer = ftIn(i.length / (i.bays + 1));
    advice.push(
      i.mode === 'none'
        ? `With corner posts only the gable end wall is one ${ftIn(i.length)} bay and ${why} fails. Set "Gable end wall posts" in Walls & Beams to a spacing (for example ${closer} or less), or sheathe the walls between the posts. The choice is not changed for you.`
        : `With ${i.bays} bays of ${ftIn(bayWidth)} on the gable end wall, ${why} fails. Use closer gable end posts (a spacing of ${closer} or less) or sheathe the walls between the posts. The choice is not changed for you.`,
    );
  }
  return { text: `Gable end walls: ${layout}. ${beam}.`, advice, ok };
}
