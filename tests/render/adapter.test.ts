// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { addPaperBackground, drawCommands, generatePaperGrain, TEXT_SUPERSAMPLE, TextPool } from '@/render/phaserAdapter';
import { ensureFontsLoaded, HAND_FONT, HAND_FONT_STACK } from '@/render/fonts';
import type { DrawCommand } from '@/viz/types';

function mockText() {
  const t: Record<string, unknown> = { calls: {} as Record<string, unknown[]> };
  const rec = (name: string) => (...args: unknown[]) => {
    (t.calls as Record<string, unknown[]>)[name] = args;
    return t;
  };
  for (const n of ['setPadding', 'setDepth', 'setVisible', 'setFontSize', 'setColor', 'setText', 'setScale', 'setOrigin', 'setPosition', 'setRotation']) t[n] = rec(n);
  t.destroy = vi.fn();
  return t as Record<string, unknown> & { calls: Record<string, unknown[]>; destroy: ReturnType<typeof vi.fn> };
}

function mockScene() {
  const texts: ReturnType<typeof mockText>[] = [];
  const scene = { add: { text: vi.fn(() => { const t = mockText(); texts.push(t); return t; }) } };
  return { scene: scene as never, texts };
}

function mockGraphics() {
  const log: string[] = [];
  const g = {
    clear: () => log.push('clear'),
    lineStyle: (w: number, c: number, a: number) => log.push(`lineStyle ${w} ${c} ${a}`),
    beginPath: () => log.push('begin'),
    moveTo: (x: number, y: number) => log.push(`moveTo ${x} ${y}`),
    lineTo: (x: number, y: number) => log.push(`lineTo ${x} ${y}`),
    strokePath: () => log.push('stroke'),
    fillStyle: (c: number, a: number) => log.push(`fillStyle ${c} ${a}`),
    fillPoints: (pts: unknown[], close: boolean) => log.push(`fill ${pts.length} ${close}`),
  };
  return { g: g as never, log };
}

const cmds: DrawCommand[] = [
  { kind: 'text', at: { x: 5, y: 6 }, text: 'hi', size: 6, color: '#ff0000', align: 'left', rotation: 0.5, layer: 9 },
  { kind: 'fill', polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], color: '#102030', alpha: 0.5, layer: 2 },
  { kind: 'stroke', points: [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 5, y: 5 }], width: 2, color: '#ff0000', alpha: 0.7, layer: 1 },
  { kind: 'stroke', points: [{ x: 0, y: 0 }], width: 2, color: '#ff0000', alpha: 0.7, layer: 0 },
  { kind: 'fill', polygon: [{ x: 0, y: 0 }], color: '#000000', alpha: 1, layer: 0 },
];

describe('drawCommands', () => {
  it('draws strokes and fills in layer order and skips degenerate shapes', () => {
    const { g, log } = mockGraphics();
    const { scene } = mockScene();
    drawCommands(g, new TextPool(scene), cmds);
    expect(log).toEqual([
      'clear',
      `lineStyle 2 ${0xff0000} 0.7`,
      'begin',
      'moveTo 0 0',
      'lineTo 3 4',
      'lineTo 5 5',
      'stroke',
      `fillStyle ${0x102030} 0.5`,
      'fill 3 true',
    ]);
  });

  it('reuses pooled texts across redraws and hides the spare ones', () => {
    const { g } = mockGraphics();
    const { scene, texts } = mockScene();
    const pool = new TextPool(scene);
    drawCommands(g, pool, cmds);
    expect(texts).toHaveLength(1);
    expect(pool.inUse).toBe(1);
    const t = texts[0]!;
    expect(t.calls.setFontSize).toEqual([6 * TEXT_SUPERSAMPLE]);
    expect(t.calls.setText).toEqual(['hi']);
    expect(t.calls.setColor).toEqual(['#ff0000']);
    expect(t.calls.setOrigin).toEqual([0, 0.5]);
    expect(t.calls.setPosition).toEqual([5, 6]);
    expect(t.calls.setRotation).toEqual([0.5]);
    expect(t.calls.setScale).toEqual([1 / TEXT_SUPERSAMPLE]);
    drawCommands(g, pool, cmds);
    expect(texts).toHaveLength(1); // reused
    drawCommands(g, pool, []);
    expect(pool.inUse).toBe(0);
    expect(t.calls.setVisible).toEqual([false]);
  });

  it('aligns right and centre text and destroys the pool', () => {
    const { g } = mockGraphics();
    const { scene, texts } = mockScene();
    const pool = new TextPool(scene);
    const base = { kind: 'text', at: { x: 0, y: 0 }, text: 'a', size: 1, color: '#000000', rotation: 0, layer: 0 } as const;
    drawCommands(g, pool, [{ ...base, align: 'right' }, { ...base, align: 'center' }]);
    expect(texts.map((t) => t.calls.setOrigin)).toEqual([[1, 0.5], [0.5, 0.5]]);
    pool.destroy();
    expect(texts.every((t) => t.destroy.mock.calls.length === 1)).toBe(true);
    expect(pool.inUse).toBe(0);
  });
});

describe('paper', () => {
  it('generates deterministic RGBA grain', () => {
    const a = generatePaperGrain(16, 1);
    expect(a).toHaveLength(16 * 16 * 4);
    expect(generatePaperGrain(16, 1)).toEqual(a);
    expect(generatePaperGrain(16, 2)).not.toEqual(a);
    const alphas = Array.from({ length: 256 }, (_, i) => a[i * 4 + 3]!);
    expect(Math.max(...alphas)).toBeGreaterThan(40);
    expect(alphas.filter((v) => v < 30).length).toBeGreaterThan(100); // mostly faint
  });

  it('sets the camera colour, builds the texture once and keeps the sprite covering the view', () => {
    const calls: Record<string, unknown[]> = {};
    const sprite: Record<string, unknown> = {};
    for (const n of ['setOrigin', 'setDepth', 'setAlpha', 'setPosition', 'setSize', 'setTileScale', 'setTilePosition']) {
      sprite[n] = (...a: unknown[]) => { calls[n] = a; return sprite; };
    }
    sprite.destroy = vi.fn();
    const cam = { zoom: 2, worldView: { x: 10, y: 20, width: 300, height: 200 }, setBackgroundColor: vi.fn() };
    const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn() };
    const tex = { getContext: () => ctx, refresh: vi.fn() };
    const existing = new Set<string>();
    const scene = {
      cameras: { main: cam },
      textures: { exists: (k: string) => existing.has(k), createCanvas: vi.fn((k: string) => { existing.add(k); return tex; }) },
      add: { tileSprite: vi.fn(() => sprite) },
    } as never;
    const paper = addPaperBackground(scene, { paper: '#f4eddc', size: 8 });
    expect(cam.setBackgroundColor).toHaveBeenCalledWith('#f4eddc');
    expect(ctx.putImageData).toHaveBeenCalledTimes(1);
    expect(calls.setSize).toEqual([300, 200]);
    expect(calls.setTileScale).toEqual([0.5, 0.5]);
    expect(calls.setTilePosition).toEqual([20, 40]);
    cam.zoom = 4;
    paper.update();
    expect(calls.setTileScale).toEqual([0.25, 0.25]);
    addPaperBackground(scene, { paper: '#f4eddc', size: 8 }); // texture exists already
    expect((scene as unknown as { textures: { createCanvas: ReturnType<typeof vi.fn> } }).textures.createCanvas).toHaveBeenCalledTimes(1);
    paper.destroy();
    expect(sprite.destroy).toHaveBeenCalled();
  });
});

describe('fonts', () => {
  it('exports the family names', () => {
    expect(HAND_FONT).toBe('Patrick Hand');
    expect(HAND_FONT_STACK).toContain(`'Patrick Hand'`);
  });

  it('resolves when the font API is missing, fails, or works', async () => {
    const doc = document as unknown as { fonts?: unknown };
    await expect(ensureFontsLoaded()).resolves.toBeUndefined(); // jsdom: no document.fonts
    doc.fonts = { load: vi.fn(() => Promise.reject(new Error('nope'))) };
    await expect(ensureFontsLoaded()).resolves.toBeUndefined();
    const load = vi.fn(() => Promise.resolve([]));
    doc.fonts = { load };
    await expect(ensureFontsLoaded()).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledWith('16px "Patrick Hand"');
    delete doc.fonts;
  });
});
