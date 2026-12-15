/**
 * The lateral system design as report blocks (the ReportBlock format of types.ts): the seismic system, the forces per direction and
 * wall line, the shear walls or knee-braced frames with their checks, hold-downs, the roof diaphragm and the response. The same
 * numbers the Lateral tab shows (src/ui/lateralView.ts). Pure.
 */
import type { LateralDesign } from '@/building/lateral';
import type { CheckItem } from '@/design/walls';
import { trimNumber } from '@/units';
import { n0, okText, pct } from './format';
import type { ReportBlock, RowStatus } from './types';

const lb = (v: number): string => `${n0(v)} lb`;
const plf = (v: number): string => `${n0(v)} plf`;
const inch = (v: number): string => `${trimNumber(v, 2)} in`;
const ft = (v: number): string => `${trimNumber(v / 12, 1)} ft`;
const itemOk = (i: CheckItem): boolean => Number.isFinite(i.ratio) && i.ratio <= 1 + 1e-9;

function checksTable(id: string, title: string, items: CheckItem[]): ReportBlock {
  return {
    kind: 'table',
    id,
    title,
    columns: [{ label: 'Check' }, { label: 'Use', align: 'right' }, { label: 'Result', align: 'center' }, { label: 'Combination' }, { label: 'Detail' }],
    rows: items.map((i) => [i.label, pct(i.ratio), okText(itemOk(i)), i.combo ?? '', i.detail]),
    status: items.map((i): RowStatus => (itemOk(i) ? undefined : 'fail')),
  };
}

export function lateralReportBlocks(d: LateralDesign): ReportBlock[] {
  const blocks: ReportBlock[] = [{ kind: 'paragraph', style: d.ok ? 'ok' : 'fail', text: `${d.ok ? 'PASS' : 'FAILS'}: ${d.summary}` }];
  const s = d.system;
  if (s) {
    blocks.push({
      kind: 'keyvalue',
      title: 'Seismic force-resisting system (ASCE 7-22 Table 12.2-1)',
      columns: 2,
      items: [
        { label: 'Row', value: `${s.row} ${s.name}` },
        { label: 'R / Omega0 / Cd', value: `${trimNumber(s.R, 2)} / ${trimNumber(s.Omega0, 2)} / ${trimNumber(s.Cd, 2)}` },
        { label: 'Permitted', value: `${s.permitted ? 'Yes' : 'No'}: ${s.permission}` },
      ],
    });
    blocks.push({ kind: 'list', items: s.rationale });
  }
  blocks.push({
    kind: 'table',
    id: 'lateral-forces',
    title: 'Forces per direction',
    columns: [{ label: 'Direction' }, { label: 'Cs', align: 'right' }, { label: 'T (s)', align: 'right' }, { label: 'V = Cs W', align: 'right' }, { label: 'rho', align: 'right' }, { label: 'Wind, diaphragm', align: 'right' }, { label: 'Wind, base', align: 'right' }],
    rows: Object.values(d.forces).map((f) => [f.direction, trimNumber(f.Cs, 4), trimNumber(f.T, 3), lb(f.V), trimNumber(f.rho, 2), lb(f.windDiaphragm), lb(f.windBase)]),
  });
  blocks.push({
    kind: 'table',
    id: 'lateral-lines',
    title: 'Load on each wall line (flexible diaphragm: half to each side)',
    columns: [{ label: 'Wall line' }, { label: 'Seismic rho QE', align: 'right' }, { label: 'Seismic ASD 0.7E', align: 'right' }, { label: 'Wind W', align: 'right' }, { label: 'Wind ASD 0.6W', align: 'right' }, { label: 'Governs' }],
    rows: d.demand.map((x) => [d.lines.find((g) => g.id === x.line)?.name ?? x.line, lb(x.E), lb(x.seismicAsd), lb(x.W), lb(x.windAsd), x.governs]),
  });
  if (d.kind === 'shear-walls') {
    blocks.push({
      kind: 'table',
      id: 'lateral-shearwalls',
      title: 'Shear walls (SDPWS 2021)',
      columns: [{ label: 'Wall line' }, { label: 'Full-height length', align: 'right' }, { label: 'Edge nailing', align: 'right' }, { label: 'v nominal', align: 'right' }, { label: 'Allowable seismic / wind', align: 'right' }, { label: 'Unit shear seismic / wind', align: 'right' }, { label: 'Drift', align: 'right' }, { label: 'Result', align: 'center' }],
      rows: d.shearWalls.map((w) => [w.name, ft(w.effectiveLength), `${w.nailSpacing} in`, plf(w.vNominal), `${plf(w.allowableSeismic)} / ${plf(w.allowableWind)}`, `${plf(w.vSeismic)} / ${plf(w.vWind)}`, w.drift ? `${inch(w.drift.deltaX)} of ${inch(w.drift.allowable)}` : `${inch(w.windDrift)} under strength-level wind (reference)`, okText(w.ok)]),
      status: d.shearWalls.map((w): RowStatus => (w.ok ? undefined : 'fail')),
    });
    for (const w of d.shearWalls) {
      blocks.push(checksTable(`lateral-sw-${w.line}`, `${w.name}: checks`, w.items));
      blocks.push({ kind: 'paragraph', style: 'note', text: `Sill anchorage: ${plf(w.sill.shearPlf)} (${w.sill.combo}); anchor bolts at ${trimNumber(w.sill.maxSpacingIn, 0)} in or closer carry ${lb(w.sill.boltForceAtMax)} each at the maximum spacing.` });
    }
  } else {
    if (d.framePost) blocks.push({ kind: 'paragraph', text: `Posts: ${d.framePost}${d.fixedPost ? ' (fixed by the user)' : ''}.` });
    if (d.frameBeam) blocks.push({ kind: 'paragraph', text: `Beams: ${d.frameBeam}${d.frameBeamPlf ? ` (${trimNumber(d.frameBeamPlf, 1)} plf)` : ''}${d.frameBeamChanged ? ', heavier than the gravity beam of Walls & Beams (see the notes)' : ''}.` });
    if (d.fixedPost) blocks.push({ kind: 'paragraph', style: d.fixedPost.ok ? 'note' : 'fail', text: d.fixedPost.note });
    blocks.push({
      kind: 'table',
      id: 'lateral-frames',
      title: 'Knee-braced frames',
      columns: [{ label: 'Wall line' }, { label: 'Brace' }, { label: 'Brace force (ASD)', align: 'right' }, { label: 'Frame / portal per lb', align: 'right' }, { label: 'Drift (seismic; wind at strength level for reference)', align: 'right' }, { label: 'Result', align: 'center' }],
      rows: d.frames.map((f) => [f.name, f.brace.label, `${lb(f.brace.force)} (${f.brace.combo})`, `${trimNumber(f.analysis.braceForce, 3)} / ${trimNumber(f.portalBraceForce, 3)}`, f.drift ? `${inch(f.drift.deltaX)} of ${inch(f.drift.allowable)}` : `${inch(f.windDrift)} under strength-level wind (reference)`, okText(f.ok)]),
      status: d.frames.map((f): RowStatus => (f.ok ? undefined : 'fail')),
    });
    for (const f of d.frames) {
      if (f.serviceDrift) blocks.push({ kind: 'paragraph', style: f.serviceDrift.ok ? 'note' : 'fail', text: `${f.name}: ${f.serviceDrift.text}` });
    }
    for (const f of d.frames) {
      blocks.push(checksTable(`lateral-fr-${f.line}`, `${f.name}: checks`, f.items));
      if (f.gusset.length) blocks.push({ kind: 'list', items: f.gusset.map((g) => `Brace end: ${g}`) });
    }
  }
  const ge = d.gableEnd;
  if (ge) {
    blocks.push({ kind: 'paragraph', style: ge.ok ? undefined : 'fail', text: ge.text });
    for (const a of ge.advice) blocks.push({ kind: 'paragraph', style: 'fail', text: a });
    if (ge.beam) {
      const b = ge.beam;
      blocks.push({
        kind: 'table',
        id: 'lateral-gable-beam',
        title: 'Gable end beam',
        columns: [{ label: 'Member' }, { label: 'Section' }, { label: 'Span', align: 'right' }, { label: 'Weight', align: 'right' }, { label: 'Use', align: 'right' }, { label: 'Result', align: 'center' }],
        rows: [['Gable end beam', b.label, ft(b.span), `${trimNumber(b.weightPlf, 1)} plf`, pct(b.ratio), okText(b.ok)]],
        status: [b.ok ? undefined : 'fail'],
      });
      blocks.push(checksTable('lateral-gable-beam-checks', 'Gable end beam: checks', b.items));
    }
    if (ge.posts) {
      blocks.push({ kind: 'paragraph', text: `Gable end posts (${ge.posts.count} between the corner posts): ${lb(ge.posts.loadLb)} on a post; section used ${ge.posts.installed}; lightest section that passes the gable loads alone ${ge.posts.minimum || 'none in the list'}.` });
      blocks.push(checksTable('lateral-gable-posts-checks', 'Gable end posts: checks', ge.posts.items));
    }
  }
  if (d.holdDowns.length) {
    blocks.push({
      kind: 'table',
      id: 'lateral-holddowns',
      title: 'Hold-downs (T = overturning less 0.6 D)',
      columns: [{ label: 'Hold-down' }, { label: 'Position (x, y)', align: 'right' }, { label: 'Tension T (ASD)', align: 'right' }, { label: 'Overturning', align: 'right' }, { label: 'Dead load credit', align: 'right' }, { label: 'Combination' }],
      rows: d.holdDowns.map((h) => [h.id, `${ft(h.x)}, ${ft(h.y)}`, lb(h.T), lb(h.overturning), lb(h.deadCredit), h.combo]),
    });
  }
  for (const x of d.diaphragm) blocks.push(checksTable(`lateral-dia-${x.direction}`, `Roof diaphragm, ${x.direction}: ${x.nailing}`, x.items));
  const r = d.response;
  blocks.push({ kind: 'paragraph', text: `Response: period ${trimNumber(r.periodS, 3)} s (Ta); roof drift ${inch(r.driftIn.transverse)} transverse, ${inch(r.driftIn.longitudinal)} longitudinal (${r.source}).` });
  blocks.push({ kind: 'list', items: [...d.notes, 'Educational tool only: not a substitute for a sealed design.'] });
  if (d.unverified.length) blocks.push({ kind: 'paragraph', style: 'note', text: `Values not verified against the code text: ${d.unverified.join(' ')}` });
  return blocks;
}
