// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultWallInput, type WallInput } from '@/design/walls';
import { defaultLateralInput } from '@/building/lateral';
import { defaultParams, getTemplate } from '@/templates';
import type { ParamSchema } from '@/templates/types';
import { createSchemaForm, createWallsPanel } from '@/ui';

let host: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.append(host);
});

const fieldOf = (label: string, root: ParentNode = host): HTMLInputElement | HTMLSelectElement => {
  const l = Array.from(root.querySelectorAll('label')).find((x) => x.textContent === label) as HTMLLabelElement;
  return root.querySelector(`#${l.htmlFor}`) as HTMLInputElement | HTMLSelectElement;
};
const pick = (label: string, value: string, root: ParentNode = host): void => {
  const s = fieldOf(label, root) as HTMLSelectElement;
  s.value = value;
  s.dispatchEvent(new Event('change'));
};
const typeIn = (label: string, value: string, root: ParentNode = host): void => {
  const i = fieldOf(label, root) as HTMLInputElement;
  i.value = value;
  i.dispatchEvent(new Event('input'));
};
const button = (section: string): HTMLButtonElement | null => host.querySelector(`button[aria-label="Reset ${section} to defaults"]`);

describe('schema form: reset to defaults', () => {
  const groups: ParamSchema = {
    type: 'object',
    properties: {
      span: { type: 'number', title: 'Span', unit: 'length', default: 288, minimum: 96, maximum: 600, step: 12 },
      topSize: { type: 'string', title: 'Top size', group: 'Top chord', enum: ['2x4', '2x6'], default: '2x4' },
      topFlat: { type: 'boolean', title: 'Top flat', group: 'Top chord', default: false },
      webSize: { type: 'string', title: 'Web size', group: 'Webs', enum: ['2x4', '2x6'], default: '2x4' },
      webCount: { type: 'integer', title: 'Web count', group: 'Webs', unit: 'count', default: 3, minimum: 1, maximum: 9, step: 1 },
    },
  };

  it('a group heading has a labelled button that restores that group only and fires one change with every value', () => {
    const onChange = vi.fn();
    const f = createSchemaForm(host, groups, {}, onChange, { resetGroups: ['Top chord', 'Webs'] });
    pick('Top size', '2x6');
    fieldOf('Top flat').click();
    pick('Web size', '2x6');
    typeIn('Web count', '7');
    typeIn('Span', `30'`);
    onChange.mockClear();
    expect(button('Top chord')!.textContent).toBe('Reset to defaults');
    button('Top chord')!.click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0]).toEqual({ span: 360, topSize: '2x4', topFlat: false, webSize: '2x6', webCount: 7 });
    expect(f.getValues()).toEqual({ span: 360, topSize: '2x4', topFlat: false, webSize: '2x6', webCount: 7 });
    // The widgets show it too.
    expect((fieldOf('Top size') as HTMLSelectElement).value).toBe('2x4');
    expect((fieldOf('Top flat') as HTMLInputElement).checked).toBe(false);
    expect((fieldOf('Web size') as HTMLSelectElement).value).toBe('2x6');
    button('Webs')!.click();
    expect(f.getValues()).toEqual({ span: 360, topSize: '2x4', topFlat: false, webSize: '2x4', webCount: 3 });
    expect(fieldOf('Web count').value).toBe('3');
  });

  it('groups not listed have no button; a whole-form section resets only its listed keys', () => {
    createSchemaForm(host, groups, {}, () => undefined, { resetGroups: ['Webs'] });
    expect(button('Top chord')).toBeNull();
    expect(button('Webs')).not.toBeNull();
    host.innerHTML = '';
    const onChange = vi.fn();
    const f = createSchemaForm(host, groups, { span: 360, topSize: '2x6' }, onChange, { reset: { title: 'Chord sizes', keys: ['topSize'] } });
    button('Chord sizes')!.click();
    expect(f.getValues()).toMatchObject({ span: 360, topSize: '2x4' });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('works with the real template form: resetting Top chord leaves the bottom chord alone', () => {
    const t = getTemplate('fink')!;
    const f = createSchemaForm(host, t.paramSchema, defaultParams(t.paramSchema), () => undefined, { resetGroups: ['Top chord', 'Bottom chord'] });
    const d = defaultParams(t.paramSchema);
    f.setValues({ topChordSection: '2x8', bottomChordSection: '2x8', topChordSteelSize: '4x4', topChordSteelWall: '0.25' });
    button('Top chord')!.click();
    const v = f.getValues();
    expect(v.topChordSection).toBe(d.topChordSection);
    expect(v.topChordSteelSize).toBe(d.topChordSteelSize);
    expect(v.topChordSteelWall).toBe(d.topChordSteelWall);
    expect(v.bottomChordSection).toBe('2x8');
  });
});

describe('walls panel: reset to defaults', () => {
  const sections = ['Wall lumber', 'Stud wall', 'Wood or steel construction', 'Wood post and beam', 'Steel post and beam', 'Steel post base', 'Lateral system'];

  it('every material section has a button; each restores its own defaults, saves through onChange and leaves the others alone', () => {
    const changes: WallInput[] = [];
    const p = createWallsPanel(host, { onChange: (i) => changes.push(structuredClone(i)) });
    for (const s of sections) expect(button(s), s).not.toBeNull();
    const d = defaultWallInput();

    pick('Wall type', 'postBeam');
    const other = [...(fieldOf('Lumber for studs, plates and beam plies') as HTMLSelectElement).options].map((o) => o.value).find((v) => v !== d.stud.lumber)!;
    pick('Lumber for studs, plates and beam plies', other);
    pick('Stud size', '2x4');
    pick('Post and beam construction', 'steel');
    pick('HSS steel grade', 'a1085');
    pick('Steel beam shape', 'hss');
    pick('Post size', '3x3', host.querySelector('.ui-walls-forms > div:nth-child(5) > div:nth-child(3)') as ParentNode);
    expect(p.getInput().postBeam.steel).toMatchObject({ grade: 'a1085', beamShape: 'hss', postSize: '3x3' });

    // Steel section only.
    changes.length = 0;
    button('Steel post and beam')!.click();
    expect(changes).toHaveLength(1);
    expect(p.getInput().postBeam.steel).toEqual(d.postBeam.steel);
    expect(p.getInput().stud.size).toBe('2x4');
    expect(p.getInput().stud.lumber).toBe(other);
    expect(p.getInput().postBeam.system).toBe('steel');
    expect(p.getDesign()).toBeNull(); // no analysis in this test: the reset still recomputes (nothing to show) without error

    // Wall lumber: its own field only.
    button('Wall lumber')!.click();
    expect(p.getInput().stud.lumber).toBe(d.stud.lumber);
    expect(p.getInput().postBeam.lumber).toBe(d.postBeam.lumber);
    expect(p.getInput().stud.size).toBe('2x4');
    expect(p.getInput().option).toBe('postBeam');

    // Stud wall, material, lateral.
    button('Stud wall')!.click();
    expect(p.getInput().stud).toEqual(d.stud);
    button('Wood or steel construction')!.click();
    expect(p.getInput().postBeam.system).toBe('wood');
    expect(p.getInput().option).toBe('postBeam');
  });

  it('the lateral system section restores the lateral settings only', () => {
    const p = createWallsPanel(host);
    pick('Shear wall edge nailing', '3');
    pick('Roof diaphragm', 'blocked');
    pick('Walls between the posts', 'sheathed');
    expect(p.getInput().lateral).toMatchObject({ nailSpacing: '3', diaphragm: 'blocked' });
    button('Lateral system')!.click();
    expect(p.getInput().lateral).toEqual(defaultLateralInput());
    expect(p.getInput().postBeam.sheathing).toBe('sheathed');
  });

  it('the steel post base section: its own button, its own fields (plate, thickness, rods, installation), the other steel fields stay', () => {
    const p = createWallsPanel(host);
    pick('Wall type', 'postBeam');
    pick('Post and beam construction', 'steel');
    pick('HSS steel grade', 'a1085');
    pick('Base plate size', '8');
    pick('Base plate thickness', '0.5');
    pick('Anchor rod diameter', '0.625');
    pick('Anchor installation', 'torqued');
    expect(p.getInput().postBeam.steel).toMatchObject({ grade: 'a1085', plateSize: '8', plateThickness: '0.5', rodDiameter: '0.625', anchorInstall: 'torqued' });
    button('Steel post base')!.click();
    expect(p.getInput().postBeam.steel).toMatchObject({ grade: 'a1085', plateSize: 'auto', plateThickness: 'auto', rodDiameter: 'auto', anchorInstall: 'snug' });
    // The steel construction reset leaves a base choice alone.
    pick('Base plate thickness', '0.75');
    button('Steel post and beam')!.click();
    expect(p.getInput().postBeam.steel.plateThickness).toBe('0.75');
    expect(p.getInput().postBeam.steel.grade).toBe(defaultWallInput().postBeam.steel.grade);
  });

  it('the form defaults are the defaults of defaultWallInput (what a reset restores is what a new design starts with)', () => {
    const p = createWallsPanel(host);
    const d = defaultWallInput();
    const before = structuredClone(p.getInput());
    for (const s of sections) button(s)!.click();
    expect(p.getInput().stud).toEqual(d.stud);
    expect(p.getInput().postBeam.lumber).toBe(d.postBeam.lumber);
    expect(p.getInput().postBeam.system).toBe(d.postBeam.system);
    expect(p.getInput().postBeam.steel).toEqual(d.postBeam.steel);
    expect(p.getInput().postBeam.postSpecies).toBe(d.postBeam.postSpecies);
    expect(p.getInput().postBeam.postSize).toBe(d.postBeam.postSize);
    expect(p.getInput().postBeam.connection).toBe(d.postBeam.connection);
    expect(p.getInput().postBeam.material).toBe(d.postBeam.material);
    expect(p.getInput().postBeam.boltDiameter).toBe(d.postBeam.boltDiameter);
    expect(p.getInput().postBeam.notchDepth).toBe(d.postBeam.notchDepth);
    expect(p.getInput().postBeam.lateralPercent).toBe(d.postBeam.lateralPercent);
    expect(p.getInput().lateral).toEqual(d.lateral);
    // Starting from the defaults, a reset changes nothing.
    expect(p.getInput().stud).toEqual(before.stud);
    expect(p.getInput().postBeam.steel).toEqual(before.postBeam.steel);
  });
});

describe('walls panel: post size and wall', () => {
  it('steel: Auto, the square sizes and, for a size, only the walls made for it; a wall the new size lacks becomes the nearest', () => {
    const p = createWallsPanel(host);
    pick('Wall type', 'postBeam');
    pick('Post and beam construction', 'steel');
    const steel = host.querySelector('.ui-walls-forms > div:nth-child(5) > div:nth-child(3)') as HTMLElement;
    const size = fieldOf('Post size', steel) as HTMLSelectElement;
    const wall = fieldOf('Post wall thickness', steel) as HTMLSelectElement;
    expect([...size.options].map((o) => o.value)).toEqual(['auto', '2x2', '3x3', '4x4', '6x6']);
    expect(size.options[1]!.textContent).toBe('2 x 2 in');
    expect([...wall.options].map((o) => o.value)).toContain('0.1875');
    pick('Post size', '2x2', steel);
    expect([...wall.options].map((o) => o.value)).toEqual(['auto', '0.065', '0.083', '0.095', '0.105', '0.12', '0.125', '0.1875', '0.25']);
    pick('Post wall thickness', '0.1875', steel);
    expect(p.getInput().postBeam.steel).toMatchObject({ postSize: '2x2', postWall: '0.1875' });
    // 3/8 and 1/4 exist for 3x3 but 5/16 does not for... pick a wall only the 4x4 and 6x6 have, then go back to 2x2.
    pick('Post size', '4x4', steel);
    pick('Post wall thickness', '0.5', steel);
    pick('Post size', '2x2', steel);
    expect(p.getInput().postBeam.steel.postWall).toBe('0.25');
    expect(wall.value).toBe('0.25');
    pick('Post size', 'auto', steel);
    pick('Post wall thickness', 'auto', steel);
    expect(p.getInput().postBeam.steel).toMatchObject({ postSize: 'auto', postWall: 'auto' });
  });

  it('wood: Auto and every post section of the data', () => {
    const p = createWallsPanel(host);
    pick('Wall type', 'postBeam');
    const wood = host.querySelector('.ui-walls-forms > div:nth-child(5) > div:nth-child(2)') as HTMLElement;
    const size = fieldOf('Post size', wood) as HTMLSelectElement;
    expect([...size.options].map((o) => o.value)).toEqual(['auto', '4x4', '4x6', '6x6', '6x8', '8x8']);
    pick('Post size', '6x6', wood);
    expect(p.getInput().postBeam.postSize).toBe('6x6');
  });
});
