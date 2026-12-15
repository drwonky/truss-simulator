/**
 * Tubes along polylines, merged into one mesh (positions, normals, indices): the reinforcing bars of the 3D view. Every segment is a
 * short prism with `sides` sides; at a sharp bend the segment is extended by the radius so the corner has no notch. Pure: no Three.js,
 * so the triangle count is unit-tested and the view only copies the arrays into a BufferGeometry.
 */
import type { Vec3 } from './sceneModel';

export interface TubePath {
  points: Vec3[];
  /** The last point joins the first. */
  closed: boolean;
}

export interface TubeMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  triangles: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Number of triangles of a tube mesh of the given paths (no allocation): 2 per side per segment, plus the end caps of open paths. */
export function tubeTriangles(paths: TubePath[], sides = 6): number {
  let n = 0;
  for (const p of paths) {
    const segs = p.closed ? p.points.length : p.points.length - 1;
    if (segs < 1) continue;
    n += segs * 2 * sides + (p.closed ? 0 : 2 * (sides - 2));
  }
  return n;
}

export function buildTubes(paths: TubePath[], radius: number, sides = 6): TubeMesh {
  const nv = paths.reduce((a, p) => {
    const segs = p.closed ? p.points.length : p.points.length - 1;
    return a + Math.max(0, segs) * 2 * sides + (p.closed ? 0 : 2 * sides);
  }, 0);
  const positions = new Float32Array(nv * 3);
  const normals = new Float32Array(nv * 3);
  const idx: number[] = [];
  let v = 0;
  const put = (p: Vec3, n: Vec3): number => {
    positions.set(p, v * 3);
    normals.set(n, v * 3);
    return v++;
  };
  for (const path of paths) {
    const pts = path.points;
    const segs = path.closed ? pts.length : pts.length - 1;
    for (let s = 0; s < segs; s++) {
      const a = pts[s]!;
      const b = pts[(s + 1) % pts.length]!;
      const dir = norm(sub(b, a));
      // Extend the segment past a sharp bend by the radius (no notch at the corner).
      let a2 = a;
      let b2 = b;
      const prev = s > 0 || path.closed ? pts[(s - 1 + pts.length) % pts.length]! : undefined;
      const next = s < segs - 1 || path.closed ? pts[(s + 2) % pts.length]! : undefined;
      if (prev && dot(norm(sub(a, prev)), dir) < 0.9) a2 = [a[0] - dir[0] * radius, a[1] - dir[1] * radius, a[2] - dir[2] * radius];
      if (next && dot(norm(sub(next, b)), dir) < 0.9) b2 = [b[0] + dir[0] * radius, b[1] + dir[1] * radius, b[2] + dir[2] * radius];
      const ref: Vec3 = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const e1 = norm(cross(dir, ref));
      const e2 = cross(dir, e1);
      const ring = (k: number): Vec3 => {
        const ang = (2 * Math.PI * k) / sides;
        const c = Math.cos(ang);
        const sn = Math.sin(ang);
        return [e1[0] * c + e2[0] * sn, e1[1] * c + e2[1] * sn, e1[2] * c + e2[2] * sn];
      };
      const first = v;
      for (let k = 0; k < sides; k++) {
        const r = ring(k);
        put([a2[0] + r[0] * radius, a2[1] + r[1] * radius, a2[2] + r[2] * radius], r);
        put([b2[0] + r[0] * radius, b2[1] + r[1] * radius, b2[2] + r[2] * radius], r);
      }
      for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        const a0 = first + 2 * k;
        const b0 = a0 + 1;
        const a1 = first + 2 * k2;
        const b1 = a1 + 1;
        idx.push(a0, a1, b0, b0, a1, b1);
      }
      // Caps on the two ends of an open path.
      const capEnd = (at: Vec3, nrm: Vec3, flip: boolean): void => {
        const base = v;
        for (let k = 0; k < sides; k++) {
          const r = ring(k);
          put([at[0] + r[0] * radius, at[1] + r[1] * radius, at[2] + r[2] * radius], nrm);
        }
        for (let k = 1; k + 1 < sides; k++) idx.push(...(flip ? [base, base + k + 1, base + k] : [base, base + k, base + k + 1]));
      };
      if (!path.closed && s === 0) capEnd(a2, [-dir[0], -dir[1], -dir[2]], true);
      if (!path.closed && s === segs - 1) capEnd(b2, dir, false);
    }
  }
  const used = v;
  return { positions: positions.slice(0, used * 3), normals: normals.slice(0, used * 3), indices: Uint32Array.from(idx), triangles: idx.length / 3 };
}
