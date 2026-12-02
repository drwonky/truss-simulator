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
import { buildCollapseModel, type CollapseFailure, type CollapseModel } from './model';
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
  private age = 0;
  private style: SketchStyle;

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

  /** Floor level (world y) while active, for framing the camera. */
  get floorTop(): number | null {
    return this.model?.floor.top ?? null;
  }

  start(frame: VizFrame, failure: CollapseFailure): void {
    this.clear();
    const model = buildCollapseModel(frame, failure);
    this.model = model;
    const matter = (Phaser.Physics.Matter as unknown as { Matter: MatterLib }).Matter;
    this.sim = createCollapseSim(matter, model);
    this.age = 0;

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
    this.age += deltaMs;
    if (sim.done && this.age > BURST_MS) return;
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
      const pose = sim.bolt(i);
      if (!pose) return;
      g.fillStyle(hexToInt('#8a9298'), 1);
      g.fillCircle(pose.x, pose.y, b.radius);
      g.lineStyle(0.5, hexToInt(this.style.ink), 0.9);
      g.strokeCircle(pose.x, pose.y, b.radius);
    });
  }

  /** A red pencil burst at the failed joint that swells and fades. */
  private drawBurst(): void {
    const g = this.burst;
    const model = this.model;
    if (!g || !model) return;
    g.clear();
    const t = Math.min(1, this.age / BURST_MS);
    if (t >= 1) return;
    const { x, y } = model.failurePoint;
    const alpha = (1 - t) * (1 - t);
    const spikes = 11;
    g.lineStyle(1.1, BURST_COLOR, alpha);
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2 + 0.3;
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
