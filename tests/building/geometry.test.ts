import { describe, expect, it } from 'vitest';
import { buildingGeometry, wallSystemOf } from '@/building/geometry';
import { defaultWallInput } from '@/design/walls';
import { getTemplate } from '@/templates';

describe('building geometry', () => {
  it('default Fink on a stud wall', () => {
    const t = getTemplate('fink')!;
    const params = t.normalize({});
    const truss = t.build(params);
    const walls = defaultWallInput();
    const g = buildingGeometry(truss, params, walls);
    expect(g.span).toBe(params.span);
    expect(g.length).toBe(walls.wallLength);
    expect(g.eaveHeight).toBe(walls.stud.height);
    expect(g.ridgeHeight).toBeGreaterThan(g.eaveHeight + 24);
    expect(g.roofAngleDeg).toBeGreaterThan(10);
    expect(g.wallSystem).toBe('stud-sheathed');
    expect(g.trussSpacing).toBe(truss.spacing);
  });
  it('post and beam is open unless sheathed', () => {
    const w = defaultWallInput();
    w.option = 'postBeam';
    expect(wallSystemOf(w)).toBe('post-beam-open');
    w.postBeam.sheathing = 'sheathed';
    expect(wallSystemOf(w)).toBe('post-beam-sheathed');
  });
});
