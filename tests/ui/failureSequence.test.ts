// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { createFailureSequence, describeEvent } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

function pipeline(over: Parameters<typeof runPipeline>[0]) {
  const out = runPipeline(over);
  if (!out.ok) throw new Error(out.error);
  return out;
}

describe('failure sequence list', () => {
  it('lists the failures in order with panel point numbers and member names, and ends in "collapses"', () => {
    const out = pipeline({
      templateId: 'fink',
      params: {},
      loads: defaultLoadInputs(),
      connection: 'bolted',
      bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.25 },
    });
    const seq = createFailureSequence(host);
    seq.update(out.progressive, out.truss);
    const root = host.querySelector<HTMLElement>('.ui-failures')!;
    expect(root.hidden).toBe(false);
    const items = [...root.querySelectorAll('li')].map((li) => li.textContent!);
    expect(items).toHaveLength(out.progressive.envelope.events.length);
    // The two mirror-image heels tie (ratios equal to ~1e-14), so either may go first.
    expect([
      'Joint 2 lets go of C1-2 + C2-3 at 38% load (bolts crush the wood: 2,642 lb vs 1,014 lb)',
      'Joint 6 lets go of C5-6 + C6-7 at 38% load (bolts crush the wood: 2,642 lb vs 1,014 lb)',
    ]).toContain(items[0]);
    expect(items.some((t) => /breaks in bending at 38% load \(CSI \d/.test(t))).toBe(true);
    expect(root.textContent).toContain('collapses');
  });

  it('is hidden when nothing fails, and describes a member break by name', () => {
    const out = pipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    const seq = createFailureSequence(host);
    seq.update(out.progressive, out.truss);
    expect(host.querySelector<HTMLElement>('.ui-failures')!.hidden).toBe(true);
    const heavy = pipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf: 200 } : l)) });
    expect(describeEvent(heavy.progressive.envelope.events[0]!, heavy.truss)).toMatch(/^C\d+-\d+ breaks in bending at 23% load \(CSI (\d|100\+)/);
    seq.update(heavy.progressive, heavy.truss);
    expect(host.querySelector<HTMLElement>('.ui-failures')!.hidden).toBe(false);
    seq.update(null, null);
    expect(host.querySelector<HTMLElement>('.ui-failures')!.hidden).toBe(true);
  });
});
