/**
 * Structural solver: linear static analysis of 2D trusses/frames.
 *
 * Pure (no DOM), deterministic. See solve.ts for the pipeline and sign conventions.
 */
export { solve, type SolveOptions } from './solve';
export { validateInput } from './validate';
export { ldlFactor, ldlSolve, nullVector, type LdlFactor } from './linalg';
export { frameLocalStiffness, condense, rotateStiffness, toLocal, toGlobal } from './frame';
export {
  buildLocalLoads,
  consistentLoads,
  sectionForces,
  type LocalLoads,
  type DistSegment,
  type PointLoad,
  type EndForces,
  type SectionForces,
} from './memberLoads';
export { computeStations, stationPositions, type Station } from './stations';
