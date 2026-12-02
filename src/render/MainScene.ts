import Phaser from 'phaser';
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import { buildVizFrame } from '@/viz';
import type { VizFrame, VizSettings } from '@/viz';
import { DEFAULT_SKETCH_STYLE, LAYER, renderFrame } from '@/render/sketch';
import type { DrawCommand } from '@/viz';
import { addPaperBackground, drawCommands, TextPool, type PaperBackground } from '@/render/phaserAdapter';
import { ensureFontsLoaded } from '@/render/fonts';

/** What the app asks the scene to show; set as game.registry 'view'. */
export interface SceneView {
  truss: TrussModel | null;
  run: AnalysisRun | null;
  settings: VizSettings;
}

/** Screen-pixel margins the fit must keep clear (HTML overlays on the canvas); registry 'fitInsets'. */
export interface FitInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** What the scene reports back after each draw; set as game.registry 'frameInfo'. */
export interface FrameInfo {
  frame: VizFrame;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;
const DOUBLE_TAP_MS = 300;

/**
 * Draws the truss in the pencil-sketch / cel-shaded style: AnalysisRun -> VizFrame (src/viz) ->
 * DrawCommands (src/render/sketch) -> Phaser. Handles pan / zoom / fit for mouse and touch.
 */
export class MainScene extends Phaser.Scene {
  private pinchDist = 0;
  private lastTap = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private downMoved = false;
  private downX = 0;
  private downY = 0;
  /** Fit bounds in world coords (inches, y down). */
  private bounds = { x0: -168, x1: 168, y0: -84, y1: 0 };
  /** Truss node extent last fitted to; refit only when the geometry changes. */
  private geomKey = '';
  private view: SceneView | null = null;
  private gfx: Phaser.GameObjects.Graphics | null = null;
  private texts: TextPool | null = null;
  private paper: PaperBackground | null = null;
  private ready = false;
  private insets: FitInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** The user has panned or zoomed since the last automatic fit. */
  private userMoved = false;

  constructor() {
    super('MainScene');
  }

  create(): void {
    this.input.addPointer(2); // mouse + >= 3 touch pointers
    this.paper = addPaperBackground(this, { paper: DEFAULT_SKETCH_STYLE.paper });
    this.gfx = this.add.graphics();
    this.texts = new TextPool(this);
    this.ready = true;
    // The app publishes what to show in the game registry; it may do so before this scene starts.
    const view = this.registry.get('view') as SceneView | undefined;
    if (view) this.show(view);
    this.registry.events.on('changedata-view', (_p: unknown, v: SceneView) => this.show(v));
    const insets = this.registry.get('fitInsets') as FitInsets | undefined;
    if (insets) this.insets = insets;
    // Overlays changed size (legend appeared, toolbar opened): re-fit unless the user moved the view.
    this.registry.events.on('changedata-fitInsets', (_p: unknown, i: FitInsets) => {
      this.insets = i;
      if (!this.userMoved) this.fitToView();
    });
    // Labels use a handwritten web font: redraw once it is ready.
    void ensureFontsLoaded().then(() => this.draw());

    this.scale.on('resize', () => this.fitToView());
    this.cameras.main.on('followupdate', () => this.paper?.update());

    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      this.zoomAt(p.x, p.y, this.cameras.main.zoom * Math.exp(-dy * 0.001));
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.downMoved = false;
      this.downX = p.x;
      this.downY = p.y;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onMove(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => this.onUp(p));
    this.input.keyboard?.on('keydown-F', () => this.fitToView());
  }

  update(): void {
    this.paper?.update();
  }

  private show(v: SceneView): void {
    this.view = v;
    if (!this.ready) return;
    const drawn = this.draw();
    const frame = drawn?.frame ?? null;
    // Re-fit whenever the geometry's extent changes (new template, span, pitch, overhang...), but
    // not for load, view or selection changes, so the user's own pan/zoom is kept.
    const nodes = v.truss?.nodes ?? [];
    if (frame && nodes.length) {
      const xs = nodes.map((n) => n.x);
      const ys = nodes.map((n) => n.y);
      const key = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((n) => n.toFixed(3)).join();
      if (key !== this.geomKey) {
        this.geomKey = key;
        this.bounds = drawn?.extent ?? { x0: frame.bounds.x0, x1: frame.bounds.x1, y0: -frame.bounds.y1, y1: -frame.bounds.y0 };
        this.fitToView();
      }
    }
  }

  private draw(): { frame: VizFrame; extent: Extent | null } | null {
    const g = this.gfx;
    const v = this.view;
    if (!g || !this.texts || !v) return null;
    const frame = buildVizFrame(v.run, v.truss, v.settings);
    this.registry.set('frameInfo', { frame } satisfies FrameInfo);
    const shown: VizFrame = v.settings.showUndeformedGhost
      ? frame
      : { ...frame, members: frame.members.map((m) => ({ ...m, undeformed: [] })) };
    g.clear();
    const commands = renderFrame(shown, DEFAULT_SKETCH_STYLE);
    drawCommands(g, this.texts, commands);
    return { frame, extent: drawnExtent(commands) };
  }

  /** Fit the drawing (with margin) into the viewport. */
  fitToView(): void {
    const cam = this.cameras.main;
    const { x0, x1, y0, y1 } = this.bounds;
    const w = Math.max(x1 - x0, 1);
    const h = Math.max(y1 - y0, 1);
    // Fit into the part of the canvas not covered by overlays (keep at least half of it).
    const ins = this.insets;
    const availW = Math.max(cam.width - ins.left - ins.right, cam.width * 0.5);
    const availH = Math.max(cam.height - ins.top - ins.bottom, cam.height * 0.5);
    const margin = 0.92;
    const zoom = Phaser.Math.Clamp(Math.min((availW * margin) / w, (availH * margin) / h), MIN_ZOOM, MAX_ZOOM);
    cam.setZoom(zoom);
    // Centre the drawing in the free area: shift by half the inset difference, in world units.
    const dx = ((cam.width - availW) / 2 - Math.min(ins.right, (cam.width - availW) / 2)) / zoom;
    const dy = ((cam.height - availH) / 2 - Math.min(ins.bottom, (cam.height - availH) / 2)) / zoom;
    cam.centerOn((x0 + x1) / 2 - dx, (y0 + y1) / 2 - dy);
    this.userMoved = false;
    this.paper?.update();
  }

  private zoomAt(sx: number, sy: number, newZoom: number): void {
    const cam = this.cameras.main;
    const z = Phaser.Math.Clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
    const before = cam.getWorldPoint(sx, sy);
    cam.setZoom(z);
    this.userMoved = true;
    const after = cam.getWorldPoint(sx, sy);
    cam.scrollX += before.x - after.x;
    cam.scrollY += before.y - after.y;
  }

  private onMove(p: Phaser.Input.Pointer): void {
    const { pointer1: p1, pointer2: p2 } = this.input;
    if (p1.isDown && p2.isDown) {
      const d = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
      if (this.pinchDist > 0) {
        this.zoomAt((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, this.cameras.main.zoom * (d / this.pinchDist));
      }
      this.pinchDist = d;
      this.downMoved = true;
      return;
    }
    this.pinchDist = 0;
    if (!p.isDown) return;
    if (Math.hypot(p.x - this.downX, p.y - this.downY) > 6) this.downMoved = true;
    const cam = this.cameras.main;
    this.userMoved = true;
    cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
    cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
  }

  private onUp(p: Phaser.Input.Pointer): void {
    this.pinchDist = 0;
    if (!p.wasTouch || this.downMoved) return;
    const now = this.time.now;
    if (now - this.lastTap < DOUBLE_TAP_MS && Math.hypot(p.x - this.lastTapX, p.y - this.lastTapY) < 30) {
      this.fitToView();
      this.lastTap = 0;
    } else {
      this.lastTap = now;
      this.lastTapX = p.x;
      this.lastTapY = p.y;
    }
  }
}

interface Extent {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * World extent (y down) of everything actually drawn, including labels and support hatching, but
 * not the background grid. Text is approximated from its size and length.
 */
export function drawnExtent(commands: readonly DrawCommand[]): Extent | null {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number, r = 0): void => {
    x0 = Math.min(x0, x - r);
    x1 = Math.max(x1, x + r);
    y0 = Math.min(y0, y - r);
    y1 = Math.max(y1, y + r);
  };
  for (const c of commands) {
    if (c.layer <= LAYER.grid) continue;
    if (c.kind === 'stroke') for (const p of c.points) add(p.x, p.y, c.width / 2);
    else if (c.kind === 'fill') for (const p of c.polygon) add(p.x, p.y);
    else {
      // Half-diagonal of the text box covers any rotation; anchor shifts for left/right alignment.
      const w = c.size * 0.55 * c.text.length;
      const cx = c.align === 'left' ? c.at.x + w / 2 : c.align === 'right' ? c.at.x - w / 2 : c.at.x;
      add(cx, c.at.y, Math.hypot(w / 2, c.size * 0.6));
    }
  }
  return Number.isFinite(x0) ? { x0, x1, y0, y1 } : null;
}
