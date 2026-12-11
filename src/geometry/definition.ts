import type { ConnectionType, MemberSection, SectionId, SteelSettings, SupportType } from '@/model/types';
import type { EnvelopeParams } from './envelope';
import type { MemberDef, NodeDef } from './dsl/ast';
import { parseDslOrThrow } from './dsl/parser';
import { printDsl } from './dsl/printer';

/** A bearing. Either at a named node, or at a position along the bottom chord (a node is added there if needed). */
export type SupportDef =
  | { node: string; type: SupportType; /** inches, default 3.5 */ bearingWidth?: number }
  | { at: { fraction: number } | { distance: number }; type: SupportType; bearingWidth?: number };

export interface TrussDefaults {
  /** Lumber record id. Default 'spf-no2'. */
  lumber?: string;
  /** Section for every member unless overridden below or per member. Default '2x4'. */
  section?: MemberSection;
  /** Both chords (legacy shorthand); topChordSection / bottomChordSection take precedence. */
  chordSection?: MemberSection;
  topChordSection?: MemberSection;
  bottomChordSection?: MemberSection;
  webSection?: MemberSection;
  /** Lumber record per role; each falls back to `lumber`. Overhang tails count as top chord. */
  topChordLumber?: string;
  bottomChordLumber?: string;
  webLumber?: string;
  /** Truss spacing on center, inches. Default 24. */
  spacing?: number;
  /** Joint type for every joint. Default 'plate'. */
  connection?: ConnectionType;
  /** Plate product for plate joints. Default 'mitek-mt20'. */
  plate?: string;
  /** Bearing length (wall plate width) at supports, inches. The reaction acts at its centre. Default 3.5. */
  bearingWidth?: number;
  /** Steel trusses: out-of-plane bracing of the chords, saved on the model. */
  steel?: SteelSettings;
}

export const BUILD_DEFAULTS = {
  lumber: 'spf-no2',
  section: '2x4' as SectionId,
  spacing: 24,
  connection: 'plate' as ConnectionType,
  plate: 'mitek-mt20',
  bearingWidth: 3.5,
};

/**
 * Structured (form-view) description of a truss: envelope parameters plus node and member
 * definitions. Plain JSON. The node/member part round-trips to the text view via printDsl/parseDsl.
 */
export interface TrussDefinition {
  name: string;
  envelope: EnvelopeParams;
  nodes: NodeDef[];
  members: MemberDef[];
  /** Default when omitted: pin at the left bearing, roller at the right bearing (envelope key points bearingL / bearingR). */
  supports?: SupportDef[];
  defaults?: TrussDefaults;
}

/** The text view of a definition's node and member lines. */
export function definitionToText(def: Pick<TrussDefinition, 'nodes' | 'members'>): string {
  return printDsl({ nodes: def.nodes, members: def.members });
}

/**
 * Replace the node and member lines of a definition with the result of parsing `text`
 * (text view -> form view). Throws a DiagnosticError with line/column on a syntax error.
 */
export function definitionFromText(def: TrussDefinition, text: string): TrussDefinition {
  const program = parseDslOrThrow(text);
  return { ...def, nodes: program.nodes, members: program.members };
}
