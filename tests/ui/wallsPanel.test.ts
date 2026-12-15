// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { createWallsPanel } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

function analysis(template = 'fink') {
  const out = runPipeline({ templateId: template, params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);
  return out;
}

const field = (label: string): HTMLInputElement | HTMLSelectElement => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return host.querySelector(`#${l.htmlFor}`) as HTMLInputElement | HTMLSelectElement;
};
const choose = (label: string, value: string): void => {
  const s = field(label) as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event('change'));
};
const type = (label: string, value: string): void => {
  const i = field(label) as HTMLInputElement;
  i.value = value;
  i.dispatchEvent(new Event('input'));
};
const banner = (): string => host.querySelector('.ui-checks-banner')!.textContent ?? '';

describe('walls panel: wind pressure', () => {
  it('bends the studs once the pressure is set; an unchanged pressure does nothing; rerender false waits for update()', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    const rows = (): number => host.querySelectorAll('table[aria-label="Stud wall checks"] tbody tr').length;
    const gravityRows = rows();
    p.setWindPressure(25);
    expect(host.textContent).toContain('Wind: 25');
    expect(p.getDesign()!.stud!.notes.join(' ')).toContain('Wind:');
    const html = host.innerHTML;
    p.setWindPressure(25); // unchanged
    expect(host.innerHTML).toBe(html);
    p.setWindPressure(null, false); // deferred: the old drawing stays
    expect(host.innerHTML).toBe(html);
    p.update(run, truss);
    expect(host.textContent).not.toContain('Wind: 25');
    expect(rows()).toBe(gravityRows);
  });
});

describe('walls panel: gable end wall posts', () => {
  it('post and beam only: the same spacing by default, a spacing field when chosen (starting from the long-wall spacing), none for corner posts', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    choose('Wall type', 'postBeam');
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'same', spacing: 96, beam: 'same' });
    const spacingField = (): HTMLElement | null => Array.from(host.querySelectorAll('label')).find((x) => x.textContent === 'Gable end post spacing (largest bay)') ?? null;
    expect(spacingField()?.closest('.ui-field')?.hasAttribute('hidden') ?? true).toBe(true);
    choose('Gable end wall posts', 'spacing');
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'spacing', spacing: 96, beam: 'same' });
    type('Gable end post spacing (largest bay)', '10 ft');
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'spacing', spacing: 120, beam: 'same' });
    choose('Gable end wall posts', 'none');
    expect(p.getInput().postBeam.gableEnd!.mode).toBe('none');
    p.setInput({ ...p.getInput(), postBeam: { ...p.getInput().postBeam, gableEnd: { mode: 'same', spacing: 96 } } });
    expect((field('Gable end wall posts') as HTMLSelectElement).value).toBe('same');
    // The gable end beam: the same section as the eave beams by default (also for an older design without the field), the lightest that passes on request; it is kept when the posts change.
    expect((field('Gable end beam') as HTMLSelectElement).value).toBe('same');
    choose('Gable end beam', 'lightest');
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'same', spacing: 96, beam: 'lightest' });
    choose('Gable end wall posts', 'none');
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'none', spacing: 96, beam: 'lightest' });
    p.setInput({ ...p.getInput(), postBeam: { ...p.getInput().postBeam, gableEnd: { mode: 'same', spacing: 96, beam: 'lightest' } } });
    expect((field('Gable end beam') as HTMLSelectElement).value).toBe('lightest');
    // Reset to defaults puts the gable end walls back: corner posts and beam rule included.
    (host.querySelector('button[aria-label="Reset Gable end walls to defaults"]') as HTMLButtonElement).click();
    expect(p.getInput().postBeam.gableEnd).toEqual({ mode: 'same', spacing: 96, beam: 'same' });
    expect((field('Gable end beam') as HTMLSelectElement).value).toBe('same');
  });
});

describe('walls panel', () => {
  it('shows an empty state, then the stud wall verdict and the loads per wall', () => {
    const p = createWallsPanel(host);
    expect(host.textContent).toContain('No wall loads yet');
    const { run, truss } = analysis();
    p.update(run, truss);
    expect(banner()).toContain('2x6 studs at 16 in o.c. are fine');
    const loads = host.querySelectorAll('table[aria-label="Wall loads"] tbody tr');
    expect(loads).toHaveLength(2);
    expect(loads[0]!.textContent).toContain('Left wall');
    expect(loads[0]!.textContent).toContain('780');
    expect(host.querySelectorAll('table[aria-label="Stud wall checks"] tbody tr')).toHaveLength(5);
    expect(host.querySelectorAll('table[aria-label="Stud alternatives"] tbody tr')).toHaveLength(8);
    expect(host.querySelector('svg.ui-wall-sketch')).not.toBeNull();
    p.update(null, null);
    expect(host.textContent).toContain('No wall loads yet');
  });

  it('shows where the trusses sit on the plate and the IRC prescriptive note', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    expect(host.textContent).toContain('Trusses may fall anywhere along the plate');
    expect(host.querySelector('.ui-walls-irc')!.textContent).toContain('IRC Table R602.3(5) permits 2x6 bearing studs up to 24 in o.c.');
    expect(host.querySelector('.ui-walls-irc details')!.textContent).toContain('within 5 inches');
    choose('Stud size', '2x4');
    choose('Stud spacing, on center', '24');
    expect(host.textContent).toContain('within 5 in of a stud (R602.3.3)');
    expect(host.querySelector('.ui-walls-irc')!.textContent).toContain('permits 2x4 bearing studs up to 24 in o.c.');
  });

  it('changing the stud size to 2x4 fails and says what to do', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    choose('Stud size', '2x4');
    expect(banner()).toContain('FAILS');
    expect(banner()).toContain('overstressed');
    expect(host.querySelectorAll('tr.fails').length).toBeGreaterThan(0);
    expect(p.getInput().stud.size).toBe('2x4');
  });

  it('post and beam: sizes change with post spacing and connection; sketch follows', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    choose('Wall type', 'postBeam');
    choose('Beam material', 'dimension');
    expect(banner()).toContain('3-ply 2x12 on 4x6 posts at 8 ft');
    expect(host.querySelector('table[aria-label="Beam alternatives"]')).not.toBeNull();
    expect(host.querySelectorAll('table[aria-label="Post alternatives"] tbody tr')).toHaveLength(5);
    const before = banner();
    type('Post spacing, center to center', '12 ft');
    expect(banner()).not.toBe(before);
    expect(banner()).toContain('FAILS'); // dimension lumber cannot span 12 ft on top of the post here
    choose('Beam material', 'any');
    expect(banner()).toContain('OK');
    expect(banner()).toContain('at 12 ft');
    const top = host.querySelector('svg.ui-wall-sketch')!.outerHTML;
    choose('Beam connection', 'sandwich');
    expect(banner()).toContain('through-bolted');
    expect(host.textContent).toContain('A307 through-bolts');
    expect(host.querySelector('svg.ui-wall-sketch')!.outerHTML).not.toBe(top);
    choose('Beam connection', 'saddle');
    expect(banner()).toContain('saddle notches');
    expect(host.textContent).toContain('Holding bolts');
    expect(p.getDesign()!.postBeam!.input.connection).toBe('saddle');
  });

  it('shows the notch depth only for the saddle and the lateral force not for the sandwich', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    choose('Wall type', 'postBeam');
    const hidden = (label: string): boolean => field(label).closest('.ui-field')!.hasAttribute('hidden');
    expect(hidden('Saddle notch depth (each side)')).toBe(true);
    choose('Beam connection', 'saddle');
    expect(hidden('Saddle notch depth (each side)')).toBe(false);
    choose('Beam connection', 'sandwich');
    expect(hidden('Nominal lateral force (% of the post load)')).toBe(true);
  });

  it('mono truss: a wall picker appears and the right wall can be chosen', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis('mono');
    p.update(run, truss);
    expect(p.getDesign()!.selected!.name).toBe('Left wall');
    choose('Wall to design', p.getDesign()!.walls[1]!.node);
    expect(p.getDesign()!.selected!.name).toBe('Right wall');
    expect(host.querySelectorAll('table[aria-label="Wall loads"] tbody tr.selected')).toHaveLength(1);
  });

  it('building length changes the totals', () => {
    const p = createWallsPanel(host);
    const { run, truss } = analysis();
    p.update(run, truss);
    type('Building (wall) length', '20 ft');
    expect(host.querySelector('table[aria-label="Wall loads"] tbody tr')!.textContent).toContain('15,600'); // 780 plf x 20 ft
    expect(host.textContent).toContain('11 trusses');
  });
});
