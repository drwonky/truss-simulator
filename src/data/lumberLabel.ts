import { getLumber, listLumber } from './index';
import { isSteelSection, steelLabel } from '@/steel/catalog';

const SPECIES_SHORT: Array<[RegExp, string]> = [
  [/southern pine/i, 'SYP'],
  [/douglas/i, 'DF-L'],
  [/hem-fir/i, 'HF'],
  [/spruce/i, 'SPF'],
];

const MSR_SHORT: Array<[RegExp, string]> = [
  [/southern pine/i, 'SP'],
  [/douglas/i, 'DF'],
  [/spruce/i, 'SPF'],
];

/** Compact label for a lumber record id, e.g. "SPF No.2", "SYP No.2", "DF 2400f-2.0E MSR". */
export function lumberShortLabel(id: string): string {
  const rec = listLumber().find((r) => r.id === id);
  if (!rec) return id;
  if (/machine stress rated/i.test(rec.species)) return `${MSR_SHORT.find(([re]) => re.test(rec.species))?.[1] ?? ''} ${rec.grade} MSR`.trim();
  const sp = SPECIES_SHORT.find(([re]) => re.test(rec.species))?.[1] ?? rec.species;
  const grade = /no\.\s*2/i.test(rec.grade) ? 'No.2' : rec.grade;
  return `${sp} ${grade}`;
}

/** Readable label for a lumber record id, e.g. "Spruce-Pine-Fir, No. 1/No. 2". */
export function lumberLabel(id: string): string {
  const rec = getLumber(id);
  return /machine stress rated/i.test(rec.species)
    ? `${rec.species.replace(/,\s*machine stress rated/i, '')} ${rec.grade} MSR`
    : `${rec.species}, ${rec.grade}`;
}

/** Ids and readable labels of every lumber record, in data order. */
export function lumberChoices(): { ids: string[]; labels: string[] } {
  const all = listLumber();
  return { ids: all.map((r) => r.id), labels: all.map((r) => lumberLabel(r.id)) };
}

/** Size and material of a member for tables: "2x4 SPF No.2" for lumber, "HSS 2x3x11ga A500C" for steel (`lumber` holds the grade id). */
export function memberSizeLabel(section: string, lumber: string): string {
  return isSteelSection(section) ? steelLabel(section, lumber) : `${section} ${lumberShortLabel(lumber)}`;
}
