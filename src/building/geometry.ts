/**
 * The building as the building-level features see it (contract.ts BuildingGeometry), built from the
 * truss model, the template parameters and the walls input. Pure.
 *
 * Heights: the eave height is the top of the foundation to the truss bearing (the stud wall height
 * including its plates, or the post height plus the beam depth when it is known). The ridge height
 * adds the truss from the bottom of the bottom chord at the bearing to the top of the top chord at the
 * peak.
 */
import type { TrussModel } from '@/model/types';
import type { TemplateParams } from '@/templates/types';
import { memberDepth, overhangs } from '@/templates/common';
import type { WallInput } from '@/design/walls';
import type { BuildingGeometry, WallSystem } from './contract';

export interface BuildingGeometryOptions {
  /** Depth of the post-and-beam beam, in (added to the post height for the eave height); 0 when unknown. */
  beamDepth?: number;
}

export function wallSystemOf(walls: WallInput): WallSystem {
  if (walls.option === 'stud') return 'stud-sheathed';
  return walls.postBeam.sheathing === 'sheathed' ? 'post-beam-sheathed' : 'post-beam-open';
}

export function buildingGeometry(truss: TrussModel, params: TemplateParams, walls: WallInput, options: BuildingGeometryOptions = {}): BuildingGeometry {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const depthOf = (role: string): number => {
    const m = truss.members.find((x) => x.role === role);
    return m ? memberDepth(m.section) : 0;
  };
  const supportYs = truss.supports.map((s) => node.get(s.node)?.y).filter((y): y is number => y !== undefined);
  const bearingLevel = (supportYs.length ? Math.min(...supportYs) : Math.min(...truss.nodes.map((n) => n.y))) - depthOf('bottomChord') / 2;
  const topY = Math.max(...truss.nodes.map((n) => n.y)) + depthOf('topChord') / 2;
  let roofAngleDeg = 0;
  for (const m of truss.members) {
    if (m.role !== 'topChord') continue;
    const a = node.get(m.start);
    const b = node.get(m.end);
    if (!a || !b || Math.abs(b.x - a.x) < 1e-9) continue;
    roofAngleDeg = Math.max(roofAngleDeg, (Math.atan(Math.abs((b.y - a.y) / (b.x - a.x))) * 180) / Math.PI);
  }
  const stud = walls.option === 'stud';
  const eaveHeight = stud ? walls.stud.height : walls.postBeam.postHeight + (options.beamDepth ?? 0);
  const { overhang, overhangRight } = overhangs(params);
  return {
    span: params.span as number,
    length: walls.wallLength,
    eaveHeight,
    ridgeHeight: eaveHeight + (topY - bearingLevel),
    roofAngleDeg,
    overhangLeft: overhang,
    overhangRight,
    trussSpacing: truss.spacing,
    wallSystem: wallSystemOf(walls),
    wallMaterial: !stud && walls.postBeam.system === 'steel' ? 'steel' : 'wood',
    postSpacing: stud ? null : walls.postBeam.postSpacing,
  };
}
