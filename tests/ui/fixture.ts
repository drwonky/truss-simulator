import type { AnalysisRun, ComboResult, EnvelopeRow, MemberResult } from '@/analysis/types';

const mk = (member: string, role: MemberResult['role'], axial: number, extra: Partial<MemberResult> = {}): MemberResult => ({
  member,
  role,
  section: '2x4',
  lumber: 'SPF #2',
  length: 120,
  axial,
  axialMax: Math.max(axial, 0),
  axialMin: Math.min(axial, 0),
  moment: -500,
  shear: 40,
  fa: axial / 5.25,
  fb: 300,
  ...extra,
});

const okOutcome = { ok: true } as unknown as ComboResult['outcome'];

export function makeRun(): AnalysisRun {
  const members = [mk('TC1', 'topChord', -1500), mk('BC1', 'bottomChord', 1200), mk('W1', 'web', -300, { section: '2x3, "special"' })];
  const combo = (id: string, label: string, defl: number, scale: number): ComboResult => ({
    combo: { id, label, terms: [], CD: 1 },
    outcome: okOutcome,
    members: members.map((m) => ({ ...m, axial: m.axial * scale })),
    nodes: [],
    reactions: [
      { node: 'N1', rx: 0, ry: 1000 * scale, uplift: false },
      { node: 'N2', rx: 0, ry: -50, uplift: true },
    ],
    maxDeflection: defl,
  });
  const failed: ComboResult = {
    combo: { id: 'bad', label: 'D + W', terms: [], CD: 1.6 },
    outcome: { ok: false, reason: 'mechanism', message: 'Mechanism at node N3' },
    members: [],
    nodes: [],
    reactions: [],
    maxDeflection: 0,
  };
  const envelope: EnvelopeRow[] = members.map((m) => ({ ...m, governsTension: 'c1', governsCompression: 'c2', governsMoment: 'c1' }));
  return {
    ctx: {
      truss: { supports: [{ node: 'N1' }, { node: 'N2' }] },
      analysis: { nodes: [{ id: 'N1', x: 0, y: 0 }, { id: 'N2', x: 240, y: 0 }] },
      xMin: 0,
      xMax: 240,
    } as unknown as AnalysisRun['ctx'],
    cases: [],
    combos: [combo('c1', 'D + S', 0.5, 1), combo('c2', 'D', 0.25, 0.5), failed],
    envelope,
  };
}
