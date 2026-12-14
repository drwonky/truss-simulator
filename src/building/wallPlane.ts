/**
 * Where the post-and-beam members stand, shared by the 3D view (render3d/sceneModel.ts) and the lateral design
 * (the knee braces and their plates are drawn in the plane through the centre lines of the posts and beams).
 *
 * The wall line of the building contract is the OUTSIDE FACE of the wall (x = 0 / x = span, y = 0 / y = length).
 * The posts and the beam are drawn inside that face, centred on a centre line:
 *  - long walls: the wall thickness wt = max(beam width, post thickness) and the centre line at wt / 2 from the face;
 *  - gable end walls: the end beam and the posts between the corner posts are centred at max(post depth, end beam
 *    width) / 2 from the face (the corner posts are the long-wall posts, flush with the face).
 */
import type { WallDesign, WallInput } from '@/design/walls';

export interface PostBeamDims {
  /** Post across the wall and along the wall, in. */
  postT: number;
  postW: number;
  /** Beam width across the wall and depth, in. */
  beamB: number;
  beamD: number;
  steel: boolean;
}

export const DEFAULT_POST_BEAM_WOOD: PostBeamDims = { postT: 5.5, postW: 5.5, beamB: 3, beamD: 9.25, steel: false };
export const DEFAULT_POST_BEAM_STEEL: PostBeamDims = { postT: 4, postW: 4, beamB: 4, beamD: 6, steel: true };

/**
 * The post and beam sizes the 3D view draws: the recommended assembly of the wall design, else (a post the user fixed that
 * nothing passes with) the least overstressed one, else the defaults of the material. `post` is the post the design ends up
 * with, which differs from the wall design's gravity post when the lateral design upsizes it: it overrides the post size; likewise `beam` for a heavier beam.
 */
export function postBeamDims(design: WallDesign | null, walls: WallInput, post?: { t: number; w: number } | null, beam?: { b: number; d: number } | null): PostBeamDims {
  const dims = baseDims(design, walls);
  return { ...dims, ...(post ? { postT: post.t, postW: post.w } : {}), ...(beam ? { beamB: beam.b, beamD: beam.d } : {}) };
}

function baseDims(design: WallDesign | null, walls: WallInput): PostBeamDims {
  const wood = design?.postBeam?.recommended?.assembly ?? (design?.postBeam && design.postBeam.postSize !== 'auto' ? leastUsed(design.postBeam.posts) : undefined);
  if (wood) return { postT: wood.post.t, postW: wood.post.w, beamB: wood.beam.b, beamD: wood.beam.d, steel: false };
  const sd = design?.steelPostBeam;
  const steel = sd?.recommended?.assembly ?? (sd && (sd.postChoice.size !== 'auto' || sd.postChoice.wall !== 'auto') ? leastUsed(sd.posts) : undefined);
  if (steel) return { postT: steel.post.H, postW: steel.post.H, beamB: steel.beam.bw, beamD: steel.beam.d, steel: true };
  return { ...(walls.postBeam.system === 'steel' ? DEFAULT_POST_BEAM_STEEL : DEFAULT_POST_BEAM_WOOD) };
}

const leastUsed = <T extends { ratio: number }>(list: T[]): T | undefined => list.reduce<T | undefined>((m, p) => (!m || p.ratio < m.ratio ? p : m), undefined);

/** Wall thickness of a post-and-beam wall: the wider of the beam and the post across the wall, in. */
export const wallThickness = (d: Pick<PostBeamDims, 'postT' | 'beamB'>): number => Math.max(d.beamB, d.postT);

/** Distance from the outside face to the centre line of the gable end beam and the posts between the corner posts, in. */
export const gableCentre = (d: Pick<PostBeamDims, 'postW' | 'beamB'>, endBeamWidth?: number): number => Math.max(d.postW, endBeamWidth ?? d.beamB) / 2;
