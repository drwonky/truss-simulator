/**
 * Draws DrawCommand[] with Phaser: strokes and fills on one Graphics object, text through a
 * reusable pool of Text objects. Phaser is only used as a type here, so this module can be
 * imported (and unit-tested with mocks) without a browser.
 */
import type Phaser from 'phaser';
import type { DrawCommand, Pt } from '@/viz/types';
import { HAND_FONT_STACK } from './fonts';
import { hexToInt } from './sketch/color';
import { createRng } from './sketch/rng';

/** Text is rasterised at this many times its world size and scaled down, so it stays crisp when zoomed in. */
export const TEXT_SUPERSAMPLE = 8;

/** Pool of Phaser Text objects reused across redraws. */
export class TextPool {
  private items: Phaser.GameObjects.Text[] = [];
  private used = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly depth = 10,
  ) {}

  /** Start a redraw: every text becomes available again. */
  begin(): void {
    this.used = 0;
  }

  acquire(): Phaser.GameObjects.Text {
    let t = this.items[this.used];
    if (!t) {
      t = this.scene.add.text(0, 0, '', { fontFamily: HAND_FONT_STACK, fontSize: '16px', color: '#000000' });
      t.setPadding(2, 3, 2, 3);
      t.setDepth(this.depth);
      this.items.push(t);
    }
    this.used++;
    t.setVisible(true);
    return t;
  }

  /** Finish a redraw: hide the texts that were not used. */
  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.setVisible(false);
  }

  /** Number of Text objects currently in use (for tests / diagnostics). */
  get inUse(): number {
    return this.used;
  }

  destroy(): void {
    for (const t of this.items) t.destroy();
    this.items = [];
    this.used = 0;
  }
}

/** Sort a copy of the commands by layer (stable). */
function byLayer(commands: readonly DrawCommand[]): DrawCommand[] {
  return commands
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.layer - b.c.layer || a.i - b.i)
    .map(({ c }) => c);
}

/**
 * Redraw everything: clears the graphics, draws strokes / fills in layer order and places texts.
 * Texts are drawn above the graphics (Phaser cannot interleave a Text between Graphics calls), so
 * they sit on top of every stroke, which is what labels want.
 */
export function drawCommands(
  graphics: Phaser.GameObjects.Graphics,
  textPool: TextPool,
  commands: readonly DrawCommand[],
): void {
  graphics.clear();
  textPool.begin();
  for (const c of byLayer(commands)) {
    if (c.kind === 'stroke') {
      if (c.points.length < 2) continue;
      graphics.lineStyle(c.width, hexToInt(c.color), c.alpha);
      graphics.beginPath();
      graphics.moveTo(c.points[0]!.x, c.points[0]!.y);
      for (let i = 1; i < c.points.length; i++) graphics.lineTo(c.points[i]!.x, c.points[i]!.y);
      graphics.strokePath();
    } else if (c.kind === 'fill') {
      if (c.polygon.length < 3) continue;
      graphics.fillStyle(hexToInt(c.color), c.alpha);
      graphics.fillPoints(c.polygon as Pt[], true);
    } else {
      const t = textPool.acquire();
      t.setFontSize(c.size * TEXT_SUPERSAMPLE);
      t.setColor(c.color);
      t.setText(c.text);
      t.setScale(1 / TEXT_SUPERSAMPLE);
      t.setOrigin(c.align === 'left' ? 0 : c.align === 'right' ? 1 : 0.5, 0.5);
      t.setPosition(c.at.x, c.at.y);
      t.setRotation(c.rotation);
    }
  }
  textPool.end();
}

/* ------------------------------------------------------------------ */
/* Paper                                                               */
/* ------------------------------------------------------------------ */

/**
 * Grain pixels for a paper texture: RGBA, mostly transparent speckle in warm dark / light flecks.
 * Pure and seeded, so it can be tested without a canvas.
 */
export function generatePaperGrain(size: number, seed = 7): Uint8ClampedArray {
  const rng = createRng(seed);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = rng.gauss();
    const dark = v < 0;
    const a = Math.min(1, Math.abs(v) / 2.4);
    data[i * 4] = dark ? 90 : 255;
    data[i * 4 + 1] = dark ? 78 : 252;
    data[i * 4 + 2] = dark ? 60 : 240;
    data[i * 4 + 3] = Math.round(a * a * 255);
  }
  return data;
}

export interface PaperOptions {
  /** Texture key. Default 'paper-grain'. */
  key?: string;
  /** Tile size in px. Default 256. */
  size?: number;
  /** Opacity of the grain overlay. Default 0.16. */
  alpha?: number;
  /** Paper colour (camera background), '#rrggbb'. */
  paper: string;
  seed?: number;
}

export interface PaperBackground {
  sprite: Phaser.GameObjects.TileSprite;
  /** Keep the grain covering the camera; call from Scene.update or after pan / zoom / resize. */
  update(): void;
  destroy(): void;
}

/**
 * Paper: sets the camera background colour and lays a tiled grain texture behind the drawing.
 * The grain keeps a constant screen scale (it does not magnify when zooming) and pans with the world.
 */
export function addPaperBackground(scene: Phaser.Scene, options: PaperOptions): PaperBackground {
  const key = options.key ?? 'paper-grain';
  const size = options.size ?? 256;
  const cam = scene.cameras.main;
  cam.setBackgroundColor(options.paper);
  if (!scene.textures.exists(key)) {
    const tex = scene.textures.createCanvas(key, size, size);
    if (tex) {
      const ctx = tex.getContext();
      const img = ctx.createImageData(size, size);
      img.data.set(generatePaperGrain(size, options.seed));
      ctx.putImageData(img, 0, 0);
      tex.refresh();
    }
  }
  const sprite = scene.add.tileSprite(0, 0, 10, 10, key).setOrigin(0, 0).setDepth(-1000).setAlpha(options.alpha ?? 0.16);
  const update = (): void => {
    const v = cam.worldView;
    sprite.setPosition(v.x, v.y);
    sprite.setSize(v.width, v.height);
    sprite.setTileScale(1 / cam.zoom, 1 / cam.zoom);
    sprite.setTilePosition(v.x * cam.zoom, v.y * cam.zoom);
  };
  update();
  return { sprite, update, destroy: () => sprite.destroy() };
}
