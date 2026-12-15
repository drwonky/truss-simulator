/**
 * Rebar for the 3D scene: the bar polylines of the rebar layout (building/foundation/rebarLayout.ts) as scene items, one item per bar
 * diameter (and colour), so the view draws each as one merged mesh: a few draw calls however many bars there are. Anchor rods are
 * galvanized, the bars rebar-coloured. Pure.
 */
import type { RebarLayout } from '@/building/foundation/rebarLayout';
import type { ColorKey, SceneItem } from './sceneModel';

const IDENTITY = { position: [0, 0, 0] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number] };

export function rebarItems(layout: RebarLayout): SceneItem[] {
  const groups = new Map<string, { color: ColorKey; radius: number; paths: NonNullable<SceneItem['rebar']>['paths'] }>();
  for (const b of layout.bars) {
    const anchor = b.role === 'anchor';
    const color: ColorKey = anchor ? 'galvanized' : 'rebar';
    const key = `${anchor ? 'anchor' : 'bar'}:${Math.round(b.diameter * 1000)}`;
    let g = groups.get(key);
    if (!g) {
      g = { color, radius: b.diameter / 2, paths: [] };
      groups.set(key, g);
    }
    g.paths.push({ points: b.points, closed: b.closed, mark: b.mark, footing: b.footingId });
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, g]): SceneItem => ({ id: `rebar:${key}`, kind: 'rebar', layer: 'rebar', color: g.color, radius: g.radius, rebar: { paths: g.paths }, instances: [IDENTITY], edges: false }));
}
