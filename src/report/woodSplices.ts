/**
 * The report record of the wood chord splices: the plan (src/report/splice.ts) with its capacities, spacing checks, scab pieces and
 * hardware, attached to the cut pieces (`CutPiece.woodSplice`).
 */
import type { AnalysisRun } from '@/analysis/types';
import { lumberLabel } from '@/data/lumberLabel';
import { scabSpacingChecks, woodSpliceCapacities } from '@/design/woodSplice';
import { stockLengthFt, type CutPiece } from './cuts';
import type { WoodSplicePlan } from './splice';
import type { WoodSplice } from './types';

/** Saw kerf between the two scabs cut from one board, in. */
const SCAB_KERF = 0.125;

const fmt = (v: number): string => String(Math.round(v * 1000) / 1000);

export function buildWoodSplices(pieces: CutPiece[], plans: WoodSplicePlan[], run: AnalysisRun): { pieces: CutPiece[]; splices: WoodSplice[] } {
  if (plans.length === 0) return { pieces, splices: [] };
  const byPiece = new Map<string, WoodSplice>();
  for (const plan of plans) {
    const p = pieces.find((x) => x.id === plan.pieceId)!;
    const info = run.ctx.members[plan.memberId]!;
    const g = plan.geometry;
    const w = plan.worst;
    const scabs: WoodSplice['scabs'] = [];
    const hardware: WoodSplice['hardware'] = [];
    if (g.type === 'scab') {
      const shared = 2 * g.length + SCAB_KERF <= 8 * 12 + 1e-9;
      const stock = shared ? 8 : (stockLengthFt(g.length) ?? 20);
      scabs.push({ id: `${p.id}s1`, length: g.length, stockFt: stock, shared }, { id: `${p.id}s2`, length: g.length, stockFt: stock, shared });
      hardware.push(
        { item: `${fmt(g.D)} in A307 bolt x ${fmt(g.boltLength)} in`, qty: g.bolts, note: `${fmt(g.D + 1 / 16)} in holes through both scabs and the chord` },
        { item: `${fmt(g.D)} in hex nut`, qty: g.bolts, note: 'one per bolt' },
        { item: `${fmt(g.D)} in flat washer`, qty: 2 * g.bolts, note: 'under the head and under the nut' },
      );
    } else {
      hardware.push({ item: `${g.product} connector plate ${fmt(g.width)} x ${fmt(g.length)} in`, qty: 2, note: 'one on each face, centred on the joint, plate axis along the chord' });
    }
    const ok = w.ratio <= 1 + 1e-9 && (g.type !== 'scab' || scabSpacingChecks(g, w.N >= 0).every((c) => c.ok));
    const sp: WoodSplice = {
      pieceId: p.id,
      role: p.role,
      section: p.section,
      lumber: p.lumber,
      type: plan.type,
      segments: [`${p.id}a`, `${p.id}b`].map((id, k) => ({ id, length: plan.segmentLengths[k]!, stockFt: plan.segmentStockFt[k]! })),
      at: plan.at,
      point: plan.point,
      dir: plan.dir,
      geometry: g,
      scabs,
      capacities: woodSpliceCapacities(g, info, run.ctx.spacing, w.CD),
      spacing: g.type === 'scab' ? scabSpacingChecks(g, w.N >= 0) : [],
      combo: w.combo,
      CD: w.CD,
      N: w.N,
      M: w.M,
      items: w.items,
      ratio: w.ratio,
      governing: w.governing,
      ok,
      hardware,
    };
    byPiece.set(p.id, sp);
  }
  return {
    pieces: pieces.map((p) => (byPiece.has(p.id) ? { ...p, stockFt: null, woodSplice: byPiece.get(p.id)! } : p)),
    splices: plans.map((x) => byPiece.get(x.pieceId)!),
  };
}

/** Text for the stock column of a wood piece: its boards when spliced. */
export function woodSpliceStockText(sp: WoodSplice): string {
  return `Spliced at ${Math.round(sp.at * 100) / 100} in from the left long point: ${sp.segments.map((x) => `${x.id} ${Math.round(x.length * 100) / 100} in, ${x.stockFt} ft board`).join(' + ')}`;
}

/** "2x4 SPF No.2" for the splice's lumber, for tables. */
export const woodSpliceMaterial = (sp: WoodSplice): string => `${sp.section} ${lumberLabel(sp.lumber)}`;
