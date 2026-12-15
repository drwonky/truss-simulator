/**
 * The building-level design of one design input, in the order the app works through it:
 *
 *   loads (wind, seismic) -> wall design (with the wind pressure on the studs and posts) -> lateral system
 *   -> connectors -> foundation
 *
 * Pure. The app (main.ts) and the report both call `designBuilding`, so the Lateral and Foundation tabs, the 3D view, the
 * PDF and the JSON show the same numbers. With wind and seismic both off the lateral design carries gravity only (D, S, Lr
 * reactions of the posts and wall lines), so the connectors and the foundation are still designed for the gravity loads.
 */
import type { AnalysisRun } from '@/analysis/types';
import type { BuildingExtras } from '@/render3d/sceneModel';
import type { BuildingGeometry, LoadVector, LoadsByType } from '@/building/contract';
import { designConnectors, type ConnectorDesign, type ConnectorOptions, type TrussBearing, type WoodSpecies } from '@/building/connectors';
import { designFoundation, normalizeFoundationInput, type FoundationInput, type FoundationResult } from '@/building/foundation';
import { designLateralSystem, lateralInputOf, type LateralDesign } from '@/building/lateral';
import { postSectionsFor } from '@/design/walls/posts';
import { steelBaseChoice, steelPostCandidates } from '@/design/walls/steelPostBeam';
import { defaultWallInput, wallLoads, type BuiltSpec, type WallDesign, type WallInput } from '@/design/walls';
import { defaultLateralInput, type LateralInput } from '@/loads';
import type { TrussModel } from '@/model/types';
import { isSteelSection, parseSteelSection } from '@/steel';
import { postBeamDims } from '@/building/wallPlane';
import type { SolarInput } from '@/solar';
import { resolveLateral, type LateralDesignInput, type LateralResolved } from './lateralDesign';

export interface BuildingDesignInput {
  templateId: string;
  params: LateralDesignInput['params'];
  loads: LateralDesignInput['loads'];
  walls?: WallInput;
  /** Wind and seismic (Loads tab); absent or off: gravity only. */
  lateral?: LateralInput;
  /** Foundation tab; absent: the defaults (gravel, 3000 psi, strip and spread footings). */
  foundation?: Partial<FoundationInput>;
  /** The solar array (Solar tab); its weight goes into the seismic weight. */
  solar?: SolarInput;
}

export interface BuildingDesign {
  resolved: LateralResolved;
  /** True when wind or seismic is on. */
  lateralOn: boolean;
  lateral: LateralDesign;
  /** The truss bearing reactions (uplift and lateral of one truss at each wall) the truss ties are designed for. */
  bearings: TrussBearing[];
  connectors: ConnectorDesign;
  foundation: FoundationResult;
  foundationInput: FoundationInput;
  /** The post the building is built with (one answer for the Walls tab, the report and the 3D view). */
  post: BuiltPost | null;
  /** The beam the building is built with (one answer, with the post: the Walls tab, the report and the 3D view). */
  beam: BuiltBeam | null;
  /** The post and the beam together, with what `withBuiltAssembly` needs; null for stud walls. */
  assembly: BuiltAssembly | null;
  /** Everything the 3D view draws of the building design. */
  extras: BuildingExtras;
  /** Roof seismic response for the shake animation; null when seismic is off. */
  response: { periodS: number; driftIn: { transverse: number; longitudinal: number } } | null;
}

/** The post of a post and beam building as it is built: the gravity post of the wall design, or the larger one the knee-braced frames need. */
export interface BuiltPost {
  /** Label of the post that is built, e.g. 'HSS 4x4x1/8' or '4x6'. */
  label: string;
  /** Outside size across the wall and along the wall, in. */
  t: number;
  w: number;
  /** The gravity design's post, and whether the lateral design replaced it with a larger one. */
  gravityLabel: string;
  upsized: boolean;
  /** The section label the lateral design reports (what `withBuiltPost` looks the post up by). */
  section: string;
  /** One line for the Walls tab and the report. */
  text: string;
}

/** The beam of the long walls as it is built: the gravity beam of the wall design, or the heavier one the knee-braced frames need. */
export interface BuiltBeam {
  /** Label of the beam that is built, e.g. 'HSS 2x6x12ga'. */
  label: string;
  /** Width across the wall and depth, in, and weight, plf. */
  b: number;
  d: number;
  plf: number;
  gravityLabel: string;
  /** True when the lateral design replaced the gravity beam with a heavier one. */
  upsized: boolean;
  /** One line for the Walls tab and the report. */
  text: string;
}

/** The post and the beam that are built. */
export interface BuiltAssembly {
  post: BuiltPost;
  beam: BuiltBeam;
  /** True when the post or the beam differs from the gravity design's. */
  upsized: boolean;
  /** What `withBuiltAssembly` needs to show the wall design on the built post and beam. */
  spec: BuiltSpec;
}

/**
 * The one answer to 'which post and beam are built': `builtAssembly`. The post alone is `builtPost`.
 * The post: every consumer: every consumer (the Walls tab, the report, the 3D view, the base plates) reads this.
 * With wind or seismic on, the knee-braced frames may need a post larger than the gravity design's; with both off the gravity post is built.
 */
export function builtPost(wd: WallDesign | null, lateral: LateralDesign | null, walls: WallInput): BuiltPost | null {
  if (walls.option !== 'postBeam' || !wd) return null;
  const gravity = wd.postBeam?.recommended?.assembly.post.nominal ?? wd.steelPostBeam?.recommended?.assembly.post.label ?? null;
  const gd = postBeamDims(wd, walls);
  const gravityLabel = gravity ?? (walls.postBeam.system === 'steel' ? `HSS ${gd.postT}x${gd.postW}` : `${gd.postT}x${gd.postW}`);
  const frame = lateral?.framePost && lateral.framePostSize ? lateral : null;
  // The wood frame post is named by its section label (species and grade); the nominal size is what people read.
  const frameNominal = frame ? postSectionsFor(walls.postBeam.postSpecies).find((p) => p.label === frame.framePost)?.nominal : undefined;
  const label = frameNominal ?? frame?.framePost ?? gravityLabel;
  const size = frame?.framePostSize ?? { t: gd.postT, w: gd.postW };
  const upsized = !!frame && label !== gravityLabel;
  const text = upsized
    ? `Post: ${label} (gravity alone needs ${gravityLabel}; the knee-braced frames need ${label} for racking and the brace connections; see Lateral).`
    : `Post: ${label}${frame ? ' (the gravity post also passes the knee-braced frames)' : ''}.`;
  return { label, t: size.t, w: size.w, gravityLabel, upsized, section: frame?.framePost ?? '', text };
}

/**
 * The one answer to 'which post and beam are built': every consumer (the Walls tab, the report, the 3D view, the base plates, the beam connection) reads this.
 * With wind or seismic on, the knee-braced frames may need a post larger and a beam heavier than the gravity design's; with both off the gravity ones are built.
 */
export function builtAssembly(wd: WallDesign | null, lateral: LateralDesign | null, walls: WallInput): BuiltAssembly | null {
  const post = builtPost(wd, lateral, walls);
  if (!post || !wd) return null;
  const rec = wd.postBeam?.recommended?.assembly.beam ?? wd.steelPostBeam?.recommended?.assembly.beam ?? null;
  const gb = postBeamDims(wd, walls);
  const gLabel = rec?.label ?? 'the gravity beam';
  const gPlf = wd.postBeam?.recommended ? wd.postBeam.recommended.assembly.beam.weight * 12 : (wd.steelPostBeam?.recommended?.assembly.beam.weightPlf ?? 0);
  const frame = lateral?.frameBeam && lateral.frameBeamSize ? lateral : null;
  const upsized = !!frame && frame.frameBeamChanged;
  const label = upsized ? frame!.frameBeam! : gLabel;
  const size = upsized ? frame!.frameBeamSize! : { b: gb.beamB, d: gb.beamD };
  const plf = upsized ? (frame!.frameBeamPlf ?? gPlf) : gPlf;
  const text = upsized
    ? `Beam: ${label} (gravity alone needs ${gLabel}; the knee-braced frames need ${label} for the brace moment on top of the gravity bending; see Lateral).`
    : `Beam: ${label}${frame ? ' (the gravity beam also passes the knee-braced frames)' : ''}.`;
  const beam: BuiltBeam = { label, b: size.b, d: size.d, plf, gravityLabel: gLabel, upsized, text };
  const spec: BuiltSpec = { section: post.section, gravityLabel: post.gravityLabel, ...(upsized ? { beam: { label, gravityLabel: gLabel } } : {}) };
  return { post, beam, upsized: post.upsized || upsized, spec };
}

/** The nominal wind pressure on the wall (psf) for the studs and posts, or null when wind is off. Needs the geometry only, not the wall design. */
export function windPressureOf(truss: TrussModel, input: BuildingDesignInput): number | null {
  const r = resolveBuilding(truss, input);
  return r?.demand.wind?.wallPressurePsf ?? null;
}

function resolveBuilding(truss: TrussModel, input: BuildingDesignInput): LateralResolved | null {
  return resolveLateral(truss, { ...input, lateral: input.lateral ?? defaultLateralInput() });
}

/** DF-SP or SPF-HF connector table column of a lumber id of the wall design. */
export function speciesOf(lumberId: string): WoodSpecies {
  return /^(spf|hem)/i.test(lumberId) ? 'SPF-HF' : 'DF-SP';
}

const vec = (fx: number, fy: number, fz: number): LoadVector => ({ fx: Math.abs(fx) < 1e-6 ? 0 : fx, fy, fz: Math.abs(fz) < 1e-6 ? 0 : fz });

/**
 * Truss bearing reactions of ONE truss per ASCE 7 load type, from the combinations of the analysis (the reactions are
 * linear in the cases): D from 'D', S from 'D + S' less D, Lr from 'D + Lr' less D, L likewise, and W from the 0.6D + 0.6W
 * combination (the wind variant with the largest uplift). Forces on the wall, fz positive up (uplift positive). The vertical
 * seismic effect Ev is carried in the D factor of the connector combinations, so there is no E here.
 */
export function trussBearingsOf(run: AnalysisRun, truss: TrussModel, geometry: BuildingGeometry): TrussBearing[] {
  const loads = wallLoads(run, truss);
  if (loads.length === 0) return [];
  const find = (labels: string[]) => run.combos.find((c) => c.outcome.ok && labels.includes(c.combo.label));
  const dCombo = find(['D']);
  const diff = (a: ReturnType<typeof find>, node: string): LoadVector => {
    const ra = a?.reactions.find((r) => r.node === node);
    const rd = dCombo?.reactions.find((r) => r.node === node);
    return ra ? vec(0, 0, -(ra.ry - (rd?.ry ?? 0))) : vec(0, 0, 0);
  };
  const winds = run.combos.filter((c) => c.outcome.ok && c.combo.terms.length === 2 && c.combo.terms[0]?.type === 'D' && c.combo.terms[0].factor === 0.6 && c.combo.terms[1]?.type === 'W');
  const out: TrussBearing[] = [];
  const first = loads[0]!;
  const last = loads[loads.length - 1]!;
  const wallSpan = last.x - first.x;
  loads.forEach((w, i) => {
    const kind = loads.length === 1 ? 'wall' : i === 0 ? 'left' : i === loads.length - 1 ? 'right' : `interior-${i}`;
    const rd = dCombo?.reactions.find((r) => r.node === w.node);
    const set: LoadsByType = {};
    // Only wind carries a horizontal reaction to the ties: the thrust of the gravity cases is a truss support matter, not a tie load.
    if (rd) set.D = vec(0, 0, -rd.ry);
    const L = find(['D + L']);
    if (L) set.L = diff(L, w.node);
    const Lr = find(['D + Lr']);
    if (Lr) set.Lr = diff(Lr, w.node);
    const S = find(['D + S']);
    if (S) set.S = diff(S, w.node);
    // Wind: the variant with the largest uplift at this bearing; W = (R - 0.6 D) / 0.6 with the 0.6D + 0.6W reaction R.
    let best: LoadVector | null = null;
    for (const c of winds) {
      const r = c.reactions.find((q) => q.node === w.node);
      if (!r) continue;
      const wz = -(r.ry - 0.6 * (rd?.ry ?? 0)) / 0.6;
      const wx = -(r.rx - 0.6 * (rd?.rx ?? 0)) / 0.6;
      if (!best || wz > best.fz) best = vec(wx, 0, wz);
    }
    if (best) set.W = best;
    // Plan position: the wall centre line near the face, over the first truss.
    const x = wallSpan > 0 ? ((w.x - first.x) / wallSpan) * (geometry.span - 3.5) + 1.75 : geometry.span / 2;
    out.push({ id: `truss-${kind}`, x, y: 1, loads: set, wallAlong: 'y' });
  });
  return out;
}

/** Connector options from the inputs and the designs. */
/** The truss bearing the connectors are designed for: steel or not, the bottom chord tube width and design wall (0.93 t), and the number of trusses along the wall. */
export function trussBearingInfo(truss: TrussModel, geometry: BuildingGeometry): NonNullable<ConnectorOptions['truss']> {
  const chord = truss.members.find((m) => m.role === 'bottomChord');
  const steel = !!chord && isSteelSection(chord.section);
  const sec = steel && chord ? parseSteelSection(chord.section) : null;
  return { steel, chordB: sec?.B ?? 0, chordT: sec ? 0.93 * sec.t : 0, count: Math.floor(geometry.length / Math.max(geometry.trussSpacing, 1e-6) + 1e-9) + 1 };
}

function connectorOptions(walls: WallInput, resolved: LateralResolved, lateral: LateralDesign, wd: WallDesign | null, fdn: FoundationInput, truss: TrussModel): ConnectorOptions {
  const seismic = resolved.demand.seismic;
  const stud = walls.option === 'stud';
  const material = resolved.geometry.wallMaterial;
  const opts: ConnectorOptions = {
    fc: fdn.fc,
    material,
    species: speciesOf(stud ? walls.stud.lumber : walls.postBeam.postSpecies),
    sdc: seismic?.sdc ?? 'B',
    ...(seismic ? { sds: seismic.SDS } : {}),
    truss: trussBearingInfo(truss, resolved.geometry),
  };
  if (!stud && material === 'wood') {
    const post = postSectionsFor(walls.postBeam.postSpecies).find((p) => p.label === lateral.framePost) ?? wd?.postBeam?.recommended?.assembly.post;
    if (post) opts.postNominal = post.nominal;
  }
  if (material === 'steel') {
    const chosen = steelPostCandidates(walls.postBeam.steel.grade).find((p) => p.label === lateral.framePost) ?? wd?.steelPostBeam?.recommended?.assembly.post;
    if (chosen) opts.steelPost = { H: chosen.sec.H, B: chosen.sec.B, tNom: chosen.sec.tNom, gradeId: chosen.gradeId };
    const base = steelBaseChoice(walls.postBeam.steel);
    const { anchorInstall, ...fixedBase } = base;
    opts.anchorInstall = anchorInstall;
    if (Object.keys(fixedBase).length > 0) opts.basePlate = fixedBase;
  }
  return opts;
}

/** The design of the lateral system, the connectors and the foundation. `wd` is the wall design made with the wind pressure of `windPressureOf`. */
export function designBuilding(truss: TrussModel, run: AnalysisRun, wd: WallDesign | null, input: BuildingDesignInput): BuildingDesign | null {
  const resolved = resolveBuilding(truss, input);
  if (!resolved) return null;
  const walls = input.walls ?? defaultWallInput();
  const fdnInput = normalizeFoundationInput(input.foundation);
  const lateralOn = !!(resolved.demand.wind || resolved.demand.seismic);

  // The post and beam eave height includes the designed beam depth (the demand above used the plain post height: the difference is a few inches).
  const beamDepth = walls.option === 'postBeam' ? (wd?.postBeam?.recommended?.assembly.beam.d ?? wd?.steelPostBeam?.recommended?.assembly.beam.d ?? 0) : 0;
  const geometry0: BuildingGeometry = beamDepth > 0 ? { ...resolved.geometry, eaveHeight: resolved.geometry.eaveHeight + beamDepth, ridgeHeight: resolved.geometry.ridgeHeight + beamDepth } : resolved.geometry;

  // The wind drift limit h / N is a Loads tab input; the walls input carries the older place of it.
  const driftRatio = input.lateral?.windDriftRatio ?? walls.lateral?.windDriftRatio;
  const wallsL: WallInput = driftRatio !== undefined ? { ...walls, lateral: { ...lateralInputOf(walls), windDriftRatio: driftRatio } } : walls;
  const lateral = designLateralSystem({ geometry: geometry0, demand: resolved.demand, walls: wallsL, wallDesign: wd });
  // A heavier beam of the knee-braced frames changes the depth the post height carries up to the eave (the connectors and the foundation see the built eave).
  const built = builtAssembly(wd, lateral, walls);
  const dDepth = built?.beam.upsized ? built.beam.d - beamDepth : 0;
  const geometry: BuildingGeometry = dDepth !== 0 ? { ...geometry0, eaveHeight: geometry0.eaveHeight + dDepth, ridgeHeight: geometry0.ridgeHeight + dDepth } : geometry0;
  const bearings = trussBearingsOf(run, truss, geometry);
  const opts = connectorOptions(walls, { ...resolved, geometry }, lateral, wd, fdnInput, truss);
  // Tube piers: the anchors' edge distance is half the form diameter. A fixed diameter is used as it is; otherwise the smallest edge distance
  // at which every connector passes (6, 9, then 12 in), which the foundation design turns into the form diameter.
  let connectors = designConnectors(lateral.baseReactions, bearings, opts);
  // A steel base finds its own smallest edge distance when none is given, so only the wood anchors step through the sizes; a fixed diameter gives the edge exactly.
  if (fdnInput.type === 'sonotube' && (fdnInput.tubeDiameter > 0 || opts.material === 'wood')) {
    const edges = fdnInput.tubeDiameter > 0 ? [fdnInput.tubeDiameter / 2] : [6, 9, 12];
    for (const edge of edges) {
      connectors = designConnectors(lateral.baseReactions, bearings, { ...opts, footingEdge: edge });
      if (connectors.ok) break;
    }
  }
  const seismic = resolved.demand.seismic;
  const foundation = designFoundation(fdnInput, lateral.baseReactions, connectors.connectors, geometry, { sdc: seismic?.sdc ?? 'B', SDS: seismic?.SDS ?? 0 });

  // Truss ties have no base reaction: give the 3D view a point for each bearing so it can place them.
  const tiePoints = bearings.map((b) => ({ id: b.id, x: b.x, y: b.y, kind: 'post' as const, loads: {} }));
  const eb = lateral.gableEnd?.beam;
  const post0 = built?.post ?? null;
  const extras: BuildingExtras = {
    ...(walls.option === 'postBeam' && post0 ? { framePost: { t: post0.t, w: post0.w } } : {}),
    ...(walls.option === 'postBeam' && built?.beam.upsized ? { frameBeam: { b: built.beam.b, d: built.beam.d } } : {}),
    ...(eb ? { endBeam: { width: eb.b, depth: eb.d, steel: eb.kind === 'steel' } } : {}),
    footings: foundation.shapes,
    footingDesigns: foundation.footings,
    reveal: foundation.input.reveal,
    bracing: lateral.bracing,
    connectors: connectors.connectors,
    reactions: { points: [...lateral.baseReactions.points, ...tiePoints], lines: lateral.baseReactions.lines },
  };
  const response = seismic ? { periodS: lateral.response.periodS, driftIn: lateral.response.driftIn } : null;
  const post = post0;
  return { resolved: { ...resolved, geometry }, lateralOn, lateral, bearings, connectors, foundation, foundationInput: fdnInput, post, beam: built?.beam ?? null, assembly: built, extras, response };
}
