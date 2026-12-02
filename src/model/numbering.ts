/**
 * Panel point numbering and member names, following the usual truss drawing convention:
 *
 * - Points are numbered from 1 at the left end of the truss, walking clockwise around the outside:
 *   up the top chord from left to right (overhang tips included), then back along the bottom chord
 *   from right to left. Any point not on a chord comes last, left to right.
 * - Chord segments are named after the points at their ends, "C6-7"; webs the same way, "W1-7"
 *   (lower number first).
 *
 * Every point where members connect gets a number, so adding webs adds panel points and the chord
 * segments between them get their own names.
 */
import type { TrussModel } from './types';

export function numberTruss(model: TrussModel): TrussModel {
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const nodesOf = (role: string): Set<string> =>
    new Set(model.members.filter((m) => m.role === role).flatMap((m) => [m.start, m.end]));
  const top = nodesOf('topChord');
  const bottom = nodesOf('bottomChord');
  const point = new Map<string, number>();
  const take = (ids: string[]): void => {
    for (const id of ids) if (!point.has(id)) point.set(id, point.size + 1);
  };
  const sorted = (ids: Iterable<string>, dir: 1 | -1): string[] =>
    [...ids]
      .filter((id) => byId.has(id))
      .sort((a, b) => dir * (byId.get(a)!.x - byId.get(b)!.x) || byId.get(b)!.y - byId.get(a)!.y);
  // Clockwise from the left end: over the top left to right, then back along the bottom.
  take(sorted(top, 1));
  take(sorted(bottom, -1));
  take(sorted(model.nodes.map((n) => n.id), 1));

  const nodes = model.nodes.map((n) => ({ ...n, point: point.get(n.id)! }));
  const members = model.members.map((m) => {
    const a = point.get(m.start)!;
    const b = point.get(m.end)!;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return { ...m, name: `${m.role === 'web' ? 'W' : 'C'}${lo}-${hi}` };
  });
  return { ...model, nodes, members };
}

/** Member display name, falling back to the internal id. */
export function memberName(model: TrussModel | null | undefined, id: string): string {
  return model?.members?.find((m) => m.id === id)?.name ?? id;
}
