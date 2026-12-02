import Phaser from 'phaser';
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';

/** What the app asks the scene to show; set as game.registry 'view'. */
export interface SceneView {
  truss: TrussModel | null;
  run: AnalysisRun | null;
  selected: string | null;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;
const DOUBLE_TAP_MS = 300;

/** Draws the current truss (members colored tension/compression from the envelope), with pan / zoom / fit. */
export class MainScene extends Phaser.Scene {
  private pinchDist = 0;
  private lastTap = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private downMoved = false;
  private downX = 0;
  private downY = 0;
  /** World units = inches; world y = -model y (Phaser y points down). */
  private bounds = { x0: -168, x1: 168, y0: -84, y1: 0 };
  private model: TrussModel | null = null;
  private run: AnalysisRun | null = null;
  private selected: string | null = null;
  private gfx: Phaser.GameObjects.Graphics | null = null;
  private ready = false;
  /** Whether the view has been fitted to a real truss yet. */
  private fitted = false;

  constructor() {
    super('MainScene');
  }

  create(): void {
    this.input.addPointer(2); // mouse + >= 3 touch pointers
    this.gfx = this.add.graphics();
    this.ready = true;
    // The app publishes what to show in the game registry; it may do so before this scene starts.
    const view = this.registry.get('view') as SceneView | undefined;
    if (view) this.applyView(view);
    this.registry.events.on('changedata-view', (_p: unknown, v: SceneView) => this.applyView(v));
    this.draw();
    this.fitToView();

    this.scale.on('resize', () => this.fitToView());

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

  private applyView(v: SceneView): void {
    this.selected = v.selected;
    this.setTruss(v.truss, v.run);
  }

  /** Show a truss and (optionally) its analysis. Safe to call before the scene has started. */
  setTruss(model: TrussModel | null, run: AnalysisRun | null): void {
    this.model = model;
    this.run = run;
    // Re-fit whenever the geometry's extent changes (new template, span, pitch, overhang...), but
    // not for load or selection changes, so the user's own pan/zoom is kept while editing loads.
    let refit = false;
    if (model && model.nodes.length) {
      const xs = model.nodes.map((n) => n.x);
      const ys = model.nodes.map((n) => -n.y);
      const next = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      const prev = this.bounds;
      refit =
        !this.fitted ||
        Math.abs(next.x0 - prev.x0) > 1e-6 ||
        Math.abs(next.x1 - prev.x1) > 1e-6 ||
        Math.abs(next.y0 - prev.y0) > 1e-6 ||
        Math.abs(next.y1 - prev.y1) > 1e-6;
      this.bounds = next;
    }
    if (!this.ready) return;
    this.draw();
    if (refit) {
      this.fitToView();
      this.fitted = true;
    }
  }

  setSelected(member: string | null): void {
    this.selected = member;
    if (this.ready) this.draw();
  }

  private draw(): void {
    const g = this.gfx;
    if (!g) return;
    g.clear();
    const { x0, x1, y0, y1 } = this.bounds;
    const pad = Math.max(x1 - x0, y1 - y0, 48);
    // faint 1 ft grid
    g.lineStyle(1, 0xcfc6ad, 0.35);
    const gx0 = Math.floor((x0 - pad) / 12) * 12;
    const gy0 = Math.floor((y0 - pad) / 12) * 12;
    for (let x = gx0; x <= x1 + pad; x += 12) g.lineBetween(x, y0 - pad, x, y1 + pad);
    for (let y = gy0; y <= y1 + pad; y += 12) g.lineBetween(x0 - pad, y, x1 + pad, y);
    const m = this.model;
    if (!m) return;
    const nodes = new Map(m.nodes.map((n) => [n.id, n]));
    const env = new Map((this.run?.envelope ?? []).map((r) => [r.member, r]));
    const maxN = Math.max(1, ...[...env.values()].map((r) => Math.abs(r.axial)));
    for (const mem of m.members) {
      const a = nodes.get(mem.start);
      const b = nodes.get(mem.end);
      if (!a || !b) continue;
      const r = env.get(mem.id);
      // Interim coloring until Phase 4: blue = tension, red = compression, intensity = |N|.
      let color = 0x2b2a26;
      if (r && Math.abs(r.axial) > 1e-6) {
        const t = Math.min(1, Math.abs(r.axial) / maxN);
        const base = r.axial > 0 ? [0x2f, 0x6f, 0xb5] : [0xc4, 0x3c, 0x2f];
        const mix = (c: number): number => Math.round(0x8a + (c - 0x8a) * (0.35 + 0.65 * t));
        color = (mix(base[0]!) << 16) | (mix(base[1]!) << 8) | mix(base[2]!);
      }
      const w = mem.role === 'web' ? 2.5 : 4;
      if (mem.id === this.selected) {
        g.lineStyle(w + 6, 0xf2c14e, 0.9);
        g.lineBetween(a.x, -a.y, b.x, -b.y);
      }
      g.lineStyle(w, color, 1);
      g.lineBetween(a.x, -a.y, b.x, -b.y);
    }
    // supports: triangle (pin) or triangle + line (roller)
    g.lineStyle(2, 0x2b2a26, 1);
    for (const s of m.supports) {
      const n = nodes.get(s.node);
      if (!n) continue;
      const x = n.x;
      const y = -n.y;
      g.strokeTriangle(x, y, x - 6, y + 10, x + 6, y + 10);
      if (s.type === 'roller') g.lineBetween(x - 8, y + 13, x + 8, y + 13);
    }
  }

  /** Fit truss bounds (with margin) into the viewport. */
  fitToView(): void {
    const cam = this.cameras.main;
    const { x0, x1, y0, y1 } = this.bounds;
    const w = Math.max(x1 - x0, 1);
    const h = Math.max(y1 - y0 + 20, 1);
    const margin = 0.85;
    const zoom = Math.min((cam.width * margin) / w, (cam.height * margin) / h);
    cam.setZoom(Phaser.Math.Clamp(zoom, MIN_ZOOM, MAX_ZOOM));
    cam.centerOn((x0 + x1) / 2, (y0 + y1 + 10) / 2);
  }

  private zoomAt(sx: number, sy: number, newZoom: number): void {
    const cam = this.cameras.main;
    const z = Phaser.Math.Clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
    const before = cam.getWorldPoint(sx, sy);
    cam.setZoom(z);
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
