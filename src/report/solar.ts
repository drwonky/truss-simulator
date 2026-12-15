/**
 * The "Solar panels" block of the report (inputs section): the array, its weight and the dead load on the truss, with the code notes.
 * Nothing for a design with solar off.
 */
import type { TrussModel } from '@/model/types';
import type { WallInput } from '@/design/walls';
import { resolveSolar, solarCodeNotes, solarSummaryRows, type SolarInput } from '@/solar';
import type { ReportBlock } from './types';

export function solarBlocks(solar: SolarInput | undefined, truss: TrussModel, walls?: WallInput): ReportBlock[] {
  if (!solar?.enabled) return [];
  const r = resolveSolar(truss, solar, walls);
  if (!r) return [{ kind: 'heading', text: 'Solar panels' }, { kind: 'paragraph', style: 'fail', text: 'Solar panels are on but the truss has no top chord plane to put them on; no solar load is applied.' }];
  const l = r.layout;
  const blocks: ReportBlock[] = [
    { kind: 'heading', text: 'Solar panels (the Solar tab)' },
    { kind: 'keyvalue', title: 'Array', items: solarSummaryRows(l), columns: 1 },
    {
      kind: 'keyvalue',
      title: 'Inputs',
      items: [
        { label: 'Panel size and weight', value: `${solar.length} x ${solar.width} in, ${solar.weight} lb` },
        { label: 'Racking', value: `${solar.rackingPsf} psf of panel area (typical assumption)` },
        { label: 'Gap between panels', value: `${solar.gap} in` },
        { label: 'Setbacks', value: `eave ${solar.setbackEave} in, ridge ${solar.setbackRidge} in, rakes ${solar.setbackRake} in, pitch break ${solar.setbackBreak} in` },
        { label: 'Orientation', value: solar.orientation },
        { label: 'Plane', value: `${l.plane.side} side, segment ${l.plane.index + 1} of ${l.plane.count} from the eave` },
      ],
      columns: 2,
    },
  ];
  for (const w of l.warnings) blocks.push({ kind: 'paragraph', style: 'fail', text: w });
  blocks.push({ kind: 'list', items: solarCodeNotes() });
  return blocks;
}
