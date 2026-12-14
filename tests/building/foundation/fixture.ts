/** Fixture reactions for a 28 ft x 40 ft building: posts at 8 ft on the long walls, and stud wall lines with hold-downs. */
import type { BaseReactionLine, BaseReactionPoint, BaseReactions, BuildingGeometry, FoundationConnector, LoadsByType } from '@/building/contract';

export const SPAN = 28 * 12;
export const LENGTH = 40 * 12;

export const geometry: BuildingGeometry = {
  span: SPAN,
  length: LENGTH,
  eaveHeight: 96,
  ridgeHeight: 150,
  roofAngleDeg: 18.4,
  overhangLeft: 12,
  overhangRight: 12,
  trussSpacing: 24,
  wallSystem: 'post-beam-sheathed',
  wallMaterial: 'wood',
  postSpacing: 96,
};

/** Post at 8 ft spacing, 14 ft of roof half span: 112 ft2 tributary. */
function postLoads(): { loads: LoadsByType; reversed: LoadsByType } {
  const trib = 14 * 8;
  const D = -trib * 18;
  const S = -trib * 30;
  const Lr = -trib * 20;
  const loads: LoadsByType = {
    D: { fx: 0, fy: 0, fz: D },
    S: { fx: 0, fy: 0, fz: S },
    Lr: { fx: 0, fy: 0, fz: Lr },
    W: { fx: 450, fy: 0, fz: 1500 },
    E: { fx: 380, fy: 0, fz: 260 },
  };
  const reversed: LoadsByType = {
    ...loads,
    W: { fx: -450, fy: 0, fz: 1500 },
    E: { fx: -380, fy: 0, fz: -260 },
  };
  return { loads, reversed };
}

export function postReactions(): BaseReactions {
  const points: BaseReactionPoint[] = [];
  for (const x of [0, SPAN]) {
    for (let i = 0; i <= 5; i++) {
      const { loads, reversed } = postLoads();
      points.push({ id: `post-${x === 0 ? 'L' : 'R'}${i + 1}`, x, y: i * 96, kind: 'post', loads, loadsReversed: reversed });
    }
  }
  return { points, lines: [] };
}

export function postConnectors(points: BaseReactionPoint[]): FoundationConnector[] {
  return points.map((p) => ({ id: `cn-${p.id}`, at: p.id, kind: 'post-base', label: 'Simpson ABU66Z', embedment: 7, footprint: { width: 6, length: 6 }, ratio: 0.6 }));
}

/** Two stud walls along the long sides: 14 ft of roof half span plus the wall itself, with a hold-down at each end of a 8 ft shear wall segment. */
export function studReactions(): BaseReactions {
  const wall = (id: string, x: number): BaseReactionLine => ({
    id,
    x0: x,
    y0: 0,
    x1: x,
    y1: LENGTH,
    loadsPlf: {
      D: { fx: 0, fy: 0, fz: -(14 * 15 + 9 * 10) },
      S: { fx: 0, fy: 0, fz: -14 * 30 },
      Lr: { fx: 0, fy: 0, fz: -14 * 20 },
      W: { fx: 0, fy: 40, fz: 120 },
      E: { fx: 0, fy: 30, fz: 0 },
    },
  });
  const hd = (id: string, x: number, y: number): BaseReactionPoint => ({
    id,
    x,
    y,
    kind: 'holddown',
    loads: { D: { fx: 0, fy: 0, fz: -400 }, W: { fx: 0, fy: 0, fz: 2600 }, E: { fx: 0, fy: 0, fz: 3000 } },
    loadsReversed: { D: { fx: 0, fy: 0, fz: -400 }, W: { fx: 0, fy: 0, fz: -1200 }, E: { fx: 0, fy: 0, fz: -2000 } },
  });
  return {
    points: [hd('hd-L1', 0, 60), hd('hd-L2', 0, 156), hd('hd-R1', SPAN, 60), hd('hd-R2', SPAN, 156)],
    lines: [wall('wall-L', 0), wall('wall-R', SPAN)],
  };
}

export function studConnectors(r: BaseReactions): FoundationConnector[] {
  return [
    ...r.lines.map((l): FoundationConnector => ({ id: `ab-${l.id}`, at: l.id, kind: 'anchor-bolt', label: '5/8 in anchor bolts at 48 in', embedment: 7, footprint: { width: 5.5, length: 5.5 }, ratio: 0.5 })),
    ...r.points.map((p): FoundationConnector => ({ id: `hd-${p.id}`, at: p.id, kind: 'holddown', label: 'Simpson HDU5-SDS2.5', embedment: 12, footprint: { width: 3, length: 6 }, ratio: 0.7 })),
  ];
}
