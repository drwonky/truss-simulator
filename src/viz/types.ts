/**
 * Phase 4/5 shared contract.
 *
 * Pipeline:  AnalysisRun + view settings --(src/viz, Phase 4)--> VizFrame (what to show, in model
 * coordinates: inches, y up)  --(src/render/sketch, Phase 5)--> DrawCommand[] (how it looks:
 * sketchy strokes, cel-shaded fills, hatching, labels)  --(Phaser adapter)--> screen.
 *
 * Both stages are pure (no DOM / Phaser) so they can be unit-tested and snapshot-tested.
 */
import type { MemberId, MemberRole, NodeId, SupportType } from '@/model/types';
import type { ProgressiveEvent, ProgressiveStatus } from '@/design/progressive';

/* ------------------------------------------------------------------ */
/* View settings (UI -> viz)                                           */
/* ------------------------------------------------------------------ */

/** Registered in vizModeRegistry. */
export type VizModeId = 'tensionCompression' | 'axial' | 'bending' | 'combined' | 'none';

export interface VizSettings {
  mode: VizModeId;
  /** 'envelope' or a combination id. Deflection always uses a single combination (the envelope
   *  view shows the combination with the largest deflection). */
  view: string;
  /** Deflection exaggeration factor; 'auto' = max deflection drawn as ~2.5% of span. */
  exaggeration: number | 'auto';
  showDeflected: boolean;
  showUndeformedGhost: boolean;
  showLoads: boolean;
  showReactions: boolean;
  showForceLabels: boolean;
  /** Panel point numbers at the joints (1 at the left end, clockwise). Default on when absent. */
  showPanelPoints?: boolean;
  /** Load ramp 0..1 (animation): scales deflection and colors. */
  loadFactor: number;
  selected: MemberId | null;
}

/* ------------------------------------------------------------------ */
/* VizFrame (viz -> sketch renderer). Model coordinates, inches, y up.  */
/* ------------------------------------------------------------------ */

export interface Pt {
  x: number;
  y: number;
}

/** A color band (cel-shading level) from the color scale. */
export interface ColorBand {
  /** Index into the legend's bands. */
  band: number;
  /** Base fill, '#rrggbb'. The renderer derives shadow/highlight tones from it. */
  color: string;
}

export interface VizMember {
  member: MemberId;
  role: MemberRole;
  /** Lumber depth (actual), inches: the renderer draws the member as a board this deep. */
  depth: number;
  /** Centreline, possibly curved (deflected shape sampled at solver stations), start -> end. */
  centerline: Pt[];
  /** Color band per centreline segment (length = centerline.length - 1), for along-member gradients. */
  segmentColors: ColorBand[];
  /** Undeformed centreline (for the ghost), start -> end, same points as centerline. The renderer
   *  draws the ghost only when this is non-empty (callers clear it when the ghost is off). */
  undeformed: Pt[];
  selected: boolean;
  /** Utilisation-style value used for the color (0..1+), for pulse/shake effects later. */
  intensity: number;
  /** Optional label text (e.g. "1,409", the force magnitude), placed at the middle of the member. */
  label?: string;
  /** Sense of the axial force, drawn as arrows on the label: squeezed (→ ←) or pulled (← →). */
  force?: 'compression' | 'tension';
  /** True when this member's result is over its limit (drawn with emphasis). */
  overstressed?: boolean;
  /** Steel tube: drawn as a grey hollow section; `wall` is the nominal wall thickness, inches. */
  material?: 'steel';
  wall?: number;
}

export interface VizJoint {
  node: NodeId;
  at: Pt;
  connection: 'plate' | 'bolted' | 'welded';
  /** Bolted joints: bolt positions (model coords) and diameter, inches. */
  bolts?: Pt[];
  boltDiameter?: number;
  /** Bolted joints: worst piece force / capacity in the shown view (> 1 fails). */
  ratio?: number;
  /** Bolted joints: label for the diagram, e.g. "6,520 psi" (max bolt shear stress). */
  stressLabel?: string;
  /** This joint's bolts fail (ratio > 1) in the shown view. */
  failed?: boolean;
  /** Plate outline in model coords when known (Phase 7); otherwise the renderer draws a default. */
  plate?: Pt[];
  /** Welded steel joints: weld beads (small triangles, model coords) and the reinforcing plate (doubler) on the chord face. */
  welds?: Pt[][];
  doubler?: { polygon: Pt[]; thickness: number };
  color?: string;
}

export interface VizSupport {
  node: NodeId;
  at: Pt;
  type: SupportType;
}

export interface VizArrow {
  /** Tail and head, model coords. For loads the head touches the member. */
  from: Pt;
  to: Pt;
  kind: 'load' | 'reaction';
  label?: string;
}

/** A distributed load drawn as a band of small arrows over a polyline. */
export interface VizLoadBand {
  along: Pt[];
  /** Arrow length, model units (inches), proportional to intensity; negative = load acts upward. */
  height: number;
  label?: string;
  /** The loaded member, its role and lumber depth: the renderer keeps the arrows clear of the board
   *  (above top chords; hanging below bottom chords so they do not run through the webs). */
  member?: MemberId;
  role?: MemberRole;
  depth?: number;
}

export interface LegendSpec {
  title: string;
  /** Ordered from low to high. */
  bands: { color: string; label: string }[];
  units?: string;
  note?: string;
}

export interface VizFrame {
  members: VizMember[];
  joints: VizJoint[];
  /** Panel point numbers to draw, at deflected node positions. */
  panelPoints?: { node: NodeId; at: Pt; number: number }[];
  supports: VizSupport[];
  arrows: VizArrow[];
  loadBands: VizLoadBand[];
  legend: LegendSpec | null;
  /** Exaggeration actually used (after 'auto'). */
  exaggeration: number;
  /** Max deflection in the shown combination, inches (positive = down). */
  maxDeflection: number;
  /** Bounds of everything drawn (model coords, y up), for fitting the view. */
  bounds: { x0: number; x1: number; y0: number; y1: number };
  /** Status text when the shown combination could not be solved. */
  message?: string;
  /**
   * First bolted connection to fail in the shown view, if any: the joint, the members whose bolts
   * shear off there, and the load factor (0..1 of the full load) at which it lets go (1 / ratio).
   * The scene animates a collapse when the load ramp passes it.
   */
  failure?: { node: NodeId; members: MemberId[]; atLoadFactor: number };
  /**
   * The whole failure sequence of the shown view (progressive analysis): every joint and member
   * failure in order with the load factor at which it happens, and whether what is left stands or
   * collapses. `failure` is its first event when that is a joint. The scene animates all of it.
   */
  failures?: { events: ProgressiveEvent[]; status: ProgressiveStatus };
}

/* ------------------------------------------------------------------ */
/* Draw commands (sketch renderer -> Phaser adapter). SCREEN-agnostic  */
/* world coords: inches, y DOWN (already flipped for the canvas).      */
/* ------------------------------------------------------------------ */

export type DrawCommand =
  | {
      kind: 'stroke';
      points: Pt[];
      width: number;
      color: string;
      alpha: number;
      /** Draw order; lower first. */
      layer: number;
    }
  | { kind: 'fill'; polygon: Pt[]; color: string; alpha: number; layer: number }
  | {
      kind: 'text';
      at: Pt;
      text: string;
      /** Size in world units (inches). */
      size: number;
      color: string;
      align: 'left' | 'center' | 'right';
      /** Rotation, radians (screen orientation). */
      rotation: number;
      layer: number;
    };

export interface SketchStyle {
  /** Seed for all jitter, so a frame is stable unless "boil" is on. */
  seed: number;
  /** Line wobble amplitude, world units. */
  wobble: number;
  /** Number of overlapping passes per stroke. */
  passes: number;
  /** Overshoot at stroke ends, world units. */
  overshoot: number;
  /** Ink color for outlines, '#rrggbb'. */
  ink: string;
  /** Paper color, '#rrggbb'. */
  paper: string;
  /** Hatch line spacing in the shadow band, world units. */
  hatchSpacing: number;
}
