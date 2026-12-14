/**
 * Geometry of a knee brace and its end connections in the plane of a frame (u along the wall, z up), inches. Pure.
 *
 * The brace axis runs at 45 degrees from the post centre line (a leg `a` below the beam) to the beam. At each end it meets the
 * FACE of the member it is welded or bolted to: the side face of the post (a vertical line, half the post width from the post
 * centre line), the underside of the beam (a horizontal line at the top of the post). F is the point where the axis meets the
 * face, d the unit vector of the axis pointing away from the member into the brace, n the unit normal of the face pointing out
 * of the member.
 *
 * Shapes (all in the plane, drawn with their thickness centred on it):
 *  - direct weld: the brace section is cut on the face line (the end plane of the tube is the face), no plate;
 *  - knife plate (steel): one plate per end, one edge welded along the member face, its two sides parallel to the brace axis at
 *    +-W/2 (W the plate width), its far edge square to the axis, `length` past the end of the slotted brace; the HSS brace ends
 *    `clearance` (measured along the axis from the nearer corner of its square end) short of the face;
 *  - side plates (wood): two plates per end on the two faces of the members, covering the brace end and the bolt area on the
 *    member: an edge along the member (parallel to the face, `reach` inside it), the two sides parallel to the brace axis, the
 *    far edge square to the axis at `length` from the face.
 */

export interface P2 {
  u: number;
  z: number;
}

const K = Math.SQRT1_2;
const sub = (a: P2, b: P2): P2 => ({ u: a.u - b.u, z: a.z - b.z });
const dot = (a: P2, b: P2): number => a.u * b.u + a.z * b.z;
const mad = (a: P2, b: P2, k: number): P2 => ({ u: a.u + b.u * k, z: a.z + b.z * k });
/** Normal of an axis direction (rotated +90 degrees in the u-z plane). */
export const axisNormal = (d: P2): P2 => ({ u: -d.z, z: d.u });

/** The face a brace end lands on. */
export interface BraceEnd {
  /** Where the brace axis meets the face. */
  F: P2;
  /** Axis direction pointing away from the member (into the brace). */
  d: P2;
  /** Face normal, out of the member. */
  n: P2;
}

export interface KneeEnds {
  post: BraceEnd;
  beam: BraceEnd;
}

/**
 * The two ends of the knee brace of the post at `sPost` (centre line) toward `side` (-1 or +1): the beam underside is at z = h,
 * the brace starts on the post centre line a leg `a` below it, `postHalf` is half the post width along the wall.
 */
export function kneeEnds(sPost: number, side: -1 | 1, h: number, a: number, postHalf: number): KneeEnds {
  return {
    post: { F: { u: sPost + side * postHalf, z: h - a + postHalf }, d: { u: side * K, z: K }, n: { u: side, z: 0 } },
    beam: { F: { u: sPost + side * a, z: h }, d: { u: -side * K, z: -K }, n: { u: 0, z: -1 } },
  };
}

/** Where the line F + e nax + lambda d meets the face line moved `inside` into the member (0: the face itself): the point. */
export function hitFace(end: BraceEnd, nax: P2, e: number, inside = 0): P2 {
  // (F + e nax + lambda d - F) . n = -inside  ->  lambda = (-inside - e nax.n) / d.n
  const lambda = (-inside - e * dot(nax, end.n)) / dot(end.d, end.n);
  return mad(mad(end.F, nax, e), end.d, lambda);
}

/** Point at axial distance x from F along the axis of the end, lateral offset e. */
export const alongAxis = (end: BraceEnd, nax: P2, x: number, e: number): P2 => mad(mad(end.F, end.d, x), nax, e);

/** The brace cut on both faces (direct weld, wood): corners in order, ends on the two face lines, sides at +-halfWidth. */
export function cutBrace(ends: KneeEnds, halfWidth: number): P2[] {
  const nax = axisNormal(ends.post.d);
  return [hitFace(ends.post, nax, -halfWidth), hitFace(ends.post, nax, halfWidth), hitFace(ends.beam, nax, halfWidth), hitFace(ends.beam, nax, -halfWidth)];
}

/** Axial distance from F to the square end of a brace of in-plane width B so that its nearer corner is `clearance` from the face along the axis. */
export const endSetback = (B: number, clearance: number): number => clearance + B / 2;

/** The brace with square ends set back from the faces (knife plate): corners in order. */
export function squareBrace(ends: KneeEnds, halfWidth: number, setback: number): P2[] {
  const nax = axisNormal(ends.post.d);
  return [alongAxis(ends.post, nax, setback, -halfWidth), alongAxis(ends.post, nax, setback, halfWidth), alongAxis(ends.beam, nax, setback, halfWidth), alongAxis(ends.beam, nax, setback, -halfWidth)].map((p) => p);
}

/** Knife plate at one end: welded edge on the face (first two corners), sides parallel to the axis at +-width/2, far edge square at `reach` from F along the axis. */
export function knifePlate(end: BraceEnd, width: number, reach: number): P2[] {
  const nax = axisNormal(end.d);
  const h = width / 2;
  return [hitFace(end, nax, -h), hitFace(end, nax, h), alongAxis(end, nax, reach, h), alongAxis(end, nax, reach, -h)];
}

/** Side plate at one end: inner edge parallel to the face `inside` into the member (first two corners), sides at +-width/2, far edge square at `length` from F. */
export function sidePlate(end: BraceEnd, width: number, length: number, inside: number): P2[] {
  const nax = axisNormal(end.d);
  const h = width / 2;
  return [hitFace(end, nax, -h, inside), hitFace(end, nax, h, inside), alongAxis(end, nax, length, h), alongAxis(end, nax, length, -h)];
}

/** Distance from a point to the face line (positive outside the member). */
export const faceDistance = (end: BraceEnd, p: P2): number => dot(sub(p, end.F), end.n);
