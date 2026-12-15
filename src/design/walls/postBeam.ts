/**
 * Post-and-beam wall: size the beam under the trusses and the posts that hold it up, for the
 * connection style the user picks. The app tries every candidate beam on every candidate post and
 * reports the smallest that passes, with the alternatives.
 *
 * Beam model: a simple span between post centers (conservative: a beam continuous over several
 * posts has less moment and deflection). The trusses are point loads at the truss spacing, free
 * to sit anywhere along the span, so the worst moment and shear over all positions are used (see
 * span.ts), plus the beam's own weight. The post load is the load of the two spans on either side.
 * Beam checks:
 *   bending     fb = M / S  against Fb' = Fb CD (CF | depth adjustment | CV), CL = 1 (trusses brace the top)
 *   shear       fv = 1.5 V / A against Fv' = Fv CD; V at d from the face of the support when the beam
 *               bears on its bottom edge (top and saddle), at the support for a sandwich (NDS 3.4.3)
 *   deflection  live load alone against L / liveLimit, total against L / totalLimit
 * Post: NDS 3.7 column, le = the post height on both axes. Each check is made for every load
 * combination with its own CD; the combination that gives the highest utilization is reported.
 */
import { columnCapacity, columnRatio } from './column';
import { beamCandidates, beamName, type BeamMaterial, type BeamSection, type BeamStyle } from './beams';
import { checkConnection, type ConnectionDetail, type PostCombo } from './connections';
import { postSectionsFor, woodPostFixed, type PostSection } from './posts';
import { spanDeflection, spanEnvelope, supportLoad } from './span';
import type { SteelWallInput } from './steelPostBeam';
import { inchesText, itemOk, worstItem, type CheckItem, type WallLoad } from './types';

export type ConnectionStyle = 'sandwich' | 'saddle' | 'top';

/** How the gable end walls are posted: the long-wall spacing, a spacing of their own, or corner posts only. */
export type GableEndMode = 'same' | 'spacing' | 'none';

/** The gable end beam: the same section as the eave beams (one beam size to buy; a heavier one of the same family only when it fails), or the lightest section of the eave beam's family that passes. */
export type GableEndBeamChoice = 'same' | 'lightest';

export interface GableEndPosts {
  mode: GableEndMode;
  /** The gable end beam rule. Older designs have none: the same section as the eave beams. */
  beam?: GableEndBeamChoice;
  /** The largest bay between gable end posts, in (used when mode is 'spacing'); the posts are spaced evenly between the corner posts, the count rounded up so no bay is wider. */
  spacing: number;
}

export const DEFAULT_GABLE_END: GableEndPosts = { mode: 'same', spacing: 96, beam: 'same' };
export const GABLE_SPACING_MIN = 36;
export const GABLE_SPACING_MAX = 360;

export interface PostBeamInput {
  /** Wood (default) or steel (steelPostBeam.ts: HSS or W-shape beam on HSS posts, AISC 360). */
  system: 'wood' | 'steel';
  /** Settings of the steel option. */
  steel: SteelWallInput;
  /** Lumber record for dimension lumber beam plies. */
  lumber: string;
  /** Post species (posts.json). */
  postSpecies: string;
  /** Post size fixed by the user: 'auto' (the default: the smallest that passes) or a section id of posts.json ('4x4', '6x6'). Older designs have none: auto. */
  postSize?: string;
  /** Post spacing, center to center, in. */
  postSpacing: number;
  /** Post height (the column length), in. */
  postHeight: number;
  connection: ConnectionStyle;
  material: BeamMaterial | 'any';
  /** Bolt diameter, in. */
  boltDiameter: number;
  /** Saddle notch depth per side, in. */
  notchDepth: number;
  /** Nominal lateral force of connections that only restrain, percent of the post's gravity load. */
  lateralPercent: number;
  liveLimit: number;
  totalLimit: number;
  /** Sheathing between the posts: 'sheathed' (the sheathing is a shear wall) or 'open' (racking resisted by knee braces with gussets). Older designs have none: open. */
  sheathing?: 'sheathed' | 'open';
  /** Posts on the gable end walls. Older designs have none: the same spacing as the long walls. */
  gableEnd?: GableEndPosts;
}

/** The gable end post setting of an input, with the default for older designs. */
export function gableEndOf(pb: Pick<PostBeamInput, 'gableEnd'>): GableEndPosts {
  const g = pb.gableEnd;
  const beam: GableEndBeamChoice = g?.beam === 'lightest' ? 'lightest' : 'same';
  return g && (g.mode === 'same' || g.mode === 'spacing' || g.mode === 'none') ? { mode: g.mode, spacing: Number.isFinite(g.spacing) && g.spacing > 0 ? g.spacing : DEFAULT_GABLE_END.spacing, beam } : { ...DEFAULT_GABLE_END, beam };
}

/** Plain words for the gable end beam rule. */
export function gableEndBeamText(pb: Pick<PostBeamInput, 'gableEnd'>): string {
  return gableEndOf(pb).beam === 'lightest' ? 'lightest section of the eave beams\' family that passes' : 'same section as the eave beams (a heavier one of the family only if it fails)';
}

/** Plain words for the gable end post setting: 'same spacing as the long walls (8 ft)', 'at most 10 ft apart', 'none (corner posts only)'. */
export function gableEndText(pb: Pick<PostBeamInput, 'postSpacing' | 'gableEnd'>): string {
  const ft = (inches: number): string => `${Math.round((inches / 12) * 100) / 100} ft`;
  const g = gableEndOf(pb);
  return g.mode === 'none' ? 'none (corner posts only)' : g.mode === 'spacing' ? `at most ${ft(g.spacing)} apart, evenly between the corner posts` : `same spacing as the long walls (${ft(pb.postSpacing)})`;
}

/** The largest bay between posts on the gable end walls, in: the long-wall spacing, the chosen one, or null for corner posts only. */
export function gableEndSpacing(pb: Pick<PostBeamInput, 'postSpacing' | 'gableEnd'>): number | null {
  const g = gableEndOf(pb);
  return g.mode === 'none' ? null : g.mode === 'spacing' ? g.spacing : pb.postSpacing;
}

/** Wind on a sheathed post-and-beam wall (absent: no wind). */
export interface PostWind {
  /** Components and cladding wall pressure, psf. */
  pressurePsf: number;
  /** Width of wall each post takes the pressure from, in (the post spacing). */
  tributary: number;
}

export interface Assembly {
  beam: BeamSection;
  post: PostSection;
  items: CheckItem[];
  /** Highest utilization of any item. */
  ratio: number;
  governing: CheckItem;
  ok: boolean;
  detail: ConnectionDetail;
  /** Largest load on a post (two spans and the beam's weight), lb, and the combination. */
  postLoad: number;
  postLoadCombo: string;
}

export interface BeamRow {
  beam: BeamSection;
  /** The smallest post that passes with this beam, else the largest post tried. */
  assembly: Assembly;
  ok: boolean;
}

export interface PostBeamDesign {
  input: PostBeamInput;
  load: WallLoad;
  rows: BeamRow[];
  /** Smallest passing beam (by cross-section), with its smallest passing post. */
  recommended: BeamRow | null;
  /** Smallest passing beam of each material. */
  bestByMaterial: Partial<Record<BeamMaterial, BeamRow>>;
  /** The recommended (or, if none passes, the least overstressed) beam on every post size. */
  posts: Assembly[];
  /** The post size the user fixed ('auto' when not). */
  postSize: string;
  /** Number of posts along a wall of the given length (set by the caller via postCount). */
  notes: string[];
}

const psiText = (v: number): string => `${Math.round(v).toLocaleString('en-US')} psi`;
const ftlb = (inlb: number): string => `${Math.round(inlb / 12).toLocaleString('en-US')} ft-lb`;
const lb = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;

/** The post as a column (NDS 3.7) under every combination: le = the post height on both axes. Shared with the gable end posts. */
export function postColumnItem(post: PostSection, postHeight: number, postCombos: PostCombo[]): CheckItem {
  let col = { r: -1, c: '', text: '' };
  for (const pc of postCombos) {
    const r = columnRatio(pc.load, { Fc: post.Fc, Emin: post.Emin, CD: pc.CD, CF: post.CFc, le: postHeight, d: Math.min(post.t, post.w), A: post.A });
    if (r.ratio > col.r) {
      col = {
        r: r.ratio,
        c: pc.label,
        text: `${psiText(pc.load / post.A)} against Fc' ${psiText(r.result.Fcp)} (CP ${r.result.CP.toFixed(2)}, le/d ${r.result.slenderness.toFixed(1)}, CD ${pc.CD}); load ${lb(pc.load)}`,
      };
    }
  }
  return { id: 'post-column', label: 'Post as a column (NDS 3.7)', ratio: Math.max(col.r, 0), combo: col.c, detail: col.text };
}

/** NDS 3.9.2: the post spans its height under the wall pressure (bending about the axis across the wall), CD 1.6. `dead` and `extra` are the post loads of D and of D + 0.75 (S or Lr), lb. Shared with the gable end posts. */
export function postWindItem(post: PostSection, postHeight: number, loads: { dead: number; extra: number }, wind: PostWind): CheckItem {
  const d1 = post.t;
  const S = (post.w * d1 * d1) / 6;
  const colIn = columnCapacity({ Fc: post.Fc, Emin: post.Emin, CD: 1.6, CF: post.CFc, le: postHeight, d: Math.min(post.t, post.w), A: post.A });
  const FcE1 = columnCapacity({ Fc: post.Fc, Emin: post.Emin, CD: 1.6, CF: post.CFc, le: postHeight, d: d1, A: post.A }).FcE;
  const Fb1 = post.Fb * 1.6 * post.CFb;
  let ww = { r: -1, c: '', text: '' };
  for (const c of [
    { label: 'D + 0.6W', P: loads.dead, k: 0.6 },
    { label: 'D + 0.45W + 0.75(S or Lr)', P: loads.extra, k: 0.45 },
  ]) {
    const q = (c.k * wind.pressurePsf * (wind.tributary / 12)) / 12;
    const M = (q * postHeight ** 2) / 8;
    const fb = M / S;
    const fc = c.P / post.A;
    const r = colIn.tooSlender || fc >= FcE1 ? Infinity : (fc / colIn.Fcp) ** 2 + fb / (Fb1 * (1 - fc / FcE1));
    if (r > ww.r) ww = { r, c: c.label, text: `fb ${psiText(fb)} (${wind.pressurePsf} psf over ${inchesText(wind.tributary)} in, M ${ftlb(M)}) against Fb' ${psiText(Fb1)} (CD 1.6); fc ${psiText(fc)} against Fc' ${psiText(colIn.Fcp)}` };
  }
  return { id: 'post-wind', label: 'Post bending and compression under wind (NDS 3.9.2)', ratio: Math.max(ww.r, 0), combo: ww.c, detail: ww.text };
}

/** Check one beam on one post. */
export function evaluateAssembly(beam: BeamSection, post: PostSection, load: WallLoad, input: PostBeamInput, wind?: PostWind): Assembly {
  const L = input.postSpacing;
  const spanFt = L / 12;
  const bearsOnBottom = input.connection !== 'sandwich';
  const items: CheckItem[] = [];
  const combos = load.combos.filter((c) => c.reaction > 0);
  const s = load.spacing;
  const w = beam.weight;
  const sh = { d: beam.d, face: bearsOnBottom ? post.w / 2 : 0, reduceShear: bearsOnBottom };

  let bend = { r: -1, c: '', text: '' };
  let shear = { r: -1, c: '', text: '' };
  const postCombos: PostCombo[] = [];
  for (const c of combos) {
    const env = spanEnvelope({ L, spacing: s, P: c.reaction, w }, sh);
    const Fb = beam.Fb * c.CD * beam.sizeFactor(spanFt);
    const fb = env.M / beam.S;
    if (fb / Fb > bend.r) {
      bend = { r: fb / Fb, c: c.label, text: `fb ${psiText(fb)} (M ${ftlb(env.M)}) against Fb' ${psiText(Fb)} (CD ${c.CD}, ${beam.sizeFactorText(spanFt)}, CL 1)` };
    }
    const Fv = beam.Fv * c.CD;
    const fv = (1.5 * env.V) / beam.A;
    if (fv / Fv > shear.r) {
      shear = { r: fv / Fv, c: c.label, text: `fv ${psiText(fv)} (V ${lb(env.V)}${bearsOnBottom ? ` at d from the post face` : ' at the bolts'}) against Fv' ${psiText(Fv)}` };
    }
    postCombos.push({ id: c.id, label: c.label, CD: c.CD, load: supportLoad(L, s, c.reaction, w) });
  }
  items.push({ id: 'bending', label: 'Beam bending', ratio: Math.max(bend.r, 0), combo: bend.c, detail: bend.text });
  items.push({ id: 'shear', label: 'Beam shear', ratio: Math.max(shear.r, 0), combo: shear.c, detail: shear.text });

  const EI = beam.E * beam.I;
  const dl = spanDeflection({ L, spacing: s, P: load.live, w: 0 }, EI);
  const dt = spanDeflection({ L, spacing: s, P: load.max.reaction, w }, EI);
  const defl = (name: string, id: string, d: number, limit: number): CheckItem => ({
    id,
    label: name,
    ratio: d / (L / limit),
    detail: `${d.toFixed(2)} in = L/${d > 1e-9 ? Math.round(L / d).toLocaleString('en-US') : '∞'} against the limit L/${limit} (${(L / limit).toFixed(2)} in)`,
  });
  items.push(defl('Deflection, live load', 'deflection-live', dl, input.liveLimit));
  items.push(defl('Deflection, total load', 'deflection-total', dt, input.totalLimit));

  // Post as a column: le = the post height on both axes, so the smaller dimension governs.
  items.push(postColumnItem(post, input.postHeight, postCombos));
  if (wind && wind.pressurePsf > 0) {
    const dead = supportLoad(L, s, load.dead, w);
    const extra = supportLoad(L, s, load.dead + 0.75 * Math.max(load.snow, load.roofLive), w);
    items.push(postWindItem(post, input.postHeight, { dead, extra }, wind));
  }

  const conn = checkConnection(input.connection, input.boltDiameter, post, beam, postCombos, {
    notchDepth: input.notchDepth,
    lateralPercent: input.lateralPercent,
  });
  items.push(...conn.items);
  const governing = worstItem(items);
  const top = postCombos.reduce((a, c) => (c.load > a.load ? c : a), postCombos[0] ?? { id: '', label: '', CD: 1, load: 0 });
  return {
    beam,
    post,
    items,
    ratio: governing.ratio,
    governing,
    ok: items.every(itemOk),
    detail: conn.detail,
    postLoad: top.load,
    postLoadCombo: top.label,
  };
}

/** Size beam and posts: every candidate beam on every candidate post; the smallest that passes. */
export function designPostBeam(load: WallLoad, input: PostBeamInput, wind?: PostWind): PostBeamDesign {
  const style: BeamStyle = input.connection === 'top' ? 'top' : 'sandwich';
  const posts = postSectionsFor(input.postSpecies, input.postSize);
  const fixed = woodPostFixed(input.postSpecies, input.postSize);
  const beams = beamCandidates(input.lumber, style, input.material);
  const rows: BeamRow[] = beams.map((beam) => {
    let last: Assembly | null = null;
    for (const post of posts) {
      const a = evaluateAssembly(beam, post, load, input, wind);
      last = a;
      if (a.ok) return { beam, assembly: a, ok: true };
    }
    return { beam, assembly: last!, ok: false };
  });
  const passing = rows.filter((r) => r.ok).sort((a, b) => a.beam.A - b.beam.A || a.assembly.post.A - b.assembly.post.A);
  const recommended = passing[0] ?? null;
  const bestByMaterial: PostBeamDesign['bestByMaterial'] = {};
  for (const r of passing) bestByMaterial[r.beam.material] ??= r;
  const focus =
    recommended ?? rows.reduce<BeamRow | null>((a, r) => (!a || r.assembly.ratio < a.assembly.ratio ? r : a), null);
  const postRows = focus ? posts.map((p) => evaluateAssembly(focus.beam, p, load, input, wind)) : [];
  return { input, load, rows, recommended, bestByMaterial, posts: postRows, postSize: fixed ? input.postSize! : 'auto', notes: designNotes(input, fixed) };
}

export function connectionName(c: ConnectionStyle): string {
  return c === 'sandwich'
    ? 'beam plies bolted through each side of the post (no notch)'
    : c === 'saddle'
      ? 'beam plies bolted on each side of the post and seated in notches (saddle cut)'
      : 'beam on top of the post with steel T-caps and bolts';
}

/** Plain-language one-liner of an assembly: "Use two 2x10 on each side ... on 6x6 posts at 8 ft ...". */
export function describeAssembly(a: Assembly, input: PostBeamInput): string {
  const style: BeamStyle = input.connection === 'top' ? 'top' : 'sandwich';
  const feet = (input.postSpacing / 12).toFixed(input.postSpacing % 12 === 0 ? 0 : 1);
  const d = a.detail;
  let how: string;
  if (d.kind === 'sandwich') {
    how = d.bolts.n > 0 ? `through-bolted with ${d.bolts.n} x ${inchesText(d.bolts.D)} in bolts per post` : 'bolts do not fit';
  } else if (d.kind === 'saddle') {
    how = `seated in ${inchesText(d.notch)} in saddle notches, ${d.bolts.n} x ${inchesText(d.bolts.D)} in holding bolts per post`;
  } else {
    how = `on top of the post with steel T-caps (${d.beamBolts.n} x ${inchesText(input.boltDiameter)} in bolts into the beam, ${d.postBolts.n} into the post)`;
  }
  return `Use ${beamName(a.beam, style)} on ${a.post.nominal} posts at ${feet} ft, ${how}`;
}

function designNotes(input: PostBeamInput, postFixed: boolean): string[] {
  const notes = [
    ...(postFixed ? [`Post fixed by the user: ${input.postSize}. Only that post is tried; the lateral design and the connection checks do not upsize it (they report a pass or a fail). Set Auto to let the design pick the smallest post that passes.`] : []),
    'The beam is checked as a simple span between posts (conservative; a beam continuous over several posts has less moment and deflection). The trusses are point loads that can sit anywhere along the span; the worst position is used.',
    'Lateral bracing: the trusses brace the top of the beam, so the beam stability factor CL is 1.',
    'Deflection uses the apparent modulus of elasticity with no creep factor. Live load is checked alone against L/' + input.liveLimit + ' and total load against L/' + input.totalLimit + '.',
    'Posts are columns with an effective length equal to their height on both axes (no bracing credit). The footing, post base and the beam splice are not designed.',
    'Values for LVL and glulam are generic published reference values (see the data sources); use the maker\'s tables and evaluation report for a real beam.',
  ];
  if (input.connection === 'sandwich') {
    notes.push(
      'Without a notch every pound goes through the bolts (NDS 12.3 double shear). The plies are assumed to extend beyond the post so the end distance is met. Shear is taken at the bolts, not at d from the support. The post top is flush with the top of the beam.',
    );
  } else if (input.connection === 'saddle') {
    notes.push(
      'With a saddle cut the plies bear on notch shoulders cut in the post. The net section left between the notches is checked as a short column carrying the whole load (conservative; the load enters at the shoulders). The bolts only hold the plies in place and are sized for a nominal lateral force (' + input.lateralPercent + '% of the post load, a nominal value; the wind and seismic forces on the posts are in the Lateral tab).',
    );
  } else {
    notes.push(
      'On top of the post the beam bears on the post end grain. The steel T-caps and bolts restrain the beam against a nominal lateral force (' + input.lateralPercent + '% of the post load, a nominal value; the wind and seismic forces on the posts are in the Lateral tab). Uplift at the post bases and the truss ties is designed with the connectors (Foundation tab), not here.',
    );
  }
  return notes;
}
