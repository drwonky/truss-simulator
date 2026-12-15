/**
 * The solar array of the Solar tab as scene items: one item for the frames and one for the glass of the panels of a size
 * (each an instanced box, one instance per panel), standing off the roof on the chosen plane. Pure; kept out of sceneModel.ts,
 * which only calls `solarItems`.
 *
 * Panel axes: local x up the slope, local y along the building, local z the normal of the plane (up). The underside of a
 * panel is `SOLAR_STANDOFF` above the roof covering surface (the rib tops of a steel covering).
 */
import type { SolarLayout } from '@/solar';
import type { Quat, SceneItem, Vec2, Vec3 } from './sceneModel';

/** Panel frame thickness and the clear height of the underside of the panels above the roof covering (the rib tops of a steel panel), in. */
export const SOLAR_FRAME_THICKNESS = 1.5;
export const SOLAR_STANDOFF = 5;
const GLASS_THICKNESS = 0.2;
const FRAME_BORDER = 0.6;

export interface SolarScene {
  layout: SolarLayout;
}

export interface SolarItems {
  items: SceneItem[];
  /** Panels drawn. */
  count: number;
}

type QuatFromBasis = (ex: Vec3, ey: Vec3, ez: Vec3) => Quat;
/** Height of the top of the roof covering above the centre line of a top chord of the given depth. */
type CoveringTop = (chordDepth: number) => number;

/**
 * The scene items of the array. `toLocal` turns a truss model point into (plan x, height) of the scene, `quatFromBasis` and `coveringTop` are
 * the scene's rotation builder and the height of the roof covering surface (passed in so this file does not import the scene code it is called from).
 */
export function solarItems(scene: SolarScene, toLocal: (p: Vec2) => Vec2, quatFromBasis: QuatFromBasis, coveringTop: CoveringTop): SolarItems {
  const l = scene.layout;
  const A = toLocal(l.plane.a);
  const B = toLocal(l.plane.b);
  const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
  const ux = (B.x - A.x) / len;
  const uy = (B.y - A.y) / len;
  // Normal of the plane, up.
  let n: Vec3 = [-uy, 0, ux];
  if (n[2] < 0) n = [uy, 0, -ux];
  const ex: Vec3 = [ux, 0, uy];
  const ey: Vec3 = [n[1] * ex[2] - n[2] * ex[1], n[2] * ex[0] - n[0] * ex[2], n[0] * ex[1] - n[1] * ex[0]];
  const q = quatFromBasis(ex, ey, n);
  const base = coveringTop(l.plane.chordDepth) + SOLAR_STANDOFF;
  const at = (s: number, y: number, h: number): { position: Vec3; quaternion: Quat } => ({
    position: [A.x + ux * s + n[0] * h, y, A.y + uy * s + n[2] * h],
    quaternion: q,
  });
  const frames = l.panels.map((p) => at(p.s, p.y, base + SOLAR_FRAME_THICKNESS / 2));
  const glass = l.panels.map((p) => at(p.s, p.y, base + SOLAR_FRAME_THICKNESS + 0.05 - GLASS_THICKNESS / 2));
  // The cell grid: the long side of the panel carries the `along` cells, the short side the `across` cells.
  const portrait = l.orientation === 'portrait';
  const cells = portrait ? { x: l.panel.cells.along, y: l.panel.cells.across } : { x: l.panel.cells.across, y: l.panel.cells.along };
  const items: SceneItem[] = [
    { id: 'solar:frame', kind: 'box', layer: 'solar', color: 'solarFrame', size: [l.alongIn, l.acrossIn, SOLAR_FRAME_THICKNESS], instances: frames },
    { id: 'solar:glass', kind: 'box', layer: 'solar', color: 'solarGlass', size: [Math.max(1, l.alongIn - 2 * FRAME_BORDER), Math.max(1, l.acrossIn - 2 * FRAME_BORDER), GLASS_THICKNESS], instances: glass, edges: false, cells },
  ];
  return { items, count: l.panels.length };
}
