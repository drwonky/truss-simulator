// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { defaultWallInput } from '@/design/walls';
import { createWallsPanel, renderLateralDesign } from '@/ui';
import { lateral, seismicDemand, wallsOf, windDemand } from '../building/lateral/fixtures';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const field = (label: string): HTMLInputElement | HTMLSelectElement => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return host.querySelector(`#${l.htmlFor}`) as HTMLInputElement | HTMLSelectElement;
};
const choose = (label: string, value: string): void => {
  const s = field(label) as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event('change'));
};

describe('lateral view', () => {
  it('shows an empty state without a design', () => {
    renderLateralDesign(host, null);
    expect(host.textContent).toContain('No lateral design yet');
  });

  it('shear walls: system and factors, loads per line, walls, hold-downs, diaphragm and the verdict', () => {
    const { design } = lateral({ seismic: seismicDemand(), wind: windDemand() }, wallsOf('stud'));
    renderLateralDesign(host, design);
    expect(host.querySelector('.ui-checks-banner')!.textContent).toContain(design.ok ? 'OK' : 'FAILS');
    expect(host.querySelector('table[aria-label="Seismic force-resisting system"]')!.textContent).toContain('A.15');
    expect(host.querySelectorAll('table[aria-label="Load on each wall line"] tbody tr')).toHaveLength(4);
    expect(host.querySelectorAll('table[aria-label="Shear wall lines"] tbody tr')).toHaveLength(4);
    expect(host.querySelector('table[aria-label="Hold-downs"]')).not.toBeNull();
    expect(host.textContent).toContain('Roof diaphragm');
    expect(host.textContent).toContain('Values not verified');
  });

  it('post and beam: the gable end wall section names the gable end beam; with corner posts only a failure says to add posts or sheathe', () => {
    const w = wallsOf('post-open');
    w.postBeam.gableEnd = { mode: 'none', spacing: 96 };
    const { design } = lateral({ seismic: seismicDemand(), wind: windDemand() }, w);
    renderLateralDesign(host, design);
    expect(host.textContent).toContain('Gable end wall');
    expect(host.querySelector('table[aria-label="Gable end beam"] tbody tr')!.textContent).toContain('Gable end beam');
    expect(host.querySelector('.ui-gable-end')!.textContent).toContain('corner posts only');
    if (!design.gableEnd!.ok) expect(host.querySelector('.ui-checks-banner[role="alert"]')!.textContent).toContain('sheathe');
    const stud = lateral({ seismic: seismicDemand(), wind: windDemand() }, wallsOf('stud'));
    renderLateralDesign(host, stud.design);
    expect(host.textContent).not.toContain('Gable end wall');
  });

  it('knee-braced frames: brace and brace end results', () => {
    const { design } = lateral({ seismic: seismicDemand(), wind: windDemand() }, wallsOf('post-open'));
    renderLateralDesign(host, design);
    expect(host.querySelectorAll('table[aria-label="Knee-braced frame lines"] tbody tr')).toHaveLength(4);
    expect(host.textContent).toContain('Brace ends');
    expect(host.querySelector('table[aria-label="Shear wall lines"]')).toBeNull();
  });
});

describe('walls panel lateral inputs', () => {
  it('post and beam sheathing selector and the lateral settings persist in the input', () => {
    const p = createWallsPanel(host);
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    p.update(out.run, out.truss);
    choose('Wall type', 'postBeam');
    expect(p.getInput().postBeam.sheathing).toBe('open');
    choose('Walls between the posts', 'sheathed');
    expect(p.getInput().postBeam.sheathing).toBe('sheathed');
    choose('Shear wall edge nailing', '4');
    expect(p.getInput().lateral?.nailSpacing).toBe('4');
    choose('Shear wall sheathing', 'ply-15/32');
    expect(p.getInput().lateral?.sheathing).toBe('ply-15/32');

    const next = defaultWallInput();
    next.option = 'postBeam';
    next.postBeam.sheathing = 'sheathed';
    next.lateral = { ...next.lateral!, diaphragm: 'blocked' };
    p.setInput(next);
    expect((field('Walls between the posts') as HTMLSelectElement).value).toBe('sheathed');
    expect((field('Roof diaphragm') as HTMLSelectElement).value).toBe('blocked');
    // An older saved design without the lateral settings loads with the defaults.
    const old = defaultWallInput();
    delete old.lateral;
    delete old.postBeam.sheathing;
    p.setInput(old);
    expect(p.getInput().lateral?.nailSpacing).toBe('auto');
    expect(p.getInput().postBeam.sheathing).toBe('open');
  });

  it('wind pressure adds the stud bending check', () => {
    const p = createWallsPanel(host);
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    p.update(out.run, out.truss);
    expect(host.textContent).not.toContain('under wind');
    p.setWindPressure(20);
    expect(host.textContent).toContain('Stud bending and compression under wind');
    p.setWindPressure(null);
    expect(host.textContent).not.toContain('under wind');
  });
});
