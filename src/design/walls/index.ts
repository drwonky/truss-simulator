/**
 * The wall force calculator: from the truss reactions to the wall that carries them (a stud wall,
 * or posts with a beam). Pure; no DOM.
 */
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { getLumber, getLumberValues, getWallDesignData } from '@/data';
import { ASSUMED_SUPPORT, DEFAULT_LIVE_LIMIT, DEFAULT_TOTAL_LIMIT, type BearingSupport } from '@/design/service';
import { beamName, type BeamStyle } from './beams';
import { trimNumber, withThousands } from '@/units';
import { mostLoadedWall, wallLoads } from './loads';
import { DEFAULT_GABLE_END, describeAssembly, designPostBeam, evaluateAssembly, type Assembly, type PostBeamDesign, type PostBeamInput } from './postBeam';
import { postSectionsFor } from './posts';
import { CAP_PLATE_THICKNESS, DEFAULT_STEEL_WALL_INPUT, describeSteelAssembly, designSteelPostBeam, evaluateSteelAssembly, steelPostCandidates, steelPostChoiceText, steelPostFixed, type SteelAssembly, type SteelPostBeamDesign } from './steelPostBeam';
import { designStudWall, studSummary, type StudWallDesign, type StudWallInput } from './studWall';
import { inchesText, itemShort, type WallLoad } from './types';
import { defaultLateralInput, type LateralWallInput } from '@/building/lateral/types';

export * from './types';
export * from './loads';
export * from './span';
export * from './column';
export * from './beams';
export * from './posts';
export * from './connections';
export * from './studWall';
export * from './postBeam';
export * from './steelPostBeam';

export type WallOption = 'stud' | 'postBeam';

export interface WallInput {
  option: WallOption;
  /** Support node of the wall to design for, or 'auto' for the most heavily loaded one. */
  wall: string;
  /** Building (wall) length, in, for totals. */
  wallLength: number;
  stud: StudWallInput;
  postBeam: PostBeamInput;
  /** Lateral system settings (shear wall sheathing and nailing, knee braces, diaphragm). Older designs have none: the defaults. */
  lateral?: LateralWallInput;
}

/** Wind on the walls (absent: no wind, the gravity design is unchanged). */
export interface WallWindOptions {
  /** Components and cladding wall pressure, psf (WindDemand.wallPressurePsf). */
  windPressurePsf?: number;
}

export interface WallDesign {
  walls: WallLoad[];
  selected: WallLoad | null;
  wallLength: number;
  option: WallOption;
  stud: StudWallDesign | null;
  postBeam: PostBeamDesign | null;
  /** The steel post-and-beam design (when the post-and-beam material is steel); `postBeam` is null then. */
  steelPostBeam: SteelPostBeamDesign | null;
  /** Number of posts along the wall (post and beam). */
  postCount: number;
  /** Plain-language verdict. */
  summary: string;
  ok: boolean;
}

export function defaultWallInput(): WallInput {
  const d = getWallDesignData();
  return {
    option: 'stud',
    wall: 'auto',
    wallLength: 480,
    stud: { lumber: 'spf-no2', size: '2x6', spacing: 16, height: d.studWall.defaultHeightIn, wallWeightPsf: d.studWall.defaultWallWeightPsf },
    postBeam: {
      system: 'wood',
      steel: { ...DEFAULT_STEEL_WALL_INPUT },
      lumber: 'spf-no2',
      postSpecies: 'dfl-no2',
      postSize: 'auto',
      postSpacing: 96,
      postHeight: d.postBeam.defaultPostHeightIn,
      connection: 'top',
      material: 'any',
      boltDiameter: 0.625,
      notchDepth: d.postBeam.defaultNotchDepthIn,
      lateralPercent: d.postBeam.defaultLateralPercent,
      liveLimit: DEFAULT_LIVE_LIMIT,
      totalLimit: DEFAULT_TOTAL_LIMIT,
      sheathing: 'open',
      gableEnd: { ...DEFAULT_GABLE_END },
    },
    lateral: defaultLateralInput(),
  };
}

function steelSummary(d: SteelPostBeamDesign): string {
  const feet = (d.input.postSpacing / 12).toFixed(d.input.postSpacing % 12 === 0 ? 0 : 1);
  if (!d.recommended) {
    const near = d.rows.reduce<SteelPostBeamDesign['rows'][number] | null>((a, r) => (!a || r.assembly.ratio < a.assembly.ratio ? r : a), null);
    const why = near ? ` The closest is ${near.beam.label} on ${near.assembly.post.label} posts at ${Math.round(near.assembly.ratio * 100)}%, limited by ${itemShort(near.assembly.governing)}.` : '';
    const fixed = steelPostFixed(d.postChoice) ? ` The post is fixed by you (${steelPostChoiceText(d.postChoice)}): choose a larger post or Auto.` : '';
    return `No steel beam in the list works at ${feet} ft post spacing.${why}${fixed} Try closer posts or a different shape.`;
  }
  const a = d.recommended.assembly;
  return `${describeSteelAssembly(a, d.input)} (${Math.round(a.ratio * 100)}% used, governed by ${itemShort(a.governing)}${steelPostFixed(d.postChoice) ? '; post fixed by you' : ''}).`;
}

function postBeamSummary(d: PostBeamDesign): string {
  const style: BeamStyle = d.input.connection === 'top' ? 'top' : 'sandwich';
  const feet = (d.input.postSpacing / 12).toFixed(d.input.postSpacing % 12 === 0 ? 0 : 1);
  if (d.rows.length === 0) return 'No beam of this material can be used with this connection (glulam is offered only for a beam on top of the post).';
  if (!d.recommended) {
    const near = d.rows.reduce((a, r) => (!a || r.assembly.ratio < a.assembly.ratio ? r : a), d.rows[0]);
    const why = near ? ` The closest is ${beamName(near.beam, style)} on ${near.assembly.post.nominal} posts at ${Math.round(near.assembly.ratio * 100)}%, limited by ${itemShort(near.assembly.governing)}.` : '';
    const fixed = d.postSize !== 'auto' ? ` The post is fixed by you (${d.postSize}): choose a larger post or Auto.` : '';
    return `No beam in the list works at ${feet} ft post spacing with this connection.${why}${fixed} Try closer posts, another connection or a different material.`;
  }
  const a = d.recommended.assembly;
  const pct = Math.round(a.ratio * 100);
  return `${describeAssembly(a, d.input)} (${pct}% used, governed by ${itemShort(a.governing)}${d.postSize !== 'auto' ? '; post fixed by you' : ''}).`;
}

/** Design the wall of one truss analysis. */
export function designWall(run: AnalysisRun, truss: TrussModel, input: WallInput, options: WallWindOptions = {}): WallDesign {
  const walls = wallLoads(run, truss);
  const selected = (input.wall !== 'auto' ? walls.find((w) => w.node === input.wall) : undefined) ?? mostLoadedWall(walls);
  const base = { walls, selected, wallLength: input.wallLength, option: input.option, postCount: Math.floor(input.wallLength / input.postBeam.postSpacing + 1e-9) + 1 };
  if (!selected) return { ...base, stud: null, postBeam: null, steelPostBeam: null, summary: 'No wall load: the truss has no support that pushes down.', ok: false };
  const p = options.windPressurePsf;
  // Wind bends the studs, and the posts of a sheathed post-and-beam wall (an open wall has no cladding to load them).
  const sheathed = input.option === 'stud' || input.postBeam.sheathing === 'sheathed';
  const postWind = p && p > 0 && sheathed ? { pressurePsf: p, tributary: input.postBeam.postSpacing } : undefined;
  if (input.option === 'stud') {
    const stud = designStudWall(selected, input.stud, p && p > 0 ? { pressurePsf: p } : undefined);
    return { ...base, stud, postBeam: null, steelPostBeam: null, summary: studSummary(stud), ok: stud.chosen.ok };
  }
  if (input.postBeam.system === 'steel') {
    const pb = input.postBeam;
    const steel = designSteelPostBeam(selected, { steel: pb.steel, postSpacing: pb.postSpacing, postHeight: pb.postHeight, liveLimit: pb.liveLimit, totalLimit: pb.totalLimit, ...(pb.gableEnd ? { gableEnd: pb.gableEnd } : {}) }, postWind);
    return { ...base, stud: null, postBeam: null, steelPostBeam: steel, summary: steelSummary(steel), ok: steel.recommended !== null };
  }
  const pb = designPostBeam(selected, input.postBeam, postWind);
  return { ...base, stud: null, postBeam: pb, steelPostBeam: null, summary: postBeamSummary(pb), ok: pb.recommended !== null };
}

const n0 = (v: number): string => withThousands(trimNumber(v, 0));

/** The facts about a sized beam and post, one sentence each (shown under "Smallest beam and post that pass"). */
export function assemblyFactLines(a: Assembly, d: WallDesign): string[] {
  const pb = d.postBeam!;
  const style: BeamStyle = pb.input.connection === 'top' ? 'top' : 'sandwich';
  const out: string[] = [];
  out.push(`Beam: ${beamName(a.beam, style)} (${inchesText(a.beam.b)} x ${inchesText(a.beam.d)} in overall, ${trimNumber(a.beam.weight * 12, 1)} plf), spanning ${trimNumber(pb.input.postSpacing / 12, 2)} ft between posts.`);
  out.push(`Posts: ${a.post.label} (${inchesText(a.post.t)} x ${inchesText(a.post.w)} in${pb.postSize !== 'auto' ? ', fixed by you' : ', chosen by the design'}), ${trimNumber(pb.input.postHeight / 12, 2)} ft high, ${d.postCount} along a ${trimNumber(d.wallLength / 12, 1)} ft wall; ${n0(a.postLoad)} lb on an interior post under ${a.postLoadCombo}.`);
  const c = a.detail;
  if (c.kind === 'sandwich') {
    const b = c.bolts;
    out.push(b.n > 0 ? `Bolts: ${b.n} x ${inchesText(b.D)} in A307 through-bolts per post in ${b.columns} column${b.columns > 1 ? 's' : ''} of ${b.rows}; ${inchesText(b.spacing.row)} in apart in a column, the first ${inchesText(b.spacing.top)} in below the top of the beam, ${inchesText(b.spacing.bottom)} in or more from the bottom edge${b.columns > 1 ? `, columns ${inchesText(b.spacing.col)} in apart` : ''}.` : `Bolts: ${inchesText(b.D)} in bolts do not fit this beam and post.`);
    out.push(`Each bolt: Z = ${n0(b.Z)} lb in yield mode ${b.mode} (post parallel to grain, plies perpendicular to grain, K\u03b8 ${b.Kth.toFixed(2)}), group action Cg ${b.Cg.toFixed(2)}.`);
  } else if (c.kind === 'saddle') {
    out.push(`Saddle: ${inchesText(c.notch)} in notch on each face of the post, leaving ${inchesText(c.netThickness)} in; bearing area ${trimNumber(c.bearingArea, 1)} in2.`);
    out.push(`Holding bolts: ${c.bolts.n} x ${inchesText(c.bolts.D)} in per post, sized for a nominal lateral force of ${n0(c.bolts.force)} lb.`);
  } else {
    out.push(`Bearing: the beam bears on ${inchesText(c.contactWidth)} x ${inchesText(c.bearingLength)} in of post end grain.`);
    out.push(`T-caps: ${inchesText(c.plate)} in steel plates with ${c.beamBolts.n} x ${inchesText(c.beamBolts.D)} in bolts into the beam and ${c.postBolts.n} into the post, for a nominal lateral force of ${n0(c.beamBolts.force)} lb. Uplift at the post base is designed with the connectors (Foundation tab).`);
  }
  return out;
}

/** The facts about a sized steel beam and post, one sentence each. */
export function steelAssemblyFactLines(a: SteelAssembly, d: WallDesign): string[] {
  const pb = d.steelPostBeam!;
  const b = a.beam;
  return [
    `Beam: ${b.label}, ${trimNumber(b.d, 2)} in deep x ${trimNumber(b.bw, 2)} in wide, ${trimNumber(b.weightPlf, 2)} plf (${trimNumber(b.weightPlf * (pb.input.postSpacing / 12), 1)} lb per span), spanning ${trimNumber(pb.input.postSpacing / 12, 2)} ft between posts.`,
    `Posts: ${a.post.label} (${steelPostFixed(pb.postChoice) ? `fixed by you: ${steelPostChoiceText(pb.postChoice)}` : 'chosen by the design'}), ${trimNumber(a.post.weightPlf, 2)} plf, ${trimNumber(pb.input.postHeight / 12, 2)} ft high (${trimNumber((a.post.weightPlf * pb.input.postHeight) / 12, 1)} lb each), ${d.postCount} along a ${trimNumber(d.wallLength / 12, 1)} ft wall; ${n0(a.postLoad)} lb on an interior post under ${a.postLoadCombo}.`,
    `Connection: beam on top of the post with a ${CAP_PLATE_THICKNESS} in A36 cap plate the size of the post top, welded all round to the post and welded or bolted to the beam.`,
    `Steel in one span: ${trimNumber(a.weightPlf * (pb.input.postSpacing / 12), 1)} lb (beam plus one post).`,
  ];
}

/** The explanatory sentences under the "Load on the wall" table: the line load arithmetic, and the rafter thrust warning (when there is one). */
export function wallLoadNotes(d: WallDesign): { line: string | null; thrust: string | null } {
  const s = d.selected;
  let line: string | null = null;
  if (s) {
    const trusses = Math.floor(d.wallLength / s.spacing + 1e-9) + 1;
    line = `Line load = truss reaction / truss spacing (${inchesText(s.spacing)} in): ${n0(s.max.reaction)} lb / ${trimNumber(s.spacing / 12, 2)} ft = ${n0(s.max.plf)} plf. A ${trimNumber(d.wallLength / 12, 1)} ft wall carries ${trusses} trusses. Design wall: ${s.name}${s.uplift > 0 ? `; this support lifts by up to ${n0(s.uplift)} lb under some loads (the truss tie is designed with the connectors, Foundation tab)` : ''}.`;
  }
  const thrust = d.walls.reduce((m, w) => Math.max(m, w.thrust), 0);
  return {
    line,
    thrust: thrust > 1 ? `Rafter thrust: ${n0(thrust)} lb per rafter outward at the heels (${n0((thrust * 12) / (s?.spacing ?? 24))} plf of wall) - the walls or ties must resist it. It is not included in the checks below.` : null,
  };
}

/** What the building design built where it differs from the gravity design: the post (the label of the lateral design), and the beam when the frames needed a heavier one. */
export interface BuiltSpec {
  section: string;
  gravityLabel: string;
  /** The beam the knee-braced frames use when it is not the gravity beam: its label and the gravity beam's label. */
  beam?: { label: string; gravityLabel: string } | null;
}

/**
 * The wall design with the post and the beam the building is built with. The gravity design picks the lightest assembly that passes; when the knee-braced
 * frames need a larger post (racking, the brace connections) or a heavier beam (the brace moment on top of the gravity bending) the one that is built is
 * `section` (the label the lateral design reports) and `beam.label`. The assembly is evaluated again on the built post and beam, so the cap plate
 * bearing, the post and beam checks, the weight per foot, the ratio and the headline all describe what is built. Returns `d` itself when
 * there is nothing to change.
 */
export function withBuiltAssembly(d: WallDesign, input: WallInput, built: BuiltSpec, windPressurePsf?: number | null): WallDesign {
  const p = windPressurePsf ?? 0;
  const sheathed = input.postBeam.sheathing === 'sheathed';
  const wind = p > 0 && sheathed ? { pressurePsf: p, tributary: input.postBeam.postSpacing } : undefined;
  const sentence = (post: boolean, beam: boolean): string => {
    const parts: string[] = [];
    if (post) parts.push(`post is set by the knee-braced frames (see Lateral): gravity alone would need ${built.gravityLabel}`);
    if (beam) parts.push(`beam is set by the knee-braced frames (see Lateral): gravity alone would need ${built.beam!.gravityLabel}`);
    return parts.map((t) => ` The ${t}.`).join('');
  };
  if (d.steelPostBeam?.recommended) {
    const sd = d.steelPostBeam;
    const rec = sd.recommended!;
    const post = steelPostCandidates(sd.input.steel.grade).find((x) => x.label === built.section);
    const beamRow = built.beam ? sd.rows.find((r) => r.beam.label === built.beam!.label) : undefined;
    const newPost = !!post && post.id !== rec.assembly.post.id;
    const newBeam = !!beamRow && beamRow.beam.id !== rec.beam.id;
    if (!newPost && !newBeam) return d;
    const beam = newBeam ? beamRow!.beam : rec.beam;
    const usePost = newPost ? post! : rec.assembly.post;
    const a = evaluateSteelAssembly(beam, usePost, sd.load, sd.input, wind);
    const row = { beam, assembly: a, ok: a.ok };
    const swap = (r: typeof rec): typeof rec => (r.beam.id === beam.id ? row : r);
    const steel: SteelPostBeamDesign = {
      ...sd,
      recommended: row,
      rows: sd.rows.map(swap),
      bestByKind: { ...(sd.bestByKind.hss ? { hss: swap(sd.bestByKind.hss) } : {}), ...(sd.bestByKind.w ? { w: swap(sd.bestByKind.w) } : {}) },
      posts: newBeam ? sd.posts.map((x) => evaluateSteelAssembly(beam, x.post, sd.load, sd.input, wind)) : sd.posts.map((x) => (x.post.id === usePost.id ? a : x)),
    };
    return { ...d, steelPostBeam: steel, summary: steelSummary(steel) + sentence(newPost, newBeam), ok: row.ok };
  }
  if (d.postBeam?.recommended) {
    const pd = d.postBeam;
    const rec = pd.recommended!;
    const post = postSectionsFor(pd.input.postSpecies).find((x) => x.label === built.section);
    const beamRow = built.beam ? pd.rows.find((r) => r.beam.label === built.beam!.label) : undefined;
    const newPost = !!post && post.id !== rec.assembly.post.id;
    const newBeam = !!beamRow && beamRow.beam.id !== rec.beam.id;
    if (!newPost && !newBeam) return d;
    const beam = newBeam ? beamRow!.beam : rec.beam;
    const usePost = newPost ? post! : rec.assembly.post;
    const a = evaluateAssembly(beam, usePost, pd.load, pd.input, wind);
    const row = { beam, assembly: a, ok: a.ok };
    const swap = (r: typeof rec): typeof rec => (r.beam.id === beam.id ? row : r);
    const best: PostBeamDesign['bestByMaterial'] = {};
    for (const [k, v] of Object.entries(pd.bestByMaterial) as [keyof PostBeamDesign['bestByMaterial'], typeof rec][]) best[k] = swap(v);
    const wood: PostBeamDesign = {
      ...pd,
      recommended: row,
      rows: pd.rows.map(swap),
      bestByMaterial: best,
      posts: newBeam ? pd.posts.map((x) => evaluateAssembly(beam, x.post, pd.load, pd.input, wind)) : pd.posts.map((x) => (x.post.id === usePost.id ? a : x)),
    };
    return { ...d, postBeam: wood, summary: postBeamSummary(wood) + sentence(newPost, newBeam), ok: row.ok };
  }
  return d;
}

/** The post only: `withBuiltAssembly` without a beam (the older name). */
export function withBuiltPost(d: WallDesign, input: WallInput, built: { section: string; gravityLabel: string }, windPressurePsf?: number | null): WallDesign {
  return withBuiltAssembly(d, input, built, windPressurePsf);
}

/**
 * What the truss rests on, for the bearing check (checkBearing): the top plate of a stud wall (the wall lumber's own
 * Fc,perp), the wood beam of a post and beam wall (the section the wall design recommends: sawn, LVL or glulam Fc,perp), or
 * a steel beam. The wall is designed for this input (without wind: wind does not change the beam). When the wall design finds no
 * beam, or the lumber is unknown, the assumed SPF No. 2 plate is returned.
 */
export function bearingSupportOf(run: AnalysisRun, truss: TrussModel, input: WallInput): BearingSupport {
  try {
    if (input.option === 'stud') {
      const rec = getLumber(input.stud.lumber);
      const width = Number(input.stud.size.split('x')[1]) || 4;
      const FcPerp = getLumberValues(input.stud.lumber, width).Fc_perp;
      return FcPerp ? { kind: 'plate', label: `${rec.species} ${rec.grade}`, FcPerp } : ASSUMED_SUPPORT;
    }
    if (input.postBeam.system === 'steel') return { kind: 'steel-beam', label: 'steel' };
    const beam = designWall(run, truss, input).postBeam?.recommended?.beam;
    return beam && beam.FcPerp > 0 ? { kind: 'wood-beam', label: beam.label, FcPerp: beam.FcPerp, cb: beam.Cb, width: beam.b } : ASSUMED_SUPPORT;
  } catch {
    return ASSUMED_SUPPORT;
  }
}
