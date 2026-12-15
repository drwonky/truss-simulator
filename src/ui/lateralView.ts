/**
 * The lateral design view: the seismic system and its factors, the load on each wall line (wind and
 * seismic), the shear walls or knee-braced frames with their checks, hold-downs, drift, the roof
 * diaphragm, the assumptions, the values not verified, and the verdict. Read-only: the inputs are on
 * the Walls & Beams tab.
 */
import type { CheckItem } from '@/design/walls';
import type { LateralDesign } from '@/building/lateral';
import { trimNumber, withThousands } from '@/units';
import { el } from './dom';

const lb = (v: number): string => `${withThousands(trimNumber(v, 0))} lb`;
const plf = (v: number): string => `${withThousands(trimNumber(v, 0))} plf`;
const inch = (v: number): string => `${trimNumber(v, 2)} in`;
const ft = (v: number): string => `${trimNumber(v / 12, 1)} ft`;
const pct = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : 'n/a');
const verdict = (ok: boolean): string => (ok ? 'OK' : 'FAILS');
const okItem = (i: CheckItem): boolean => Number.isFinite(i.ratio) && i.ratio <= 1 + 1e-9;

function table(label: string, headers: string[], numeric: number[] = []): { wrap: HTMLElement; body: HTMLTableSectionElement } {
  const wrap = el('div', { class: 'ui-table-wrap' });
  const t = el('table', { class: 'ui-table', 'aria-label': label });
  const head = el('tr');
  headers.forEach((h, i) => head.append(el('th', { scope: 'col', class: numeric.includes(i) ? 'num' : '' }, h)));
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');
  t.append(thead, body);
  wrap.append(t);
  return { wrap, body };
}

function row(body: HTMLTableSectionElement, cells: string[], numeric: number[] = [], cls = ''): void {
  const tr = el('tr', cls ? { class: cls } : {});
  cells.forEach((c, i) => tr.append(el('td', { class: numeric.includes(i) ? 'num' : '' }, c)));
  body.append(tr);
}

function itemsTable(items: CheckItem[], label: string): HTMLElement {
  const t = table(label, ['Check', 'Use', 'Result', 'Combination', 'Detail'], [1]);
  for (const i of items) row(t.body, [i.label, pct(i.ratio), verdict(okItem(i)), i.combo ?? '', i.detail], [1], okItem(i) ? '' : 'fails');
  return t.wrap;
}

const heading = (text: string): HTMLElement => el('h4', { class: 'ui-heading' }, text);

function systemSection(d: LateralDesign): HTMLElement[] {
  const s = d.system;
  if (!s) return [heading('Seismic system'), el('p', {}, 'No seismic demand: wind only.')];
  const t = table('Seismic force-resisting system', ['Row', 'System', 'R', 'Omega0', 'Cd', 'Permitted'], [2, 3, 4]);
  row(t.body, [s.row, s.name, trimNumber(s.R, 2), trimNumber(s.Omega0, 2), trimNumber(s.Cd, 2), `${s.permitted ? 'Yes' : 'No'}: ${s.permission}`], [2, 3, 4], s.permitted ? '' : 'fails');
  const ul = el('ul', {});
  for (const r of s.rationale) ul.append(el('li', {}, r));
  return [heading('Seismic system (ASCE 7-22 Table 12.2-1)'), t.wrap, ul];
}

function forcesSection(d: LateralDesign): HTMLElement[] {
  const t = table('Forces per direction', ['Direction', 'Cs', 'T (s)', 'V = Cs W', 'rho', 'Wind, diaphragm', 'Wind, base'], [1, 2, 3, 4, 5, 6]);
  for (const f of Object.values(d.forces)) {
    row(t.body, [f.direction, trimNumber(f.Cs, 4), trimNumber(f.T, 3), lb(f.V), trimNumber(f.rho, 2), lb(f.windDiaphragm), lb(f.windBase)], [1, 2, 3, 4, 5, 6]);
  }
  const l = table('Load on each wall line', ['Wall line', 'Seismic rho QE', 'Seismic ASD 0.7E', 'Wind W', 'Wind ASD 0.6W', 'Governs'], [1, 2, 3, 4]);
  for (const x of d.demand) {
    const name = d.lines.find((g) => g.id === x.line)?.name ?? x.line;
    row(l.body, [name, lb(x.E), lb(x.seismicAsd), lb(x.W), lb(x.windAsd), x.governs], [1, 2, 3, 4]);
  }
  const notes = el('ul', {});
  for (const f of Object.values(d.forces)) notes.append(el('li', {}, `${f.direction}: ${f.rhoReason}`));
  return [heading('Forces'), t.wrap, heading('Load on each wall line (flexible diaphragm: half to each side)'), l.wrap, notes];
}

function shearWallSection(d: LateralDesign): HTMLElement[] {
  const out: HTMLElement[] = [heading('Shear walls (SDPWS 2021)')];
  const t = table('Shear wall lines', ['Wall line', 'Full-height length', 'Edge nailing', 'Least passing', 'v nominal', 'Allowable seismic / wind', 'Unit shear seismic / wind', 'Drift'], [1, 4, 5, 6, 7]);
  for (const s of d.shearWalls) {
    row(
      t.body,
      [
        s.name,
        ft(s.effectiveLength),
        `${s.nailSpacing} in`,
        s.minimumNailSpacing ? `${s.minimumNailSpacing} in` : 'none',
        plf(s.vNominal),
        `${plf(s.allowableSeismic)} / ${plf(s.allowableWind)}`,
        `${plf(s.vSeismic)} / ${plf(s.vWind)}`,
        s.drift ? `${inch(s.drift.deltaX)} of ${inch(s.drift.allowable)}` : `${inch(s.windDrift)} under strength-level wind (reference)`,
      ],
      [1, 4, 5, 6, 7],
      s.ok ? '' : 'fails',
    );
  }
  out.push(t.wrap);
  for (const s of d.shearWalls) {
    const det = el('details', { class: 'ui-checks-help' });
    det.append(el('summary', {}, `${s.name}: ${verdict(s.ok)}`), itemsTable(s.items, `${s.name} checks`));
    det.append(el('p', {}, `Sill anchorage: ${plf(s.sill.shearPlf)} (${s.sill.combo}); anchor bolts at ${trimNumber(s.sill.maxSpacingIn, 0)} in or closer carry ${lb(s.sill.boltForceAtMax)} each at the maximum spacing.`));
    out.push(det);
  }
  return out;
}

function frameSection(d: LateralDesign): HTMLElement[] {
  const out: HTMLElement[] = [heading('Knee-braced frames')];
  if (d.framePost) out.push(el('p', {}, `Posts: ${d.framePost}${d.fixedPost ? ' (fixed by you)' : ''}.`));
  if (d.frameBeam) out.push(el('p', { 'data-frame-beam': d.frameBeam }, `Beams: ${d.frameBeam}${d.frameBeamPlf ? ` (${trimNumber(d.frameBeamPlf, 1)} plf)` : ''}${d.frameBeamChanged ? ', heavier than the gravity beam of Walls & Beams (see the notes)' : ''}.`));
  if (d.fixedPost) out.push(el('p', { class: d.fixedPost.ok ? 'ui-hint' : 'ui-hint fails', role: 'status' }, d.fixedPost.note));
  const t = table('Knee-braced frame lines', ['Wall line', 'Brace', 'Brace force (ASD)', 'Frame / portal per lb', 'Drift (seismic; wind at strength level for reference)'], [2, 3, 4]);
  for (const f of d.frames) {
    row(
      t.body,
      [f.name, f.brace.label, `${lb(f.brace.force)} (${f.brace.combo})`, `${trimNumber(f.analysis.braceForce, 3)} / ${trimNumber(f.portalBraceForce, 3)}`, f.drift ? `${inch(f.drift.deltaX)} of ${inch(f.drift.allowable)}` : `${inch(f.windDrift)} under strength-level wind (reference)`],
      [2, 3, 4],
      f.ok ? '' : 'fails',
    );
  }
  out.push(t.wrap);
  for (const f of d.frames) {
    if (f.serviceDrift) out.push(el('p', { class: f.serviceDrift.ok ? 'ui-hint' : 'ui-hint over-limit', role: 'status', 'data-service-drift': f.line }, `${f.name}: ${f.serviceDrift.text}`));
  }
  for (const f of d.frames) {
    const det = el('details', { class: 'ui-checks-help' });
    det.append(el('summary', {}, `${f.name}: ${verdict(f.ok)}`), itemsTable(f.items, `${f.name} checks`));
    if (f.gusset.length) {
      const ul = el('ul', {});
      for (const g of f.gusset) ul.append(el('li', {}, g));
      det.append(el('p', {}, 'Brace ends:'), ul);
    }
    out.push(det);
  }
  return out;
}

function gableEndSection(d: LateralDesign): HTMLElement[] {
  const ge = d.gableEnd;
  if (!ge) return [];
  const out: HTMLElement[] = [heading('Gable end wall'), el('p', { class: 'ui-gable-end' }, ge.text)];
  if (ge.advice.length) {
    const box = el('div', { class: 'ui-checks-banner fails', role: 'alert' });
    box.append(el('span', { class: 'ui-checks-verdict' }, 'FAILS'), el('span', { class: 'ui-checks-headline' }, ge.advice.join(' ')));
    out.push(box);
  }
  out.push(el('p', { class: 'ui-hint' }, `Gable wall over the end beam: ${trimNumber(ge.gable.wallPsf, 1)} psf x ${trimNumber(ge.gable.areaSqFt, 1)} sq ft = ${lb(ge.gable.weightLb)}${ge.wind.pressurePsf > 0 ? `; wind ${trimNumber(ge.wind.pressurePsf, 1)} psf over ${trimNumber(ge.wind.tributaryFt, 1)} ft of wall on the beam` : ''}.`));
  if (ge.beam) {
    const b = ge.beam;
    const t = table('Gable end beam', ['Member', 'Section', 'Span', 'Weight', 'Use', 'Result'], [2, 3, 4]);
    row(t.body, ['Gable end beam', b.label, ft(b.span), `${trimNumber(b.weightPlf, 1)} plf`, pct(b.ratio), verdict(b.ok)], [2, 3, 4], b.ok ? '' : 'fails');
    out.push(t.wrap);
    const det = el('details', { class: 'ui-checks-help' });
    det.append(el('summary', {}, `Gable end beam ${b.label}: ${verdict(b.ok)}`), itemsTable(b.items, 'Gable end beam checks'));
    out.push(det);
  }
  if (ge.posts) {
    const p = ge.posts;
    const det = el('details', { class: 'ui-checks-help' });
    det.append(
      el('summary', {}, `Gable end posts (${p.count} between the corner posts): ${verdict(p.ok)}`),
      el('p', {}, `${lb(p.loadLb)} on a post (the gable wall and the end beam over one bay)${p.windPsf > 0 ? `, wind ${trimNumber(p.windPsf, 1)} psf over one bay` : ''}. Section used: ${p.installed}. Lightest section that passes the gable loads alone: ${p.minimum || 'none in the list'}.`),
      itemsTable(p.items, 'Gable end post checks'),
    );
    out.push(det);
  }
  return out;
}

function holdDownSection(d: LateralDesign): HTMLElement[] {
  if (!d.holdDowns.length) return [];
  const t = table('Hold-downs', ['Hold-down', 'Position (x, y)', 'Tension T (ASD)', 'Overturning', 'Dead load credit', 'Combination'], [2, 3, 4]);
  for (const h of d.holdDowns) row(t.body, [h.id, `${ft(h.x)}, ${ft(h.y)}`, lb(h.T), lb(h.overturning), lb(h.deadCredit), h.combo], [2, 3, 4]);
  return [heading('Hold-downs (T = overturning less 0.6 D)'), t.wrap];
}

function diaphragmSection(d: LateralDesign): HTMLElement[] {
  const out: HTMLElement[] = [heading('Roof diaphragm (SDPWS 2021 Table 4.2A)')];
  for (const x of d.diaphragm) {
    const det = el('details', { class: 'ui-checks-help' });
    det.append(el('summary', {}, `${x.direction}: ${x.nailing}, ${verdict(x.ok)}`), itemsTable(x.items, `Diaphragm ${x.direction} checks`));
    out.push(det);
  }
  return out;
}

/** Render a lateral design (null: nothing to show) into the container, replacing its contents. */
export function renderLateralDesign(container: HTMLElement, design: LateralDesign | null): void {
  container.replaceChildren();
  const root = el('div', { class: 'ui-lateral' });
  container.append(root);
  if (!design) {
    root.append(el('p', { class: 'ui-empty' }, 'No lateral design yet. Build a truss and add wind or seismic loads.'));
    return;
  }
  const banner = el('div', { class: `ui-checks-banner ${design.ok ? 'ok' : 'fails'}`, role: 'status' });
  banner.append(el('span', { class: 'ui-checks-verdict' }, verdict(design.ok)), el('span', { class: 'ui-checks-headline' }, design.summary));
  root.append(banner, ...systemSection(design), ...forcesSection(design));
  if (design.kind === 'shear-walls') root.append(...shearWallSection(design));
  else root.append(...frameSection(design));
  root.append(...gableEndSection(design), ...holdDownSection(design), ...diaphragmSection(design));
  const r = design.response;
  root.append(heading('Response'), el('p', {}, `Period ${trimNumber(r.periodS, 3)} s (Ta); roof drift ${inch(r.driftIn.transverse)} transverse, ${inch(r.driftIn.longitudinal)} longitudinal (${r.source}).`));
  const notes = el('details', { class: 'ui-checks-help' });
  notes.append(el('summary', {}, 'Assumptions and simplifications'));
  const ul = el('ul', {});
  for (const n of design.notes) ul.append(el('li', {}, n));
  ul.append(el('li', {}, 'Educational tool only: not a substitute for a sealed design.'));
  notes.append(ul);
  root.append(notes);
  if (design.unverified.length) {
    const u = el('details', { class: 'ui-checks-help' });
    u.append(el('summary', {}, 'Values not verified against the code text'));
    const ul2 = el('ul', {});
    for (const n of design.unverified) ul2.append(el('li', {}, n));
    u.append(ul2);
    root.append(u);
  }
}
