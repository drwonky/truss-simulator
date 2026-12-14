/**
 * Steel post-and-beam wall: size a steel beam under the trusses and the steel posts that hold it up (AISC 360-22, ASD).
 * The structure is the same as the wood option (see postBeam.ts): a simple span between post centres (conservative), the
 * trusses as point loads at the truss spacing that can sit anywhere along the span (worst position, span.ts), plus the
 * beam's own weight; the post carries the load of the two spans next to it. Every check is made for every load
 * combination (ASD, no load duration factor for steel) and the highest use is reported.
 *
 * Beams (the lightest one that passes, by weight per foot, is recommended):
 *   rectangular HSS, long side vertical (strong axis), with the grade chosen on the form
 *   light W-shapes of src/steel/wshapes.ts (A992, Fy 50 ksi)
 * Beam checks:
 *   bending      F2 (W-shapes: yielding, lateral-torsional and flange local buckling) or F7 (HSS, see steel/member.ts),
 *                Cb = 1, unbraced length Lb = the truss spacing: the trusses bear on the top flange and are assumed
 *                to brace it at every bearing point (state the assumption to the user: remove the trusses' bracing and
 *                Lb is the full span)
 *   shear        G2 (W-shapes, Aw = d tw) or G4 (HSS)
 *   deflection   live load alone against L / liveLimit, total against L / totalLimit, E = 29,000 ksi
 *   web          J10.2 web local yielding and J10.3 web local crippling under a truss (interior: the bearing length N
 *                is the truss bottom chord thickness along the beam) and at the post (end bearing, N = the post
 *                dimension along the beam), the web strength Rn / 1.50 and Rn / 2.00. k is taken as the flange (wall)
 *                thickness (the fillet is not in the table: conservative). HSS walls: the same formulas on the two walls.
 * Post checks:
 *   post-column  E3 and E7 for a square HSS with K L = the post height on both axes (K = 1: pinned ends)
 *   cap plate    J7 bearing of the beam on a cap plate the size of the post top (A36, welded all round to the post,
 *                welded or bolted to the beam): 1.8 Fy Apb / 1.67. The plate bending, its welds and its bolts are not
 *                designed; the post is loaded concentrically (a nominal lateral force check is not made).
 */
import { getSteelGrade, STEEL_E, hssSection, nearestWall, steelLabel, steelSectionId, STEEL_SIZES, STEEL_WALLS, wallsForSize, W_SHAPES, W_SHAPE_FU, W_SHAPE_FY, wShapeDerived, type HssSection, type WShape } from '@/steel';
import { compressionStrength, flexuralBucklingStress, flexureStrength, interaction, shearStrength, tensionStrength } from '@/design/steel/member';
import type { GableEndPosts, PostWind } from './postBeam';
import { spanDeflection, spanEnvelope, supportLoad } from './span';
import { itemOk, worstItem, type CheckItem, type WallLoad } from './types';

export type SteelBeamShape = 'any' | 'hss' | 'w';

/** Steel settings of the post-and-beam option. */
export interface SteelWallInput {
  /** Which beams to try: rectangular HSS, W-shapes, or both ('any': the lightest of each is shown). */
  beamShape: SteelBeamShape;
  /** Steel grade of the HSS beams and posts (steel/grades.ts). */
  grade: string;
  /** Post size fixed by the user: 'auto' (the default: the lightest that passes) or a square size id of the catalog ('2x2', '3x3', '4x4', '6x6'). Older designs have none: auto. */
  postSize?: string;
  /** Post wall fixed by the user: 'auto' (default) or a wall id of the catalog ('0.1875' = 3/16). A wall the size is not made with becomes the nearest one it is made with. */
  postWall?: string;
  /** Post base plate side fixed by the user: 'auto' (default) or the side of a square plate in inches ('6', '8', '10', '12', '14'). Used exactly and checked. Older designs have none: auto. */
  plateSize?: string;
  /** Post base plate thickness fixed by the user: 'auto' or '0.375', '0.5', '0.625', '0.75', '1'. */
  plateThickness?: string;
  /** Anchor rod diameter fixed by the user: 'auto' or '0.5', '0.625', '0.75', '0.875', '1'. */
  rodDiameter?: string;
  /** Anchor installation: 'snug' (nuts snug tight, not torqued: the default for light post bases) or 'torqued'. */
  anchorInstall?: 'snug' | 'torqued';
}

export const DEFAULT_STEEL_WALL_INPUT: SteelWallInput = { beamShape: 'any', grade: 'a500c', postSize: 'auto', postWall: 'auto', plateSize: 'auto', plateThickness: 'auto', rodDiameter: 'auto', anchorInstall: 'snug' };

/** What the user fixed about the post base, as numbers (undefined = Auto), and the installation. Unknown values count as Auto / snug. */
export function steelBaseChoice(steel: Pick<SteelWallInput, 'plateSize' | 'plateThickness' | 'rodDiameter' | 'anchorInstall'>): { plateSize?: number; plateThickness?: number; rodDiameter?: number; anchorInstall: 'snug' | 'torqued' } {
  const pick = (v: string | undefined, allowed: readonly number[]): number | undefined => {
    const n = v === undefined || v === 'auto' ? NaN : Number(v);
    return allowed.includes(n) ? n : undefined;
  };
  const plateSize = pick(steel.plateSize, [6, 8, 10, 12, 14]);
  const plateThickness = pick(steel.plateThickness, [0.375, 0.5, 0.625, 0.75, 1]);
  const rodDiameter = pick(steel.rodDiameter, [0.5, 0.625, 0.75, 0.875, 1]);
  return { ...(plateSize !== undefined ? { plateSize } : {}), ...(plateThickness !== undefined ? { plateThickness } : {}), ...(rodDiameter !== undefined ? { rodDiameter } : {}), anchorInstall: steel.anchorInstall === 'torqued' ? 'torqued' : 'snug' };
}

/** What the user fixed about the steel post: a size and / or a wall (each 'auto' when not fixed). Unknown values count as 'auto'. */
export interface SteelPostChoice {
  size: string;
  wall: string;
}

/** Square HSS sizes offered for posts (2 in and up), in catalog order. */
export const STEEL_POST_SIZES = STEEL_SIZES.filter((s) => s.short === s.long && s.short >= 2);

/** The post choice of a steel input, validated against the catalog. */
export function steelPostChoice(steel: Pick<SteelWallInput, 'postSize' | 'postWall'>): SteelPostChoice {
  const size = steel.postSize && STEEL_POST_SIZES.some((s) => s.id === steel.postSize) ? steel.postSize : 'auto';
  let wall = steel.postWall && STEEL_WALLS.some((w) => w.id === steel.postWall) ? steel.postWall : 'auto';
  // A wall that this size is not made with: the nearest one that is.
  if (size !== 'auto' && wall !== 'auto' && !wallsForSize(size).some((w) => w.id === wall)) wall = nearestWall(size, wall);
  return { size, wall };
}

export const steelPostFixed = (c: SteelPostChoice): boolean => c.size !== 'auto' || c.wall !== 'auto';

/** Plain words for what the user fixed: 'size 2x2 and wall 3/16 in', 'size 4x4 (any wall)', 'wall 1/4 in (any size)'; '' under Auto. */
export function steelPostChoiceText(c: SteelPostChoice): string {
  const wall = STEEL_WALLS.find((w) => w.id === c.wall)?.label.replace(/ \(.*\)$/, '') ?? c.wall;
  if (c.size !== 'auto' && c.wall !== 'auto') return `size ${c.size} and wall ${wall}`;
  if (c.size !== 'auto') return `size ${c.size} (any wall)`;
  if (c.wall !== 'auto') return `wall ${wall} (any size)`;
  return '';
}

export interface SteelBeam {
  id: string;
  /** 'HSS 3x2x3/16 A500C' or 'W8x18 (A992)'. */
  label: string;
  kind: 'hss' | 'w';
  weightPlf: number;
  /** Depth in the plane of bending and the width that bears on the cap plate, in. */
  d: number;
  bw: number;
  A: number;
  I: number;
  /** Allowable strengths (lb, in-lb, lb) and the limit state that governs the bending strength. */
  flexure(Lb: number): { Mc: number; limit: string };
  Vc: number;
  /** Allowable axial strengths (lb) for the gable end beam, which carries the axial force of its knee braces: compression with KL about the strong and weak axes (in), and tension. */
  compression(KLx: number, KLy: number): number;
  tension: number;
  /** Allowable moment about the weak axis, in-lb, with the unbraced length Lb (in). */
  weakFlexure(Lb: number): number;
  /** Concentrated force on the web: allowable load (lb) for a bearing length N, interior or at the end. */
  web(N: number, end: boolean): { yielding: number; crippling: number };
  Fy: number;
  /** The section (HSS: wall, size, section properties) or the shape (W) the checks were made on, for connections to the beam. */
  sec?: HssSection;
  shape?: WShape;
  Fu?: number;
}

export interface SteelPost {
  id: string;
  label: string;
  /** Outside size, in (square). */
  H: number;
  sec: HssSection;
  weightPlf: number;
  A: number;
  gradeId: string;
}

const E = STEEL_E; // ksi
const E_STEEL_PSI = STEEL_E * 1000;
const OMEGA_YIELD = 1.5;
const OMEGA_CRIPPLE = 2.0;

/** J10.2 and J10.3 allowable bearing loads (lb) on `nWebs` webs of thickness tw, depth d, flange tf, with k = tf. */
function webStrength(Fy: number, tw: number, tf: number, d: number, nWebs: number, N: number, end: boolean): { yielding: number; crippling: number } {
  const k = tf;
  const yielding = (nWebs * Fy * tw * ((end ? 2.5 : 5) * k + N)) / OMEGA_YIELD;
  const root = Math.sqrt((E * Fy * tf) / tw);
  const f = (tf === tw ? 1 : (tw / tf) ** 1.5);
  const ratio = N / d;
  const cripple = !end
    ? 0.8 * tw * tw * (1 + 3 * ratio * f) * root
    : ratio <= 0.2
      ? 0.4 * tw * tw * (1 + 3 * ratio * f) * root
      : 0.4 * tw * tw * (1 + (4 * ratio - 0.2) * f) * root;
  return { yielding: yielding * 1000, crippling: ((nWebs * cripple) / OMEGA_CRIPPLE) * 1000 };
}

export function hssBeam(H: number, B: number, tNom: number, gradeId: string): SteelBeam {
  const grade = getSteelGrade(gradeId);
  const sec = hssSection(H, B, tNom, grade.tdesFactor);
  const shear = shearStrength(sec, grade);
  return {
    id: `${steelSectionId(H, B, tNom)}-${gradeId}`,
    label: steelLabel(steelSectionId(H, B, tNom), gradeId),
    kind: 'hss',
    weightPlf: sec.weightPlf,
    d: H,
    bw: B,
    A: sec.A,
    I: sec.Ix,
    flexure: (Lb) => {
      const f = flexureStrength(sec, grade, Lb);
      return { Mc: f.Mc * 1000, limit: f.limit };
    },
    Vc: shear.Vc * 1000,
    compression: (KLx, KLy) => compressionStrength(sec, grade, KLx, KLy).Pc * 1000,
    tension: tensionStrength(sec, grade).Pc * 1000,
    // Weak axis: the same F7 strength of the section turned through 90 degrees.
    weakFlexure: (Lb) => flexureStrength(hssSection(B, H, tNom, grade.tdesFactor), grade, Lb).Mc * 1000,
    web: (N, end) => webStrength(grade.Fy, sec.t, sec.t, H, 2, N, end),
    Fy: grade.Fy,
    Fu: grade.Fu,
    sec,
  };
}

/** F2 / F3 flexure of a doubly symmetric compact or noncompact-flange I-shape bent about the strong axis, Cb = 1. Allowable moment in kip-in. */
export function wFlexure(s: WShape, Lb: number): { Mc: number; limit: string } {
  const Fy = W_SHAPE_FY;
  const Mp = Fy * s.Zx;
  const { ho, rts } = wShapeDerived(s);
  const Lp = 1.76 * s.ry * Math.sqrt(E / Fy);
  const c = 1;
  const Jc = (s.J * c) / (s.Sx * ho);
  const Lr = 1.95 * rts * (E / (0.7 * Fy)) * Math.sqrt(Jc + Math.sqrt(Jc * Jc + 6.76 * (0.7 * Fy / E) ** 2));
  let Mn = Mp;
  let limit = 'yielding';
  if (Lb > Lp) {
    let ltb: number;
    if (Lb <= Lr) ltb = Math.min(Mp, Mp - (Mp - 0.7 * Fy * s.Sx) * ((Lb - Lp) / (Lr - Lp)));
    else {
      const x = Lb / rts;
      const Fcr = ((Math.PI ** 2 * E) / (x * x)) * Math.sqrt(1 + 0.078 * Jc * x * x);
      ltb = Math.min(Mp, Fcr * s.Sx);
    }
    if (ltb < Mn) {
      Mn = ltb;
      limit = 'lateral-torsional buckling';
    }
  }
  // F3 flange local buckling (the noncompact flange of the lightest shapes).
  const lam = s.bf / (2 * s.tf);
  const lamP = 0.38 * Math.sqrt(E / Fy);
  const lamR = 1.0 * Math.sqrt(E / Fy);
  if (lam > lamP) {
    const flb = lam >= lamR ? (0.9 * E * 0.35 * s.Sx) / (lam * lam) : Mp - (Mp - 0.7 * Fy * s.Sx) * ((lam - lamP) / (lamR - lamP));
    if (flb < Mn) {
      Mn = flb;
      limit = 'flange local buckling';
    }
  }
  return { Mc: Mn / 1.67, limit };
}

/** G2 shear of a rolled I-shape: Vn = 0.6 Fy Aw Cv1 (h approximated as d - 2 tf: slightly conservative). Allowable shear in kips. */
export function wShear(s: WShape): number {
  const Fy = W_SHAPE_FY;
  const Aw = s.d * s.tw;
  const ht = (s.d - 2 * s.tf) / s.tw;
  const lim = 2.24 * Math.sqrt(E / Fy);
  if (ht <= lim) return (0.6 * Fy * Aw) / 1.5;
  const kv = 5;
  const Cv1 = Math.min(1, (1.1 * Math.sqrt((kv * E) / Fy)) / ht);
  return (0.6 * Fy * Aw * Cv1) / 1.67;
}

/** E3 flexural buckling strength of a W-shape (nonslender flanges and web: the light shapes of the table), allowable, kips. KLx, KLy in. */
export function wCompression(s: WShape, KLx: number, KLy: number): number {
  const rx = Math.sqrt(s.Ix / s.A);
  const KLr = Math.max(KLx / rx, KLy / s.ry);
  const Fe = KLr > 0 ? (Math.PI ** 2 * E) / KLr ** 2 : Infinity;
  const Fcr = Number.isFinite(Fe) ? flexuralBucklingStress(W_SHAPE_FY, Fe) : W_SHAPE_FY;
  return (Fcr * s.A) / 1.67;
}

/** F6 weak-axis flexure of an I-shape, allowable, kip-in: Mp = Fy Zy limited to 1.6 Fy Sy, with F6.2 flange local buckling when noncompact. */
export function wWeakFlexure(s: WShape): number {
  const Fy = W_SHAPE_FY;
  const Sy = s.Iy / (s.bf / 2);
  const Zy = (s.tf * s.bf * s.bf) / 2 + ((s.d - 2 * s.tf) * s.tw * s.tw) / 4;
  const Mp = Math.min(Fy * Zy, 1.6 * Fy * Sy);
  const lam = s.bf / (2 * s.tf);
  const lamP = 0.38 * Math.sqrt(E / Fy);
  const lamR = 1.0 * Math.sqrt(E / Fy);
  let Mn = Mp;
  if (lam > lamP) Mn = lam >= lamR ? (0.69 * E * Sy) / (lam * lam) : Mp - (Mp - 0.7 * Fy * Sy) * ((lam - lamP) / (lamR - lamP));
  return Math.min(Mn, Mp) / 1.67;
}

export function wBeam(s: WShape): SteelBeam {
  return {
    id: s.id,
    label: `${s.id} (A992)`,
    kind: 'w',
    weightPlf: s.weightPlf,
    d: s.d,
    bw: s.bf,
    A: s.A,
    I: s.Ix,
    flexure: (Lb) => {
      const f = wFlexure(s, Lb);
      return { Mc: f.Mc * 1000, limit: f.limit };
    },
    Vc: wShear(s) * 1000,
    compression: (KLx, KLy) => wCompression(s, KLx, KLy) * 1000,
    tension: (Math.min(W_SHAPE_FY * s.A / 1.67, (W_SHAPE_FU * s.A) / 2.0)) * 1000,
    weakFlexure: () => wWeakFlexure(s) * 1000,
    web: (N, end) => webStrength(W_SHAPE_FY, s.tw, s.tf, s.d, 1, N, end),
    Fy: W_SHAPE_FY,
    Fu: W_SHAPE_FU,
    shape: s,
  };
}

/** Candidate beams, lightest first. */
export function steelBeamCandidates(shape: SteelBeamShape, gradeId: string): SteelBeam[] {
  const out: SteelBeam[] = [];
  if (shape === 'any' || shape === 'hss') {
    for (const sz of STEEL_SIZES) {
      if (sz.long < 3) continue;
      for (const w of wallsForSize(sz.id)) out.push(hssBeam(sz.long, sz.short, w.t, gradeId));
    }
  }
  if (shape === 'any' || shape === 'w') for (const s of W_SHAPES) out.push(wBeam(s));
  return out.sort((a, b) => a.weightPlf - b.weightPlf || a.d - b.d);
}

/**
 * Candidate square HSS posts (2x2 and up), lightest first. With a choice, only the posts that match it: a fixed size
 * (any wall unless one is fixed too) and / or a fixed wall (any size that is made with it).
 */
export function steelPostCandidates(gradeId: string, choice?: SteelPostChoice): SteelPost[] {
  const grade = getSteelGrade(gradeId);
  const out: SteelPost[] = [];
  for (const sz of STEEL_POST_SIZES) {
    if (choice && choice.size !== 'auto' && sz.id !== choice.size) continue;
    for (const w of wallsForSize(sz.id)) {
      if (choice && choice.wall !== 'auto' && w.id !== choice.wall) continue;
      const sec = hssSection(sz.short, sz.short, w.t, grade.tdesFactor);
      const id = steelSectionId(sz.short, sz.short, w.t);
      out.push({ id: `${id}-${gradeId}`, label: steelLabel(id, gradeId), H: sz.short, sec, weightPlf: sec.weightPlf, A: sec.A, gradeId });
    }
  }
  return out.sort((a, b) => a.weightPlf - b.weightPlf || a.H - b.H);
}

/** Inputs shared with the wood option (the form fields are the same). */
export interface SteelPostBeamInput {
  steel: SteelWallInput;
  postSpacing: number;
  postHeight: number;
  liveLimit: number;
  totalLimit: number;
  /** Gable end wall posts (carried for the report; the long-wall design does not use it). */
  gableEnd?: GableEndPosts;
}

export interface SteelAssembly {
  beam: SteelBeam;
  post: SteelPost;
  items: CheckItem[];
  ratio: number;
  governing: CheckItem;
  ok: boolean;
  /** Largest load on a post (two spans and the beam's weight), lb, and the combination. */
  postLoad: number;
  postLoadCombo: string;
  /** Beam and post together, lb per foot of beam plus the post's own weight spread over the post spacing. */
  weightPlf: number;
}

export interface SteelBeamRow {
  beam: SteelBeam;
  /** The lightest post that passes with this beam, else the heaviest post tried. */
  assembly: SteelAssembly;
  ok: boolean;
}

export interface SteelPostBeamDesign {
  input: SteelPostBeamInput;
  load: WallLoad;
  rows: SteelBeamRow[];
  recommended: SteelBeamRow | null;
  bestByKind: Partial<Record<'hss' | 'w', SteelBeamRow>>;
  /** The recommended (or least overstressed) beam on every post size. */
  posts: SteelAssembly[];
  /** What the user fixed about the post (size and wall, each "auto" when not fixed). */
  postChoice: SteelPostChoice;
  notes: string[];
}

const lb = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;
const ftlb = (inlb: number): string => `${Math.round(inlb / 12).toLocaleString('en-US')} ft-lb`;

/** Cap plate: A36, as wide and long as the post top. */
export const CAP_PLATE_FY = 36;
export const CAP_PLATE_THICKNESS = 0.375;
const OMEGA_BEARING = 1.67;

interface BeamBase {
  items: CheckItem[];
  /** Load on a post under each combination, lb. */
  postCombos: { label: string; load: number }[];
  /** Post loads for the wind combinations (dead; dead + 0.75 (S or Lr)), lb. */
  windLoads: { dead: number; extra: number };
  /** Largest end reaction of the beam, lb. */
  reaction: number;
}

/** The checks that do not depend on the post. */
function evaluateBeam(beam: SteelBeam, load: WallLoad, input: SteelPostBeamInput): BeamBase {
  const L = input.postSpacing;
  const s = load.spacing;
  const w = beam.weightPlf / 12;
  const combos = load.combos.filter((c) => c.reaction > 0);
  const Lb = Math.min(s, L);
  const flex = beam.flexure(Lb);
  let bend = { r: 0, c: '', text: '' };
  let shear = { r: 0, c: '', text: '' };
  let truss = { r: 0, c: '', text: '' };
  let reaction = 0;
  const postCombos: BeamBase['postCombos'] = [];
  const N = load.bearingThickness;
  const web = beam.web(N, false);
  const webCap = Math.min(web.yielding, web.crippling);
  for (const c of combos) {
    const env = spanEnvelope({ L, spacing: s, P: c.reaction, w }, { d: beam.d, face: 0, reduceShear: false });
    const rb = env.M / flex.Mc;
    if (rb > bend.r) bend = { r: rb, c: c.label, text: `Mr ${ftlb(env.M)} against Mc ${ftlb(flex.Mc)} (${flex.limit}, Lb ${Math.round(Lb)} in, Cb 1)` };
    const rs = env.V / beam.Vc;
    if (rs > shear.r) shear = { r: rs, c: c.label, text: `Vr ${lb(env.V)} against Vc ${lb(beam.Vc)}` };
    const rt = c.reaction / webCap;
    if (rt > truss.r) truss = { r: rt, c: c.label, text: `${lb(c.reaction)} under a truss (bearing ${N.toFixed(2)} in) against ${lb(webCap)}: web yielding ${lb(web.yielding)}, crippling ${lb(web.crippling)}` };
    reaction = Math.max(reaction, env.R);
    postCombos.push({ label: c.label, load: supportLoad(L, s, c.reaction, w) });
  }
  const items: CheckItem[] = [
    { id: 'bending', label: 'Beam bending (F2 / F7)', ratio: bend.r, combo: bend.c, detail: bend.text },
    { id: 'shear', label: 'Beam shear (G2 / G4)', ratio: shear.r, combo: shear.c, detail: shear.text },
    { id: 'truss-bearing-web', label: 'Web yielding and crippling under a truss (J10)', ratio: truss.r, combo: truss.c, detail: truss.text },
  ];
  const EI = E_STEEL_PSI * beam.I;
  const defl = (label: string, id: string, d: number, limit: number): CheckItem => ({
    id,
    label,
    ratio: d / (L / limit),
    detail: `${d.toFixed(2)} in = L/${d > 1e-9 ? Math.round(L / d).toLocaleString('en-US') : '∞'} against the limit L/${limit} (${(L / limit).toFixed(2)} in)`,
  });
  const dl = spanDeflection({ L, spacing: s, P: load.live, w: 0 }, EI);
  const dt = spanDeflection({ L, spacing: s, P: load.max.reaction, w }, EI);
  items.push(defl('Deflection, live load', 'deflection-live', dl, input.liveLimit), defl('Deflection, total load', 'deflection-total', dt, input.totalLimit));
  return { items, postCombos, reaction, windLoads: { dead: supportLoad(L, s, load.dead, w), extra: supportLoad(L, s, load.dead + 0.75 * Math.max(load.snow, load.roofLive), w) } };
}

/** H1: the steel post spans its height under the wall pressure. `loads` are the post loads of D and of D + 0.75 (S or Lr), lb. Shared with the gable end posts. */
export function steelPostWindItem(post: SteelPost, postHeight: number, loads: { dead: number; extra: number }, wind: PostWind): CheckItem {
  const grade = getSteelGrade(post.gradeId);
  const Pc = compressionStrength(post.sec, grade, postHeight, postHeight).Pc * 1000;
  const Mc = flexureStrength(post.sec, grade, postHeight).Mc * 1000;
  let ww = { r: 0, c: '', text: '' };
  for (const c of [
    { label: 'D + 0.6W', P: loads.dead, k: 0.6 },
    { label: 'D + 0.45W + 0.75(S or Lr)', P: loads.extra, k: 0.45 },
  ]) {
    const q = (c.k * wind.pressurePsf * (wind.tributary / 12)) / 12;
    const M = (q * postHeight ** 2) / 8;
    const h1 = interaction(c.P, Pc, M, Mc);
    if (h1.value > ww.r) ww = { r: h1.value, c: c.label, text: `Pr ${lb(c.P)} against Pc ${lb(Pc)}; Mr ${ftlb(M)} (${wind.pressurePsf} psf) against Mc ${ftlb(Mc)}; ${h1.equation}` };
  }
  return { id: 'post-wind', label: 'Post axial and bending under wind (H1)', ratio: ww.r, combo: ww.c, detail: ww.text };
}

/** The checks of one post under one beam, added to the beam's. */
function evaluateAssemblyWith(beam: SteelBeam, post: SteelPost, base: BeamBase, input: SteelPostBeamInput, wind?: PostWind): SteelAssembly {
  const grade = getSteelGrade(post.gradeId);
  const strength = compressionStrength(post.sec, grade, input.postHeight, input.postHeight);
  const Pc = strength.Pc * 1000;
  let col = { r: 0, c: '', text: '' };
  let end = { r: 0, c: '', text: '' };
  let cap = { r: 0, c: '', text: '' };
  const N = post.H;
  const web = beam.web(N, true);
  const webCap = Math.min(web.yielding, web.crippling);
  const contact = Math.min(beam.bw, post.H) * post.H;
  const capCap = (1.8 * CAP_PLATE_FY * contact * 1000) / OMEGA_BEARING;
  for (const pc of base.postCombos) {
    const rc = pc.load / Pc;
    if (rc > col.r) col = { r: rc, c: pc.label, text: `Pr ${lb(pc.load)} against Pc ${lb(Pc)} (KL/r ${strength.KLr.toFixed(0)}${strength.KLr > 200 ? ', over the 200 advisory limit' : ''}, Fcr ${strength.Fcr.toFixed(1)} ksi${strength.slender ? ', slender walls (E7)' : ''})` };
    const re = pc.load / webCap;
    if (re > end.r) end = { r: re, c: pc.label, text: `${lb(pc.load)} over the post (bearing ${N.toFixed(2)} in) against ${lb(webCap)}: web yielding ${lb(web.yielding)}, crippling ${lb(web.crippling)}` };
    const rp = pc.load / capCap;
    if (rp > cap.r) cap = { r: rp, c: pc.label, text: `${lb(pc.load)} on ${contact.toFixed(1)} in2 against ${lb(capCap)} (cap plate ${CAP_PLATE_THICKNESS} in A36, Fy ${CAP_PLATE_FY} ksi)` };
  }
  const items: CheckItem[] = [
    ...base.items,
    { id: 'post-column', label: 'Post as a column (E3, E7)', ratio: col.r, combo: col.c, detail: col.text },
    { id: 'post-web', label: 'Web yielding and crippling at the post (J10)', ratio: end.r, combo: end.c, detail: end.text },
    { id: 'cap-bearing', label: 'Beam bearing on the cap plate (J7)', ratio: cap.r, combo: cap.c, detail: cap.text },
  ];
  if (wind && wind.pressurePsf > 0) items.push(steelPostWindItem(post, input.postHeight, base.windLoads, wind));
  const governing = worstItem(items);
  const top = base.postCombos.reduce((a, c) => (c.load > a.load ? c : a), base.postCombos[0] ?? { label: '', load: 0 });
  return {
    beam,
    post,
    items,
    ratio: governing.ratio,
    governing,
    ok: items.every(itemOk),
    postLoad: top.load,
    postLoadCombo: top.label,
    weightPlf: beam.weightPlf + (post.weightPlf * input.postHeight) / input.postSpacing / 12,
  };
}

export function evaluateSteelAssembly(beam: SteelBeam, post: SteelPost, load: WallLoad, input: SteelPostBeamInput, wind?: PostWind): SteelAssembly {
  return evaluateAssemblyWith(beam, post, evaluateBeam(beam, load, input), input, wind);
}

/** Size beam and posts: the lightest beam that passes with the lightest post that passes. */
export function designSteelPostBeam(load: WallLoad, input: SteelPostBeamInput, wind?: PostWind): SteelPostBeamDesign {
  const choice = steelPostChoice(input.steel);
  const chosen = steelPostCandidates(input.steel.grade, choice);
  // A wall that no size is made with cannot be fixed: the posts are chosen as under Auto then.
  const posts = chosen.length > 0 ? chosen : steelPostCandidates(input.steel.grade);
  const beams = steelBeamCandidates(input.steel.beamShape, input.steel.grade);
  const bases = new Map<string, BeamBase>();
  const rows: SteelBeamRow[] = beams.map((beam) => {
    const base = evaluateBeam(beam, load, input);
    bases.set(beam.id, base);
    let last: SteelAssembly | null = null;
    // Only the post checks depend on the post: when the beam's own checks fail no post helps, so show it on the heaviest post.
    const beamOk = base.items.every(itemOk);
    for (const post of beamOk ? posts : posts.slice(-1)) {
      const a = evaluateAssemblyWith(beam, post, base, input, wind);
      last = a;
      if (a.ok) return { beam, assembly: a, ok: true };
    }
    return { beam, assembly: last!, ok: false };
  });
  const passing = rows.filter((r) => r.ok).sort((a, b) => a.beam.weightPlf - b.beam.weightPlf || a.assembly.post.weightPlf - b.assembly.post.weightPlf);
  const recommended = passing[0] ?? null;
  const bestByKind: SteelPostBeamDesign['bestByKind'] = {};
  for (const r of passing) bestByKind[r.beam.kind] ??= r;
  const focus = recommended ?? rows.reduce<SteelBeamRow | null>((a, r) => (!a || r.assembly.ratio < a.assembly.ratio ? r : a), null);
  const postRows = focus ? posts.map((p) => evaluateAssemblyWith(focus.beam, p, bases.get(focus.beam.id)!, input, wind)) : [];
  return { input, load, rows, recommended, bestByKind, posts: postRows, postChoice: choice, notes: steelNotes(input, choice, chosen.length === 0) };
}

function steelNotes(input: SteelPostBeamInput, choice: SteelPostChoice, missing: boolean): string[] {
  const g = getSteelGrade(input.steel.grade);
  const fixed = steelPostFixed(choice) ? [`Post fixed by the user: ${steelPostChoiceText(choice)}.${missing ? ' No post is made with that combination; the posts were chosen as under Auto.' : ' Only posts of that choice are tried; the lateral design and the connection checks do not upsize them (they report a pass or a fail). Set Auto to let the design pick the lightest post that passes.'}`] : [];
  return [
    ...fixed,
    'Steel beam and posts, AISC 360-22 ASD. The beam is checked as a simple span between posts (conservative; a beam continuous over several posts has less moment and deflection). The trusses are point loads that can sit anywhere along the span; the worst position is used. The weight of the beam is included; the weight of the posts is not (it is small).',
    `Lateral bracing: the trusses bear on the top flange and are assumed to brace it at every bearing point, so the unbraced length for lateral-torsional buckling is the truss spacing and Cb = 1. If the trusses are not tied to the beam the unbraced length is the whole span.`,
    `HSS grade ${g.label} (Fy ${g.Fy} ksi, Fu ${g.Fu} ksi${g.typical ? ', typical values' : ''}); W-shapes are A992 (Fy ${W_SHAPE_FY} ksi, Fu ${W_SHAPE_FU} ksi). Section properties of W-shapes are typed from AISC Table 1-1 and cross-checked, see src/steel/wshapes.ts.`,
    'Web yielding and crippling (J10) are checked under a truss (interior load, bearing length = the truss bottom chord thickness) and at the post (end bearing, bearing length = the post size). k is taken as the flange thickness (conservative). For an HSS beam the formulas are applied to its two walls; the limits of AISC K1 are not checked.',
    'Posts are square HSS with K L equal to the post height on both axes (pinned ends, no bracing credit), loaded concentrically. The footing, the post base plate, anchor rods and the beam splice are not designed.',
    `Beam on top of the post with a cap plate: ${CAP_PLATE_THICKNESS} in A36 plate the size of the post top, welded all round to the post and welded or bolted to the beam. Only the bearing of the beam on the plate (J7, 1.8 Fy Apb / 1.67) is checked; the plate bending, welds and bolts are not designed, and the cap plate is not checked for uplift or lateral force (the post bases and the lateral system are designed in the Foundation and Lateral tabs).`,
    `Deflection uses E = 29,000 ksi; live load alone against L/${input.liveLimit}, total load against L/${input.totalLimit}.`,
  ];
}

/** Plain-language one-liner of the recommended steel assembly. */
export function describeSteelAssembly(a: SteelAssembly, input: SteelPostBeamInput): string {
  const feet = (input.postSpacing / 12).toFixed(input.postSpacing % 12 === 0 ? 0 : 1);
  return `Use a ${a.beam.label} beam (${a.beam.weightPlf.toFixed(1)} plf) on ${a.post.label} posts (${a.post.weightPlf.toFixed(1)} plf) at ${feet} ft, with a ${CAP_PLATE_THICKNESS} in cap plate`;
}
