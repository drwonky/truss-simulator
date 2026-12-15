// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { BaseReactionPoint } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation, layoutRebar, renderFoundation, sideSketch, sideView } from '@/building/foundation';
import type { FoundationInput } from '@/building/foundation';
import { foundationSideDrawing } from '@/report/foundationDrawing';
import { geometry, postConnectors } from './fixture';

const input: FoundationInput = { ...DEFAULT_FOUNDATION_INPUT, type: 'continuous', minimums: 'irc', soilBearing: 3000 };
const wood = { ...geometry, wallMaterial: 'wood' as const };
const heavy: BaseReactionPoint[] = [0, 1, 2].map((i) => ({ id: `p${i}`, x: 0, y: i * 240, kind: 'post' as const, loads: { D: { fx: 0, fy: 0, fz: -24000 }, S: { fx: 0, fy: 0, fz: -36000 } } }));
const reactions = { points: heavy, lines: [] };
const r = designFoundation(input, reactions, postConnectors(heavy), wood);
const rf = layoutRebar(r.footings, { reactions }).footings[0]!;

describe('side view sketch and the Foundation tab', () => {
  it('draws one vertical line per stirrup of the side view, in the stirrup colour, over the zones only', () => {
    const view = sideView(rf)!;
    const svg = sideSketch(rf);
    const stirrups = [...svg.querySelectorAll('line')].filter((l) => l.getAttribute('stroke') === '#8a5a2b' && l.getAttribute('x1') === l.getAttribute('x2'));
    expect(view.stirrups.length).toBeGreaterThan(0);
    expect(stirrups.length).toBe(view.stirrups.length);
    expect(svg.textContent).toContain('#3 at');
    expect(svg.textContent).toContain('lap');
  });

  it('is added to the tab under the plan and sections, driven by the same layout', () => {
    const host = document.createElement('div');
    renderFoundation(host, r, input, () => undefined, { reactions });
    expect(host.textContent).toContain(`Side view: ${rf.label}`);
    const svgs = [...host.querySelectorAll('svg')].filter((s) => s.getAttribute('aria-label')?.startsWith('Side view'));
    expect(svgs.length).toBe(1);
  });

  it('the report drawing has the same stirrups as the side view', () => {
    const d = foundationSideDrawing(r, { reactions })!;
    expect(d.commands.filter((c) => c.kind === 'stroke' && c.color === '#8a5a2b').length).toBe(sideView(rf)!.stirrups.length);
  });

  it('no side view for a footing without a continuous run (pier line)', () => {
    const piers = designFoundation({ ...input, type: 'sonotube' }, reactions, postConnectors(heavy), wood);
    expect(foundationSideDrawing(piers, { reactions })).toBeUndefined();
  });
});
