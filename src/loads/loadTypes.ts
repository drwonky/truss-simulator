/**
 * Load type registry entries (PLAN.md 7 and 9.1): one per LoadInputType, self-describing so a form
 * can be generated from `paramSchema`.
 */
import { getDefaultSnowRegion, getSnowRegions } from '@/data';
import { SNOW_EDITIONS } from './snow';
import { loadTypeRegistry } from '@/core/registries';
import type { LoadCaseId } from '@/model/types';
import type { AnalysisContext, LoadInput, LoadInputType } from '@/analysis/types';

export interface LoadParamSpec {
  type: 'number' | 'boolean' | 'string' | 'numberList' | 'range';
  title: string;
  /** Display unit of the value as the user enters it (always converted internally). */
  unit?: string;
  default?: number | string | boolean | number[] | { x0: number; x1: number };
  minimum?: number;
  enum?: string[];
  optional?: boolean;
}

export interface LoadParamSchema {
  type: 'object';
  properties: Record<string, LoadParamSpec>;
}

export interface LoadTypeEntry {
  id: LoadInputType;
  label: string;
  /** Load case the type contributes to (person/custom: the default; may be overridden per input). */
  caseType: LoadCaseId;
  paramSchema: LoadParamSchema;
  describe(input: LoadInput): string;
}

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

function rangeText(r: { x0: number; x1: number }): string {
  return `x = ${fmt(r.x0)} to ${fmt(r.x1)} in`;
}

function snowPsfText(input: Extract<LoadInput, { type: 'snow' }>): string {
  if (input.calc) return `calculated per ${SNOW_EDITIONS.find((e) => e.id === input.calc?.edition)?.label ?? 'ASCE 7'} from ${input.calc.start === 'pg' ? 'ground snow pg' : 'flat roof snow pf'} ${fmt(input.calc.value)} psf`;
  if (typeof input.psf === 'number' && Number.isFinite(input.psf)) return `${fmt(input.psf)} psf`;
  const r = getSnowRegions().find((x) => x.id === input.regionId);
  return r && r.psf !== null ? `${fmt(r.psf)} psf` : 'unset';
}

const psfProp = (title: string, def: number): LoadParamSpec => ({
  type: 'number',
  title,
  unit: 'psf',
  default: def,
  minimum: 0,
});

function entries(): LoadTypeEntry[] {
  const snow = getDefaultSnowRegion();
  const snowPsf = snow.psf ?? 30;
  const regionIds = getSnowRegions().map((r) => r.id);
  const wrongType = (input: LoadInput, id: LoadInputType): never => {
    throw new Error(`describe: expected "${id}" input, got "${input.type}"`);
  };
  return [
    {
      id: 'tcdl',
      label: 'Top chord dead load (TCDL)',
      caseType: 'D',
      paramSchema: { type: 'object', properties: { psf: psfProp('Top chord dead load', 10) } },
      describe: (i) => (i.type === 'tcdl' ? `TCDL ${fmt(i.psf)} psf, ${i.alongSlope ? 'along the slope (conservative)' : 'on horizontal projection'}` : wrongType(i, 'tcdl')),
    },
    {
      id: 'bcdl',
      label: 'Bottom chord dead load (BCDL)',
      caseType: 'D',
      paramSchema: { type: 'object', properties: { psf: psfProp('Bottom chord dead load', 10) } },
      describe: (i) => (i.type === 'bcdl' ? `BCDL ${fmt(i.psf)} psf, along bottom chord` : wrongType(i, 'bcdl')),
    },
    {
      id: 'snow',
      label: 'Roof snow load',
      caseType: 'S',
      paramSchema: {
        type: 'object',
        properties: {
          psf: { ...psfProp('Roof snow load (horizontal projection)', snowPsf) },
          regionId: {
            type: 'string',
            title: 'Region preset',
            default: snow.id,
            enum: regionIds,
            optional: true,
          },
          unbalanced: { type: 'boolean', title: 'Include unbalanced cases', default: false, optional: true },
        },
      },
      describe: (i) =>
        i.type === 'snow'
          ? `Snow ${snowPsfText(i)}${i.calc ? ', sloped roof load on horizontal projection' : ' on horizontal projection'}${i.unbalanced ? ', with unbalanced cases' : ''}`
          : wrongType(i, 'snow'),
    },
    {
      id: 'roofLive',
      label: 'Roof live load (Lr)',
      caseType: 'Lr',
      paramSchema: { type: 'object', properties: { psf: psfProp('Roof live load (horizontal projection)', 20) } },
      describe: (i) => (i.type === 'roofLive' ? `Roof live ${fmt(i.psf)} psf on horizontal projection` : wrongType(i, 'roofLive')),
    },
    {
      id: 'person',
      label: 'Person (concentrated live load)',
      caseType: 'Lr',
      paramSchema: {
        type: 'object',
        properties: {
          lb: { type: 'number', title: 'Weight', unit: 'lb', default: 250, minimum: 0 },
          x: { type: 'number', title: 'Horizontal position', unit: 'in', default: 0 },
          chord: { type: 'string', title: 'Chord', default: 'top', enum: ['top', 'bottom'], optional: true },
          caseType: {
            type: 'string',
            title: 'Load case (default Lr on top chord, L on bottom)',
            enum: ['L', 'Lr'],
            optional: true,
          },
        },
      },
      describe: (i) =>
        i.type === 'person'
          ? `Person ${fmt(i.lb)} lb at x = ${fmt(i.x)} in on ${i.chord ?? 'top'} chord`
          : wrongType(i, 'person'),
    },
    {
      id: 'atticLive',
      label: 'Attic / storage live load',
      caseType: 'L',
      paramSchema: {
        type: 'object',
        properties: {
          psf: psfProp('Attic live load', 20),
          range: { type: 'range', title: 'Bottom chord range', unit: 'in' },
        },
      },
      describe: (i) =>
        i.type === 'atticLive' ? `Attic live ${fmt(i.psf)} psf, ${rangeText(i.range)}` : wrongType(i, 'atticLive'),
    },
    {
      id: 'solarArea',
      label: 'Solar panels (area)',
      caseType: 'D',
      paramSchema: {
        type: 'object',
        properties: {
          psf: psfProp('Panel weight', 3),
          range: { type: 'range', title: 'Top chord range', unit: 'in' },
        },
      },
      describe: (i) =>
        i.type === 'solarArea' ? `Solar ${fmt(i.psf)} psf, ${rangeText(i.range)}` : wrongType(i, 'solarArea'),
    },
    {
      id: 'solar',
      label: 'Solar array (Solar tab)',
      caseType: 'D',
      paramSchema: {
        type: 'object',
        properties: {
          psf: psfProp('Array weight on the roof surface (panels and racking)', 3),
          range: { type: 'range', title: 'Top chord range', unit: 'in' },
        },
      },
      describe: (i) =>
        i.type === 'solar' ? `Solar array ${fmt(i.psf)} psf along the slope, ${rangeText(i.range)}` : wrongType(i, 'solar'),
    },
    {
      id: 'solarPoints',
      label: 'Solar panels (attachment points)',
      caseType: 'D',
      paramSchema: {
        type: 'object',
        properties: {
          lbEach: { type: 'number', title: 'Load per attachment', unit: 'lb', default: 20, minimum: 0 },
          xs: { type: 'numberList', title: 'Attachment positions', unit: 'in', default: [] },
        },
      },
      describe: (i) =>
        i.type === 'solarPoints'
          ? `Solar ${i.xs.length} point(s) of ${fmt(i.lbEach)} lb on top chord`
          : wrongType(i, 'solarPoints'),
    },
    {
      id: 'custom',
      label: 'Custom point / line load',
      caseType: 'D',
      paramSchema: {
        type: 'object',
        properties: {
          caseType: { type: 'string', title: 'Load case', default: 'D', enum: ['D', 'L', 'Lr', 'S', 'W', 'T', 'E'] },
          point: { type: 'string', title: 'Point load { x, chord, fx, fy } (lb, +y up)', optional: true },
          line: { type: 'string', title: 'Line load { plf, range, chord, projected } (plf, + down)', optional: true },
        },
      },
      describe: (i) => {
        if (i.type !== 'custom') return wrongType(i, 'custom');
        const parts: string[] = [];
        if (i.point) parts.push(`point (${fmt(i.point.fx)}, ${fmt(i.point.fy)}) lb at x = ${fmt(i.point.x)} in`);
        if (i.line) {
          parts.push(
            `${fmt(i.line.plf)} plf ${i.line.projected ? 'projected' : 'along length'}, ${rangeText(i.line.range)}`,
          );
        }
        return `Custom ${i.caseType}: ${parts.join('; ') || 'empty'}`;
      },
    },
  ];
}

/** Register the built-in load types in loadTypeRegistry. Safe to call more than once. */
export function registerLoadTypes(): void {
  for (const e of entries()) {
    if (!loadTypeRegistry.has(e.id)) loadTypeRegistry.register(e);
  }
}

/** Typed lookup in loadTypeRegistry (call registerLoadTypes first). */
export function getLoadType(id: string): LoadTypeEntry | undefined {
  return loadTypeRegistry.get(id) as LoadTypeEntry | undefined;
}

/** The standard starting load set: TCDL 10, BCDL 10, snow (default region, 30 psf), roof live 20. */
export function defaultLoadInputs(_ctx?: AnalysisContext): LoadInput[] {
  const snow = getDefaultSnowRegion();
  return [
    { id: 'tcdl', type: 'tcdl', psf: 10 },
    { id: 'bcdl', type: 'bcdl', psf: 10 },
    { id: 'snow', type: 'snow', psf: snow.psf ?? 30, regionId: snow.id },
    { id: 'roofLive', type: 'roofLive', psf: 20 },
  ];
}
