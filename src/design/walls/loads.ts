/**
 * Wall loads from a truss analysis: the reaction of one truss at each support, per load
 * combination, divided by the truss spacing to give the line load on the wall under it.
 *
 *   w (plf) = R / (spacing / 12)
 *
 * The truss reaction is the downward force of the truss on the wall (a positive vertical
 * reaction). Dead, snow and roof live loads are read off the combinations 'D', 'D + S' and
 * 'D + Lr' (minus the dead load), so what the table shows matches the Checks tab.
 */
import type { AnalysisRun } from '@/analysis/types';
import type { TrussModel } from '@/model/types';
import type { WallCombo, WallGoverning, WallLoad } from './types';

const governing = (combos: WallCombo[], spacing: number, key: (c: WallCombo) => number): WallGoverning => {
  let best: WallCombo | undefined;
  for (const c of combos) if (!best || key(c) > key(best)) best = c;
  const c = best ?? { id: '', label: '', CD: 1, reaction: 0 };
  return { combo: c.label, CD: c.CD, reaction: c.reaction, plf: (c.reaction * 12) / spacing };
};

/** Loads of every bearing wall of a run, left to right. Supports that only ever lift carry no wall load. */
export function wallLoads(run: AnalysisRun, truss: TrussModel): WallLoad[] {
  const nodes = new Map(run.ctx.analysis.nodes.map((n) => [n.id, n]));
  const spacing = truss.spacing;
  const out: Omit<WallLoad, 'name'>[] = [];
  for (const s of truss.supports) {
    const x = nodes.get(s.node)?.x ?? 0;
    const combos: WallCombo[] = [];
    let uplift = 0;
    let thrust = 0;
    for (const c of run.combos) {
      const r = c.reactions.find((q) => q.node === s.node);
      if (!r || !c.outcome.ok) continue;
      combos.push({ id: c.combo.id, label: c.combo.label, CD: c.combo.CD, reaction: Math.max(0, r.ry) });
      uplift = Math.max(uplift, -r.ry);
      thrust = Math.max(thrust, Math.abs(r.rx));
    }
    const byTerms = (types: string[]): number => {
      const hit = run.combos.find((c) => c.combo.terms.length === types.length && types.every((t, i) => c.combo.terms[i]?.type === t && c.combo.terms[i]?.factor === 1));
      return combos.find((q) => q.id === hit?.combo.id)?.reaction ?? 0;
    };
    const dead = byTerms(['D']);
    const snow = Math.max(0, byTerms(['D', 'S']) - dead);
    const roofLive = Math.max(0, byTerms(['D', 'Lr']) - dead);
    const live = combos.reduce((m, q) => Math.max(m, q.reaction - dead), 0);
    const touching = truss.members.filter((m) => m.start === s.node || m.end === s.node);
    const chord = touching.find((m) => m.role === 'bottomChord') ?? touching[0];
    const point = truss.nodes.find((n) => n.id === s.node)?.point ?? null;
    out.push({
      node: s.node,
      point,
      x,
      spacing,
      bearingThickness: (chord ? run.ctx.members[chord.id]?.b : undefined) ?? 1.5,
      combos,
      dead,
      snow,
      roofLive,
      live: Math.max(0, live),
      governing: governing(combos, spacing, (c) => c.reaction / c.CD),
      max: governing(combos, spacing, (c) => c.reaction),
      thrust: thrust < 1e-6 ? 0 : thrust,
      deadPlf: (dead * 12) / spacing,
      snowPlf: (snow * 12) / spacing,
      uplift,
    });
  }
  out.sort((a, b) => a.x - b.x);
  const loaded = out.filter((w) => w.max.reaction > 0);
  return loaded.map((w, i) => ({
    ...w,
    name: loaded.length === 1 ? 'Wall' : i === 0 ? 'Left wall' : i === loaded.length - 1 ? 'Right wall' : 'Interior wall',
  }));
}

/** The wall with the largest duration-adjusted line load (the one to design for by default). */
export function mostLoadedWall(walls: WallLoad[]): WallLoad | null {
  return walls.reduce<WallLoad | null>((a, b) => (!a || b.governing.plf / b.governing.CD > a.governing.plf / a.governing.CD ? b : a), null);
}

/** Truss reactions and line loads times the wall length: totals for a building. */
export function wallTotals(load: WallLoad, wallLength: number): { trusses: number; totalLb: number } {
  const trusses = Math.floor(wallLength / load.spacing + 1e-9) + 1;
  return { trusses, totalLb: (load.max.plf * wallLength) / 12 };
}
