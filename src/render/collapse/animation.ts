/**
 * Plays a structural collapse in a Phaser scene: pre-renders each member once into its own Graphics
 * (the usual sketch look), then each tick moves them to where the Matter simulation puts the bodies.
 * The physics runs in `sim.ts` with the Matter that ships with Phaser; this file only draws.
 */
import Phaser from 'phaser';
import type { DrawCommand, SketchStyle, VizFrame } from '@/viz/types';
import { drawCommands, TextPool } from '@/render/phaserAdapter';
import { hexToInt } from '@/render/sketch/color';
import { DEFAULT_SKETCH_STYLE } from '@/render/sketch/style';
import { buildCollapseModel, type CollapseInput, type CollapseModel, type CollapsePlan } from './model';
import { pieceCommands, sceneCommands } from './pieces';
import { createCollapseSim, type CollapseSim, type MatterLib } from './sim';

const BURST_MS = 900;
const BURST_COLOR = 0xc0301f;

interface Piece {
  id: string;
  angle0: number;
  gfx: Phaser.GameObjects.Graphics;
}

export class CollapseAnimation {
  private pieces: Piece[] = [];
  private bolts: Phaser.GameObjects.Graphics | null = null;
  private burst: Phaser.GameObjects.Graphics | null = null;
  private sim: CollapseSim | null = null;
  private model: CollapseModel | null = null;
  private empty: TextPool;
  private style: SketchStyle;
  /** Initial pose of every piece, to move its bolts along with it until they shear off. */
  private home = new Map<string, { x: number; y: number; angle: number }>();

  constructor(
    private readonly scene: Phaser.Scene,
    /** The scene's static graphics: shows the grid, supports, walls and floor while collapsing. */
    private readonly staticGfx: Phaser.GameObjects.Graphics,
    private readonly texts: TextPool,
    style: SketchStyle = DEFAULT_SKETCH_STYLE,
  ) {
    this.style = style;
    this.empty = new TextPool(scene);
  }

  /** True from `start` until `clear`: the intact truss must not be drawn. */
  get active(): boolean {
    return this.sim !== null;
  }

  /** True once the collapse has finished moving: the picture no longer changes. */
  get settled(): boolean {
    const sim = this.sim;
    if (!sim) return false;
    const last = Math.max(0, ...(this.model?.plan.map((p) => p.time) ?? []));
    return sim.done && sim.time > last + BURST_MS;
  }

  /** Floor level (world y) while active, for framing the camera. */
  get floorTop(): number | null {
    return this.model?.floor.top ?? null;
  }

  start(frame: VizFrame, input: CollapseInput): void {
    this.clear();
    const model = buildCollapseModel(frame, input);
    this.model = model;
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterLib }).Matter;
    this.sim = createCollapseSim(matter, model);
    this.home = new Map(model.bodies.map((b) => [b.id, { x: b.x, y: b.y, angle: b.angle }]));

    drawCommands(this.staticGfx, this.texts, sceneCommands(frame, model, this.style));

    const cmds = pieceCommands(frame, model, this.style);
    this.pieces = model.bodies.map((b, i) => {
      const gfx = this.scene.add.graphics();
      gfx.setDepth(20 + i * 0.01);
      drawCommands(gfx, this.empty, cmds.get(b.id) ?? ([] as DrawCommand[]));
      gfx.setPosition(b.x, b.y);
      return { id: b.id, angle0: b.angle, gfx };
    });
    this.bolts = this.scene.add.graphics().setDepth(30);
    this.burst = this.scene.add.graphics().setDepth(31);
    this.drawBurst();
  }

  /** Advance the simulation and move the pieces. Cheap once everything has come to rest. */
  update(deltaMs: number): void {
    const sim = this.sim;
    if (!sim) return;
    const last = Math.max(0, ...(this.model?.plan.map((p) => p.time) ?? []));
    if (sim.done && sim.time > last + BURST_MS) return;
    sim.advance(deltaMs);
    for (const p of this.pieces) {
      const pose = sim.pose(p.id);
      if (pose) p.gfx.setPosition(pose.x, pose.y).setRotation(pose.angle - p.angle0);
    }
    this.drawBolts();
    this.drawBurst();
  }

  private drawBolts(): void {
    const g = this.bolts;
    const sim = this.sim;
    const model = this.model;
    if (!g || !sim || !model) return;
    g.clear();
    model.bolts.forEach((b, i) => {
      let pose = sim.bolt(i);
      if (!pose) {
        // not sheared off yet: it sits in its plate, which moves with the piece that carries it
        const hub = sim.pose(b.hub);
        const home = this.home.get(b.hub);
        if (!hub || !home) return;
        const turn = hub.angle - home.angle;
        const dx = b.x - home.x;
        const dy = b.y - home.y;
        pose = { x: hub.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: hub.y + dx * Math.sin(turn) + dy * Math.cos(turn), angle: 0 };
      }
      g.fillStyle(hexToInt('#8a9298'), 1);
      g.fillCircle(pose.x, pose.y, b.radius);
      g.lineStyle(0.5, hexToInt(this.style.ink), 0.9);
      g.strokeCircle(pose.x, pose.y, b.radius);
    });
  }

  /** A red pencil burst at each failure that swells and fades. */
  private drawBurst(): void {
    const g = this.burst;
    const model = this.model;
    const sim = this.sim;
    if (!g || !model || !sim) return;
    g.clear();
    for (const p of model.plan) this.burstAt(g, p, sim.time - p.time);
  }

  private burstAt(g: Phaser.GameObjects.Graphics, p: CollapsePlan, age: number): void {
    const t = Math.min(1, age / BURST_MS);
    if (age < 0 || t >= 1) return;
    const { x, y } = p.at;
    const alpha = (1 - t) * (1 - t);
    const spikes = p.kind === 'member' ? 15 : 11;
    g.lineStyle(1.1, BURST_COLOR, alpha);
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2 + 0.3 + p.index;
      const r0 = 3 + t * 8;
      const r1 = r0 + (i % 2 ? 9 : 15) * (0.4 + t);
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
      g.strokePath();
    }
    g.lineStyle(0.8, BURST_COLOR, alpha * 0.8);
    g.strokeCircle(x, y, 4 + t * 16);
  }

  /** Remove the collapsed pieces and effects (the caller redraws the intact truss). */
  clear(): void {
    for (const p of this.pieces) p.gfx.destroy();
    this.pieces = [];
    this.bolts?.destroy();
    this.burst?.destroy();
    this.bolts = null;
    this.burst = null;
    this.sim = null;
    this.model = null;
  }

  destroy(): void {
    this.clear();
    this.empty.destroy();
  }
}
