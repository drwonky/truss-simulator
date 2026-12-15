import { describe, expect, it } from 'vitest';
import {
  alongAxis,
  axisNormal,
  cutBrace,
  designGusset,
  directWeld,
  endSetback,
  faceDistance,
  frameBracing,
  kneeEnds,
  knifePlate,
  knifePlateOnMember,
  sidePlate,
  squareBrace,
  type BraceGeometry,
  type ConnChord,
  type FramePlane,
  type P2,
  type WallLineGeometry,
} from '@/building/lateral';
import { weldThroatFactor } from '@/design/steel/joints';

const len = (a: P2, b: P2): number => Math.hypot(b.u - a.u, b.z - a.z);
const deg = (a: P2, b: P2): number => (Math.atan2(Math.abs(a.u * b.z - a.z * b.u), a.u * b.u + a.z * b.z) * 180) / Math.PI;
const vec = (a: P2, b: P2): P2 => ({ u: b.u - a.u, z: b.z - a.z });

describe('knee brace ends on the member faces', () => {
  // A post centre line at u = 30 with half width 3, beam underside at z = 96, leg 30, brace to the right.
  const e = kneeEnds(30, 1, 96, 30, 3);

  it('the axis meets the post side face and the beam underside, at 45 degrees', () => {
    expect(e.post.F.u).toBeCloseTo(33, 9);
    expect(e.post.F.z).toBeCloseTo(96 - 30 + 3, 9);
    expect(e.beam.F).toEqual({ u: 60, z: 96 });
    expect(faceDistance(e.post, e.post.F)).toBeCloseTo(0, 9);
    expect(faceDistance(e.beam, e.beam.F)).toBeCloseTo(0, 9);
    expect(deg(e.post.d, { u: 0, z: 1 })).toBeCloseTo(45, 9);
    expect(deg(e.post.d, e.post.n)).toBeCloseTo(45, 9);
    // The two ends are the same line: from the post end to the beam end along d.
    const run = vec(e.post.F, e.beam.F);
    expect(deg(run, e.post.d)).toBeCloseTo(0, 6);
  });

  it('knife plate: the welded edge is on the face, 45 degrees to the brace axis, sides parallel to the axis at +-W/2, far edge square to the axis', () => {
    const W = 8;
    const reach = 11;
    for (const end of [e.post, e.beam]) {
      const p = knifePlate(end, W, reach);
      // First two corners on the face line.
      expect(faceDistance(end, p[0]!)).toBeCloseTo(0, 9);
      expect(faceDistance(end, p[1]!)).toBeCloseTo(0, 9);
      // Welded edge: length W / sin 45, at 45 degrees to the axis.
      expect(len(p[0]!, p[1]!)).toBeCloseTo(W * Math.SQRT2, 9);
      expect(deg(vec(p[0]!, p[1]!), end.d) % 180).toSatisfy((a: number) => Math.abs(a - 45) < 1e-6 || Math.abs(a - 135) < 1e-6);
      // Sides parallel to the axis, W apart.
      expect(deg(vec(p[1]!, p[2]!), end.d)).toBeCloseTo(0, 6);
      expect(deg(vec(p[0]!, p[3]!), end.d)).toBeCloseTo(0, 6);
      const n = axisNormal(end.d);
      expect(Math.abs((p[2]!.u - p[3]!.u) * n.u + (p[2]!.z - p[3]!.z) * n.z)).toBeCloseTo(W, 9);
      // Far edge square to the axis, at `reach` from F along the axis.
      expect(deg(vec(p[3]!, p[2]!), end.d)).toBeCloseTo(90, 6);
      const along = (q: P2): number => (q.u - end.F.u) * end.d.u + (q.z - end.F.z) * end.d.z;
      expect(along(p[2]!)).toBeCloseTo(reach, 9);
      expect(along(p[3]!)).toBeCloseTo(reach, 9);
      // The whole plate is on the outer side of the face (not inside the member).
      for (const q of p) expect(faceDistance(end, q)).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('direct weld: the brace section is cut on both faces, the ends lie on the face lines, the sides are parallel', () => {
    const hw = 1.5;
    const p = cutBrace(e, hw);
    expect(faceDistance(e.post, p[0]!)).toBeCloseTo(0, 9);
    expect(faceDistance(e.post, p[1]!)).toBeCloseTo(0, 9);
    expect(faceDistance(e.beam, p[2]!)).toBeCloseTo(0, 9);
    expect(faceDistance(e.beam, p[3]!)).toBeCloseTo(0, 9);
    expect(deg(vec(p[1]!, p[2]!), e.post.d)).toBeCloseTo(0, 6);
    expect(deg(vec(p[0]!, p[3]!), e.post.d)).toBeCloseTo(0, 6);
    // Width across the axis = the section width.
    expect(len(p[0]!, p[1]!) * Math.sin(Math.PI / 4)).toBeCloseTo(2 * hw, 9);
  });

  it('knife plate brace: square ends, the nearer corner is the clearance from the face along the axis; the plate overlaps the brace by Lw', () => {
    const B = 4;
    const clearance = 2;
    const set = endSetback(B, clearance);
    const sq = squareBrace(e, B / 2, set);
    // The end is square to the axis.
    expect(deg(vec(sq[0]!, sq[1]!), e.post.d)).toBeCloseTo(90, 6);
    // The nearer corner: along the axis it is `clearance` from the face line crossing at that lateral offset (45 degrees: face distance clearance sin 45).
    const nearest = Math.min(faceDistance(e.post, sq[0]!), faceDistance(e.post, sq[1]!));
    expect(nearest).toBeCloseTo(clearance * Math.SQRT1_2, 9);
    // The far edge of the plate is Lw beyond the end of the brace.
    const Lw = 6;
    const plate = knifePlate(e.post, 10, set + Lw);
    const along = (q: P2): number => (q.u - e.post.F.u) * e.post.d.u + (q.z - e.post.F.z) * e.post.d.z;
    expect(along(plate[2]!) - along(sq[0]!)).toBeCloseTo(Lw, 9);
    const c = alongAxis(e.post, axisNormal(e.post.d), set, 0);
    expect(len(c, e.post.F)).toBeCloseTo(set, 9);
  });

  it('wood side plate: inner edge parallel to the face and inside the member, far edge square at the length', () => {
    const p = sidePlate(e.beam, 3.5, 8.1, 9.25);
    expect(faceDistance(e.beam, p[0]!)).toBeCloseTo(-9.25, 9);
    expect(faceDistance(e.beam, p[1]!)).toBeCloseTo(-9.25, 9);
    expect(deg(vec(p[3]!, p[2]!), e.beam.d)).toBeCloseTo(90, 6);
    expect(deg(vec(p[1]!, p[2]!), e.beam.d)).toBeCloseTo(0, 6);
  });
});

describe('frameBracing: braces and plates in the plane through the member centre lines', () => {
  // The left wall: the outside face is x = 0, running along +y; posts at 0, 120, 240 (centre lines inset 3), beam underside at 96.
  const left: WallLineGeometry = { id: 'left', name: 'Left', direction: 'longitudinal', x0: 0, y0: 0, x1: 0, y1: 240, length: 240 };
  const plane: FramePlane = { offset: 3, postHalf: 3, endInset: 3, postAcross: 6, beamAcross: 3, beamDepth: 9.25 };
  const pos = [0, 120, 240];
  const base: BraceGeometry = { material: 'steel', detail: 'knife', brace: { t: 4, d: 4 }, gusset: { thickness: 0.25, length: 6, width: 10 }, clearance: 2, plane };

  it('steel knife plate: every brace and plate corner is in the plane x = offset; the welded edges lie on the post face and the beam underside', () => {
    const out = frameBracing(left, pos, 96, 30, base);
    expect(out.filter((e) => e.kind === 'knee-brace')).toHaveLength(4);
    expect(out.filter((e) => e.kind === 'gusset')).toHaveLength(8);
    for (const e of out) for (const p of e.points) expect(p.x).toBeCloseTo(3, 9);
    // The first post (centre at y = 3, face at y = 6): its right brace's post plate has two corners on y = 6.
    const post = out.find((e) => e.id === 'gusset-left-0-R-post')!;
    expect(post.points[0]!.y).toBeCloseTo(6, 9);
    expect(post.points[1]!.y).toBeCloseTo(6, 9);
    expect(post.thickness).toBe(0.25);
    const beam = out.find((e) => e.id === 'gusset-left-0-R-beam')!;
    expect(beam.points[0]!.z).toBeCloseTo(96, 9);
    expect(beam.points[1]!.z).toBeCloseTo(96, 9);
    // The beam end is a leg from the post centre line.
    const brace = out.find((e) => e.id === 'knee-left-0-R')!;
    expect(brace.thickness).toBe(4);
    expect(brace.width).toBe(4);
  });

  it('the interior post has a brace on each side, the end posts one', () => {
    const ids = frameBracing(left, pos, 96, 30, base).filter((e) => e.kind === 'knee-brace').map((e) => e.id);
    expect(ids).toEqual(['knee-left-0-R', 'knee-left-1-L', 'knee-left-1-R', 'knee-left-2-L']);
  });

  it('the right wall and the gable walls: the plane is measured from the outside face toward the inside', () => {
    const right: WallLineGeometry = { id: 'right', name: 'Right', direction: 'longitudinal', x0: 336, y0: 0, x1: 336, y1: 240, length: 240 };
    for (const e of frameBracing(right, pos, 96, 30, base)) for (const p of e.points) expect(p.x).toBeCloseTo(333, 9);
    const front: WallLineGeometry = { id: 'front', name: 'Front', direction: 'transverse', x0: 0, y0: 0, x1: 336, y1: 0, length: 336 };
    for (const e of frameBracing(front, [0, 168, 336], 96, 30, base)) for (const p of e.points) expect(p.y).toBeCloseTo(3, 9);
    const back: WallLineGeometry = { id: 'back', name: 'Back', direction: 'transverse', x0: 0, y0: 240, x1: 336, y1: 240, length: 336 };
    for (const e of frameBracing(back, [0, 168, 336], 96, 30, base)) for (const p of e.points) expect(p.y).toBeCloseTo(237, 9);
  });

  it('direct weld: no plates, the brace is cut on the faces (the end corners on the post face and on the beam underside)', () => {
    const out = frameBracing(left, pos, 96, 30, { ...base, detail: 'direct' });
    expect(out.some((e) => e.kind === 'gusset')).toBe(false);
    const k = out.find((e) => e.id === 'knee-left-0-R')!;
    expect(k.points).toHaveLength(4);
    expect(k.points[0]!.y).toBeCloseTo(6, 9);
    expect(k.points[1]!.y).toBeCloseTo(6, 9);
    expect(k.points[2]!.z).toBeCloseTo(96, 9);
    expect(k.points[3]!.z).toBeCloseTo(96, 9);
  });

  it('wood: two side plates per end, one on each face of the beam, symmetric about the beam centre plane at +-(member width / 2 + t / 2); the brace runs to the face', () => {
    const wood: BraceGeometry = { material: 'wood', detail: 'side-plates', brace: { t: 3.5, d: 3.5 }, gusset: { thickness: 0.25, length: 8.125, width: 3.5 }, clearance: 2, plane };
    const out = frameBracing(left, pos, 96, 30, wood);
    expect(out.filter((e) => e.kind === 'gusset')).toHaveLength(16);
    const xs = (id: string): number => out.find((e) => e.id === id)!.points[0]!.x;
    // Both ends: the plates are symmetric about the centre plane of the BEAM (x = 3 here) and clear the thicker of the beam (3) and the brace (3.5).
    expect(xs('gusset-left-0-R-post-a')).toBeCloseTo(3 - (1.75 + 0.125), 9);
    expect(xs('gusset-left-0-R-post-b')).toBeCloseTo(3 + (1.75 + 0.125), 9);
    expect(xs('gusset-left-0-R-beam-a')).toBeCloseTo(3 - (1.75 + 0.125), 9);
    expect(xs('gusset-left-0-R-beam-b')).toBeCloseTo(3 + (1.75 + 0.125), 9);
    // Each plate lies in a plane (constant x), 0.25 thick; the brace runs to the faces.
    for (const e of out.filter((q) => q.kind === 'gusset')) {
      expect(new Set(e.points.map((p) => p.x.toFixed(6))).size).toBe(1);
      expect(e.thickness).toBe(0.25);
    }
    const k = out.find((e) => e.id === 'knee-left-0-R')!;
    expect(k.points[0]!.y).toBeCloseTo(6, 9);
    expect(k.points[2]!.z).toBeCloseTo(96, 9);
    // A plate covers the brace end and the member: its far edge is the plate length from the face along the axis.
    const post = out.find((e) => e.id === 'gusset-left-0-R-post-a')!;
    expect(post.points[0]!.y).toBeLessThan(6);
  });

  it('the end posts are inset so the end brace is on the drawn post, not the face line', () => {
    // End post at s = 0 is drawn at its centre line, endInset from the end: the first brace starts on its face.
    const out = frameBracing(left, pos, 96, 30, { ...base, detail: 'direct' });
    const k = out.find((e) => e.id === 'knee-left-0-R')!;
    expect(Math.min(...k.points.map((p) => p.y))).toBeGreaterThanOrEqual(6 - 1e-9);
    const last = out.find((e) => e.id === 'knee-left-2-L')!;
    expect(Math.max(...last.points.map((p) => p.y))).toBeLessThanOrEqual(240 - 6 + 1e-9);
  });
});

describe('knife plate on the wall of the member: AISC 360-10 Table K1.2 (K1-12), by hand', () => {
  const post: ConnChord = { kind: 'hss', label: 'HSS 4x4x1/4', B: 4, H: 4, t: 0.233, Fy: 50, Fu: 62, A: 3.37, S: 4.7 };

  it('Rn sin(theta) = Fy t^2 / (1 - tp / B) [2 lb / B + 4 sqrt(1 - tp / B)], Omega 1.50, against the normal component', () => {
    const W = 6;
    const edge = W * Math.SQRT2;
    const tp = 0.25;
    const N = 3;
    const r = knifePlateOnMember({ cases: [{ N, stress: { Pro: 0, Mro: 0 }, combo: 'x' }], tg: tp, edge, chord: post, where: 'post' });
    const item = r.items.find((i) => i.id === 'gusset-post-plastification')!;
    const hand = ((50 * 0.233 ** 2) / (1 - tp / 4)) * ((2 * edge) / 4 + 4 * Math.sqrt(1 - tp / 4));
    expect(hand).toBeCloseTo(23.5, 1);
    expect(item.ratio).toBeCloseTo((N * Math.SQRT1_2) / (hand / 1.5), 9);
    // Qf = sqrt(1 - U^2) in compression lowers the strength.
    const U = 0.5;
    const Fc = 30;
    const loaded = knifePlateOnMember({ cases: [{ N, stress: { Pro: (U * Fc * 3.37), Mro: 0 }, combo: 'x' }], tg: tp, edge, chord: post, where: 'post' });
    expect(loaded.items.find((i) => i.id === 'gusset-post-plastification')!.ratio).toBeCloseTo(item.ratio / Math.sqrt(1 - U * U), 6);
  });

  it('a thin wall (16 ga on a 4 in post, B / t = 72) is outside the limits of Table K1.2A (B / t over 40): no strength, the item fails with the fix advice', () => {
    const thin: ConnChord = { ...post, t: 0.0558 };
    const r = knifePlateOnMember({ cases: [{ N: 2, stress: { Pro: 0, Mro: 0 }, combo: 'x' }], tg: 0.25, edge: 8, chord: thin, where: 'post' });
    const item = r.items.find((i) => i.id === 'gusset-post-plastification')!;
    expect(item.ratio).toBe(Infinity);
    expect(item.detail).toContain('B / t = 71.7 is over 40');
    expect(item.detail).toContain('heavier wall');
    expect(r.ok).toBe(false);
  });

  it('the plate-to-wall fillet leg matches the wall and the weld never carries more than the wall base metal: 2 lb 0.6 Fu t / 2.00', () => {
    const r = knifePlateOnMember({ cases: [{ N: 3, stress: { Pro: 0, Mro: 0 }, combo: 'x' }], tg: 0.25, edge: 8.485, chord: post, where: 'post' });
    const w = r.items.find((i) => i.id === 'gusset-post-weld')!;
    // Leg matching the wall: Fu t / (FEXX 0.707) = 62 x 0.233 / 49.5 = 0.292 -> 5/16 in; the weld per inch (0.6 x 70 x 0.707 x 0.3125 / 2 = 4.64) is over the wall (0.6 x 62 x 0.233 / 2 = 4.33): the wall governs.
    expect(w.detail).toContain('5/16 in');
    expect(w.ratio).toBeCloseTo(3 / (2 * 8.485 * ((0.6 * 62 * 0.233) / 2)), 6);
    const shear = r.items.find((i) => i.id === 'gusset-post-wall-shear')!;
    expect(shear.ratio).toBeCloseTo((3 * Math.SQRT1_2) / ((2 * 8.485 * 0.6 * 62 * 0.233) / 2), 9);
  });

  it('designGusset: the plate width is at least the Whitmore width and the welds along the face fit the plate edge', () => {
    const g = designGusset(2.2, 4, 0.0558 * 1, 0.06, 62, 0.233, 'x');
    expect(g.plateWidth).toBeGreaterThanOrEqual(g.whitmore - 1e-9);
    expect(g.edge).toBeCloseTo(g.plateWidth * Math.SQRT2, 9);
    expect(g.memberWeld.length).toBeCloseTo(g.edge, 9);
  });
});

describe('direct weld, HSS T/Y connection: AISC 360 K3 and K5, by hand', () => {
  const post: ConnChord = { kind: 'hss', label: 'HSS 4x4x1/4', B: 4, H: 4, t: 0.233, Fy: 50, Fu: 62, A: 3.37, S: 4.7 };
  const brace = { B: 2, t: 0.1, Fy: 50, Fu: 62 };
  const cases = [{ N: 3, stress: { Pro: 0, Mro: 0 }, combo: 'x' }];

  it('chord wall plastification (beta 0.5): Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] / sin(theta) / 1.67', () => {
    const r = directWeld({ cases, brace, chord: post, where: 'post' });
    const k3 = r.items.find((i) => i.id === 'direct-post-k3')!;
    const cap = (50 * 0.233 ** 2 * ((2 * 0.5) / 0.5 + 4 / Math.sqrt(0.5))) / Math.SQRT1_2 / 1.67;
    expect(cap).toBeCloseTo(17.6, 1);
    expect(k3.ratio).toBeCloseTo(3 / cap, 9);
    expect(k3.detail).toContain('chord wall plastification');
  });

  it('K5 weld: le = 2 Hb / sin(theta) + 2 Be, Be = 10 / (B / t) (Fy t / Fyb tb) Bb, Rn = 0.6 FEXX 0.707 w le / 2.00, leg matches the branch wall', () => {
    const r = directWeld({ cases, brace, chord: post, where: 'post' });
    const Be = Math.min(2, (10 / (4 / 0.233)) * ((50 * 0.233) / (50 * 0.1)) * 2);
    expect(Be).toBe(2);
    const le = (2 * 2) / Math.SQRT1_2 + 2 * Be;
    expect(r.weld!.le).toBeCloseTo(le, 9);
    const leg = Math.ceil(((weldThroatFactor(50) * 0.1) / 0.707) * 16 - 1e-9) / 16;
    expect(leg).toBe(0.1875);
    expect(r.weld!.leg).toBe(leg);
    const w = r.items.find((i) => i.id === 'direct-post-weld')!;
    expect(w.ratio).toBeCloseTo(3 / ((0.6 * 70 * 0.707 * leg * le) / 2), 9);
  });

  it('a 13 ga post wall (B / t = 72 for a 6 in post) is outside the limits of Table K3.2A: reported as failing, with the fix advice', () => {
    const thin: ConnChord = { kind: 'hss', label: 'HSS 6x6x13ga', B: 6, H: 6, t: 0.0834, Fy: 50, Fu: 62, A: 1.9, S: 3.4 };
    const r = directWeld({ cases, brace: { B: 3, t: 0.116, Fy: 50, Fu: 62 }, chord: thin, where: 'post' });
    const k3 = r.items.find((i) => i.id === 'direct-post-k3')!;
    expect(k3.ratio).toBe(Infinity);
    expect(k3.detail).toContain('outside the limits');
    expect(k3.detail).toContain('B/t = 71.9 is over 35');
    expect(k3.detail).toContain('To fix');
    expect(r.ok).toBe(false);
  });

  it('a beam face as wide as the brace (beta 1) is outside the limits (H / B 3): the sidewalls are checked by J10.2 and J10.3 instead', () => {
    const beam: ConnChord = { kind: 'hss', label: 'HSS 6x2x12ga', B: 2, H: 6, t: 0.1, Fy: 50, Fu: 62, A: 1.8, S: 2.5 };
    const web = (N: number): { yielding: number; crippling: number } => ({ yielding: 20 * N, crippling: 30 * N });
    const r = directWeld({ cases: [{ N: 3, stress: { Pro: 0, Mro: 0 }, combo: 'x' }], brace: { B: 2, t: 0.0558, Fy: 50, Fu: 62 }, chord: beam, where: 'beam' }, web);
    const j10 = r.items.find((i) => i.id === 'direct-beam-j10')!;
    const bearing = 2 / Math.SQRT1_2;
    expect(j10.ratio).toBeCloseTo((3 * Math.SQRT1_2) / ((20 * bearing) / 1000), 9);
    expect(r.items.some((i) => i.id === 'direct-beam-k3')).toBe(false);
  });

  it('a W-shape beam: bottom flange local bending J10.1 (6.25 tf^2 Fyf / 1.67) and web J10.2 / J10.3', () => {
    const w: ConnChord = { kind: 'w', label: 'W8x18', bf: 5.25, tf: 0.33, tw: 0.23, d: 8.14, Fy: 50, Fu: 65, A: 5.26, S: 15.2, web: (N) => ({ yielding: 8000 * N, crippling: 9000 * N }) };
    const r = directWeld({ cases: [{ N: 2, stress: { Pro: 0, Mro: 0 }, combo: 'x' }], brace: { B: 3, t: 0.116, Fy: 50, Fu: 62 }, chord: w, where: 'beam' });
    const fl = r.items.find((i) => i.id === 'direct-beam-flange')!;
    expect(fl.ratio).toBeCloseTo((2 * Math.SQRT1_2) / ((6.25 * 0.33 ** 2 * 50) / 1.67), 9);
    expect(r.items.map((i) => i.id)).toEqual(['direct-beam-flange', 'direct-beam-web', 'direct-beam-weld']);
  });
});
