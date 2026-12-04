/** Phaser 2D camera transform, as pure functions: screen = cam + o + zoom * (world - scroll - o), with o = size * origin. */
export interface CamGeom {
  /** Viewport position on the canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
  originX: number;
  originY: number;
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** World point under a screen point (Camera.getWorldPoint reads a matrix that is stale until the next render). */
export function screenToWorld(c: CamGeom, sx: number, sy: number): Pt {
  const ox = c.width * c.originX;
  const oy = c.height * c.originY;
  return { x: (sx - c.x - ox) / c.zoom + ox + c.scrollX, y: (sy - c.y - oy) / c.zoom + oy + c.scrollY };
}

/** Scroll that puts `world` under screen point (sx, sy) at the camera's current zoom. */
export function scrollFor(c: CamGeom, world: Pt, sx: number, sy: number): Pt {
  const ox = c.width * c.originX;
  const oy = c.height * c.originY;
  return { x: world.x - ox - (sx - c.x - ox) / c.zoom, y: world.y - oy - (sy - c.y - oy) / c.zoom };
}
