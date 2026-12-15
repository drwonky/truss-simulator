/**
 * Plain-text rows of the wind and seismic inputs and demand, shared by the Loads tab and the report.
 */
import type { PeriodSystem } from '@/building/contract';
import { HAZARD_TOOL_URL, type SeismicDemandDetail, type SeismicInput } from './seismic';
import type { WindDemandDetail, WindInput } from './wind';

export interface TextRow {
  label: string;
  value: string;
}

const f = (v: number, d = 1): string => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
const lb = (v: number): string => `${Math.round(v).toLocaleString('en-US')} lb`;

/** Response modification coefficients shown as typical (Table 12.2-1; UNVERIFIED against the standard text, the system's own R governs). */
export const TYPICAL_R: { R: number; label: string; system: PeriodSystem }[] = [
  { R: 6.5, label: 'light-frame wood structural panel shear walls', system: 'wood' },
  { R: 3.5, label: 'ordinary steel moment frames', system: 'steel-moment' },
  { R: 3.25, label: 'ordinary steel concentrically braced frames', system: 'steel-braced' },
];

export function windInputRows(i: WindInput): TextRow[] {
  return [
    { label: 'Basic wind speed V', value: `${f(i.V, 0)} mph (risk category ${i.riskCategory})` },
    { label: 'Exposure category', value: i.exposure },
    { label: 'Topographic factor Kzt / ground elevation factor Ke', value: `${f(i.Kzt, 2)} / ${f(i.Ke, 3)}` },
    { label: 'Enclosure', value: i.enclosure.replace('-', ' ') },
    { label: 'Wind directionality factor Kd', value: '0.85' },
    { label: 'Truss wind load cases', value: i.endZoneTruss ? 'end zones 2E / 3E (trusses at the gable ends)' : 'interior zones 2 / 3' },
  ];
}

export function windResultRows(d: WindDemandDetail): TextRow[] {
  return [
    { label: 'Mean roof height h', value: `${f(d.h)} ft` },
    { label: 'Velocity pressure qh (Kh ' + f(d.Kh, 3) + ')', value: `${f(d.qh)} psf` },
    { label: 'Edge strip a', value: `${f(d.a)} ft` },
    { label: 'MWFRS base shear, transverse / longitudinal', value: `${lb(d.baseShear.transverse)} / ${lb(d.baseShear.longitudinal)}` },
    { label: 'Roof diaphragm force, transverse / longitudinal', value: `${lb(d.diaphragm.transverse)} / ${lb(d.diaphragm.longitudinal)}` },
    { label: 'MWFRS net roof uplift, worst zone', value: `${f(d.roofUpliftPsf)} psf (average ${f(Math.max(d.roofUpliftAvgPsf.transverse, d.roofUpliftAvgPsf.longitudinal))} psf)` },
    { label: `Truss ties C&C (Figure ${d.cc.figure}, ${f(d.cc.areaFt2, 0)} ft2)`, value: `interior trusses zone ${d.cc.interior.zone}: ${f(d.cc.interior.upliftPsf)} psf; end trusses zone ${d.cc.end.zone}: ${f(d.cc.end.upliftPsf)} psf up` },
    { label: `Wall members C&C zone 4 (${f(d.wall.areaFt2, 0)} ft2)`, value: `${f(d.wallPressurePsf)} psf` },
  ];
}

export function seismicInputRows(i: SeismicInput): TextRow[] {
  return [
    { label: 'SDS / SD1', value: `${f(i.SDS, 3)} g / ${f(i.SD1, 3)} g (ASCE 7 Hazard Tool, ${HAZARD_TOOL_URL})` },
    { label: 'Long-period transition TL', value: `${f(i.TL, 1)} s` },
    { label: 'Risk category', value: i.riskCategory },
    { label: 'S1', value: i.S1 > 0 ? `${f(i.S1, 3)} g` : 'not entered' },
  ];
}

export function seismicResultRows(d: SeismicDemandDetail): TextRow[] {
  const rows: TextRow[] = [
    { label: 'Seismic design category', value: d.sdc },
    { label: 'Importance factor Ie', value: f(d.Ie, 2) },
    { label: 'Seismic weight W', value: `${lb(d.weight)} (roof ${lb(d.breakdown.roofLb)}${d.breakdown.solarLb > 0 ? `, of it solar ${lb(d.breakdown.solarLb)}` : ''}, walls ${lb(d.breakdown.wallsLb)}${d.breakdown.snowLb > 0 ? `, snow ${lb(d.breakdown.snowLb)}` : ''})` },
    { label: `Approximate period Ta (hn ${f(d.hn)} ft)`, value: `wood / other ${f(d.Ta('wood'), 3)} s; steel moment ${f(d.Ta('steel-moment'), 3)} s; steel braced ${f(d.Ta('steel-braced'), 3)} s` },
  ];
  for (const r of TYPICAL_R) {
    const T = d.Ta(r.system);
    rows.push({ label: `Cs at R = ${r.R} (${r.label}), T = Ta = ${f(T, 3)} s`, value: `${f(d.Cs(r.R, T), 4)} (V = Cs W = ${lb(d.Cs(r.R, T) * d.weight)})` });
  }
  return rows;
}
