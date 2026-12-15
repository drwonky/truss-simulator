/**
 * What the Solar tab and the report say about the array: the summary rows and the code notes. Pure text.
 *
 * VERIFICATION STATUS. The notes below are from secondary sources (code summaries of the City of Portland and ICC publications, county
 * fire-access handouts); the text of ASCE 7-22 and of the IRC / IFC was not read in the session that wrote them. Check the section
 * numbers and the wording against the standards adopted where the building stands.
 */
import type { SolarLayout } from './layout';

const r1 = (v: number): string => String(Math.round(v * 10) / 10);
const r2 = (v: number): string => String(Math.round(v * 100) / 100);
const n0 = (v: number): string => String(Math.round(v));

/** Label and value rows of the array: layout, footprint, weights and psf. */
export function solarSummaryRows(l: SolarLayout): { label: string; value: string }[] {
  const p = l.plane;
  const rows: { label: string; value: string }[] = [
    { label: 'Panel', value: l.panel.label },
    { label: 'Roof plane', value: `${p.side === 'flat' ? 'Flat roof' : `${p.side === 'left' ? 'Left' : 'Right'} side`}, ${p.label}` },
    { label: 'Layout', value: `${l.count} panels as ${l.rows} rows (up the slope) x ${l.columns} columns (along the building), ${l.orientation}` },
    { label: 'Room between the setbacks', value: `${r1(Math.max(0, l.availAlong))} in up the slope x ${r1(Math.max(0, l.availAcross))} in along the building` },
    { label: 'Array footprint', value: `${r1(l.extentAlong)} in up the slope x ${r1(l.extentAcross)} in along the building, ${r1(l.areaFt2)} ft2` },
    { label: 'Position', value: `${r1(l.s0)} to ${r1(l.s1)} in up the slope from the lower end of the plane (${r1(p.length)} in long), ${r1(l.y0)} to ${r1(l.y1)} in along the building from the front end` },
    { label: 'Weight', value: `${n0(l.panelsLb)} lb of panels + ${n0(l.rackingLb)} lb of racking = ${n0(l.totalLb)} lb` },
    { label: 'Dead load over the array', value: `${r2(l.psfArray)} psf of roof surface` },
    { label: 'Average over the whole roof', value: `${r2(l.psfRoofPlan)} psf of roof plan area` },
    { label: 'Added to the truss', value: `${r2(l.psfLoad)} psf along the slope over ${r1(l.loaded.s1 - l.loaded.s0)} in of top chord = ${n0(l.lbPerTruss)} lb per truss; ${l.trussesLoaded} trusses are under the array` },
    { label: 'Most panels that fit', value: `${l.maxFit} (${l.maxRows} rows x ${l.maxColumns} columns)${l.fits ? '' : ': the array does not fit' }` },
  ];
  return rows;
}

/** The code notes of the array (a hint and a check, not a design). */
export function solarCodeNotes(): string[] {
  const notes = [
    'The panels and the racking are dead load on the top chord, applied over the part of the top chord the array covers (a partial, unbalanced dead load that combines with D in every combination). The analysed truss is a truss under the array, the governing case; trusses outside the length of the array carry no solar load. The posts, beams, lateral design and foundation are designed for the loaded truss on every wall bay (conservative: the array does not cover the whole length) and the array weight is added to the seismic weight.',
    'Roof live load (ASCE 7-22 section 4.17, solar panels): the roof live load need not be applied to the roof area covered by panels where the clear space between the panels and the roof is 24 in or less, and a roof live load is applied under panels that stand higher (secondary sources; not checked against the standard). This program keeps the roof live load over the whole top chord (conservative); it does not remove it under the array.',
    'Snow: panels shed snow and can load a lower roof with sliding snow; slippery glass surfaces change the thermal and slope factors (ASCE 7 chapter 7, the sloped roof factor Cs for slippery surfaces and sliding snow; section numbers not verified). None of this is computed here; the snow load is the one of the Loads tab on the roof.',
    'Wind on rooftop panels (ASCE 7-22 sections 29.4.3 and 29.4.4, panels on flat roofs and panels parallel to the roof surface) loads the panels and their attachments and adds uplift to the roof; it is not computed here.',
    'Fire access (a hint and a check, not a design): IFC 1205.2 and IRC R324.6 (2021) ask for roof access pathways and setbacks for one- and two-family dwellings: pathways 36 in wide from the eave to the ridge, and a setback of 18 in on both sides of a horizontal ridge for arrays covering a third or less of the plan area of the roof, 36 in for more (an array on a 2:12 or flatter roof and on detached garages and carports is generally exempt). Local amendments differ; the default setback of 18 in is the ridge setback. The edge setbacks of the other sides are the room for the installer and for the racking, not code values.',
  ];
  return notes;
}
