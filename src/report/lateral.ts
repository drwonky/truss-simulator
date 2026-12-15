/**
 * The "Wind and seismic loads" block of the report (inputs section): the inputs and the demand of the loads that
 * are switched on, with their notes. Nothing for a design with both off.
 */
import { resolveLateral, type LateralDesignInput } from '@/app/lateralDesign';
import { seismicInputRows, seismicResultRows, windInputRows, windResultRows } from '@/loads';
import type { TrussModel } from '@/model/types';
import type { ReportBlock } from './types';

export function lateralBlocks(input: LateralDesignInput, truss: TrussModel): ReportBlock[] {
  if (!input.lateral || (!input.lateral.wind.enabled && !input.lateral.seismic.enabled)) return [];
  const r = resolveLateral(truss, input);
  if (!r) return [];
  const blocks: ReportBlock[] = [{ kind: 'heading', text: 'Wind and seismic loads (ASCE 7-22)' }];
  const { wind, seismic } = r.demand;
  if (wind) {
    const { enabled: _e, ...w } = input.lateral.wind;
    blocks.push({ kind: 'keyvalue', title: 'Wind: inputs', items: windInputRows(w), columns: 2 });
    blocks.push({ kind: 'keyvalue', title: 'Wind: demand (nominal W; ASD combinations use 0.6 W)', items: windResultRows(wind), columns: 1 });
    blocks.push({ kind: 'list', items: wind.notes });
  }
  if (seismic) {
    const { enabled: _e, ...s } = input.lateral.seismic;
    blocks.push({ kind: 'keyvalue', title: 'Seismic: inputs', items: seismicInputRows(s), columns: 2 });
    blocks.push({ kind: 'keyvalue', title: 'Seismic: demand', items: seismicResultRows(seismic), columns: 1 });
    blocks.push({ kind: 'list', items: seismic.notes });
  }
  blocks.push({
    kind: 'paragraph',
    style: 'note',
    text: 'On the truss, wind acts as the MWFRS roof pressures normal to the top chord and seismic as the vertical effect Ev = 0.2 SDS D; the base shear, diaphragm force and the horizontal seismic force go to the lateral force-resisting system of the building (shear walls or braced frames), designed in the Lateral system section. Several table values are marked UNVERIFIED in the reference (docs/reference/wind-seismic.md); check them against ASCE 7-22.',
  });
  return blocks;
}
