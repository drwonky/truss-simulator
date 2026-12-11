import { describe, expect, it } from 'vitest';
import { scrollFor, screenToWorld, type CamGeom } from '@/render/cameraMath';

const cam: CamGeom = { x: 0, y: 0, width: 800, height: 600, originX: 0.5, originY: 0.5, scrollX: 120, scrollY: -40, zoom: 1.5 };

describe('cameraMath', () => {
  it('screen centre maps to scroll + half size at zoom 1 and any zoom', () => {
    const w = screenToWorld(cam, 400, 300);
    expect(w.x).toBeCloseTo(520);
    expect(w.y).toBeCloseTo(260);
  });
  it('round trips: scrollFor puts the world point back under the screen point', () => {
    const w = screenToWorld(cam, 130, 470);
    const s = scrollFor(cam, w, 130, 470);
    expect(s.x).toBeCloseTo(cam.scrollX);
    expect(s.y).toBeCloseTo(cam.scrollY);
  });
  it('anchor stays fixed after a zoom', () => {
    const before = screenToWorld(cam, 130, 470);
    const z = { ...cam, zoom: 3.2 };
    const s = scrollFor(z, before, 130, 470);
    const after = screenToWorld({ ...z, scrollX: s.x, scrollY: s.y }, 130, 470);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
});
