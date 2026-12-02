/**
 * Bolted connection contract (shared by the checks in src/design, the pipeline, the viz frame
 * builder and the renderer).
 *
 * Model: every joint is a pair of steel side plates, one on each face of the lumber, with through
 * bolts in double shear. Each "piece" at a joint (a member that ends there, or a continuous chord
 * passing through) is fastened to the plates by its own row of bolts along its axis.
 */
import type { MemberId, NodeId } from '@/model/types';

export type ConnectionChoice = 'plate' | 'bolted';

/** User input: truss-wide bolted connection specification. */
export interface BoltSpec {
  /** Bolt diameter, inches (1/2, 5/8, 3/4, 7/8, 1). */
  diameter: number;
  /** Bolts per piece (per member end at a joint), in one row along the member. */
  perPiece: number;
  /** Steel side plate thickness, inches (each side). */
  plateThickness: number;
}

export const DEFAULT_BOLT_SPEC: BoltSpec = { diameter: 0.625, perPiece: 3, plateThickness: 0.25 };

/** NDS yield mode that governs the wood/bolt capacity, or 'steel' when bolt shear governs. */
export type BoltYieldMode = 'Im' | 'Is' | 'IIIs' | 'IV' | 'steel';

/** One bolted piece at a joint. */
export interface BoltedPiece {
  /** The member(s) forming the piece: one member that ends here, or the two segments of a
   *  continuous chord passing through the joint. */
  members: MemberId[];
  /** Force the bolt group must transfer, lb (magnitude). */
  force: number;
  /** Angle between that force and the grain (member axis), degrees 0..90. */
  angleToGrain: number;
  bolts: number;
  /** Average shear stress in the bolts, psi: force / (bolts x 2 shear planes x bolt area). */
  boltShearStress: number;
  /** Allowable group capacity, lb (n x Z' with CD, Cg, Kθ applied). */
  capacity: number;
  /** force / capacity. > 1 = fails. */
  ratio: number;
  mode: BoltYieldMode;
  /** Edge / end distance or fit warnings (e.g. "3 bolts do not fit on a 2x4 web"). */
  warnings: string[];
}

export interface JointCheck {
  node: NodeId;
  pieces: BoltedPiece[];
  /** Worst piece ratio. */
  ratio: number;
}

/** Joint checks for a whole run. */
export interface JointChecks {
  spec: BoltSpec;
  /** Per combination id. */
  byCombo: Record<string, JointCheck[]>;
  /** Envelope: for each joint, its check under the combination giving that joint the highest ratio.
   *  Joints with a single piece (e.g. overhang tail ends) are not reported. */
  envelope: (JointCheck & { combo: string })[];
}
