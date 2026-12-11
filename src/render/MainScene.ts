import Phaser from 'phaser';
import { screenToWorld, scrollFor, type CamGeom } from './cameraMath';
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import type { JointChecks } from '@/design/types';
import type { ProgressiveResults } from '@/design/progressive';
import type { SteelJointChecks } from '@/design/steel/joints';
import { buildVizFrame } from '@/viz';
import type { VizFrame, VizSettings } from '@/viz';
import { DEFAULT_SKETCH_STYLE, LAYER, renderFrame } from '@/render/sketch';
import type { DrawCommand } from '@/viz';
import { addPaperBackground, drawCommands, TextPool, type PaperBackground } from '@/render/phaserAdapter';
import { ensureFontsLoaded } from '@/render/fonts';
import { CollapseAnimation } from '@/render/collapse/animation';
import { defaultFailureMembers, type CollapseInput } from '@/render/collapse';

/** What the app asks the scene to show; set as game.registry 'view'. */
export interface SceneView {
  truss: TrussModel | null;
  run: AnalysisRun | null;
  settings: VizSettings;
  /** Bolted joint checks (only when the truss is bolted). */
  joints?: JointChecks | null;
  /** Welded steel joint checks (only when the truss is steel). */
  steelJoints?: SteelJointChecks | null;
  /** Progressive failure analysis of every combination (what fails, in order, as the load grows). */
  progressive?: ProgressiveResults | null;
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

/** Test hook, `window.__truss`: forces a joint failure at half load so a collapse can be tested before real bolt checks fail. */
export interface TrussDebug {
  /** Make `node` fail at load factor 0.5 (members released default to all but one at that joint); `null` clears. */
  forceFailure(node: string | null, members?: string[]): void;
  /** Nodes of the frame being shown. */
  nodes(): string[];
  /** True while a collapse is showing. */
  collapsed(): boolean;
  /** True once a showing collapse has come to rest (the canvas stops changing). */
  settled(): boolean;
  /** World point under a screen (canvas) point, with the camera's real transform. */
  worldAt(sx: number, sy: number): { x: number; y: number };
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
  private pinchMid: { x: number; y: number } | null = null;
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
  private collapse: CollapseAnimation | null = null;
  /** Load factor and view key (everything but the load factor) of the previous show(). */
  private prevLoad: number | null = null;
  private viewKey = '';
  private forced: { node: string; members?: string[] } | null = null;
  private lastFrame: VizFrame | null = null;
  /** Load factor at which the running collapse started. */
  private collapseAt: number | null = null;

  constructor() {
    super('MainScene');
  }

  create(): void {
    this.input.addPointer(2); // mouse + >= 3 touch pointers
    this.paper = addPaperBackground(this, { paper: DEFAULT_SKETCH_STYLE.paper });
    this.gfx = this.add.graphics();
    this.texts = new TextPool(this);
    this.collapse = new CollapseAnimation(this, this.gfx, this.texts);
    this.ready = true;
    (window as unknown as { __truss?: TrussDebug }).__truss = {
      forceFailure: (node, members) => {
        this.forced = node ? { node, ...(members ? { members } : {}) } : null;
        this.viewKey = ''; // restore the intact drawing; the next load ramp passing 0.5 collapses it
        if (this.view) this.show(this.view);
      },
      nodes: () => this.lastFrame?.joints.map((j) => j.node) ?? [],
      collapsed: () => this.collapse?.active ?? false,
      settled: () => this.collapse?.settled ?? false,
      worldAt: (sx, sy) => screenToWorld(this.geom(), sx, sy),
    };
    this.events.once('shutdown', () => {
      this.collapse?.destroy();
      delete (window as unknown as { __truss?: TrussDebug }).__truss;
    });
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

    // A resize (window, rotation, a phone's address bar showing or hiding) re-fits only if the user has
    // not moved the view; otherwise it keeps the world point at the centre where it was.
    this.scale.on('resize', (_size: unknown, _base: unknown, _display: unknown, prevW: number, prevH: number) => {
      if (!this.userMoved) {
        this.fitToView();
        return;
      }
      const cam = this.cameras.main;
      const w = Number.isFinite(prevW) ? prevW : cam.width;
      const h = Number.isFinite(prevH) ? prevH : cam.height;
      const centre = { x: cam.scrollX + w / 2, y: cam.scrollY + h / 2 };
      cam.centerOn(centre.x, centre.y);
      this.paper?.update();
    });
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

  update(_time: number, delta: number): void {
    this.paper?.update();
    this.collapse?.update(delta);
  }

  private show(v: SceneView): void {
    const prevView = this.view;
    this.view = v;
    if (!this.ready) return;
    // Any change but the load ramp (new model, results, view settings), or the load dropping back
    // below the failure point (Replay, scrubbing), puts the intact truss back.
    const { loadFactor, ...rest } = v.settings;
    const key = JSON.stringify(rest);
    const changed = !prevView || prevView.truss !== v.truss || prevView.run !== v.run || key !== this.viewKey;
    this.viewKey = key;
    const before = this.prevLoad;
    this.prevLoad = loadFactor;
    if (this.collapse?.active && (changed || (this.collapseAt !== null && loadFactor < this.collapseAt))) this.restoreIntact();
    const drawn = this.draw();
    const frame = drawn?.frame ?? null;
    if (frame && before !== null && !this.collapse?.active) {
      const failure = this.failureOf(frame);
      if (failure && before < failure.atLoadFactor && failure.atLoadFactor <= loadFactor) this.startCollapse(frame, failure.input, failure.atLoadFactor);
    }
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

  /** The failure to animate for this frame: the forced one (test hook) or the frame's own sequence. */
  private failureOf(frame: VizFrame): { input: CollapseInput; atLoadFactor: number } | null {
    const f = this.forced;
    if (f) {
      if (!frame.joints.some((j) => j.node === f.node)) return null;
      const failure = { node: f.node, members: f.members ?? defaultFailureMembers(frame, f.node), atLoadFactor: 0.5 };
      return { input: failure, atLoadFactor: 0.5 };
    }
    const first = frame.failures?.events[0];
    if (frame.failures && first) {
      return { input: { events: frame.failures.events, status: frame.failures.status }, atLoadFactor: first.atLoadFactor };
    }
    return frame.failure ? { input: frame.failure, atLoadFactor: frame.failure.atLoadFactor } : null;
  }

  private startCollapse(frame: VizFrame, input: CollapseInput, atLoadFactor: number): void {
    const c = this.collapse;
    if (!c) return;
    c.start(shownFrame(frame, this.view?.settings), input);
    this.collapseAt = atLoadFactor;
    // Make sure the floor is on screen (the intact fit only covers the truss).
    const floor = c.floorTop;
    const cam = this.cameras.main;
    if (!this.userMoved && floor !== null && cam.worldView.bottom < floor + 6) {
      this.fitToView({ ...this.bounds, y1: Math.max(this.bounds.y1, floor + 6) });
      this.userMoved = false;
    }
  }

  /** Back to the intact drawing: drop the pieces and refit the view to the truss. */
  private restoreIntact(): void {
    this.collapse?.clear();
    this.collapseAt = null;
    if (!this.userMoved) this.fitToView();
  }

  private draw(): { frame: VizFrame; extent: Extent | null } | null {
    const g = this.gfx;
    const v = this.view;
    if (!g || !this.texts || !v) return null;
    const frame = buildVizFrame(v.run, v.truss, v.settings, v.joints ?? undefined, v.progressive ?? undefined, v.steelJoints ?? undefined);
    this.lastFrame = frame;
    this.registry.set('frameInfo', { frame } satisfies FrameInfo);
    if (this.collapse?.active) return { frame, extent: null }; // the pieces are showing
    const shown = shownFrame(frame, v.settings);
    g.clear();
    const commands = renderFrame(shown, DEFAULT_SKETCH_STYLE);
    drawCommands(g, this.texts, commands);
    return { frame, extent: drawnExtent(commands) };
  }

  /** Fit the drawing (with margin) into the viewport. */
  fitToView(bounds: Extent = this.bounds): void {
    const cam = this.cameras.main;
    const { x0, x1, y0, y1 } = bounds;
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

  private geom(): CamGeom {
    const c = this.cameras.main;
    return { x: c.x, y: c.y, width: c.width, height: c.height, originX: c.originX, originY: c.originY, scrollX: c.scrollX, scrollY: c.scrollY, zoom: c.zoom };
  }

  /** Zoom to `newZoom` and move so the world point now under (fromX, fromY) ends up under (toX, toY). */
  private zoomMove(fromX: number, fromY: number, toX: number, toY: number, newZoom: number): void {
    const cam = this.cameras.main;
    const world = screenToWorld(this.geom(), fromX, fromY);
    cam.setZoom(Phaser.Math.Clamp(newZoom, MIN_ZOOM, MAX_ZOOM));
    const s = scrollFor(this.geom(), world, toX, toY);
    cam.setScroll(s.x, s.y);
    this.userMoved = true;
  }

  private zoomAt(sx: number, sy: number, newZoom: number): void {
    this.zoomMove(sx, sy, sx, sy, newZoom);
  }

  private onMove(p: Phaser.Input.Pointer): void {
    const { pointer1: p1, pointer2: p2 } = this.input;
    if (p1.isDown && p2.isDown) {
      const d = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      if (this.pinchDist > 0 && this.pinchMid) {
        this.zoomMove(this.pinchMid.x, this.pinchMid.y, mx, my, this.cameras.main.zoom * (d / this.pinchDist));
      }
      this.pinchDist = d;
      this.pinchMid = { x: mx, y: my };
      this.downMoved = true;
      return;
    }
    if (this.pinchDist > 0) {
      // First move after a pinch: ignore it so one finger does not jump from a stale position.
      this.pinchDist = 0;
      this.pinchMid = null;
      return;
    }
    if (!p.isDown) return;
    if (Math.hypot(p.x - this.downX, p.y - this.downY) > 6) this.downMoved = true;
    const cam = this.cameras.main;
    this.userMoved = true;
    cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
    cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
  }

  private onUp(p: Phaser.Input.Pointer): void {
    this.pinchDist = 0;
    this.pinchMid = null;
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

/** The frame as drawn: the undeformed ghost only when it is switched on. */
function shownFrame(frame: VizFrame, settings: VizSettings | undefined): VizFrame {
  return settings?.showUndeformedGhost === false
    ? { ...frame, members: frame.members.map((m) => ({ ...m, undeformed: [] })) }
    : frame;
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
