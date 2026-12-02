import Phaser from 'phaser';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;
const DOUBLE_TAP_MS = 300;

/** Placeholder scene: faint grid + triangle truss outline, with pan / zoom / fit. */
export class MainScene extends Phaser.Scene {
  private pinchDist = 0;
  private lastTap = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private downMoved = false;
  private downX = 0;
  private downY = 0;
  private readonly truss = { span: 560, rise: 180 }; // world units

  constructor() {
    super('MainScene');
  }

  create(): void {
    this.input.addPointer(2); // mouse + >= 3 touch pointers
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

  private draw(): void {
    const g = this.add.graphics();
    const { span, rise } = this.truss;
    const half = span / 2;
    // faint grid
    g.lineStyle(1, 0xcfc6ad, 0.35);
    for (let x = -half - 400; x <= half + 400; x += 40) g.lineBetween(x, -rise - 300, x, 300);
    for (let y = -rise - 300; y <= 300; y += 40) g.lineBetween(-half - 400, y, half + 400, y);
    // truss outline: bottom chord at y=0, apex above
    g.lineStyle(4, 0x2b2a26, 1);
    g.strokePoints(
      [new Phaser.Math.Vector2(-half, 0), new Phaser.Math.Vector2(half, 0), new Phaser.Math.Vector2(0, -rise)],
      true,
    );
    // simple king-post web
    g.lineStyle(2, 0x6b665a, 1);
    g.lineBetween(0, 0, 0, -rise);
  }

  /** Fit truss bounds (with margin) into the viewport. */
  fitToView(): void {
    const cam = this.cameras.main;
    const { span, rise } = this.truss;
    const margin = 0.85;
    const zoom = Math.min((cam.width * margin) / span, (cam.height * margin) / rise);
    cam.setZoom(Phaser.Math.Clamp(zoom, MIN_ZOOM, MAX_ZOOM));
    cam.centerOn(0, -rise / 2);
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
