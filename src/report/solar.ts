/**
 * The "Solar panels" block of the report (inputs section): each array, the totals, the analysed truss and the dead load on it, with the code notes.
 * Nothing for a design with solar off.
 */
import type { TrussModel } from '@/model/types';
import type { WallInput } from '@/design/walls';
import { resolveSolar, solarCodeNotes, solarSummaryRows, solarTotalRows, type SolarInput } from '@/solar';
import type { ReportBlock } from './types';

export function solarBlocks(solar: SolarInput | undefined, truss: TrussModel, walls?: WallInput): ReportBlock[] {
  if (!solar?.enabled) return [];
  const r = resolveSolar(truss, solar, walls);
  if (!r) return [{ kind: 'heading', text: 'Solar panels' }, { kind: 'paragraph', style: 'fail', text: 'Solar panels are on but the truss has no top chord plane to put them on; no solar load is applied.' }];
  const many = r.layouts.length > 1;
  const blocks: ReportBlock[] = [{ kind: 'heading', text: 'Solar panels (the Solar tab)' }];
  if (many) blocks.push({ kind: 'keyvalue', title: 'All arrays', items: solarTotalRows(r), columns: 1 });
  else blocks.push({ kind: 'paragraph', text: r.governing.text });
  r.layouts.forEach((l, i) => {
    const a = solar.arrays[i]!;
    blocks.push(
      { kind: 'keyvalue', title: many ? `Array ${i + 1}` : 'Array', items: solarSummaryRows(l), columns: 1 },
      {
        kind: 'keyvalue',
        title: many ? `Inputs of array ${i + 1}` : 'Inputs',
        items: [
          { label: 'Panel size and weight', value: `${a.length} x ${a.width} in, ${a.weight} lb` },
          { label: 'Orientation', value: a.orientation },
          { label: 'Plane', value: `${l.plane.side} side, segment ${l.plane.index + 1} of ${l.plane.count} from the eave` },
        ],
        columns: 2,
      },
    );
    for (const w of l.warnings) blocks.push({ kind: 'paragraph', style: 'fail', text: many ? `Array ${i + 1}: ${w}` : w });
  });
  blocks.push({
    kind: 'keyvalue',
    title: many ? 'Shared inputs' : 'Shared inputs (racking, gaps, setbacks)',
    items: [
      { label: 'Racking', value: `${solar.rackingPsf} psf of panel area (typical assumption)` },
      { label: 'Gap between panels', value: `${solar.gap} in` },
      { label: 'Setbacks', value: `eave ${solar.setbackEave} in, ridge ${solar.setbackRidge} in, rakes ${solar.setbackRake} in, pitch break ${solar.setbackBreak} in (raised where the standoff of the panels needs more)` },
    ],
    columns: 2,
  });
  for (const w of r.warnings) blocks.push({ kind: 'paragraph', style: 'fail', text: w });
  blocks.push({ kind: 'list', items: solarCodeNotes() });
  return blocks;
}
