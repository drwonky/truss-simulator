import type { SectionId } from '@/model/types';

/**
 * Abstract syntax / structured ("form") representation of the node description language.
 * Plain JSON-friendly data: the form view edits these objects, the text view is produced by
 * printDsl() and read by parseDsl(). All lengths are inches, angles radians.
 */

/** 1-based source position of a definition in the text view. */
export interface SourceLoc {
  line: number;
  column: number;
  endColumn: number;
}

/** A position along a chord: percent of the chord's length (0..100) or a distance in inches. */
export type Position = { kind: 'percent'; value: number } | { kind: 'length'; value: number };

/** Geometric primitive used by intersect(...). Rays and lines go through/start at named nodes. */
export type Primitive =
  | { kind: 'ray'; from: string; /** radians, counter-clockwise from +x */ angle: number }
  | { kind: 'line'; a: string; b: string }
  | { kind: 'chord'; name: string };

export type NodeExpr =
  | { kind: 'support'; side: 'left' | 'right' }
  | { kind: 'apex' }
  | { kind: 'onChord'; chord: string; /** measure from this node instead of the chord start */ from?: string; position: Position }
  | { kind: 'intersect'; a: Primitive; b: Primitive }
  | { kind: 'at'; x: number; y: number };

export interface NodeDef {
  id: string;
  expr: NodeExpr;
  /** Set by the parser; absent for definitions made in the form view. */
  loc?: SourceLoc;
  /** Set by the parser: where each referenced node/chord name appears (for error messages). */
  refs?: Record<string, SourceLoc>;
}

export type ChordSide = 'top' | 'bottom';

export interface MemberDef {
  /** Member id. A chord chain split into several members gets ids "<id>.1", "<id>.2", ... */
  id: string;
  kind: 'web' | 'chord';
  /** A web connects exactly two nodes; a chord is a chain of two or more. */
  nodes: string[];
  section?: SectionId;
  /** Lumber record id, e.g. 'spf-no2'. */
  lumber?: string;
  /** Chords only: force the role instead of inferring it from where the chord lies. */
  role?: ChordSide;
  loc?: SourceLoc;
  refs?: Record<string, SourceLoc>;
}

export interface DslProgram {
  nodes: NodeDef[];
  members: MemberDef[];
}

/** Names of the node-defining functions, for documentation and error suggestions. */
export const NODE_FUNCTIONS = ['support', 'apex', 'onChord', 'intersect', 'at'] as const;
