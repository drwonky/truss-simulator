/**
 * From the app's design (truss model, template parameters, walls input and design) to the pure scene
 * input of sceneModel.ts. No WebGL here either.
 */
import type { TrussModel } from '@/model/types';
import type { TemplateParams } from '@/templates/types';
import { memberDepth } from '@/templates/common';
import { getSection } from '@/data';
import { buildingGeometry } from '@/building/geometry';
import type { WallDesign, WallInput } from '@/design/walls';
import { buildCutPieces, groupMembers } from '@/report/cuts';
import { isSteelSection, parseSteelSection } from '@/steel';
import { DEFAULT_POST_BEAM_STEEL, DEFAULT_POST_BEAM_WOOD, DEFAULT_STUD } from './sceneModel';
import type { PostBeamSpec, RoofStrip, SceneInput, StudWallSpec, TrussPiece, TrussSpec } from './sceneModel';

/** What the app feeds the 3D view after each recompute. */
export interface DesignFeed {
  truss: TrussModel;
  params: Partial<TemplateParams>;
  walls: WallInput;
  /** The wall design (for the sizes of the beam and posts); null when there is none. */
  wallDesign: WallDesign | null;
}

/** Thickness of a member across the truss, in: the dressed lumber breadth, or the steel tube width. */
function thicknessOf(section: string): number {
  if (isSteelSection(section)) return parseSteelSection(section).B;
  try {
    return getSection(section).b;
  } catch {
    return 1.5;
  }
}

function studSpec(walls: WallInput): StudWallSpec {
  try {
    const s = getSection(walls.stud.size);
    return { depth: s.d, thickness: s.b, spacing: walls.stud.spacing > 0 ? walls.stud.spacing : DEFAULT_STUD.spacing };
  } catch {
    return { ...DEFAULT_STUD };
  }
}

function postBeamSpec(design: WallDesign | null, walls: WallInput): PostBeamSpec {
  const wood = design?.postBeam?.recommended?.assembly;
  if (wood) return { postT: wood.post.t, postW: wood.post.w, beamB: wood.beam.b, beamD: wood.beam.d, steel: false };
  const steel = design?.steelPostBeam?.recommended?.assembly;
  if (steel) return { postT: steel.post.H, postW: steel.post.H, beamB: steel.beam.bw, beamD: steel.beam.d, steel: true };
  return { ...(walls.postBeam.system === 'steel' ? DEFAULT_POST_BEAM_STEEL : DEFAULT_POST_BEAM_WOOD) };
}

/** The trusses as boards: trimmed outlines of every piece, the top faces for the roof, and the plan origin. */
export function trussSpec(truss: TrussModel): TrussSpec {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const depthOfMember = new Map(truss.members.map((m) => [m.id, memberDepth(m.section)]));
  const pieces: TrussPiece[] = buildCutPieces({ truss, depthOf: (id) => depthOfMember.get(id) ?? 3.5, groups: groupMembers(truss) }).map((p) => ({
    id: p.id,
    memberIds: p.memberIds,
    role: p.role,
    steel: isSteelSection(p.section),
    thickness: thicknessOf(p.section),
    outline: p.outline.map((q) => ({ x: q.x, y: q.y })),
  }));
  const roofStrips: RoofStrip[] = [];
  for (const m of truss.members) {
    if (m.role !== 'topChord') continue;
    const a = node.get(m.start);
    const b = node.get(m.end);
    if (a && b) roofStrips.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, depth: depthOfMember.get(m.id) ?? 3.5 });
  }
  return { pieces, roofStrips, origin: originOf(truss) };
}

/** Plan x = 0 is the outside face of the left bearing; z = 0 of the wall top is the underside of the bottom chord at the bearing. */
function originOf(truss: TrussModel): { x: number; y: number } {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const sup = truss.supports.map((s) => ({ n: node.get(s.node), bw: s.bearingWidth })).filter((s): s is { n: NonNullable<typeof s.n>; bw: number } => s.n !== undefined);
  const bottom = truss.members.find((m) => m.role === 'bottomChord');
  const half = bottom ? memberDepth(bottom.section) / 2 : 0;
  if (!sup.length) return { x: Math.min(...truss.nodes.map((n) => n.x)), y: Math.min(...truss.nodes.map((n) => n.y)) - half };
  const left = sup.reduce((a, s) => (s.n.x < a.n.x ? s : a));
  return { x: left.n.x - left.bw / 2, y: Math.min(...sup.map((s) => s.n.y)) - half };
}

/** Span between the outside faces of the bearings, in; null when the truss has fewer than two supports. */
function spanOf(truss: TrussModel): number | null {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const sup = truss.supports.map((s) => ({ n: node.get(s.node), bw: s.bearingWidth })).filter((s): s is { n: NonNullable<typeof s.n>; bw: number } => s.n !== undefined);
  if (sup.length < 2) return null;
  const left = Math.min(...sup.map((s) => s.n.x - s.bw / 2));
  const right = Math.max(...sup.map((s) => s.n.x + s.bw / 2));
  return right - left;
}

export function sceneInputFromDesign(feed: DesignFeed): SceneInput {
  const { truss, params, walls, wallDesign } = feed;
  const pbSpec = postBeamSpec(wallDesign, walls);
  const building = buildingGeometry(truss, params as TemplateParams, walls, { beamDepth: walls.option === 'postBeam' ? pbSpec.beamD : 0 });
  const span = spanOf(truss);
  if (span !== null && span > 0) building.span = span;
  return {
    building,
    truss: trussSpec(truss),
    ...(walls.option === 'stud' ? { stud: studSpec(walls) } : { postBeam: pbSpec }),
  };
}
