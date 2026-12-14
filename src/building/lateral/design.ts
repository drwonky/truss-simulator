/**
 * Lateral force-resisting system design of the building: wind and seismic on the roof diaphragm, the four
 * wall lines, shear walls (sheathed wood) or knee-braced frames with gussets (open post and beam, steel),
 * hold-downs, drift, the diaphragm check, the base reactions and the bracing for the 3D view. Pure.
 *
 *   designLateralSystem({ geometry, demand, walls, wallDesign }) -> LateralDesign
 *
 * Gravity comes from the wall design's truss reactions (WallLoad dead / snow / roof live per truss, over
 * the truss spacing) so the reactions match the Walls & Beams tab. With no wind and no seismic demand the
 * design has no checks and the base reactions carry gravity only.
 */
import type { BuildingGeometry, LateralDemand, LateralDirection } from '@/building/contract';
import { getLumber, getLumberValues, getSection } from '@/data';
import type { WallDesign, WallInput } from '@/design/walls';
import type { Assembly } from '@/design/walls/postBeam';
import { postSectionsFor, woodPostFixed, type PostSection } from '@/design/walls/posts';
import { steelPostCandidates, steelPostChoice, steelPostChoiceText, steelPostFixed, type SteelAssembly, type SteelBeamRow } from '@/design/walls/steelPostBeam';
import { gableEndOf, gableEndSpacing, type BeamRow } from '@/design/walls/postBeam';
import { itemOk, type CheckItem, type WallLoad } from '@/design/walls/types';
import { STEEL_E } from '@/steel/grades';
import { trimNumber, withThousands } from '@/units';
import { analyzeFrame, portalBraceForce, type FrameMember } from './frameAnalysis';
import { designSteelFrame, designWoodFrame, frameCases, GUSSET_CLEARANCE, gravityMomentShape, SIDE_PLATE_T, woodBraceCandidates, type Gravity, type GravitySpan } from './frameDesign';
import { bayCount, endBeamCandidates, type EaveBeamRef, type EndBeamCandidate, gableEndBeam, gableLoads, gablePostItems, gablePosts, gableText, minimumGablePost, selectEndBeam, type EndBeamChoice } from './gableEnd';
import { DIRECTIONS, directionForces, lineDemands, linesOf, redundancy, wallLines } from './forces';
import { baseReactions, frameBracing, sheathingPanel, type BraceDrawing, type FramePlane, type LateralPoint, type LineGravity, type LineLateral } from './reactions';
import { postBeamDims } from '@/building/wallPlane';
import { ASD_SEISMIC, ASD_WIND, DIAPHRAGM_ASPECT, DIAPHRAGM_NAILING, getSheathing, specificGravityFactor } from './sdpws';
import { designShearWallLine, postBaySegments, studSegments } from './shearWalls';
import { allowableDrift, selectSeismicSystem } from './systems';
import { BRACE_LEG_MAX, BRACE_LEG_MIN, defaultLateralInput, WIND_DRIFT_RATIO_DEFAULT, WIND_SERVICE_FACTOR, type DiaphragmCheck, type DirectionForces, type FrameAnalysis, type FixedPostReport, type FrameLine, type GableEnd, type LateralDesign, type LateralWallInput, type ServiceDrift, type ShearWallLine, type ShearWallSegment, type WallLineId } from './types';

export interface LateralDesignInput {
  geometry: BuildingGeometry;
  demand: LateralDemand;
  walls: WallInput;
  /** The gravity design of the walls (truss reactions, sizes); null when there is no analysis yet. */
  wallDesign: WallDesign | null;
}

const lb = (v: number): string => `${withThousands(trimNumber(v, 0))} lb`;
const G_ACC = 386.09; // in/s^2

/** The lateral inputs of a wall input, with defaults for missing fields (older saved designs). */
export function lateralInputOf(walls: WallInput): LateralWallInput {
  return { ...defaultLateralInput(), ...(walls.lateral ?? {}) };
}

interface Frames {
  post: { wood: PostSection | null; steel: SteelAssembly['post'] | null };
  beam: FrameMember;
  woodBeam: Assembly['beam'] | null;
  steelBeam: SteelAssembly['beam'] | null;
  /** Gravity bending use of the beam per lb of post gravity load, at CD 1.6 (wood) or ASD (steel). */
  gravityPerLb: number;
  /** The beam's gravity load (the governing bending combination of the gravity design, per truss and the beam's weight): the gravity moment at the brace point and at midspan. Null without a gravity design. */
  gravity: Omit<GravitySpan, 'L'> | null;
  /** Label, size (width across the wall, depth), weight (plf) of the beam, and whether it is heavier than the gravity design's. */
  beamInfo: { label: string; b: number; d: number; plf: number; changed: boolean } | null;
}

/** Wood beam bending use per lb of post load, rescaled from its governing CD to 1.6 (bending stress is proportional to the post load). */
function woodGravityPerLb(a: Assembly | undefined, wd: WallDesign | null): number {
  const item = a?.items.find((i) => i.id === 'bending');
  if (!a || !item) return 0;
  const CD = wd?.selected?.combos.find((c) => c.label === item.combo)?.CD ?? 1;
  const load = wd?.postBeam ? a.postLoad : 0;
  return load > 0 ? (item.ratio * CD) / 1.6 / load : 0;
}

/** The gravity load of the beam of an assembly: the truss reaction of its governing bending combination, the truss spacing and the beam weight (lb / in). */
function gravityOf(item: CheckItem | undefined, wPerIn: number, load: WallLoad | undefined): Frames['gravity'] {
  const c = load?.combos.find((x) => x.label === item?.combo);
  return load && c && c.reaction > 0 ? { spacing: load.spacing, P: c.reaction, w: wPerIn } : null;
}

/** The members of the frames from a steel assembly of the gravity design (a beam and its lightest passing post); `base`: the gravity design's beam, to tell a heavier one. */
function steelFrames(a: SteelAssembly, wd: WallDesign | null, base: SteelAssembly['beam'] | null): Frames {
  const bending = a.items.find((i) => i.id === 'bending');
  return {
    post: { wood: null, steel: a.post },
    beam: { E: STEEL_E * 1000, A: a.beam.A, I: a.beam.I },
    woodBeam: null,
    steelBeam: a.beam,
    gravityPerLb: (bending?.ratio ?? 0) / Math.max(a.postLoad, 1),
    gravity: gravityOf(bending, a.beam.weightPlf / 12, wd?.steelPostBeam?.load),
    beamInfo: { label: a.beam.label, b: a.beam.bw, d: a.beam.d, plf: a.beam.weightPlf, changed: !!base && a.beam.id !== base.id },
  };
}

function woodFrames(a: Assembly, post: PostSection, wd: WallDesign | null, base: Assembly['beam'] | null): Frames {
  const beam = a.beam;
  return {
    post: { wood: post, steel: null },
    beam: { E: beam.E, A: beam.A, I: beam.I },
    woodBeam: beam,
    steelBeam: null,
    gravityPerLb: woodGravityPerLb(a, wd),
    gravity: gravityOf(a.items.find((i) => i.id === 'bending'), beam.weight, wd?.postBeam?.load),
    beamInfo: { label: beam.label, b: beam.b, d: beam.d, plf: beam.weight * 12, changed: !!base && beam.id !== base.id },
  };
}

/**
 * The gravity post and every larger post of the same kind, as frame members. A post the user fixed is never upsized:
 * a fixed wood size is the only candidate; a fixed steel size lists only heavier walls of that size, a fixed wall only
 * heavier sizes with that wall, and both fixed nothing (the frames check the post and report a pass or a fail).
 */
function largerPosts(fm: Frames, walls: WallInput): Frames[] {
  const out: Frames[] = [fm];
  if (fm.post.wood) {
    if (woodPostFixed(walls.postBeam.postSpecies, walls.postBeam.postSize)) return out;
    const base = fm.post.wood;
    for (const p of postSectionsFor(walls.postBeam.postSpecies)) {
      if (p.A > base.A + 1e-9 && Math.min(p.t, p.w) >= Math.min(base.t, base.w) - 1e-9) out.push({ ...fm, post: { wood: p, steel: null } });
    }
  } else if (fm.post.steel) {
    const base = fm.post.steel;
    for (const p of steelPostCandidates(walls.postBeam.steel.grade, steelPostChoice(walls.postBeam.steel))) {
      if (p.weightPlf > base.weightPlf + 1e-9 && p.H >= base.H) out.push({ ...fm, post: { wood: null, steel: p } });
    }
  }
  return out;
}

/**
 * The beams heavier than the gravity design's, lightest first: the beams of the gravity candidate list that pass the gravity checks (the
 * rows of the wall design) with the same material and shape (steel: HSS stays HSS, W stays W; wood: the same material, so a sawn
 * beam stays sawn), all of the one grade of the list. Each as frames with the gravity post.
 */
function heavierBeams(fm: Frames, wd: WallDesign | null): Frames[] {
  if (fm.steelBeam) {
    const d = wd?.steelPostBeam;
    const base = fm.steelBeam;
    if (!d?.recommended) return [];
    return d.rows
      .filter((r: SteelBeamRow) => r.ok && r.beam.kind === base.kind && r.beam.weightPlf > base.weightPlf + 1e-9)
      .sort((x, y) => x.beam.weightPlf - y.beam.weightPlf)
      .map((r) => ({ ...steelFrames(r.assembly, wd, base), post: fm.post }));
  }
  if (fm.woodBeam && fm.post.wood) {
    const d = wd?.postBeam;
    const base = fm.woodBeam;
    if (!d?.recommended) return [];
    return d.rows
      .filter((r: BeamRow) => r.ok && r.beam.material === base.material && r.beam.weight > base.weight + 1e-12)
      .sort((x, y) => x.beam.weight - y.beam.weight)
      .map((r) => ({ ...woodFrames(r.assembly, fm.post.wood!, wd, base), post: fm.post }));
  }
  return [];
}

function frameMembers(walls: WallInput, wd: WallDesign | null): Frames | null {
  if (walls.postBeam.system === 'steel') {
    const d = wd?.steelPostBeam;
    const a = d?.recommended?.assembly ?? d?.posts.reduce<SteelAssembly | undefined>((m, p) => (!m || p.ratio < m.ratio ? p : m), undefined);
    if (!a) return null;
    return steelFrames(a, wd, null);
  }
  const d = wd?.postBeam;
  const a = d?.recommended?.assembly ?? d?.posts.reduce<Assembly | undefined>((m, p) => (!m || p.ratio < m.ratio ? p : m), undefined);
  const list = postSectionsFor(walls.postBeam.postSpecies, walls.postBeam.postSize);
  const post = a?.post ?? (woodPostFixed(walls.postBeam.postSpecies, walls.postBeam.postSize) ? list[0] : list.find((p) => p.id === '6x6')) ?? null;
  if (!post) return null;
  if (a) return woodFrames(a, post, wd, null);
  return {
    post: { wood: post, steel: null },
    beam: { E: post.E, A: post.A, I: (post.t * post.w ** 3) / 12 },
    woodBeam: null,
    steelBeam: null,
    gravityPerLb: 0,
    gravity: null,
    beamInfo: null,
  };
}

/** Even post positions along a line: n = ceil(length / spacing) bays (an infinite spacing: one bay, corner posts only). */
export function postPositions(length: number, spacing: number): number[] {
  const n = bayCount(length, spacing);
  return Array.from({ length: n + 1 }, (_, i) => (i * length) / n);
}

/** The checks that depend on the post: the frame post (sway column), its brace connections, the story drift (the post's stiffness) and the gable end posts. */
const POST_ITEM = /^(post-combined|frame-drift|direct-post-|gusset-post-|gable-post)/;
/** The checks that depend on the beam of the long wall frames: its bending with the knee brace moment, and the brace connections to it. */
const BEAM_ITEM = /^(beam-frame|direct-beam-|gusset-beam-)/;

/** The serviceability wind drift: WIND_SERVICE_FACTOR x the drift under W, against h / N (N: the user's limit, default 400). A warning only. */
function serviceDriftOf(driftUnderW: number, height: number, ratio: number | undefined): ServiceDrift {
  const N = ratio !== undefined && Number.isFinite(ratio) && ratio > 0 ? ratio : WIND_DRIFT_RATIO_DEFAULT;
  const delta = WIND_SERVICE_FACTOR * driftUnderW;
  const allowable = height / N;
  const ok = delta <= allowable + 1e-9;
  return {
    delta,
    allowable,
    limitRatio: N,
    height,
    ratio: allowable > 0 ? delta / allowable : Infinity,
    ok,
    text: `Service wind drift (${WIND_SERVICE_FACTOR} W): ${trimNumber(delta, 2)} in against h / ${trimNumber(N, 0)} = ${trimNumber(allowable, 2)} in${ok ? '' : ' (over the limit: a warning, the frame is not sized for it)'}.`,
  };
}

/**
 * What the lateral design found for a post the user fixed (size and / or wall), or null under Auto. The design keeps to the
 * choice (largerPosts) and only reports: which post checks pass or fail and by how much.
 */
export function fixedPostReport(walls: WallInput, steel: boolean, framePost: string, items: CheckItem[]): FixedPostReport | null {
  const pb = walls.postBeam;
  let choice: string;
  let full: boolean;
  if (steel) {
    const c = steelPostChoice(pb.steel);
    if (!steelPostFixed(c)) return null;
    choice = steelPostChoiceText(c);
    full = c.size !== 'auto' && c.wall !== 'auto';
  } else {
    if (!woodPostFixed(pb.postSpecies, pb.postSize)) return null;
    choice = `size ${pb.postSize}`;
    full = true;
  }
  const mine = items.filter((i) => POST_ITEM.test(i.id));
  // One entry per check, the worst of the wall lines.
  const lower = (t: string): string => `${t[0]!.toLowerCase()}${t.slice(1)}`;
  const name = (i: CheckItem): string => (i.id === 'post-combined' ? 'sway column' : i.id === 'frame-drift' ? 'story drift' : lower(i.label.replace(/^Gable end post: /, 'gable end post ').replace(/ \([^)]*\)\s*$/, '')));
  const worstOf = new Map<string, CheckItem>();
  for (const i of mine.filter((x) => !itemOk(x))) if (!worstOf.has(name(i)) || i.ratio > worstOf.get(name(i))!.ratio) worstOf.set(name(i), i);
  const fails = [...worstOf.values()].sort((a, b) => b.ratio - a.ratio);
  const worst = mine.reduce((m, i) => Math.max(m, i.ratio), 0);
  const pct = (r: number): string => (Number.isFinite(r) ? `${Math.round(r * 100)}%` : 'over 999%');
  const head = full ? `post fixed at ${framePost} by the user` : `post fixed by the user (${choice}), the frames use ${framePost}`;
  const note = fails.length > 0 ? `${head[0]!.toUpperCase()}${head.slice(1)}: fails ${fails.map((i) => `${name(i)} at ${pct(i.ratio)}`).join(', ')}; choose a larger post or Auto.` : `${head[0]!.toUpperCase()}${head.slice(1)}: passes the frame and connection checks (worst ${pct(worst)}).`;
  return { post: framePost, choice, ok: fails.length === 0, ratio: worst, note };
}

export function designLateralSystem(inp: LateralDesignInput): LateralDesign {
  const { geometry: g, demand, walls, wallDesign: wd } = inp;
  const lat = lateralInputOf(walls);
  const material = g.wallMaterial;
  const frames = material === 'steel' || g.wallSystem === 'post-beam-open';
  const stud = g.wallSystem === 'stud-sheathed';
  const notes: string[] = [];
  const unverified: string[] = [];
  const lines = wallLines(g);
  const sheathing = getSheathing(lat.sheathing);
  const seismic = demand.seismic;
  const wind = demand.wind;

  // Gravity per line from the wall design (per truss over the truss spacing), plus the stud wall weight.
  const loads: WallLoad[] = wd?.walls ?? [];
  const left = loads[0] ?? null;
  const right = loads[loads.length - 1] ?? null;
  const perFt = (w: WallLoad | null): LineGravity => (w ? { D: w.deadPlf, S: w.snowPlf, Lr: (w.roofLive * 12) / w.spacing } : { D: 0, S: 0, Lr: 0 });
  const wallWeightPlf = stud ? (walls.stud.wallWeightPsf * walls.stud.height) / 12 : 0;
  const gravity: Record<WallLineId, LineGravity> = {
    left: { ...perFt(left), D: perFt(left).D + wallWeightPlf },
    right: { ...perFt(right), D: perFt(right).D + wallWeightPlf },
    front: { D: wallWeightPlf, S: 0, Lr: 0 },
    back: { D: wallWeightPlf, S: 0, Lr: 0 },
  };
  const interior = loads.slice(1, -1).map((w) => {
    const x0 = left?.x ?? 0;
    const x1 = right?.x ?? 1;
    return { x: x1 > x0 ? ((w.x - x0) / (x1 - x0)) * g.span : g.span / 2, gravity: perFt(w) };
  });
  const roofDeadPsf = left && right ? ((left.dead + right.dead) / ((g.span / 12) * (left.spacing / 12))) : 0;
  const trib = { left: (g.span / 2 + g.overhangLeft) / 12, right: (g.span / 2 + g.overhangRight) / 12 };
  const upliftPsf = wind ? Math.max(0, wind.roofUpliftPsf) : 0;
  const upliftPlf: Record<WallLineId, number> = { left: upliftPsf * trib.left, right: upliftPsf * trib.right, front: 0, back: 0 };

  // System.
  const heightFt = (g.eaveHeight + g.ridgeHeight) / 2 / 12;
  const system = seismic ? selectSeismicSystem({ wallSystem: g.wallSystem, material, sdc: seismic.sdc, heightFt, roofDeadPsf }) : null;

  // Layout per line.
  const h = stud ? g.eaveHeight : walls.postBeam.postHeight;
  const swHeight = g.eaveHeight;
  const postSpacing = walls.postBeam.postSpacing;
  // The gable end walls (the transverse lines) have their own post spacing: the long-wall spacing, a spacing of their own, or corner posts only.
  const gableSpacing = stud ? null : gableEndSpacing(walls.postBeam);
  const spacingOf = (l: { direction: LateralDirection }): number => (l.direction === 'transverse' ? (gableSpacing ?? Infinity) : postSpacing);
  const segments: Partial<Record<WallLineId, ShearWallSegment[]>> = {};
  const postPos: Record<WallLineId, number[]> | null = stud ? null : { left: [], right: [], front: [], back: [] };
  for (const l of lines) {
    if (postPos) postPos[l.id] = postPositions(l.length, spacingOf(l));
    if (!frames) segments[l.id] = stud ? studSegments(l.length, lat.openingPercent, swHeight) : postBaySegments(l.length, spacingOf(l), lat.openingPercent, swHeight);
  }
  // The gable end wall: the wall over the end beam, the wind on it, and the end beam candidates (the long-wall beam lists).
  const sheathedWalls = walls.postBeam.sheathing === 'sheathed';
  const gl = stud ? null : gableLoads(g, walls, wind ? Math.max(0, wind.wallPressurePsf) : 0, sheathedWalls);
  const gableBays = postPos ? postPos.front.length - 1 : 1;
  const gableBay = g.span / gableBays;
  // The gable end beam is the family of the eave beam of the long walls (the same section, or the lightest of its family that passes: the Walls & Beams choice).
  const eaveRefOf = (f: Frames | null): EaveBeamRef | null => (f?.woodBeam ? { kind: 'wood', beam: f.woodBeam } : f?.steelBeam ? { kind: 'steel', beam: f.steelBeam } : null);
  const endRule = gableEndOf(walls.postBeam).beam ?? 'same';
  // The truss seat is one level on every wall: the posts under a gable end beam that is shallower than the eave beam are taller by the difference (deeper: shorter).
  const gableHeight = (sel: EndBeamChoice | null, f: Frames | null): number => (sel && f?.beamInfo ? walls.postBeam.postHeight + f.beamInfo.d - sel.beam.d : walls.postBeam.postHeight);
  const endCandsOf = (f: Frames | null): EndBeamCandidate[] => (stud ? [] : endBeamCandidates(walls, material === 'steel', eaveRefOf(f)));
  const endBase = gl ? { bay: gableBay, wallPlf: gl.wallPlf, windPsf: gl.windPsf, tributaryFt: gl.tributaryFt, trussSpacing: g.trussSpacing, totalLimit: walls.postBeam.totalLimit } : null;
  let gableEnd: GableEnd | null = null;
  const buildGableEnd = (sel: EndBeamChoice | null, postItems: CheckItem[] | null, installed: string, framesOk: boolean, eaveFm: Frames | null): GableEnd | null => {
    if (!gl) return null;
    const eaveRef = eaveRefOf(eaveFm);
    const beam = sel ? gableEndBeam(sel, gableBay, eaveRef ? { ref: eaveRef, rule: endRule } : null) : null;
    const dead = gl.wallPlf + (beam?.weightPlf ?? 0);
    const load = (dead * gableBay) / 12;
    const postWind = sheathedWalls ? gl.windPsf : 0;
    const count = gableBays - 1;
    const hPost = gableHeight(sel, eaveFm);
    const posts = count > 0 && postItems ? gablePosts(count, installed, minimumGablePost(walls, material === 'steel', hPost, load, gableBay, postWind), postItems, load, postWind) : null;
    const t = gableText({ mode: gableEndOf(walls.postBeam).mode, spacing: gableSpacing, length: g.span, bays: gableBays, sheathed: sheathedWalls, beam, posts, framesOk });
    return {
      mode: gableEndOf(walls.postBeam).mode,
      spacing: gableSpacing,
      bays: gableBays,
      bayWidth: gableBay,
      intermediatePosts: count,
      gable: { rise: gl.rise, areaSqFt: gl.areaSqFt, wallPsf: gl.wallPsf, weightLb: gl.weightLb },
      wind: { pressurePsf: gl.windPsf, tributaryFt: gl.tributaryFt },
      beam,
      posts,
      framesOk,
      ok: t.ok,
      advice: t.advice,
      text: t.text,
    };
  };
  const rhoOf = (dir: LateralDirection): { rho: number; reason: string } => {
    const ls = linesOf(lines, dir);
    if (frames) return redundancy(seismic?.sdc ?? 'A', ls.map((l) => (postPos?.[l.id]?.length ?? 1) - 1), 'frames');
    return redundancy(seismic?.sdc ?? 'A', ls.map((l) => (2 * (segments[l.id] ?? []).reduce((s, x) => s + x.length, 0)) / swHeight), 'shear walls');
  };
  const forces = Object.fromEntries(DIRECTIONS.map((d) => [d, directionForces(d, demand, system, rhoOf(d))])) as Record<LateralDirection, DirectionForces>;
  const demands = lineDemands(lines, forces);
  const demandOf = (id: WallLineId) => demands.find((d) => d.line === id)!;

  const shearWalls: ShearWallLine[] = [];
  const frameLines: FrameLine[] = [];
  const lateral: Record<LateralDirection, LineLateral[]> = { transverse: [], longitudinal: [] };
  const bracing: LateralDesign['bracing'] = [];
  let framePost = '';
  let framePostSize: { t: number; w: number } | null = null;
  let frameBeam: string | null = null;
  let frameBeamSize: { b: number; d: number } | null = null;
  let frameBeamPlf: number | null = null;
  let frameBeamChanged = false;
  let fixedPost: FixedPostReport | null = null;
  const hasLateral = !!(seismic || wind);

  if (!frames) {
    let gablePost: PostSection | null = null;
    const studLumber = walls.stud.lumber;
    let chordE: number;
    let chordA: number;
    let framingG: number;
    if (stud) {
      const width = Number(walls.stud.size.split('x')[1]);
      const sec = getSection(walls.stud.size);
      chordE = getLumberValues(studLumber, width).E ?? 1.4e6;
      chordA = 2 * sec.A;
      framingG = getLumber(studLumber).G ?? 0.42;
    } else {
      const fm = frameMembers(walls, wd);
      const post = fm?.post.wood ?? postSectionsFor(walls.postBeam.postSpecies, walls.postBeam.postSize)[0]!;
      chordE = post.E;
      chordA = post.A;
      framingG = post.G;
      gablePost = post;
    }
    for (const l of lines) {
      const segs = segments[l.id]!;
      const d = demandOf(l.id);
      const sw = designShearWallLine({
        line: l,
        demand: d,
        segments: segs,
        height: swHeight,
        sheathing,
        nailSpacing: lat.nailSpacing,
        framingG,
        chordE,
        chordA,
        deadPlf: gravity[l.id].D,
        upliftPlf: upliftPlf[l.id],
        seismic,
        Cd: system?.Cd ?? 1,
        rho: forces[l.direction].rho,
        holddownSlip: lat.holddownSlip,
      });
      if (hasLateral) shearWalls.push(sw);
      const rS = sw.items.find((i) => i.id === 'sw-seismic')?.ratio ?? 0;
      const rW = sw.items.find((i) => i.id === 'sw-wind')?.ratio ?? 0;
      d.governs = d.E <= 0 && d.W <= 0 ? 'none' : rS >= rW ? 'seismic' : 'wind';
      // Reactions: segment shares per lb of line force.
      const eff = sw.effectiveLength;
      const pts: LateralPoint[] = [];
      for (const s of segs) {
        if (s.aspectFactor <= 0 || eff <= 0) continue;
        const share = (s.aspectFactor * s.length) / eff;
        const T = (share * swHeight) / s.length;
        if (stud) {
          pts.push({ s: s.s0, h: 0, v: T, kind: 'holddown' }, { s: s.s1, h: 0, v: -T, kind: 'holddown' });
        } else {
          pts.push({ s: s.s0, h: share / 2, v: T, kind: 'post' }, { s: s.s1, h: share / 2, v: -T, kind: 'post' });
        }
      }
      lateral[l.direction].push({ line: l, E: d.E, W: d.W, points: pts, sillAsLine: stud });
      segs.forEach((s, i) => bracing.push(sheathingPanel(l, s.s0, s.s1, swHeight, sheathing.thickness, i)));
    }
    if (endBase && gl) {
      const eaveFm = stud ? null : frameMembers(walls, wd);
      const sel = selectEndBeam(endCandsOf(eaveFm), endBase, null);
      const P = ((gl.wallPlf + (sel?.beam.weightPlf ?? 0)) * gableBay) / 12;
      const items = gableBays > 1 && gablePost ? gablePostItems({ wood: gablePost }, gableHeight(sel, eaveFm), P, gableBay, sheathedWalls ? gl.windPsf : 0) : null;
      gableEnd = buildGableEnd(sel, items, gablePost?.label ?? '', shearWalls.filter((x) => x.line === 'front' || x.line === 'back').every((x) => x.ok), eaveFm);
    }
    notes.push(
      `Shear walls: ${sheathing.label} (${sheathing.grade}, SDPWS 2021 Table 4.3A), blocked, on ${stud ? `${walls.stud.size} studs` : 'the posts and blocking between them'}; framing specific gravity ${framingG.toFixed(2)} (factor ${specificGravityFactor(framingG).toFixed(2)}).`,
      stud
        ? `Each wall line is one full-height shear wall${lat.openingPercent > 0 ? `, less ${lat.openingPercent}% for openings (two end segments)` : ''}; end posts (chords) are two ${walls.stud.size} studs.`
        : `Each sheathed post bay is a full-height shear wall segment ${trimNumber(postSpacing / 12, 1)} ft or less wide; the posts are the chords and hold-down posts.${lat.openingPercent > 0 ? ` ${lat.openingPercent}% of the bays are taken as open (doors, windows), the open bays in the middle of the line.` : ''}`,
      'Shear walls of a line share the line force in proportion to capacity (segments over 2:1 multiplied by 2 bs / h, SDPWS 2021 4.3.5.5.1 Exception 1). Panel edges are blocked.',
      `Hold-down elongation Delta_a = ${lat.holddownSlip} in in Eq. 4.3-1 (an assumed typical value; use the chosen hold-down's published deflection at its load).`,
    );
    if (sheathing.nail === '10d') notes.push('10d common nails with hold-downs: the nominal unit shear is multiplied by 0.92 (SDPWS 2021 Table 4.3A footnote 10).');
    if (seismic && ['D', 'E', 'F'].includes(seismic.sdc) && shearWalls.some((s) => s.nailSpacing <= 3)) {
      notes.push('Edge nails at 3 in or closer in SDC D to F: SDPWS 4.3.7.1 requires 3x (or two nailed 2x) framing at adjoining panel edges where the nominal unit shear is over 700 plf (check the detail).');
    }
  } else {
    const fm = frameMembers(walls, wd);
    const a0 = Math.min(Math.max(lat.braceLeg, BRACE_LEG_MIN), BRACE_LEG_MAX);
    if (!fm) {
      notes.push('No post and beam design yet (no truss analysis): the knee-braced frames cannot be checked.');
    } else {
      const woodPosts = postSectionsFor(walls.postBeam.postSpecies);
      const braces = fm.post.wood ? woodBraceCandidates(walls.stud.lumber, woodPosts) : [];
      interface FrameRun {
        frameLines: FrameLine[];
        lateral: LineLateral[];
        bracing: LateralDesign['bracing'];
        /** The end beam chosen for the gable end frame, and the checks of a post between the corner posts under the gable wall. */
        endBeam: EndBeamChoice | null;
        gablePostItems: CheckItem[] | null;
      }
      const runWith = (fmu: Frames): FrameRun => {
        const run: FrameRun = { frameLines: [], lateral: [], bracing: [], endBeam: null, gablePostItems: null };
        let gableDone = false;
        for (const l of lines) {
          const pos = postPos![l.id];
          const bays = pos.length - 1;
          const bayWidth = l.length / bays;
          const a = Math.min(a0, bayWidth / 2 - 1, h / 2);
          const postMember: FrameMember = fmu.post.wood
            ? { E: fmu.post.wood.E, A: fmu.post.wood.A, I: (fmu.post.wood.t * fmu.post.wood.w ** 3) / 12 }
            : { E: STEEL_E * 1000, A: fmu.post.steel!.sec.A, I: fmu.post.steel!.sec.Ix };
          const braceA = fmu.post.wood ? (braces.find((b) => b.id === lat.braceSize) ?? braces.find((b) => b.id === '4x4') ?? braces[0]!).A : fmu.post.steel!.sec.A;
          const braceE = fmu.post.wood ? fmu.post.wood.E : STEEL_E * 1000;
          const analyzeWith = (beam: FrameMember, height = h): FrameAnalysis => analyzeFrame({ bays, bayWidth, height, leg: a, post: postMember, beam, brace: { E: braceE, A: braceA } });
          const d = demandOf(l.id);
          const long = l.direction === 'longitudinal';
          const eaveD = fmu.beamInfo?.d ?? null;
          const gr = gravity[l.id];
          // The gable end frame: its top member is the end beam, chosen (lightest that passes) with the frame forces of this beam's own stiffness.
          let endBeam: EndBeamChoice | null = null;
          let gableDead = 0;
          if (!long && endBase && gl) {
            if (!gableDone) {
              const unit: Gravity = { D: 1, S: 0, Lr: 0 };
              run.endBeam = selectEndBeam(endCandsOf(fmu), endBase, { analyze: (m, depth) => analyzeWith(m, eaveD === null ? h : h + eaveD - depth), cases: frameCases(d.seismicAsd, d.windAsd, seismic?.SDS ?? 0, unit, unit) });
              gableDone = true;
              const dead = gl.wallPlf + (run.endBeam?.beam.weightPlf ?? 0);
              if (bays > 1) run.gablePostItems = gablePostItems(fmu.post.wood ? { wood: fmu.post.wood } : { steel: fmu.post.steel! }, gableHeight(run.endBeam, fmu), (dead * bayWidth) / 12, bayWidth, sheathedWalls ? gl.windPsf : 0);
            }
            endBeam = run.endBeam;
            gableDead = gl.wallPlf + (endBeam?.beam.weightPlf ?? 0);
          }
          // The gable end frame stands under its own beam: a shallower end beam than the eave beam makes the posts taller (the truss seat is one level on every wall).
          const hl = endBeam && eaveD !== null ? h + eaveD - endBeam.beam.d : h;
          const analysis: FrameAnalysis = endBeam?.analysis ?? analyzeWith(endBeam ? endBeam.beam.member : fmu.beam);
          // The gravity bending of the beam at the brace point and at midspan, as a fraction of its peak (the beam spans the bay of this line).
          const shape = fmu.gravity ? gravityMomentShape({ ...fmu.gravity, L: bayWidth }, a) : undefined;
          const postG: Gravity = long ? { D: (gr.D * bayWidth) / 12, S: (gr.S * bayWidth) / 12, Lr: (gr.Lr * bayWidth) / 12 } : { D: (gableDead * bayWidth) / 12, S: 0, Lr: 0 };
          const lineG: Gravity = long ? { D: (gr.D * l.length) / 12, S: (gr.S * l.length) / 12, Lr: (gr.Lr * l.length) / 12 } : { D: (gableDead * l.length) / 12, S: 0, Lr: 0 };
          const cases = frameCases(d.seismicAsd, d.windAsd, seismic?.SDS ?? 0, postG, lineG);
          let items: FrameLine['items'];
          let gusset: string[];
          let braceLabel: string;
          let braceForce: number;
          let combo: string;
          let braceGeo: { t: number; d: number };
          let gussetGeo: { thickness: number; length: number; width: number };
          let detail: BraceDrawing;
          if (fmu.post.wood) {
            const wb = fmu.woodBeam;
            // The gable end beam is checked separately (gableEnd.ts): the frame only needs its width, specific gravity and stiffness for the gusset bolts.
            const eb = endBeam?.beam.kind === 'wood' ? endBeam.beam : null;
            const r = designWoodFrame({
              analysis,
              cases,
              post: fmu.post.wood,
              beam: eb ? { S: 1, Fb: 1, label: eb.label, gravityPerLb: 0, G: eb.G, E: eb.member.E, A: eb.member.A } : wb ? { S: wb.S, Fb: wb.Fb * wb.sizeFactor(bayWidth / 12), label: wb.label, gravityPerLb: fmu.gravityPerLb, G: wb.G, E: wb.E, A: wb.A, ...(shape ? { shape } : {}) } : null,
              beamCheck: !eb,
              braceSize: lat.braceSize,
              braces,
              boltDiameter: walls.postBeam.boltDiameter,
              beamWidth: eb?.b ?? wb?.b ?? fmu.post.wood.t,
            });
            items = r.items;
            gusset = r.gusset;
            braceLabel = r.brace.label;
            braceForce = r.braceForce;
            combo = r.combo;
            braceGeo = { t: r.brace.t, d: r.brace.d };
            detail = 'side-plates';
            gussetGeo = { thickness: SIDE_PLATE_T, length: r.plateLength, width: r.brace.d };
          } else {
            const sb = fmu.steelBeam!;
            const r = designSteelFrame({
              analysis,
              cases,
              post: fmu.post.steel!,
              beam: endBeam ? null : { label: sb.label, Mc: sb.flexure(Math.min(g.trussSpacing, bayWidth)).Mc, gravityPerLb: fmu.gravityPerLb, ...(shape ? { shape } : {}) },
              beamMember: endBeam?.beam.steel ?? sb,
              braceSize: lat.braceSize,
              gradeId: walls.postBeam.steel.grade,
              detail: lat.braceDetail === 'knife' ? 'knife' : 'direct',
            });
            items = r.items;
            gusset = r.gussetText;
            braceLabel = r.brace.label;
            braceForce = r.braceForce;
            combo = r.combo;
            braceGeo = { t: r.brace.H, d: r.brace.H };
            detail = r.detail;
            gussetGeo = r.gusset ? { thickness: r.gusset.tg, length: r.gusset.Lw, width: r.gusset.plateWidth } : { thickness: 0, length: 0, width: 0 };
          }
          const Ie = seismic?.Ie ?? 1;
          const limit = allowableDrift(hl, Ie);
          const rho = forces[l.direction].rho;
          const sdcHigh = !!seismic && ['D', 'E', 'F'].includes(seismic.sdc);
          const allowable = system?.momentFrame && sdcHigh ? limit.limit / rho : limit.limit;
          let drift: FrameLine['drift'] = null;
          if (seismic && d.E > 0) {
            const dxe = analysis.driftPerLb * (d.E / rho);
            const dx = ((system?.Cd ?? 1) * dxe) / Ie;
            drift = { deltaXe: dxe, deltaX: dx, allowable };
            items.push({ id: 'frame-drift', label: 'Story drift Cd delta_xe / Ie (ASCE 7-22 12.8.6, Table 12.12-1)', ratio: dx / allowable, combo: 'E (rho = 1)', detail: `${trimNumber(dx, 3)} in (delta_xe ${trimNumber(dxe, 3)} in, frame analysis) against ${trimNumber(allowable, 2)} in (${limit.ratio} hsx${system?.momentFrame && sdcHigh ? ' / rho, 12.12.1.1' : ''}, Risk Category ${limit.riskCategory})` });
          }
          const governsSeis = d.seismicAsd >= d.windAsd;
          d.governs = d.E <= 0 && d.W <= 0 ? 'none' : governsSeis ? 'seismic' : 'wind';
          if (hasLateral) {
            run.frameLines.push({
              line: l.id,
              name: l.name,
              analysis,
              portalBraceForce: portalBraceForce(hl, a, bays),
              brace: { label: braceLabel, force: braceForce, combo },
              items,
              gusset,
              drift,
              windDrift: analysis.driftPerLb * d.W,
              serviceDrift: d.W > 0 ? serviceDriftOf(analysis.driftPerLb * d.W, hl, lat.windDriftRatio) : null,
              ok: items.every(itemOk),
            });
          }
          run.lateral.push({ line: l, E: d.E, W: d.W, points: analysis.base.map((b) => ({ s: pos[Math.round(b.s / bayWidth)] ?? b.s, h: b.h, v: b.v, kind: 'post' as const })), sillAsLine: false });
          // The members of this line as the 3D view draws them: the braces and their plates are in the plane through their centre lines.
          const dims = postBeamDims(wd, walls, fmu.post.wood ? { t: fmu.post.wood.t, w: fmu.post.wood.w } : { t: fmu.post.steel!.H, w: fmu.post.steel!.H }, fmu.beamInfo ? { b: fmu.beamInfo.b, d: fmu.beamInfo.d } : null);
          // Outside faces of the posts and of the beams are flush at the corners, so the posts and the beams have different centre lines when their sizes differ.
          // The braces and their plates are drawn on the centre plane of the BEAM they frame into; the foot of the brace lands within the face of the post
          // (the offset is held within the post when the beam is wider than the post; the eccentricity to the centre of the post is (post - beam) / 2).
          const beamAcross = long ? dims.beamB : (endBeam?.beam.b ?? dims.beamB);
          const postAcross = long ? dims.postT : dims.postW;
          const wanted = beamAcross / 2;
          const offset = postAcross >= braceGeo.t ? Math.min(wanted, postAcross - braceGeo.t / 2) : wanted;
          const plane: FramePlane = long
            ? { offset, postHalf: dims.postW / 2, endInset: dims.postW / 2, postAcross, beamAcross, beamDepth: dims.beamD, postCentre: dims.postT / 2 }
            : { offset, postHalf: dims.postT / 2, endInset: dims.postT / 2, postAcross, beamAcross, beamDepth: endBeam?.beam.d ?? dims.beamD, postCentre: dims.postW / 2 };
          run.bracing.push(...frameBracing(l, pos, hl, a, { material, detail, brace: braceGeo, gusset: gussetGeo, clearance: GUSSET_CLEARANCE, plane }));
        }
        return run;
      };
      // Order of the search: the gravity post and beam first. When only the beam dependent checks fail (the beam, and the brace connections to
      // it), the next heavier beams of the gravity candidate list (same material and shape, passing the gravity checks) are tried with that post
      // before a heavier post: a post is heavier and dearer than the same weight of beam, and the knee brace moment goes into the beam.
      // Larger posts follow while a post fails its own checks (sway column, brace connections to the post, drift, gable end posts). Of all the
      // combinations that pass, the one with the least weight of post and beam per bay is used (ties: the lighter post). A post the user fixed
      // is the only post tried; its beam may still be upsized (and is reported).
      const postList = largerPosts(fm, walls);
      const beamList = heavierBeams(fm, wd);
      const bayLb = (c: Frames): number => {
        const post = c.post.steel ? (c.post.steel.weightPlf * walls.postBeam.postHeight) / 12 : (c.post.wood!.A / 144) * (walls.postBeam.postHeight / 12) * 62.4 * c.post.wood!.G * 1.12;
        return post + (c.beamInfo?.plf ?? 0) * (postSpacing / 12);
      };
      interface Cand {
        fm: Frames;
        run: FrameRun;
        worst: number;
      }
      const assess = (c: Frames): { cand: Cand; postOk: boolean; allOk: boolean } => {
        const run = runWith(c);
        const postItems = [...run.frameLines.flatMap((f) => f.items.filter((i) => !BEAM_ITEM.test(i.id))), ...(run.gablePostItems ?? [])];
        return { cand: { fm: c, run, worst: Math.max(0, ...postItems.map((i) => i.ratio)) }, postOk: postItems.every(itemOk), allOk: run.frameLines.every((f) => f.items.every(itemOk)) && (run.gablePostItems ?? []).every(itemOk) };
      };
      let passing: (Cand & { lb: number }) | null = null;
      let firstPost: Cand | null = null;
      let closest: Cand | null = null;
      for (const post of postList) {
        // Heavier than the best combination so far even with the lightest beam: no use.
        if (passing && bayLb(post) >= passing.lb - 1e-9) continue;
        const r = assess(post);
        if (!r.postOk) {
          if (!firstPost && (!closest || r.cand.worst < closest.worst)) closest = r.cand;
          continue;
        }
        firstPost ??= r.cand;
        if (r.allOk) {
          if (!passing || bayLb(post) < passing.lb - 1e-9) passing = { ...r.cand, lb: bayLb(post) };
          continue;
        }
        for (const beam of beamList) {
          const c: Frames = { ...post, beam: beam.beam, woodBeam: beam.woodBeam, steelBeam: beam.steelBeam, gravityPerLb: beam.gravityPerLb, gravity: beam.gravity, beamInfo: beam.beamInfo };
          if (passing && bayLb(c) >= passing.lb - 1e-9) break;
          const t = assess(c);
          if (t.postOk && t.allOk) {
            passing = { ...t.cand, lb: bayLb(c) };
            break;
          }
        }
      }
      let best: Cand = passing ?? firstPost ?? closest!;
      // Nothing passes (a post the user fixed that fails its own checks, or none large enough): the beam is still the lightest of the list whose own checks pass, so the report shows the post's failure and not the beam's.
      if (!passing) {
        const beamOk = (r: FrameRun): boolean => r.frameLines.every((f) => f.items.filter((i) => BEAM_ITEM.test(i.id)).every(itemOk));
        if (!beamOk(best.run)) {
          for (const beam of beamList) {
            const t = assess({ ...best.fm, beam: beam.beam, woodBeam: beam.woodBeam, steelBeam: beam.steelBeam, gravityPerLb: beam.gravityPerLb, gravity: beam.gravity, beamInfo: beam.beamInfo }).cand;
            if (beamOk(t.run)) {
              best = t;
              break;
            }
          }
        }
      }
      const chosenRun = best.run;
      frameLines.push(...chosenRun.frameLines);
      framePost = best.fm.post.wood?.label ?? best.fm.post.steel?.label ?? '';
      const fp = best.fm.post;
      framePostSize = fp.wood ? { t: fp.wood.t, w: fp.wood.w } : { t: fp.steel!.H, w: fp.steel!.H };
      const bi = best.fm.beamInfo;
      frameBeam = bi?.label ?? null;
      frameBeamSize = bi ? { b: bi.b, d: bi.d } : null;
      frameBeamPlf = bi?.plf ?? null;
      frameBeamChanged = !!bi?.changed;
      fixedPost = fixedPostReport(walls, material === 'steel', framePost, [...chosenRun.frameLines.flatMap((f) => f.items), ...(chosenRun.gablePostItems ?? [])]);
      if (fixedPost) notes.push(fixedPost.note);
      gableEnd = buildGableEnd(chosenRun.endBeam, chosenRun.gablePostItems, framePost, frameLines.filter((f) => f.line === 'front' || f.line === 'back').every((f) => f.ok), best.fm);
      for (const x of chosenRun.lateral) lateral[x.line.direction].push(x);
      bracing.push(...chosenRun.bracing);
      const gravityPost = fm.post.wood?.label ?? fm.post.steel?.label ?? '';
      if (framePost !== gravityPost) {
        notes.push(`Posts: the gravity design's ${gravityPost} posts are too light for racking or for the brace connections; the frames use ${framePost} posts (${best.worst > 1 ? 'the closest to passing: none in the list passes' : 'the lightest that passes'}).`);
      }
      if (frameBeamChanged && fm.beamInfo && bi) {
        notes.push(`Beams: gravity ${fm.beamInfo.label}; the frames need ${bi.label} (${trimNumber(bi.plf, 1)} plf, the gravity beam is ${trimNumber(fm.beamInfo.plf, 1)} plf): the knee brace moment on top of the gravity bending overstresses the gravity beam of the long walls, and the next heavier beam that passes the gravity checks was used (before a heavier post).`);
      }
      {
        const pd = postBeamDims(wd, walls, framePostSize, frameBeamSize);
        const eccLong = Math.abs(pd.postT - pd.beamB) / 2;
        if (eccLong > 1e-6) notes.push(`The outside faces of the posts and the beams are flush at the corners, so a ${trimNumber(pd.postT, 2)} in post and a ${trimNumber(pd.beamB, 2)} in beam have centre lines ${trimNumber(eccLong, 2)} in apart. The knee braces and their plates are drawn and designed on the centre plane of the beam; the foot of the brace is ${trimNumber(eccLong, 2)} in off the centre of the post, within its face. That eccentricity (brace force component x ${trimNumber(eccLong, 2)} in, a small out-of-plane moment on the post) is not included in the post checks.`);
      }
      notes.push(
        'Sizing order of the frames: the gravity post and beam first; when only the beam checks fail (beam bending with the knee brace moment, the brace connections to the beam), the next heavier beams of the gravity design (same material and shape) are tried before a heavier post; larger posts follow while a post fails its own checks. Of the combinations that pass, the least weight of post and beam per bay is used. A post fixed by the user is never changed, its beam may be.',
        'Beam under the knee brace moment: the frame moment adds to the gravity bending at the same section, taken at the post top (frame moment only), at the brace point (a from the post: the gravity moment there from the beam\'s own truss loads and weight, about 86% of the peak for a uniform load with a = 30 in on an 8 ft bay) and at midspan between the brace points (gravity peak with the frame moment there, linear between the brace points). Ratios are added (conservative); the beam is a simple span of the post spacing for gravity.',
        'Knee-braced frames: every post-to-beam corner of every wall line has a 45 degree knee brace (one each side of an interior post). The long walls resist the longitudinal load; the gable end walls are framed the same way (posts at the spacing chosen for the gable end walls in Walls & Beams, or the corner posts only, a beam at the eave, knee braces) and resist the transverse load, which the roof diaphragm brings to them. The gable end beam is designed on its own (see the gable end notes). The interior trusses need no knee braces.',
        'Frame model (2D frame solver of this app, per wall line): posts pinned at the base and to the beam, a continuous beam, braces pinned at both ends. The portal method (each brace carries sqrt(2) F h / (2 n a)) is shown as a hand check; the solver gives larger forces in the end braces of multi-bay lines.',
        material === 'steel'
          ? lat.braceDetail === 'knife'
            ? 'Steel, knife plate detail: square HSS braces slotted over an A36 knife plate at each end, welded across the face of the post and of the beam (AISC 360-22). The plates are in the plane through the centre lines of the post and the beam; the wall of the post under the plate is checked (wall plastification, AISC 360-10 Table K1.2). The steel posts and beam are those of the Walls & Beams design.'
            : 'Steel, direct weld detail: square HSS braces cut on the face of the post and of the beam and fillet welded all round, an HSS-to-HSS T/Y connection (AISC 360-22 Chapter K, K3 and K5). Use the knife plate detail for a bolted or field-fitted brace, or when the post wall is too thin for a direct weld. The steel posts and beam are those of the Walls & Beams design.'
          : 'Wood: braces bolted between two 1/4 in steel side plates (gussets) that are bolted to the post and the beam, one plate on each face (NDS 2024). The posts and beam are those of the Walls & Beams design.',
      );
      unverified.push(
        material === 'steel'
          ? `Steel posts are checked by the effective length method (AISC 360-22 Appendix 7) as sway columns with K = 2.0 in the wall plane over the post below the knee (Commentary Table C-A-7.1 case f: pinned base, the knee held against rotation by the rigid triangle of post stub, brace and beam, translation free; the sway buckling load of that column agrees with the story P_e,story of Appendix 8) and B2 from the frame drift (Appendix 8, R_M 0.85, alpha 1.6); the notional load of Appendix 7 for gravity-only combinations is not applied. ${lat.braceDetail === 'knife' ? 'The knife plate buckling length (2 in clearance, K = 1.2) is an assumption, not a code value; the wall plastification under the plate is AISC 360-10 Table K1.2 (K1-12), checked against the 360-10 text only (the 2016 edition refers plates on rectangular HSS to Chapter J; the 2022 text was not available). ' : 'The direct weld uses AISC 360-16 Table K3.2 and K5 (checked against the 2016 text; the 2022 numbering is the same for these tables, not verified); the end distance limit of Table K3.2A and the chord stress at the joint (U) are approximate here. '}The brace end is at the beam underside (z = the post height), the centre line to centre line leg of the frame model.`
          : 'Wood posts are checked as sway columns with Ke = 2.4 over the post below the knee (NDS Appendix G Table G1, recalled: not verified online).',
      );
    }
  }

  // Diaphragm: unit shear at the supporting lines.
  const diaphragm: DiaphragmCheck[] = [];
  if (hasLateral) {
    const roofG = getLumber(walls.stud.lumber).G ?? 0.42;
    const sg = specificGravityFactor(roofG);
    for (const dir of DIRECTIONS) {
      const f = forces[dir];
      const span = dir === 'transverse' ? g.length : g.span;
      const depth = dir === 'transverse' ? g.span : g.length;
      const depthFt = depth / 12;
      const vSeis = (0.7 * f.Fpx) / 2 / depthFt;
      const vWind = (0.6 * f.windDiaphragm) / 2 / depthFt;
      const loadCase = dir === 'transverse' ? 1 : 3;
      const options = DIAPHRAGM_NAILING.filter((n) => n.blocked === (lat.diaphragm === 'blocked'));
      const evalN = (n: (typeof DIAPHRAGM_NAILING)[number]) => {
        const v = (loadCase === 1 ? n.vCase1 : n.vOther) * sg;
        return { n, v, rS: vSeis / (v / ASD_SEISMIC), rW: vWind / (v / ASD_WIND) };
      };
      const evals = options.map(evalN);
      const pick = evals.find((e) => e.rS <= 1 + 1e-9 && e.rW <= 1 + 1e-9) ?? evals[evals.length - 1]!;
      const aspect = span / depth;
      const aspectLimit = lat.diaphragm === 'blocked' ? DIAPHRAGM_ASPECT.blocked : DIAPHRAGM_ASPECT.unblocked;
      const items: DiaphragmCheck['items'] = [];
      if (f.Fpx > 0) items.push({ id: 'dia-seismic', label: 'Roof diaphragm unit shear, seismic (SDPWS 4.2, v / 2.8)', ratio: pick.rS, combo: '0.7 Fpx', detail: `${trimNumber(vSeis, 0)} plf (Fpx ${lb(f.Fpx)}, half to each end over ${trimNumber(depthFt, 1)} ft) against ${trimNumber(pick.v / ASD_SEISMIC, 0)} plf` });
      if (f.windDiaphragm > 0) items.push({ id: 'dia-wind', label: 'Roof diaphragm unit shear, wind (SDPWS 4.2, v / 2.0)', ratio: pick.rW, combo: '0.6 W', detail: `${trimNumber(vWind, 0)} plf against ${trimNumber(pick.v / ASD_WIND, 0)} plf` });
      items.push({ id: 'dia-aspect', label: 'Diaphragm aspect ratio L / W (SDPWS Table 4.2.4)', ratio: aspect / aspectLimit, detail: `${trimNumber(aspect, 2)} against ${aspectLimit}:1 (${lat.diaphragm})` });
      diaphragm.push({ direction: dir, span, depth, vSeismic: vSeis, vWind, loadCase, nailing: `7/16 in sheathing, ${pick.n.label}`, vNominal: pick.v, allowableSeismic: pick.v / ASD_SEISMIC, allowableWind: pick.v / ASD_WIND, aspect, aspectLimit, items, ok: items.every(itemOk) });
    }
    notes.push(
      `Roof diaphragm: flexible (ASCE 7-22 12.3.1.1, light-frame wood), each wall line takes half the diaphragm force in its direction (tributary area). 7/16 in sheathing with 8d common nails on 2x framing, ${lat.diaphragm} (SDPWS 2021 Tables 4.2A / 4.2C, load case 1 for the transverse direction and 3 for the longitudinal, with the panels' long edges across the trusses). Seismic: Fpx = V within 0.2 to 0.4 SDS Ie W (12.10.1.1), rho = 1.`,
    );
  }

  // The gable wall and the end beam bear on the gable end posts: their weight is dead load of the gable lines (post tributary lengths).
  if (gableEnd?.beam && gl) {
    const plf = gl.wallPlf + gableEnd.beam.weightPlf;
    for (const id of ['front', 'back'] as const) gravity[id] = { ...gravity[id], D: gravity[id].D + plf };
  }

  if (gableEnd && gl) {
    notes.push(
      `Gable end walls: ${gableEnd.text}`,
      `Gable end posts are spaced evenly between the corner posts, the count rounded up so no bay is wider than the spacing. They carry the gable wall (${gl.wallPsf} psf, the walls input wall weight, over the ${trimNumber(gl.areaSqFt, 1)} sq ft triangle above the eave, rise ${trimNumber(gl.rise / 12, 1)} ft = ${lb(gl.weightLb)}) and the end beam; the end beam spans a bay as a simple span, with the knee brace moment, axial force and brace shear added for the frame, and out-of-plane wind as a girt${gl.windPsf > 0 ? ` (${gl.windPsf} psf, ${trimNumber(gl.tributaryFt, 1)} ft of wall, ${sheathedWalls ? 'half the post height below the beam and a quarter of the gable rise above it' : 'a quarter of the gable rise above it: the wall below is open'}; the C&C pressure is the one computed for the long-wall post spacing)` : ''}.`,
      'The end beam is the lightest of the long-wall beam candidates (same material and connection) that passes; its underside is on the post tops. The connection of the end beam to the posts, the beam splice and any gable stud framing above the beam are not designed. The roof diaphragm is not credited with bracing the beam out of plane.',
    );
    if (gableEnd.mode === 'none' && !stud) notes.push(`Corner posts only: the gable end frame is one bay${seismic && ['D', 'E', 'F'].includes(seismic.sdc) ? ' (fewer than two bays of perimeter framing on a side: rho = 1.3 in SDC D to F, 12.3.4.2)' : ''}.`);
  }

  // Wind base shear not delivered by the diaphragm goes into the walls facing the wind.
  const windRemainder = Object.fromEntries(DIRECTIONS.map((d) => [d, Math.max(0, forces[d].windBase - forces[d].windDiaphragm)])) as Record<LateralDirection, number>;
  const reactions = baseReactions({ g, lines, gravity, interior, upliftPlf, posts: postPos, lateral, windRemainder });

  // Response summary.
  const computed: Record<LateralDirection, number> = { transverse: 0, longitudinal: 0 };
  const driftIn: Record<LateralDirection, number> = { transverse: 0, longitudinal: 0 };
  for (const dir of DIRECTIONS) {
    const ls = linesOf(lines, dir);
    let K = 0;
    for (const l of ls) {
      const d = demandOf(l.id);
      const sw = shearWalls.find((s) => s.line === l.id);
      const fr = frameLines.find((f) => f.line === l.id);
      if (sw?.drift && sw.drift.deltaXe > 0) K += d.E / forces[dir].rho / sw.drift.deltaXe;
      else if (fr && fr.analysis.driftPerLb > 0) K += 1 / fr.analysis.driftPerLb;
      const dx = sw?.drift?.deltaX ?? fr?.drift?.deltaX ?? (sw?.windDrift ?? fr?.windDrift ?? 0);
      driftIn[dir] = Math.max(driftIn[dir], dx);
    }
    if (seismic && K > 0) computed[dir] = 2 * Math.PI * Math.sqrt(seismic.weight / (K * G_ACC));
  }
  const response = {
    periodS: Math.max(forces.transverse.T, forces.longitudinal.T),
    computedPeriodS: computed,
    driftIn,
    source: seismic ? ('seismic' as const) : wind ? ('wind' as const) : ('none' as const),
  };

  // Notes on the loads.
  if (seismic && system) {
    for (const dir of DIRECTIONS) {
      const f = forces[dir];
      notes.push(`Seismic, ${dir}: Ta ${f.T.toFixed(3)} s, Cs ${f.Cs.toFixed(4)}${seismic.sdc === 'A' ? ' (SDC A: 0.01 W, 1.4.2)' : ''}, V = Cs W = ${lb(f.V)} (W ${lb(seismic.weight)}). ${f.rhoReason}`);
    }
    if (!system.permitted) notes.push(`NOT PERMITTED: ${system.permission}`);
    notes.push(`Omega0 = ${system.Omega0} applies to collectors and their connections in SDC C to F (12.10.2.1)${system.Omega0 >= 2.5 ? '; ASCE 7-22 Table 12.2-1 footnote b allows subtracting 1/2 with a flexible diaphragm (not taken)' : ''}.`);
  }
  if (wind) notes.push(`Wind: ${lb(wind.diaphragm.transverse)} transverse and ${lb(wind.diaphragm.longitudinal)} longitudinal on the roof diaphragm (nominal W, ASD 0.6 W); base shear ${lb(wind.baseShear.transverse)} and ${lb(wind.baseShear.longitudinal)}.`);
  if (frames && wind) {
    const sd = frameLines.filter((f) => f.serviceDrift);
    const over = sd.filter((f) => !f.serviceDrift!.ok);
    const worstSd = sd.reduce<FrameLine | null>((a, f) => (!a || f.serviceDrift!.ratio > a.serviceDrift!.ratio ? f : a), null);
    notes.push(
      `Wind drift (serviceability, a warning and not a sizing check): ${WIND_SERVICE_FACTOR} x the strength-level wind W, about the 10 year wind (IBC Table 1604.3 footnote f; ASCE 7-22 Appendix C Commentary CC.1.2 allows 10 to 100 year winds for drift), through the frame, against h / ${trimNumber(lat.windDriftRatio ?? WIND_DRIFT_RATIO_DEFAULT, 0)} (the range of past practice for frames is h / 600 to h / 400; set the limit with windDriftRatio). ${worstSd ? `Worst line: ${worstSd.name}, ${worstSd.serviceDrift!.text}` : ''}${over.length > 0 ? ` Over the limit on ${over.map((f) => f.name).join(', ')}: more or longer braces, a stiffer post or a higher limit.` : ''} The drift under the unfactored wind W of each line is also given (windDrift, strength level, for reference only).`,
    );
    unverified.push(`The serviceability wind factor ${WIND_SERVICE_FACTOR} and the drift limits h / 600 to h / 400 are from secondary sources (IBC 1604.3 footnote f for components and cladding, read across to frame drift; the ASCE 7-22 Appendix C text was not available); the limit is a design choice.`);
  }
  if (!hasLateral) notes.push('No wind or seismic demand: only the gravity reactions are given.');
  unverified.push(
    'ASCE 7-22 Table 12.2-1 rows were checked against ASCE 7-05 and ASCE 7-16 transcriptions and secondary ASCE 7-22 sources; the 7-22 table text itself was not available (the timber-frame row is not confirmed for 7-22).',
    'SDPWS 2021 Table 4.3A nominal values and Ga were taken from the SDPWS 2015 table (Column B = the 2021 single nominal value) and cross-checked with a transcription of the 2021 table; the 2021 standard text was not available.',
  );

  const gableItems = hasLateral && gableEnd ? [...(gableEnd.beam?.items ?? []), ...(gableEnd.posts?.items ?? [])] : [];
  const allItems = [...shearWalls.flatMap((s) => s.items), ...frameLines.flatMap((f) => f.items), ...gableItems, ...diaphragm.flatMap((d) => d.items)];
  const checksOk = allItems.every(itemOk) && (frames ? !hasLateral || frameLines.length > 0 : true);
  const ok = checksOk && (system ? system.permitted : true);
  const holdDowns = shearWalls.flatMap((s) => s.holdDowns);
  const summary = !hasLateral
    ? 'No wind or seismic loads yet: nothing to check.'
    : summaryText(ok, frames, shearWalls, frameLines, system, allItems, [...(gableEnd?.advice ?? []), ...(fixedPost && !fixedPost.ok ? [fixedPost.note] : [])]);
  return {
    wallSystem: g.wallSystem,
    material,
    kind: frames ? 'knee-braced-frames' : 'shear-walls',
    system,
    forces,
    lines,
    demand: demands,
    shearWalls,
    frames: frameLines,
    gableEnd,
    diaphragm,
    framePost: framePost || null,
    framePostSize,
    frameBeam,
    frameBeamSize,
    frameBeamPlf,
    frameBeamChanged,
    fixedPost,
    holdDowns,
    baseReactions: reactions.merged,
    reactionsByDirection: reactions.byDirection,
    bracing,
    response,
    notes,
    unverified,
    ok,
    summary,
  };
}

function summaryText(ok: boolean, frames: boolean, sw: ShearWallLine[], fl: FrameLine[], system: LateralDesign['system'], items: { ratio: number; label: string }[], advice: string[]): string {
  const worst = items.reduce<{ ratio: number; label: string } | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  const pct = worst ? `${Number.isFinite(worst.ratio) ? Math.round(worst.ratio * 100) : 'over 999'}%` : '';
  const sys = system ? ` ${system.row} R ${system.R}.` : '';
  if (system && !system.permitted) return `The seismic system is not permitted here: ${system.permission}`;
  if (frames) {
    const b = fl[0];
    return ok
      ? `Knee-braced frames pass (${pct}, governed by: ${worst?.label ?? ''}); braces ${b?.brace.label ?? ''}.${sys}`
      : `Knee-braced frames fail: ${worst?.label ?? ''} at ${pct}.${sys}${advice.length ? ` ${advice.join(' ')}` : ''}`;
  }
  const nail = Math.min(...sw.map((s) => s.nailSpacing));
  return ok
    ? `Shear walls pass with edge nails at ${nail} in (${pct}, governed by: ${worst?.label ?? ''}).${sys}`
    : `Shear walls fail: ${worst?.label ?? ''} at ${pct}.${sw.some((s) => s.minimumNailSpacing === null) ? ' No nailing in the table passes; use thicker sheathing, longer walls or fewer openings.' : ''}${sys}${advice.length ? ` ${advice.join(' ')}` : ''}`;
}
