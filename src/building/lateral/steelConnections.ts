/**
 * Connections of the steel knee brace to the post and the beam, ASD (AISC 360-22, kips and inches here). Two details:
 *
 * DIRECT WELD (default): the square HSS brace is cut on the face of the post and of the beam and fillet welded all round,
 * an HSS-to-HSS T or Y connection (Chapter K, Section K3, Table K3.2 and K3.2A). The post is the chord at one end, the beam at
 * the other. The strengths are those of the truss connection code (src/design/steel/joints.ts, tyStrengths and limits):
 *   chord wall plastification (beta <= 0.85)  Pn sin(theta) = Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] Qf   Omega 1.67
 *   shear yielding, punching (beta > 0.85)    Pn sin(theta) = 0.6 Fy t B [2 Hb / (B sin theta) + 2 beop / B]        Omega 1.58
 *   local yielding of the branch (beta > 0.85) Pn = Fyb tb (2 Hb + 2 beoi - 4 tb)                                    Omega 1.58
 *   chord side wall (beta = 1, interpolated from 0.85)                                                              Omega 2.00
 * and the weld of K5 (Table K5.1, T, Y connections under branch axial load): Rn = Fnw tw le, le = 2 Hb / sin(theta) + 2 Be,
 * Be = 10 / (B / t) (Fy t / Fyb tb) Bb <= Bb, Be / 2 <= Bb / 4 for beta > 0.85 or theta > 50 degrees, Fnw = 0.6 FEXX without the
 * directional increase, Omega 2.00. The fillet is sized to the larger of the weld that matches the branch wall (throat at least
 * 1.04 to 1.07 tb, Packer et al. 2009) and the force. The brace carries tension and compression: both are checked.
 * Outside the limits of applicability (B / t over 35, H / B outside 0.5 to 2, ...) Chapter K gives no strength: for a beam whose
 * face is as wide as the brace (beta over 0.85) the sidewalls take the force and J10.2 and J10.3 are checked instead (Chapter
 * J still applies); otherwise the connection is reported as outside the limits (it fails).
 * A W-shape beam: the brace is welded to the underside of the bottom flange: flange local bending J10.1 (tension) and web
 * local yielding and crippling J10.2, J10.3 (compression) for the normal component of the force; the weld uses the K5 form with
 * the flange as the connecting face (an assumption: K5 is written for HSS chords).
 *
 * KNIFE PLATE (option): see knifePlateItems: the plate welded across the HSS face. Table K1.2 of AISC 360-10, longitudinal plate
 * T, Y and cross connections under plate axial load (K1-12), the shear component against the wall, the fillet welds against the
 * wall (J2.4 effective weld limit).
 *
 * The force of the brace has a component N sin(theta) normal to the face of the member (plastification and punching of the wall,
 * or the sidewall for a wide brace) and N cos(theta) along the face (shear of the wall, the weld). theta = 45 degrees.
 */
import type { CheckItem } from '@/design/walls/types';
import { beoi, ceil16, limits, tyStrengths, weldThroatFactor, type BranchGeom, type ChordGeom, type JointLimitState, type Setup } from '@/design/steel/joints';
import { trimNumber } from '@/units';

export const FEXX = 70;
export const THETA = Math.PI / 4;
const SIN = Math.SQRT1_2;
const COS = Math.SQRT1_2;
const OMEGA_WELD = 2.0;
/** AISC 360-10 Table K1.2 (K1-12): phi 1.00, Omega 1.50 (plastification of the wall under a longitudinal plate). */
const OMEGA_K112 = 1.5;
const k1 = (v: number): string => `${trimNumber(v, 2)} kips`;

/** Fillet weld allowable strength per inch, kips/in (J2.4, Fnw = 0.6 FEXX, Awe = 0.707 w, Omega 2.00). */
export const filletPerInch = (w: number): number => (0.6 * FEXX * 0.707 * w) / OMEGA_WELD;

/** The member a brace is welded to: a rectangular HSS (B across the connecting face, H in the plane of the wall) or a W-shape beam (brace on the underside of the bottom flange). */
export type ConnChord =
  | { kind: 'hss'; label: string; B: number; H: number; t: number; Fy: number; Fu: number; A: number; S: number }
  | { kind: 'w'; label: string; bf: number; tf: number; tw: number; d: number; Fy: number; Fu: number; A: number; S: number; web(N: number, end: boolean): { yielding: number; crippling: number } };

/** What to do when the wall under the brace or the plate does not carry it (the design already tries heavier posts; the beam comes from the gravity design). */
export const WALL_FIX = 'To fix: a heavier wall on the post (the frame design tries heavier posts first) or on the beam, a reinforcing plate (doubler) on the member face under the brace (CIDECT Design Guide 3, as in the truss joints), or for a knife plate a through plate or a welded cap or stiffener inside the tube.';

const withAdvice = (items: CheckItem[]): CheckItem[] => items.map((i) => (i.ratio > 1 + 1e-9 ? { ...i, detail: `${i.detail}. ${WALL_FIX}` } : i));

/** Stress state of the chord at the joint: axial compression (kips, + compression) and moment (kip-in). */
export interface ChordStress {
  Pro: number;
  Mro: number;
}

export interface BraceSection {
  /** Outside size of the square HSS, design wall, grade. */
  B: number;
  t: number;
  Fy: number;
  Fu: number;
}

export interface ConnectionResult {
  items: CheckItem[];
  ok: boolean;
  /** Fillet weld (direct): leg and effective length, in. */
  weld: { leg: number; le: number } | null;
  /** Plain-words description of the connection for the report. */
  text: string[];
  /** The limits of applicability that are exceeded (empty: within). */
  outside: string[];
}

const chordGeom = (c: Extract<ConnChord, { kind: 'hss' }>): ChordGeom => ({ B: c.B, H: c.H, t: c.t, Fy: c.Fy, Fu: c.Fu, A: c.A, S: c.S });

/** Chord stress ratio U = Pro / (Fc A) + Mro / (Fc S), Fc = 0.6 Fy (ASD), 0 in tension. */
export function chordU(c: { Fy: number; A: number; S: number }, s: ChordStress): number {
  if (s.Pro <= 0 && s.Mro <= 0) return 0;
  const Fc = 0.6 * c.Fy;
  return Math.max(0, Math.abs(Math.max(s.Pro, 0) / (Fc * c.A)) + Math.abs(s.Mro) / (Fc * c.S));
}

const branchOf = (b: BraceSection, P: number, name: string): BranchGeom => ({ name, theta: THETA, sin: SIN, xc: 0, half: b.B / (2 * SIN), P, Bb: b.B, Hb: b.B, tb: b.t, Fyb: b.Fy, Fub: b.Fu });

/** The weakest strength of each limit state over tension and compression of the brace. */
function lowest(states: JointLimitState[][]): JointLimitState[] {
  const out = new Map<string, JointLimitState>();
  for (const list of states) for (const s of list) {
    const old = out.get(s.name);
    if (!old || s.ratio > old.ratio) out.set(s.name, s);
  }
  return [...out.values()];
}

export interface DirectInput {
  /** Brace force, kips, per case (the worst case is found per limit state). */
  cases: { N: number; stress: ChordStress; combo: string }[];
  brace: BraceSection;
  chord: ConnChord;
  where: 'post' | 'beam';
}

/**
 * Direct welded HSS brace on one member (post or beam). Returns the items for the limit states of the connection and for the weld.
 */
export function directWeld(inp: DirectInput, web?: (N: number, end: boolean) => { yielding: number; crippling: number }): ConnectionResult {
  const { brace, chord, where } = inp;
  const tag = where === 'post' ? 'post' : 'beam';
  const name = where === 'post' ? 'Brace to post' : 'Brace to beam';
  const items: CheckItem[] = [];
  const text: string[] = [];
  const worstCase = inp.cases.reduce((a, c) => (c.N > a.N ? c : a), inp.cases[0]!);
  const N = worstCase.N;
  const combo = worstCase.combo;
  if (chord.kind === 'w') return directWeldW(inp, chord, name, tag);
  const geom = chordGeom(chord);
  const beta = brace.B / chord.B;
  const mkSetup = (P: number, U: number): Setup => ({ chord: geom, branches: [branchOf(brace, P, 'brace')], U, Pro: Math.max(0, inp.cases[0]!.stress.Pro) });
  // Limits of applicability (the same for both signs except the compression slenderness).
  const lim = limits(mkSetup(-N, 0), 'T/Y', null, false);
  if (lim.reasons.length > 0) {
    // A brace as wide as the chord face sends the force to the sidewalls: Chapter J (J10.2, J10.3) still applies where Chapter K does not.
    if (beta > 0.85 && web) {
      const Nn = N * SIN;
      const bearing = brace.B / SIN;
      const w = web(bearing, false);
      const ry = Nn / (w.yielding / 1000);
      const rc = Nn / (w.crippling / 1000);
      items.push({
        id: `direct-${tag}-j10`,
        label: `${name}: sidewall local yielding and crippling (J10.2, J10.3; outside the Chapter K limits)`,
        ratio: Math.max(ry, rc),
        combo,
        detail: `normal component ${k1(Nn)} over a bearing length ${trimNumber(bearing, 2)} in against ${k1(w.yielding / 1000)} (yielding) and ${k1(w.crippling / 1000)} (crippling); Chapter K does not apply: ${lim.reasons.join('; ')}`,
      });
    } else {
      items.push({
        id: `direct-${tag}-k3`,
        label: `${name}: HSS T/Y connection (K3, Table K3.2A limits)`,
        ratio: Infinity,
        combo,
        detail: `outside the limits of applicability, Chapter K gives no strength: ${lim.reasons.join('; ')}`,
      });
    }
  } else {
    const per = inp.cases.map((c) => {
      const U = chordU(geom, c.stress);
      const face = { t: chord.t, Fy: chord.Fy, B: chord.B };
      return { c, states: lowest([tyStrengths(mkSetup(c.N, U), branchOf(brace, c.N, 'brace'), face), tyStrengths(mkSetup(-c.N, U), branchOf(brace, -c.N, 'brace'), face)]) };
    });
    // Worst ratio per state over the cases.
    const byName = new Map<string, { s: JointLimitState; combo: string }>();
    for (const p of per) for (const s of p.states) {
      const old = byName.get(s.name);
      if (!old || s.ratio > old.s.ratio) byName.set(s.name, { s, combo: p.c.combo });
    }
    const all = [...byName.values()];
    const g = all.reduce((a, b) => (b.s.ratio > a.s.ratio ? b : a), all[0]!);
    items.push({
      id: `direct-${tag}-k3`,
      label: `${name}: HSS T/Y connection (K3, Table K3.2)`,
      ratio: g.s.ratio,
      combo: g.combo,
      detail: `${all.map((x) => `${x.s.name} ${k1(x.s.demand)} against ${k1(x.s.capacity)}`).join('; ')} (beta ${beta.toFixed(2)}, gamma ${(chord.B / (2 * chord.t)).toFixed(1)}, theta 45 degrees, tension and compression)`,
    });
  }
  // Weld, K5: effective length along the weld, throat matching the wall or the force.
  const face = { t: chord.t, Fy: chord.Fy, B: chord.B };
  const Be0 = beoi(face, branchOf(brace, N, 'brace'));
  const Be = beta > 0.85 ? Math.min(Be0, brace.B / 2) : Be0;
  const le = (2 * brace.B) / SIN + 2 * Be;
  const Fnw = 0.6 * FEXX;
  const match = (weldThroatFactor(brace.Fy) * brace.t) / 0.707;
  const need = (N * OMEGA_WELD) / (Fnw * 0.707 * le);
  const leg = ceil16(Math.max(match, need));
  const Rn = Fnw * 0.707 * leg * le;
  items.push({
    id: `direct-${tag}-weld`,
    label: `${name}: fillet weld, effective length (K5, Table K5.1)`,
    ratio: N / (Rn / OMEGA_WELD),
    combo,
    detail: `${trimNumber(leg * 16, 0)}/16 in E70 fillet all round, le = 2 Hb / sin theta + 2 Be = ${trimNumber(le, 1)} in (Be ${trimNumber(Be, 2)} in): ${k1(Rn / OMEGA_WELD)} against ${k1(N)}; the leg matches the brace wall (throat at least ${trimNumber(weldThroatFactor(brace.Fy), 2)} tb) or the force`,
  });
  text.push(`${name}: the brace is cut on the face and welded all round with a ${trimNumber(leg * 16, 0)}/16 in E70 fillet (effective length ${trimNumber(le, 1)} in).`);
  return { items: withAdvice(items), ok: items.every((i) => i.ratio <= 1 + 1e-9), weld: { leg, le }, text, outside: lim.reasons };
}

/** Direct weld of the brace to the underside of the bottom flange of a W-shape beam. */
function directWeldW(inp: DirectInput, w: Extract<ConnChord, { kind: 'w' }>, name: string, tag: string): ConnectionResult {
  const { brace } = inp;
  const worstCase = inp.cases.reduce((a, c) => (c.N > a.N ? c : a), inp.cases[0]!);
  const N = worstCase.N;
  const combo = worstCase.combo;
  const Nn = N * SIN;
  const bearing = brace.B / SIN;
  const items: CheckItem[] = [];
  // J10.1 flange local bending (tension, a concentrated force normal to the flange): Rn = 6.25 tf^2 Fyf, Omega 1.67; need not be checked when the loaded width is 0.15 bf or less.
  const flangeCap = (6.25 * w.tf * w.tf * w.Fy) / 1.67;
  const loaded = brace.B;
  items.push({
    id: `direct-${tag}-flange`,
    label: `${name}: bottom flange local bending (J10.1)`,
    ratio: loaded <= 0.15 * w.bf ? 0 : Nn / flangeCap,
    combo,
    detail: loaded <= 0.15 * w.bf ? `the loaded width ${trimNumber(loaded, 2)} in is 0.15 bf or less: not required` : `normal component ${k1(Nn)} against 6.25 tf^2 Fyf / 1.67 = ${k1(flangeCap)} (tension in the brace)`,
  });
  const web = w.web(bearing, false);
  items.push({
    id: `direct-${tag}-web`,
    label: `${name}: web local yielding and crippling (J10.2, J10.3)`,
    ratio: Math.max(Nn / (web.yielding / 1000), Nn / (web.crippling / 1000)),
    combo,
    detail: `normal component ${k1(Nn)} over ${trimNumber(bearing, 2)} in against ${k1(web.yielding / 1000)} (yielding) and ${k1(web.crippling / 1000)} (crippling), compression in the brace`,
  });
  // Weld: K5 form with the flange as the connecting face (assumption).
  const face = { t: w.tf, Fy: w.Fy, B: w.bf };
  const Be = Math.min(beoi(face, branchOf(brace, N, 'brace')), brace.B / 2);
  const le = (2 * brace.B) / SIN + 2 * Be;
  const Fnw = 0.6 * FEXX;
  const need = (N * OMEGA_WELD) / (Fnw * 0.707 * le);
  const leg = ceil16(Math.max((weldThroatFactor(brace.Fy) * brace.t) / 0.707, need));
  const Rn = Fnw * 0.707 * leg * le;
  items.push({
    id: `direct-${tag}-weld`,
    label: `${name}: fillet weld, effective length (K5 form, flange as the face)`,
    ratio: N / (Rn / OMEGA_WELD),
    combo,
    detail: `${trimNumber(leg * 16, 0)}/16 in E70 fillet all round, le = ${trimNumber(le, 1)} in with Be ${trimNumber(Be, 2)} in from the flange: ${k1(Rn / OMEGA_WELD)} against ${k1(N)} (K5 is written for HSS chords: the flange as the face is an assumption)`,
  });
  return { items: withAdvice(items), ok: items.every((i) => i.ratio <= 1 + 1e-9), weld: { leg, le }, text: [`${name}: the brace is cut on the underside of the bottom flange and welded all round with a ${trimNumber(leg * 16, 0)}/16 in E70 fillet.`], outside: [] };
}

/* ------------------------------------------------------------------ */
/* Knife plate on the wall of the member                               */
/* ------------------------------------------------------------------ */

export interface KnifeInput {
  cases: { N: number; stress: ChordStress; combo: string }[];
  /** Plate thickness, width and weld edge length along the member (the plate is welded across the face), in. */
  tg: number;
  edge: number;
  chord: ConnChord;
  where: 'post' | 'beam';
}

/** Plate-to-wall fillet leg that matches the wall (throat the same as the wall shear rupture), in 1/16 in. */
export function matchingLeg(Fu: number, t: number): number {
  return Math.max(1 / 16, ceil16((Fu * t) / (FEXX * 0.707)));
}

/**
 * The knife plate welded along the face of an HSS member (the plate in the plane of the wall, square to the face):
 *  - AISC 360-10 Table K1.2 longitudinal plate T, Y and cross connections, plate axial load, HSS plastification (K1-12):
 *    Rn sin(theta) = Fy t^2 / (1 - tp / B) [2 lb / B + 4 sqrt(1 - tp / B)] Qf, Omega 1.50, Qf = sqrt(1 - U^2) in compression (K1-17),
 *    lb = the weld length along the member; limits B / t <= 40, theta >= 30 degrees, Fy <= 52 ksi, Fy / Fu <= 0.8. This is the
 *    normal component N sin(theta);
 *  - the component along the face N cos(theta) against the shear rupture of the wall along the two weld lines, 2 lb 0.6 Fu t / 2.00
 *    (J4.2), and the plate thickness limit tp <= (Fu / Fyp) t of Table K1.2 (K1-3) is reported (not enforced: it is the
 *    ductility rule for a plate loaded in shear);
 *  - the fillet welds, 2 lb per inch, with the leg that matches the wall (J2.4 effective weld: the weld cannot carry more than the wall),
 *    for the whole force.
 * A W-shape beam: the plate is welded to the underside of the bottom flange: J10.1, J10.2, J10.3 as for the direct weld.
 */
export function knifePlateOnMember(inp: KnifeInput): ConnectionResult {
  const { chord, where, tg, edge } = inp;
  const tag = where;
  const name = where === 'post' ? 'Knife plate on the post' : 'Knife plate on the beam';
  const worstCase = inp.cases.reduce((a, c) => (c.N > a.N ? c : a), inp.cases[0]!);
  const N = worstCase.N;
  const combo = worstCase.combo;
  const Nn = N * SIN;
  const items: CheckItem[] = [];
  const outside: string[] = [];
  if (chord.kind === 'w') {
    const flangeCap = (6.25 * chord.tf * chord.tf * chord.Fy) / 1.67;
    const web = chord.web(edge, false);
    items.push({ id: `gusset-${tag}-flange`, label: `${name}: bottom flange local bending (J10.1)`, ratio: Nn / flangeCap, combo, detail: `normal component ${k1(Nn)} against ${k1(flangeCap)}` });
    items.push({ id: `gusset-${tag}-web`, label: `${name}: web local yielding and crippling (J10.2, J10.3)`, ratio: Math.max(Nn / (web.yielding / 1000), Nn / (web.crippling / 1000)), combo, detail: `${k1(Nn)} over ${trimNumber(edge, 1)} in against ${k1(web.yielding / 1000)} and ${k1(web.crippling / 1000)}` });
    const leg = matchingLeg(chord.Fu, chord.tf);
    const cap = 2 * edge * Math.min(filletPerInch(leg), (0.6 * chord.Fu * chord.tf) / 2.0);
    items.push({ id: `gusset-${tag}-weld`, label: `${name}: fillet welds to the flange (J2.4, J4.2)`, ratio: N / cap, combo, detail: `two ${trimNumber(leg * 16, 0)}/16 in fillets ${trimNumber(edge, 1)} in long: ${k1(cap)} against ${k1(N)}` });
    return { items: withAdvice(items), ok: items.every((i) => i.ratio <= 1 + 1e-9), weld: null, text: [], outside };
  }
  const B = chord.B;
  const t = chord.t;
  const Fyp = 36;
  // K1-12 and its limits.
  if (B / t > 40) outside.push(`B / t = ${(B / t).toFixed(1)} is over 40`);
  if (chord.Fy > 52) outside.push(`Fy ${chord.Fy} ksi is over 52 ksi`);
  if (chord.Fy / chord.Fu > 0.81) outside.push(`Fy / Fu = ${(chord.Fy / chord.Fu).toFixed(2)} is over 0.8`);
  let plast = Infinity;
  let plastRatio = Infinity;
  let plastCombo = combo;
  if (outside.length === 0) {
    plastRatio = 0;
    for (const c of inp.cases) {
      const U = chordU(chord, c.stress);
      const Qf = U > 0 ? Math.sqrt(Math.max(0, 1 - Math.min(1, U * U))) : 1;
      const Rn = ((chord.Fy * t * t) / (1 - tg / B)) * ((2 * edge) / B + 4 * Math.sqrt(1 - tg / B)) * Qf;
      const cap = Rn / OMEGA_K112; // Rn sin(theta) / Omega: the normal component
      const r = (c.N * SIN) / cap;
      if (r > plastRatio) {
        plastRatio = r;
        plast = cap;
        plastCombo = c.combo;
      }
    }
  }
  items.push({
    id: `gusset-${tag}-plastification`,
    label: `${name}: wall plastification under the plate (AISC 360-10 Table K1.2, K1-12)`,
    ratio: plastRatio,
    combo: plastCombo,
    detail: outside.length
      ? `outside the limits of Table K1.2A, no strength is defined: ${outside.join('; ')}`
      : `normal component ${k1(Nn)} against ${k1(plast)} (Fy t^2 / (1 - tp / B) [2 lb / B + 4 sqrt(1 - tp / B)] Qf / 1.50 with lb = ${trimNumber(edge, 1)} in, B ${trimNumber(B, 2)} in, t ${trimNumber(t, 3)} in, tp ${trimNumber(tg, 3)} in)`,
  });
  // Shear along the face against the wall rupture along the two weld lines.
  const shearCap = (2 * edge * 0.6 * chord.Fu * t) / OMEGA_WELD;
  const Nc = N * COS;
  items.push({
    id: `gusset-${tag}-wall-shear`,
    label: `${name}: wall shear rupture along the welds (J4.2)`,
    ratio: Nc / shearCap,
    combo,
    detail: `component along the face ${k1(Nc)} against 2 lb 0.6 Fu t / 2.00 = ${k1(shearCap)} (the plate thickness limit tp <= (Fu / Fyp) t = ${trimNumber((chord.Fu / Fyp) * t, 3)} in of Table K1.2 is ${tg <= (chord.Fu / Fyp) * t + 1e-9 ? 'met' : 'not met: a ductility rule, not enforced here'})`,
  });
  const leg = matchingLeg(chord.Fu, t);
  const perIn = Math.min(filletPerInch(leg), (0.6 * chord.Fu * t) / OMEGA_WELD);
  const weldCap = 2 * edge * perIn;
  items.push({
    id: `gusset-${tag}-weld`,
    label: `${name}: fillet welds to the wall, limited by the wall (J2.4, J4.2)`,
    ratio: N / weldCap,
    combo,
    detail: `two ${trimNumber(leg * 16, 0)}/16 in E70 fillets ${trimNumber(edge, 1)} in long (leg matches the wall, ${k1(perIn * edge * 2)} is the most the wall base metal carries): ${k1(weldCap)} against ${k1(N)}`,
  });
  return { items: withAdvice(items), ok: items.every((i) => i.ratio <= 1 + 1e-9), weld: { leg, le: 2 * edge }, text: [], outside };
}

