/**
 * Member and connection checks of the knee-braced frames (open post and beam), ASD.
 *
 * Load cases (ASCE 7-22 2.4.1 and 2.4.5), F = the line force on the frame:
 *   seismic   (1.0 + 0.14 SDS) D + 0.7 rho QE            and (1.0 + 0.105 SDS) D + 0.75 (0.7 rho QE) + 0.75 S
 *   wind      D + 0.6 W                                  and D + 0.75 (0.6 W) + 0.75 (Lr or S)
 * The frame results are linear in F (frameAnalysis.ts, per lb), both signs are checked (braces carry the
 * same force in tension and in compression).
 *
 * Wood (NDS 2024, CD = 1.6 for wind and earthquake):
 *   knee brace   NDS 3.7 column (le = the brace length, the least dimension) and 3.8 tension on the net
 *                section (one bolt hole); brace sizes 2x4 and 2x6 (wall lumber) and 4x4 and up (post lumber)
 *   gussets      two 1/4 in A36 steel side plates at each brace end, through-bolted in double shear
 *                (bolted.ts: NDS 12.3 yield modes, steel side members), group action Cg (NDS 11.3.6),
 *                bolts in a row at 4D, end distance 7D; load parallel to grain in the brace, 45 degrees to
 *                the grain in the post and the beam. Plates: AISC 360 D2 gross yielding of the two plates.
 *   post         NDS 3.9.2 bending and axial compression: (fc / Fc')^2 + fb1 / (Fb1' (1 - fc / FcE1)) <= 1, with
 *                the post a sway column in the wall plane below the knee: le1 = 2.4 (h - a) (NDS Appendix G
 *                Table G1, pinned base, rotation restrained but translation free at the knee; recalled, not
 *                verified online), and le = h out of plane.
 *   beam         the frame moment adds to the gravity bending at the same section (ratios added, conservative): at the brace point
 *                (the gravity moment there, from the beam's own load and span, is about 86% of its midspan peak for a 30 in brace leg on
 *                an 8 ft bay), at midspan (the gravity peak, with the frame moment there) and at the post top (frame moment alone).
 * Steel (AISC 360-22):
 *   knee brace   square HSS, E3/E7 compression (K = 1, L = brace length), D2 tension: yielding on Ag and
 *                rupture on Ae = U An, An = Ag - 2 t (tg + 1/16) (slot for the gusset), U = 1 - xbar / l with
 *                xbar = (B^2 + 2 B H) / (4 (B + H)) (Table D3.1 case 6, l >= H)
 *   direct weld  (default) the brace cut on the face of the post and the beam and welded all round: HSS T/Y connection,
 *                Chapter K (K3 Table K3.2 and K3.2A, weld K5 Table K5.1), see steelConnections.ts
 *   knife plate  (option) A36 plate in the slotted brace end, four fillet welds of length l (E70): weld J2.4 (Fnw =
 *                0.6 FEXX, Omega 2.00), HSS wall shear rupture 0.6 Fu t (J4.2, Omega 2.00); Whitmore section
 *                Lw = B + 2 l tan 30 deg: yielding J4.1 (Omega 1.67) and compression J4.4 (K = 1.2, L = the
 *                2 in clearance from the brace end to the member face: an assumption, not a code value);
 *                block shear J4.3 (Omega 2.00); the plate welded across the face of the post and beam: wall
 *                plastification under a longitudinal plate (AISC 360-10 Table K1.2, K1-12), wall shear, and the
 *                fillet welds limited by the thin wall (J2.4), see steelConnections.ts
 *   post         H1 combined axial and bending, KL = 2.0 (h - a) in the wall plane (Commentary Table C-A-7.1
 *                case f), L = h out of plane, moment amplified by B2 = 1 / (1 - 1.6 P_story / P_e,story),
 *                P_e,story = 0.85 H h / Delta_H from the first-order drift (Appendix 8). This is the effective length method
 *                (Appendix 7): K from the sway buckling of the frame, B2 for the P-Delta moment. The knee is held in place and
 *                against rotation by the rigid triangle (post stub, brace, beam) that the pinned post top, the brace and the beam
 *                form, so the post below the knee is a column pinned at the base with its top fixed against rotation and free
 *                to sway: K = 2.0 on h - a (theory 2.0; the stub's own rotation spring, G = a / (3 (h - a)), raises the sway
 *                buckling K only to about 2.03). The same column has P_e = pi^2 EI / (2 (h - a))^2 = 2.47 EI / (h - a)^2; the story
 *                P_e,story = 0.85 H h / Delta_H = 2.55 EI h / (h - a)^3 is the same order (larger by h / (h - a), the Appendix 8
 *                formula uses the story height h), so K and B2 are consistent and K = 2.0 is kept.
 *   beam         as for wood, Mc from the beam's flexure with Lb = the truss spacing
 */
import { getLumber, getLumberSizeFactor, getLumberValues, getSection } from '@/data';
import { groupActionFactor, singleBoltZ } from '@/design/bolted';
import { compressionStrength, flexuralBucklingStress, flexureStrength, interaction, tensionStrength } from '@/design/steel/member';
import { columnCapacity } from '@/design/walls/column';
import { loadPositions, spanEnvelope } from '@/design/walls/span';
import type { PostSection } from '@/design/walls/posts';
import type { SteelPost } from '@/design/walls/steelPostBeam';
import { itemOk, type CheckItem } from '@/design/walls/types';
import { getSteelGrade, STEEL_E } from '@/steel/grades';
import { steelPostCandidates } from '@/design/walls/steelPostBeam';
import { trimNumber, withThousands } from '@/units';
import type { FrameAnalysis } from './types';
import { directWeld, filletPerInch, FEXX, knifePlateOnMember, matchingLeg, type ConnChord, type ChordStress, type ConnectionResult } from './steelConnections';
import type { SteelBeam } from '@/design/walls/steelPostBeam';

export const CD_LATERAL = 1.6;
/** NDS Appendix G Table G1 recommended Ke for a pinned base, rotation fixed and translation free at the top. */
export const KE_SWAY_WOOD = 2.4;
/** AISC 360-22 Commentary Table C-A-7.1 case (f) K. */
export const K_SWAY_STEEL = 2.0;
export const SIDE_PLATE_T = 0.25;
export const SIDE_PLATE_FY = 36000;
export const GUSSET_FY = 36;
export const GUSSET_FU = 58;
export { FEXX };
export const GUSSET_CLEARANCE = 2;
export const GUSSET_THICKNESSES = [0.25, 0.3125, 0.375, 0.5, 0.625, 0.75];

const lb = (v: number): string => `${withThousands(trimNumber(v, 0))} lb`;
const ftlb = (inlb: number): string => `${withThousands(trimNumber(inlb / 12, 0))} ft-lb`;
const psi = (v: number): string => `${withThousands(trimNumber(v, 0))} psi`;

/** One ASD load case on the frame. */
export interface FrameCase {
  label: string;
  /** ASD line force on the frame, lb. */
  F: number;
  /** ASD gravity on the most loaded post, lb, and on the whole line, lb. */
  P: number;
  Pline: number;
}

export interface Gravity {
  D: number;
  S: number;
  Lr: number;
}

/** The ASD cases for a frame line. post / line: gravity on the most loaded post and on all posts of the line. */
export function frameCases(seismicAsd: number, windAsd: number, SDS: number, post: Gravity, line: Gravity): FrameCase[] {
  const out: FrameCase[] = [];
  if (seismicAsd > 0) {
    out.push({ label: '(1.0 + 0.14 SDS) D + 0.7 rho QE', F: seismicAsd, P: (1 + 0.14 * SDS) * post.D, Pline: (1 + 0.14 * SDS) * line.D });
    out.push({ label: '(1.0 + 0.105 SDS) D + 0.525 rho QE + 0.75 S', F: 0.75 * seismicAsd, P: (1 + 0.105 * SDS) * post.D + 0.75 * post.S, Pline: (1 + 0.105 * SDS) * line.D + 0.75 * line.S });
  }
  if (windAsd > 0) {
    out.push({ label: 'D + 0.6 W', F: windAsd, P: post.D, Pline: line.D });
    out.push({ label: 'D + 0.45 W + 0.75 (Lr or S)', F: 0.75 * windAsd, P: post.D + 0.75 * Math.max(post.S, post.Lr), Pline: line.D + 0.75 * Math.max(line.S, line.Lr) });
  }
  return out;
}

/** The gravity load of a beam of a frame line: the trusses as point loads at `spacing`, free to sit anywhere, plus the beam's weight w (lb / in), over the span L between the posts. */
export interface GravitySpan {
  L: number;
  spacing: number;
  P: number;
  w: number;
}

/** The gravity bending moment of the beam at the brace point and at midspan, each as a fraction of the beam's peak moment (the one the gravity design checks). */
export interface GravityShape {
  brace: number;
  mid: number;
}

/**
 * Gravity moment of the beam (simple span, trusses anywhere along it: the worst position at each section) at the brace point x = a and at
 * midspan, as a fraction of the peak moment of the gravity design (span.ts, spanEnvelope). Uniform load: M(x) / Mmax = 4 x (L - x) / L^2, 0.859 at
 * x = 30 in on 96 in. With point loads the section moment is the worst over the positions of the train, at least the uniform value for dense trusses.
 */
export function gravityMomentShape(span: GravitySpan, a: number): GravityShape {
  const { L, spacing, P, w } = span;
  const peak = spanEnvelope({ L, spacing, P, w }).M;
  if (!(peak > 0) || !(L > 0)) return { brace: 1, mid: 1 };
  const xs = [Math.min(a, L / 2), L / 2];
  const mod = (v: number): number => ((v % spacing) + spacing) % spacing;
  const phases = new Set<number>([0]);
  for (let k = 0; k < 120; k++) phases.add((k * spacing) / 120);
  for (const x of xs) {
    phases.add(mod(x));
    phases.add(mod(L - x));
  }
  const best = xs.map(() => 0);
  for (const ph of phases) {
    const loads = loadPositions(L, spacing, ph);
    const RA = loads.reduce((t, xi) => t + (P * (L - xi)) / L, 0) + (w * L) / 2;
    xs.forEach((x, i) => {
      let M = RA * x - (w * x * x) / 2;
      for (const xi of loads) if (xi < x) M -= P * (x - xi);
      best[i] = Math.max(best[i]!, M);
    });
  }
  return { brace: Math.min(1, best[0]! / peak), mid: Math.min(1, best[1]! / peak) };
}

interface BeamSectionMoment {
  name: string;
  /** Frame moment per lb of line force, in-lb. */
  Mf: number;
  /** Fraction of the gravity peak moment at the section. */
  g: number;
}

/**
 * The sections of the beam where the frame moment meets the gravity bending. Without a gravity shape (callers that do not know the load) the
 * old conservative pairing is kept: the largest frame moment anywhere with the gravity peak.
 */
function beamSections(fa: FrameAnalysis, shape: GravityShape | undefined): BeamSectionMoment[] {
  if (!shape) return [{ name: 'the brace point (gravity peak assumed there)', Mf: fa.beamMoment, g: 1 }];
  return [
    { name: 'the post top', Mf: fa.beamMomentPost, g: 0 },
    { name: 'the brace point', Mf: fa.beamMomentBrace, g: shape.brace },
    { name: 'midspan', Mf: fa.beamMomentMid, g: shape.mid },
  ];
}

interface Worst {
  r: number;
  c: string;
  text: string;
}
const none = (): Worst => ({ r: 0, c: '', text: 'no lateral load' });

/* ------------------------------------------------------------------ */
/* Wood                                                                */
/* ------------------------------------------------------------------ */

export interface WoodBrace {
  id: string;
  label: string;
  /** Thickness (out of the wall plane, the bolt length in the brace) and depth (in the plane), in. */
  t: number;
  d: number;
  A: number;
  Fc: number;
  Ft: number;
  E: number;
  Emin: number;
  CFc: number;
  CFt: number;
  G: number;
}

/** Brace candidates: 2x4 and 2x6 of the wall lumber, and the post sizes of the post lumber, smallest area first. */
export function woodBraceCandidates(lumber: string, posts: PostSection[]): WoodBrace[] {
  const out: WoodBrace[] = [];
  const rec = getLumber(lumber);
  for (const id of ['2x4', '2x6']) {
    const sec = getSection(id);
    const w = Number(id.split('x')[1]);
    const v = getLumberValues(lumber, w);
    const cf = getLumberSizeFactor(lumber, w);
    out.push({ id, label: `${rec.species} ${rec.grade} ${id}`, t: sec.b, d: sec.d, A: sec.A, Fc: v.Fc ?? 0, Ft: v.Ft ?? 0, E: v.E ?? 0, Emin: v.Emin ?? 0, CFc: cf?.Fc ?? 1, CFt: cf?.Ft ?? 1, G: rec.G ?? 0.42 });
  }
  for (const p of posts) out.push({ id: p.id, label: p.label, t: p.t, d: p.w, A: p.A, Fc: p.Fc, Ft: p.Ft, E: p.E, Emin: p.Emin, CFc: p.CFc, CFt: p.CFt, G: p.G });
  return out.sort((a, b) => a.A - b.A);
}

export interface BoltedEnd {
  n: number;
  Z: number;
  Cg: number;
  capacity: number;
}

/** Bolts for one brace end into a member of thickness lm at angle theta (deg) to its grain, double shear with 1/4 in steel side plates. */
export function boltedEnd(force: number, D: number, lm: number, G: number, theta: number, Em: number, Am: number, plateWidth: number): BoltedEnd {
  const single = singleBoltZ({ D, lm, ls: SIDE_PLATE_T, G, theta });
  let last: BoltedEnd = { n: 0, Z: single.Z, Cg: 1, capacity: 0 };
  for (let n = 1; n <= 8; n++) {
    const Cg = groupActionFactor({ n, D, s: 4 * D, Em, Am, As: 2 * SIDE_PLATE_T * plateWidth });
    const capacity = n * single.Z * CD_LATERAL * Cg;
    last = { n, Z: single.Z, Cg, capacity };
    if (capacity >= force) return last;
  }
  return last;
}

export interface WoodFrameInput {
  analysis: FrameAnalysis;
  cases: FrameCase[];
  post: PostSection;
  /** Beam (wood): S, Fb with size factor, and the gravity bending ratio of the wall design. */
  /** gravityPerLb: gravity bending use of the beam per lb of gravity load on a post, at CD 1.6 (0 on lines without trusses). */
  beam: { S: number; Fb: number; label: string; gravityPerLb: number; G: number; E: number; A: number; shape?: GravityShape } | null;
  /** False: the beam is checked elsewhere (the gable end beam): only its width, G, E and A are used (gusset bolts). */
  beamCheck?: boolean;
  braceSize: string;
  braces: WoodBrace[];
  boltDiameter: number;
  /** Beam total width through which the bolts pass, in. */
  beamWidth: number;
}

export interface WoodFrameResult {
  brace: WoodBrace;
  braceForce: number;
  combo: string;
  items: CheckItem[];
  gusset: string[];
  /** Length of each side plate along the brace from the member face, in (bolt group of the brace end, from the design). */
  plateLength: number;
  ok: boolean;
}

function woodBraceItems(b: WoodBrace, N: number, combo: string, L: number, D: number): { items: CheckItem[]; braceEnd: BoltedEnd } {
  const col = columnCapacity({ Fc: b.Fc, Emin: b.Emin, CD: CD_LATERAL, CF: b.CFc, le: L, d: Math.min(b.t, b.d), A: b.A });
  const cr = col.tooSlender ? Infinity : N / col.capacity;
  const An = b.A - (D + 1 / 16) * b.t;
  const Ftp = b.Ft * CD_LATERAL * b.CFt;
  const tr = N / (Ftp * An);
  const end = boltedEnd(N, D, b.t, b.G, 0, b.E, b.A, b.d);
  const items: CheckItem[] = [
    {
      id: 'brace-compression',
      label: 'Knee brace in compression (NDS 3.7)',
      ratio: cr,
      combo,
      detail: col.tooSlender ? `le/d ${col.slenderness.toFixed(1)} is over 50` : `${lb(N)} against ${lb(col.capacity)} (Fc' ${psi(col.Fcp)}, CP ${col.CP.toFixed(2)}, le ${trimNumber(L, 1)} in, le/d ${col.slenderness.toFixed(1)}, CD 1.6)`,
    },
    { id: 'brace-tension', label: 'Knee brace in tension, net section (NDS 3.8)', ratio: tr, combo, detail: `${psi(N / An)} on ${An.toFixed(2)} in2 net against Ft' ${psi(Ftp)} (CD 1.6, CF ${b.CFt})` },
    {
      id: 'brace-bolts',
      label: 'Bolts at the brace end (NDS 12.3, double shear, steel side plates)',
      ratio: N / Math.max(end.capacity, 1e-9),
      combo,
      detail: `${end.n} x ${trimNumber(D, 3)} in bolts: Z ${lb(end.Z)} each, CD 1.6, Cg ${end.Cg.toFixed(2)}, ${lb(end.capacity)} against ${lb(N)}`,
    },
  ];
  return { items, braceEnd: end };
}

/** Check the wood frame of one line for every brace candidate; the chosen (or lightest passing) brace is reported. */
export function designWoodFrame(inp: WoodFrameInput): WoodFrameResult {
  const { analysis: fa, cases, post, beam, boltDiameter: D } = inp;
  const L = Math.SQRT2 * fa.leg;
  const governing = cases.reduce<FrameCase | null>((a, c) => (!a || c.F > a.F ? c : a), null);
  const N = governing ? fa.braceForce * governing.F : 0;
  const combo = governing?.label ?? '';
  const candidates = inp.braceSize === 'auto' ? inp.braces : inp.braces.filter((b) => b.id === inp.braceSize);
  const list = candidates.length ? candidates : inp.braces;
  let chosen = list[list.length - 1]!;
  let braceItems: CheckItem[] = [];
  let braceEnd: BoltedEnd | null = null;
  for (const b of list) {
    const r = woodBraceItems(b, N, combo, L, D);
    chosen = b;
    braceItems = r.items;
    braceEnd = r.braceEnd;
    if (r.items.every(itemOk)) break;
  }
  // Bolts into the post and the beam (load at 45 degrees to their grain).
  const postEnd = boltedEnd(N, D, post.t, post.G, 45, post.E, post.A, chosen.d);
  const beamEnd = boltedEnd(N, D, inp.beamWidth, beam?.G ?? post.G, 45, beam?.E ?? post.E, beam?.A ?? post.A, chosen.d);
  const plateCap = (2 * SIDE_PLATE_FY * SIDE_PLATE_T * chosen.d) / 1.67;
  const items: CheckItem[] = [
    ...braceItems,
    { id: 'gusset-post-bolts', label: 'Side plate bolts into the post (45 degrees to grain)', ratio: N / Math.max(postEnd.capacity, 1e-9), combo, detail: `${postEnd.n} x ${trimNumber(D, 3)} in bolts: Z ${lb(postEnd.Z)}, Cg ${postEnd.Cg.toFixed(2)}, ${lb(postEnd.capacity)} against ${lb(N)}` },
    { id: 'gusset-beam-bolts', label: 'Side plate bolts into the beam (45 degrees to grain)', ratio: N / Math.max(beamEnd.capacity, 1e-9), combo, detail: `${beamEnd.n} x ${trimNumber(D, 3)} in bolts through ${trimNumber(inp.beamWidth, 2)} in: ${lb(beamEnd.capacity)} against ${lb(N)}` },
    { id: 'gusset-plates', label: 'Steel side plates, gross yielding (AISC 360 D2)', ratio: N / plateCap, combo, detail: `two ${SIDE_PLATE_T} x ${trimNumber(chosen.d, 2)} in A36 plates: ${lb(plateCap)} against ${lb(N)}` },
  ];
  // Post: bending and axial (NDS 3.9.2) for every case.
  const S = (post.t * post.w ** 2) / 6;
  const le1 = KE_SWAY_WOOD * (fa.height - fa.leg);
  const colIn = columnCapacity({ Fc: post.Fc, Emin: post.Emin, CD: CD_LATERAL, CF: post.CFc, le: le1, d: post.w, A: post.A });
  const colOut = columnCapacity({ Fc: post.Fc, Emin: post.Emin, CD: CD_LATERAL, CF: post.CFc, le: fa.height, d: post.t, A: post.A });
  const col = colIn.slenderness >= colOut.slenderness ? colIn : colOut;
  const FcE1 = colIn.FcE;
  const Fb1 = post.Fb * CD_LATERAL * post.CFb;
  let pw = none();
  let bw = none();
  for (const c of cases) {
    const P = c.P + fa.postAxial * c.F;
    const M = fa.postMoment * c.F;
    const fc = P / post.A;
    const fb = M / S;
    const ratio = col.tooSlender || colIn.tooSlender || fc >= FcE1 ? Infinity : (fc / col.Fcp) ** 2 + fb / (Fb1 * (1 - fc / FcE1));
    if (ratio > pw.r) pw = { r: ratio, c: c.label, text: `fc ${psi(fc)} (${lb(P)}) against Fc' ${psi(col.Fcp)}; fb ${psi(fb)} (M ${ftlb(M)} at the knee) against Fb' ${psi(Fb1)}; FcE1 ${psi(FcE1)} with le1 = ${KE_SWAY_WOOD} x (h - a) = ${trimNumber(le1, 0)} in` };
    if (beam && inp.beamCheck !== false) {
      const rgPeak = beam.gravityPerLb * c.P;
      for (const sec of beamSections(fa, beam.shape)) {
        const fbB = (sec.Mf * c.F) / beam.S;
        const rg = rgPeak * sec.g;
        const rb = fbB / (beam.Fb * CD_LATERAL) + rg;
        if (rb > bw.r) bw = { r: rb, c: c.label, text: `at ${sec.name}: frame moment ${ftlb(sec.Mf * c.F)}, fb ${psi(fbB)} against Fb' ${psi(beam.Fb * CD_LATERAL)}, plus the gravity bending use there ${Math.round(rg * 100)}% (${Math.round(sec.g * 100)}% of the peak, under this combination; added, conservative)` };
      }
    }
  }
  items.push({ id: 'post-combined', label: 'Post, bending and compression (NDS 3.9.2)', ratio: pw.r, combo: pw.c, detail: pw.text });
  if (beam && inp.beamCheck !== false) items.push({ id: 'beam-frame', label: `Beam ${beam.label}, frame moment plus gravity bending`, ratio: bw.r, combo: bw.c, detail: bw.text });
  const end = braceEnd ?? { n: 0, Z: 0, Cg: 1, capacity: 0 };
  const plateLen = 7 * D + (Math.max(end.n, 1) - 1) * 4 * D + 1.5 * D;
  const gusset = [
    `At each end of each brace: two ${SIDE_PLATE_T} in A36 steel side plates, ${trimNumber(chosen.d, 2)} in wide, one on each face, through-bolted with ${trimNumber(D, 3)} in bolts.`,
    `Into the brace: ${end.n} bolt${end.n === 1 ? '' : 's'} in a row along the brace at ${trimNumber(4 * D, 2)} in (4D), the first ${trimNumber(7 * D, 2)} in (7D) from the brace end: plates about ${trimNumber(plateLen, 1)} in long on the brace.`,
    `Into the post: ${postEnd.n} bolt${postEnd.n === 1 ? '' : 's'}; into the beam: ${beamEnd.n} bolt${beamEnd.n === 1 ? '' : 's'} (same plates, load at 45 degrees to the grain).`,
  ];
  return { brace: chosen, braceForce: N, combo, items, gusset, plateLength: plateLen, ok: items.every(itemOk) };
}

/* ------------------------------------------------------------------ */
/* Steel                                                               */
/* ------------------------------------------------------------------ */

/** Minimum fillet weld size of AISC 360-22 Table J2.4 for the thinner part joined, in. */
export function minFilletSize(t: number): number {
  if (t <= 0.25 + 1e-9) return 0.125;
  if (t <= 0.5 + 1e-9) return 0.1875;
  if (t <= 0.75 + 1e-9) return 0.25;
  return 0.3125;
}

export interface GussetDesign {
  tg: number;
  weld: number;
  /** Weld length along each of the four lines, in. */
  Lw: number;
  whitmore: number;
  /** Plate width, in: the Whitmore width, or more when the welds along the member face need the length. */
  plateWidth: number;
  /** Weld edge along the member face, in (plateWidth / sin 45 degrees). */
  edge: number;
  /** Weld of the gusset to the post or beam face (two fillets), size and length, in. */
  memberWeld: { size: number; length: number };
  items: CheckItem[];
  ok: boolean;
}

/** Whitmore width of a slotted HSS brace end: B + 2 l tan 30. */
export const whitmoreWidth = (B: number, l: number): number => B + 2 * l * Math.tan(Math.PI / 6);

/**
 * Gusset plate for a slotted square HSS brace (B x B, design wall t, nominal tNom) carrying N kips, tension and compression.
 * memberWall: design wall thickness of the post or beam the gusset is welded to (the thinner of the two), in; FuHss is the
 * strength of that wall too. The plate is welded across the face: the edge along the face is the plate width / sin 45 degrees.
 */
export function designGusset(N: number, B: number, t: number, tNom: number, FuHss: number, memberWall: number, combo: string): GussetDesign {
  let last: GussetDesign | null = null;
  for (const tg of GUSSET_THICKNESSES) {
    const thinner = Math.min(tNom, tg);
    const weld = Math.max(minFilletSize(thinner), Math.min(0.1875, Math.floor(thinner * 16) / 16));
    const perWeld = filletPerInch(weld);
    const hssShear = (0.6 * FuHss * t) / 2.0;
    const gussetShear = (0.6 * GUSSET_FU * tg) / 2.0;
    const need = Math.max(N / (4 * perWeld), N / (4 * hssShear), N / (2 * gussetShear), B);
    const Lw = Math.ceil(need * 2 - 1e-9) / 2;
    const Ww = whitmoreWidth(B, Lw);
    const yieldCap = (GUSSET_FY * tg * Ww) / 1.67;
    const r = tg / Math.sqrt(12);
    const KLr = (1.2 * GUSSET_CLEARANCE) / r;
    const Fcr = KLr <= 25 ? GUSSET_FY : flexuralBucklingStress(GUSSET_FY, (Math.PI ** 2 * STEEL_E) / KLr ** 2);
    const compCap = (Fcr * tg * Ww) / 1.67;
    const Agv = 2 * Lw * tg;
    const Ant = B * tg;
    const blockCap = (Math.min(0.6 * GUSSET_FU * Agv, 0.6 * GUSSET_FY * Agv) + GUSSET_FU * Ant) / 2.0;
    const weldCap = 4 * Lw * Math.min(perWeld, hssShear);
    // The plate across the member face: two fillets with the leg that matches the thin wall (J2.4: a weld cannot carry more than the wall base metal, 0.6 Fu t / 2.00 per inch).
    const mWeld = matchingLeg(FuHss, memberWall);
    const perIn = Math.min(filletPerInch(mWeld), (0.6 * FuHss * memberWall) / 2.0);
    const mLen = Math.max(Math.ceil((N / (2 * perIn)) * 2 - 1e-9) / 2, Math.ceil(Ww * Math.SQRT2 * 2) / 2);
    const mCap = 2 * mLen * perIn;
    const k = (v: number): string => `${trimNumber(v, 1)} kips`;
    const items: CheckItem[] = [
      { id: 'gusset-welds', label: 'Brace-to-gusset welds and HSS wall shear (J2.4, J4.2)', ratio: N / weldCap, combo, detail: `four ${trimNumber(weld * 16, 0)}/16 in E70 fillets ${trimNumber(Lw, 1)} in long: ${k(weldCap)} against ${k(N)}` },
      { id: 'gusset-whitmore', label: 'Gusset yielding on the Whitmore section (J4.1)', ratio: N / yieldCap, combo, detail: `Whitmore width ${trimNumber(Ww, 2)} in = ${trimNumber(B, 2)} + 2 x ${trimNumber(Lw, 1)} tan 30; ${k(yieldCap)} against ${k(N)}` },
      { id: 'gusset-buckling', label: 'Gusset compression (J4.4, K 1.2, L = 2 in clearance)', ratio: N / compCap, combo, detail: `KL/r ${KLr.toFixed(1)}${KLr <= 25 ? ' (25 or less: Fy)' : ''}, Fcr ${trimNumber(Fcr, 1)} ksi: ${k(compCap)} against ${k(N)}` },
      { id: 'gusset-block', label: 'Gusset block shear (J4.3)', ratio: N / blockCap, combo, detail: `Agv ${trimNumber(Agv, 2)} in2, Ant ${trimNumber(Ant, 2)} in2: ${k(blockCap)} against ${k(N)}` },
      { id: 'gusset-member-weld', label: 'Gusset-to-member welds (J2.4)', ratio: N / mCap, combo, detail: `two ${trimNumber(mWeld * 16, 0)}/16 in fillets ${trimNumber(mLen, 1)} in long (the leg matches the member wall ${trimNumber(memberWall, 3)} in): ${k(mCap)} against ${k(N)}` },
    ];
    last = { tg, weld, Lw, whitmore: Ww, plateWidth: mLen / Math.SQRT2, edge: mLen, memberWeld: { size: mWeld, length: mLen }, items, ok: items.every(itemOk) };
    if (last.ok) return last;
  }
  return last!;
}

/** The brace end detail of the steel frames. */
export type SteelBraceDetail = 'direct' | 'knife';

export interface SteelFrameInput {
  analysis: FrameAnalysis;
  cases: FrameCase[];
  post: SteelPost;
  beam: { label: string; Mc: number; gravityPerLb: number; shape?: GravityShape } | null;
  /** The member the brace is welded to at its upper end (the beam, or the gable end beam): for the connection checks. */
  beamMember: SteelBeam | null;
  braceSize: string;
  gradeId: string;
  /** 'direct' (default): brace welded to the member faces; 'knife': slotted over a gusset plate. */
  detail?: SteelBraceDetail;
}

export interface SteelFrameResult {
  brace: SteelPost;
  braceForce: number;
  combo: string;
  detail: SteelBraceDetail;
  /** The knife plate design (detail 'knife'). */
  gusset: GussetDesign | null;
  /** The connections of the direct weld (detail 'direct'). */
  direct: { post: ConnectionResult; beam: ConnectionResult } | null;
  items: CheckItem[];
  gussetText: string[];
  ok: boolean;
}

/** The chord of a connection from the post section. */
export function postChord(post: SteelPost, Fy: number, Fu: number): ConnChord {
  const s = post.sec;
  return { kind: 'hss', label: post.label, B: s.B, H: s.H, t: s.t, Fy, Fu, A: s.A, S: s.Sx };
}

/** The chord of a connection from the beam (HSS: the face under the brace is B wide; W: the underside of the bottom flange). */
export function beamChord(b: SteelBeam): ConnChord | null {
  if (b.sec) return { kind: 'hss', label: b.label, B: b.sec.B, H: b.sec.H, t: b.sec.t, Fy: b.Fy, Fu: b.Fu ?? 58, A: b.sec.A, S: b.sec.Sx };
  if (b.shape) return { kind: 'w', label: b.label, bf: b.shape.bf, tf: b.shape.tf, tw: b.shape.tw, d: b.shape.d, Fy: b.Fy, Fu: b.Fu ?? 65, A: b.shape.A, S: b.shape.Sx, web: (N, end) => b.web(N, end) };
  return null;
}

function steelBraceItems(b: SteelPost, N: number, combo: string, L: number, gradeId: string, slot: { tg: number; Lw: number } | null): CheckItem[] {
  const grade = getSteelGrade(gradeId);
  const c = compressionStrength(b.sec, grade, L, L);
  const tens = tensionStrength(b.sec, grade);
  const B = b.H;
  const k = (v: number): string => `${trimNumber(v, 1)} kips`;
  const compression: CheckItem = { id: 'brace-compression', label: 'Knee brace in compression (E3, E7)', ratio: N / (c.Pc * 1000), combo, detail: `${lb(N)} against ${k(c.Pc)} (KL/r ${c.KLr.toFixed(0)}, Fcr ${trimNumber(c.Fcr, 1)} ksi)` };
  if (!slot) {
    // Welded all round to the faces: no slot, no shear lag (U = 1), Ae = Ag.
    return [compression, { id: 'brace-tension', label: 'Knee brace in tension (D2, welded all round)', ratio: N / (tens.Pc * 1000), combo, detail: `yielding ${k(tens.Pny / 1.67)}, rupture ${k(tens.Pnr / 2)} (Ae = Ag) against ${lb(N)}` }];
  }
  const xbar = (B * B + 2 * B * B) / (4 * (B + B));
  const U = Math.max(0, 1 - xbar / Math.max(slot.Lw, B));
  const An = b.sec.A - 2 * b.sec.t * (slot.tg + 1 / 16);
  const rupture = (grade.Fu * U * An) / 2.0;
  return [
    compression,
    { id: 'brace-tension', label: 'Knee brace in tension (D2, slotted end, U from Table D3.1)', ratio: N / (Math.min(tens.Pny / 1.67, rupture) * 1000), combo, detail: `yielding ${k(tens.Pny / 1.67)}, rupture ${k(rupture)} (An ${An.toFixed(2)} in2, U ${U.toFixed(2)}) against ${lb(N)}` },
  ];
}

/** Check the steel frame of one line; the chosen (or lightest passing) HSS brace and its end connections. */
export function designSteelFrame(inp: SteelFrameInput): SteelFrameResult {
  const { analysis: fa, cases, post, beam } = inp;
  const detail: SteelBraceDetail = inp.detail ?? 'direct';
  const L = Math.SQRT2 * fa.leg;
  const governing = cases.reduce<FrameCase | null>((a, c) => (!a || c.F > a.F ? c : a), null);
  const N = governing ? fa.braceForce * governing.F : 0;
  const combo = governing?.label ?? '';
  const all = steelPostCandidates(inp.gradeId);
  const filtered = inp.braceSize === 'auto' ? all : all.filter((b) => b.id === inp.braceSize);
  const list = filtered.length ? filtered : all;
  const grade = getSteelGrade(inp.gradeId);
  const pChord = postChord(post, grade.Fy, grade.Fu);
  const bChord = inp.beamMember ? beamChord(inp.beamMember) : null;
  // The wall of the member the plate or the weld lands on: the thinner of the post and an HSS beam.
  const wallT = Math.min(post.sec.t, bChord?.kind === 'hss' ? bChord.t : Infinity);
  // Chord stress at the joint per case: the post carries the gravity of its tributary length (the side above the brace) and the knee moment; the beam the frame axial force and moment.
  const caseSet = (c: FrameCase, where: 'post' | 'beam'): { N: number; stress: ChordStress; combo: string } => ({
    N: (fa.braceForce * c.F) / 1000,
    combo: c.label,
    stress: where === 'post' ? { Pro: Math.max(0, c.P) / 1000, Mro: Math.abs(fa.postMoment * c.F) / 1000 } : { Pro: Math.abs(fa.beamAxial * c.F) / 1000, Mro: Math.abs(fa.beamMoment * c.F) / 1000 },
  });
  const postCases = cases.map((c) => caseSet(c, 'post'));
  const beamCases = cases.map((c) => caseSet(c, 'beam'));
  const noConn = (): ConnectionResult => ({ items: [], ok: true, weld: null, text: [], outside: [] });
  // The lightest brace for which everything passes; when the connection fails whatever the brace (a thin post wall), the lightest brace whose own checks pass.
  interface Trial {
    b: SteelPost;
    braceItems: CheckItem[];
    gusset: GussetDesign | null;
    direct: { post: ConnectionResult; beam: ConnectionResult } | null;
    connItems: CheckItem[];
    own: boolean;
  }
  let trial: Trial | null = null;
  let firstOwn: Trial | null = null;
  let lastTrial: Trial | null = null;
  for (const b of list) {
    const section = { B: b.H, t: b.sec.t, Fy: grade.Fy, Fu: grade.Fu };
    let t: Trial;
    if (detail === 'knife') {
      const g = designGusset(N / 1000, b.H, b.sec.t, b.sec.tNom, grade.Fu, wallT, combo);
      const items = steelBraceItems(b, N, combo, L, inp.gradeId, { tg: g.tg, Lw: g.Lw });
      const pc = postCases.length ? knifePlateOnMember({ cases: postCases, tg: g.tg, edge: g.edge, chord: pChord, where: 'post' }) : noConn();
      const bc = beamCases.length && bChord ? knifePlateOnMember({ cases: beamCases, tg: g.tg, edge: g.edge, chord: bChord, where: 'beam' }) : noConn();
      t = { b, braceItems: items, gusset: g, direct: null, connItems: [...g.items, ...pc.items, ...bc.items], own: items.every(itemOk) && g.items.every(itemOk) };
    } else {
      const pc = postCases.length ? directWeld({ cases: postCases, brace: section, chord: pChord, where: 'post' }) : noConn();
      const bc = beamCases.length && bChord ? directWeld({ cases: beamCases, brace: section, chord: bChord, where: 'beam' }, inp.beamMember?.web) : noConn();
      const items = steelBraceItems(b, N, combo, L, inp.gradeId, null);
      t = { b, braceItems: items, gusset: null, direct: { post: pc, beam: bc }, connItems: [...pc.items, ...bc.items], own: items.every(itemOk) };
    }
    lastTrial = t;
    firstOwn ??= t.own ? t : null;
    if (t.own && t.connItems.every(itemOk)) {
      trial = t;
      break;
    }
  }
  const pick = trial ?? firstOwn ?? lastTrial!;
  const chosen = pick.b;
  const braceItems = pick.braceItems;
  const gusset = pick.gusset;
  const direct = pick.direct;
  const connItems = pick.connItems;
  const items: CheckItem[] = [...braceItems, ...connItems];
  // Post: H1 with the sway amplifier B2.
  const strength = compressionStrength(post.sec, grade, K_SWAY_STEEL * (fa.height - fa.leg), fa.height);
  const flex = flexureStrength(post.sec, grade, fa.height);
  const Pc = strength.Pc * 1000;
  const Mc = flex.Mc * 1000;
  let pw = none();
  let bw = none();
  const PeStory = (0.85 * fa.height) / Math.max(fa.driftPerLb, 1e-12);
  for (const c of cases) {
    const P = c.P + fa.postAxial * c.F;
    const B2den = 1 - (1.6 * c.Pline) / PeStory;
    const B2 = B2den > 0.01 ? Math.max(1, 1 / B2den) : Infinity;
    const M = fa.postMoment * c.F * B2;
    const h1 = interaction(P, Pc, M, Mc);
    if (h1.value > pw.r) pw = { r: h1.value, c: c.label, text: `Pr ${lb(P)} against Pc ${lb(Pc)} (KL = ${K_SWAY_STEEL} (h - a) in plane, KL/r ${strength.KLr.toFixed(0)}); Mr ${ftlb(M)} (B2 ${B2.toFixed(2)}) against Mc ${ftlb(Mc)}; ${h1.equation}` };
    if (beam) {
      const rgPeak = beam.gravityPerLb * c.P;
      for (const sec of beamSections(fa, beam.shape)) {
        const rg = rgPeak * sec.g;
        const rb = (sec.Mf * c.F) / beam.Mc + rg;
        if (rb > bw.r) bw = { r: rb, c: c.label, text: `at ${sec.name}: frame moment ${ftlb(sec.Mf * c.F)} against Mc ${ftlb(beam.Mc)}, plus the gravity bending use there ${Math.round(rg * 100)}% (${Math.round(sec.g * 100)}% of the peak, under this combination; added, conservative)` };
      }
    }
  }
  items.push({ id: 'post-combined', label: `Post ${post.label}, axial and bending (H1)`, ratio: pw.r, combo: pw.c, detail: pw.text });
  if (beam) items.push({ id: 'beam-frame', label: `Beam ${beam.label}, frame moment plus gravity bending`, ratio: bw.r, combo: bw.c, detail: bw.text });
  const g = gusset;
  const gussetText =
    detail === 'knife' && g
      ? [
          `Knife plate detail: brace ends slotted for a ${trimNumber(g.tg, 4)} in A36 gusset plate, welded with four ${trimNumber(g.weld * 16, 0)}/16 in E70 fillets ${trimNumber(g.Lw, 1)} in long (Whitmore width ${trimNumber(g.whitmore, 2)} in).`,
          `One plate at each brace end, in the plane through the centre lines of the post and the beam, ${trimNumber(g.plateWidth, 1)} in wide, welded across the post face (knee end) or the beam underside (beam end) with two ${trimNumber(g.memberWeld.size * 16, 0)}/16 in fillets ${trimNumber(g.edge, 1)} in long, the HSS brace ending ${GUSSET_CLEARANCE} in short of the member face.`,
        ]
      : [
          'Direct weld detail: the brace tube is cut on the face of the post and of the beam and fillet welded all round (no plate).',
          ...(direct ? [...direct.post.text, ...direct.beam.text] : []),
        ];
  return { brace: chosen, braceForce: N, combo, detail, gusset: g, direct, items, gussetText, ok: items.every(itemOk) };
}

