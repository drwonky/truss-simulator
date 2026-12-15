// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runPipeline, withChoice, roleOptions, autoSettings, AUTO_ROLES, type AutoLumberResult, type AutoSettings } from '@/app';
import { normalizeInput, parseProfile, DesignStore, MemoryStorage, type DesignInput } from '@/app/designStore';
import { runChecks } from '@/design';
import { defaultLoadInputs } from '@/loads';
import { getTemplate, defaultParams, type TemplateParams } from '@/templates';
import { createSchemaForm } from '@/ui';
import { defaultWallInput } from '@/design/walls';
import { DEFAULT_BOLT_SPEC } from '@/design/types';
import { DEFAULT_HEEL_ROTATIONAL_STIFFNESS } from '@/analysis';
import { buildReport } from '@/report/data';
import { reportToObject } from '@/report/json';
import { riseToAngle } from '@/units';
import type { LoadInput } from '@/analysis/types';

const loads = defaultLoadInputs();

function auto(params: Record<string, unknown>, over: Record<string, unknown> = {}) {
  const out = runPipeline({ templateId: 'fink', params: { autoLumber: true, ...params }, loads, ...over });
  if (!out.ok) throw new Error(out.error);
  if (!out.auto) throw new Error('no auto result');
  return { out, auto: out.auto };
}

/** Highest member CSI (the check's governing ratio) of a pipeline output. */
const maxRatio = (out: Extract<ReturnType<typeof runPipeline>, { ok: true }>): number => Math.max(...runChecks(out.run, out.truss).members.envelope.map((m) => m.ratio));

describe('automatic lumber selection: default Fink', () => {
  it('conventional: the cheapest board (2x4 SPF No.2 chords, the smallest web) already passes at 0.90', () => {
    const { out, auto: a } = auto({});
    expect(a.ok).toBe(true);
    expect(a.chosen.topChord).toEqual({ section: '2x4', lumber: 'spf-no2' });
    expect(a.chosen.bottomChord).toEqual({ section: '2x4', lumber: 'spf-no2' });
    expect(a.chosen.web.lumber).toBe('spf-no2');
    expect(a.summary).toMatch(/^Chosen automatically \(target CSI 0\.90\): TC 2x4 SPF No\.2 \(CSI 0\.8\d\), BC 2x4 SPF No\.2/);
    expect(maxRatio(out)).toBeLessThanOrEqual(0.9);
    expect(runChecks(out.run, out.truss).summary.ok).toBe(true);
    // the truss was built with the choice
    for (const m of out.truss.members) expect(m.section).toBe(a.chosen[m.role].section);
  });

  it('MSR: machine stress rated chords, visually graded webs, everything under the target', () => {
    const { out, auto: a } = auto({ autoPool: 'msr' });
    expect(a.ok).toBe(true);
    expect(a.chosen.topChord.lumber).toMatch(/msr/);
    expect(a.chosen.bottomChord.lumber).toMatch(/msr/);
    expect(a.chosen.web.lumber).not.toMatch(/msr/);
    // The cheapest MSR that passes: the next cheaper MSR option of the same size fails.
    expect(a.roles.topChord.why).toMatch(/next cheaper choice \(.*\) fails/);
    expect(maxRatio(out)).toBeLessThanOrEqual(0.9);
    expect(runChecks(out.run, out.truss).summary.ok).toBe(true);
  });

  it('is deterministic and cached by inputs', () => {
    const a = auto({ autoTarget: 0.8 }).auto;
    const b = auto({ autoTarget: 0.8 }).auto;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(b).toBe(a); // same object: served from the cache
  });

  it('a lower target picks stronger lumber, and every choice respects its target', () => {
    for (const target of [0.5, 0.6, 0.7, 0.8]) {
      const { out, auto: a } = auto({ autoTarget: target, autoSpecies: 'spf' });
      expect(a.ok, `target ${target}: ${a.summary}`).toBe(true);
      expect(maxRatio(out), `target ${target}`).toBeLessThanOrEqual(target + 1e-9);
    }
  });

  it('the species filter restricts the grades', () => {
    const { auto: a } = auto({ autoPool: 'msr', autoSpecies: 'df', autoTarget: 0.8 });
    expect(a.chosen.topChord.lumber).toMatch(/^df-msr/);
    expect(a.chosen.web.lumber).toBe('dfl-no2');
  });

  it('the size and grade fields are ignored while it is on, and used when it is off', () => {
    const a = auto({ topChordSection: '2x12', topChordLumber: 'sp-no2' }).auto;
    expect(a.chosen.topChord).toEqual({ section: '2x4', lumber: 'spf-no2' });
    const off = runPipeline({ templateId: 'fink', params: { topChordSection: '2x6' }, loads });
    expect(off.ok && off.auto).toBeFalsy();
    expect(off.ok && off.truss.members.find((m) => m.role === 'topChord')!.section).toBe('2x6');
  });

  it('steel trusses are not sized automatically', () => {
    expect(autoSettings({ autoLumber: true, material: 'steel' })).toBeNull();
    const t = getTemplate('fink')!;
    expect(t.normalize({ ...defaultParams(t.paramSchema), material: 'steel', autoLumber: true }).autoLumber).toBe(false);
  });
});

describe('cheapest-ness against brute force', () => {
  // A loaded Fink (long bearing so the wall plate does not decide) in a small pool: SPF No.2 only,
  // 5 chord sizes x 5 chord sizes x 4 web sizes, every combination analysed.
  const snowLoads = (psf: number): LoadInput[] => [{ id: 'tcdl', type: 'tcdl', psf: 10 }, { id: 'bcdl', type: 'bcdl', psf: 10 }, { id: 'snow', type: 'snow', psf }, { id: 'roofLive', type: 'roofLive', psf: 20 }];

  it.each([
    { span: 360, psf: 40 },
    { span: 420, psf: 30 },
  ])('picks the cheapest passing combination of an exhaustive search ($span in, $psf psf)', ({ span, psf }) => {
    const target = 0.9;
    const settings: AutoSettings = { pool: 'conventional', species: 'spf', target };
    const params = { span, bearingWidth: 12 };
    const L = snowLoads(psf);
    const pick = runPipeline({ templateId: 'fink', params: { ...params, autoLumber: true, autoSpecies: 'spf', autoTarget: target }, loads: L });
    if (!pick.ok || !pick.auto) throw new Error('no result');
    expect(pick.auto.ok).toBe(true);
    const opts = Object.fromEntries(AUTO_ROLES.map((r) => [r, roleOptions(r, settings)])) as Record<(typeof AUTO_ROLES)[number], ReturnType<typeof roleOptions>>;
    const costOf = (out: Extract<ReturnType<typeof runPipeline>, { ok: true }>, choice: Record<string, { cost: number }>): number => {
      const members = runChecks(out.run, out.truss).members.envelope;
      return AUTO_ROLES.reduce((sum, r) => sum + members.filter((m) => m.role === r).reduce((a, m) => a + m.length, 0) * choice[r]!.cost, 0);
    };
    let bestCost = Infinity;
    for (const t of opts.topChord) {
      for (const b of opts.bottomChord) {
        for (const w of opts.web) {
          const choice = { topChord: t, bottomChord: b, web: w };
          const out = runPipeline({ templateId: 'fink', params: withChoice({ ...params }, choice), loads: L });
          if (!out.ok) continue;
          const c = runChecks(out.run, out.truss);
          const worst = Math.max(...c.members.envelope.map((m) => m.ratio));
          const others = c.summary.issues.filter((i) => i.kind === 'deflection' || i.kind === 'bearing');
          if (worst > target + 1e-9 || others.length > 0) continue;
          bestCost = Math.min(bestCost, costOf(out, choice));
        }
      }
    }
    expect(Number.isFinite(bestCost)).toBe(true);
    const chosen = Object.fromEntries(AUTO_ROLES.map((r) => [r, opts[r].find((o) => o.section === pick.auto!.chosen[r].section && o.lumber === pick.auto!.chosen[r].lumber)!]));
    const cost = costOf(pick, chosen as Record<string, { cost: number }>);
    // Never cheaper than the optimum (it would not pass), and within 5% of it (coordinate search).
    expect(cost).toBeGreaterThanOrEqual(bestCost - 1e-6);
    expect(cost).toBeLessThanOrEqual(bestCost * 1.05);
  }, 120_000);
});

describe('no solution', () => {
  it('names the best choice and what to try, and still builds the truss', () => {
    const heavy: LoadInput[] = [{ id: 'tcdl', type: 'tcdl', psf: 10 }, { id: 'bcdl', type: 'bcdl', psf: 10 }, { id: 'snow', type: 'snow', psf: 120 }];
    const out = runPipeline({ templateId: 'fink', params: { span: 720, autoLumber: true, autoSpecies: 'spf', autoTarget: 0.5 }, loads: heavy });
    expect(out.auto).toBeDefined();
    const a = out.auto as AutoLumberResult;
    expect(a.ok).toBe(false);
    expect(a.summary).toMatch(/^No conventional lumber meets CSI 0\.50 — the best is TC 2x\d+ SPF No\.2 \(CSI [\d.]+\)/);
    expect(a.summary).toMatch(/try machine stress rated lumber, a smaller truss spacing, or more webs/i);
    expect(out.truss).toBeDefined();
  });

  it('an MSR pool suggests other remedies', () => {
    const heavy: LoadInput[] = [{ id: 'snow', type: 'snow', psf: 150 }];
    const out = runPipeline({ templateId: 'fink', params: { span: 720, autoLumber: true, autoPool: 'msr', autoTarget: 0.5 }, loads: heavy });
    const a = out.auto as AutoLumberResult;
    expect(a.ok).toBe(false);
    expect(a.summary).toMatch(/No machine stress rated lumber meets CSI 0\.50/);
  });

  it('Hem-Fir has no MSR grades: say so instead of failing', () => {
    const out = runPipeline({ templateId: 'fink', params: { autoLumber: true, autoPool: 'msr', autoSpecies: 'hf' }, loads });
    expect(out.auto?.ok).toBe(false);
    expect(out.auto?.summary).toMatch(/is in the data/);
    expect(out.ok).toBe(true);
  });
});

describe('the user\'s scissor truss (36 ft, 5/12, 2/12, 7 webs, rigid heels)', () => {
  const snow: LoadInput = {
    id: 'snow',
    type: 'snow',
    psf: 25,
    unbalanced: true,
    calc: { edition: 'asce7-22', start: 'pf', value: 25, exposure: 'C', roofExposure: 'partially', thermal: 'custom', ct: 1.1, riskCategory: 'II', slippery: false },
  };
  const scissorLoads: LoadInput[] = [{ id: 'tcdl', type: 'tcdl', psf: 8 }, { id: 'bcdl', type: 'bcdl', psf: 7 }, snow, { id: 'roofLive', type: 'roofLive', psf: 20 }];
  const params = { span: 432, pitch: riseToAngle(5), bottomPitch: riseToAngle(2), webs: 7, autoPoints: false, point1: 36.5, point2: 52.43, point3: 68.28, overhang: 16, separateOverhangs: true, overhangRight: 0, heelHeight: 4.0625, bearingWidth: 5.5 };

  it.each(['conventional', 'msr'] as const)('%s pool: members, deflection and bearing pass at the target', (pool) => {
    const t0 = performance.now();
    const out = runPipeline({ templateId: 'scissor', params: { ...params, autoLumber: true, autoPool: pool }, loads: scissorLoads, heelFixity: 'rigid' });
    const ms = performance.now() - t0;
    if (!out.ok || !out.auto) throw new Error('failed');
    expect(out.auto.ok).toBe(true);
    const c = runChecks(out.run, out.truss);
    expect(Math.max(...c.members.envelope.map((m) => m.ratio))).toBeLessThanOrEqual(0.9 + 1e-9);
    expect(c.summary.issues.filter((i) => i.kind !== 'plate')).toEqual([]);
    expect(ms).toBeLessThan(5000); // loose: the measured time is reported in the notes
  });
});

describe('profiles and reports', () => {
  const input = (params: Partial<TemplateParams>): DesignInput => ({
    templateId: 'fink',
    params,
    loads: defaultLoadInputs(),
    heelFixity: 'pinned',
    heelStiffness: DEFAULT_HEEL_ROTATIONAL_STIFFNESS,
    connection: 'plate',
    bolt: { ...DEFAULT_BOLT_SPEC },
    checks: {},
    walls: defaultWallInput(),
  });

  it('a saved design keeps the flag, pool, species, target and the resolved lumber', () => {
    const resolved: Partial<TemplateParams> = { autoLumber: true, autoPool: 'msr', autoSpecies: 'sp', autoTarget: 0.85, topChordSection: '2x6', topChordLumber: 'sp-msr-2100f-1.8e', webLumber: 'sp-no2' };
    const { input: back, notices } = normalizeInput(input(resolved));
    expect(notices).toEqual([]);
    expect(back.params).toMatchObject(resolved);
    const store = new DesignStore(new MemoryStorage(), { appVersion: 't' });
    const p = store.create(input(resolved), 'auto');
    const again = parseProfile(JSON.parse(JSON.stringify(p))).profile;
    expect(again.input.params).toMatchObject(resolved);
  });

  it('old designs without the fields load with the automatic selection off', () => {
    const { input: back } = normalizeInput(input({ span: 336 }));
    expect(back.params.autoLumber).toBeUndefined();
    const out = runPipeline({ ...back, params: back.params });
    expect(out.ok && out.auto).toBeFalsy();
  });

  it('the JSON report records the target, pool and what was chosen and why', () => {
    const params = { autoLumber: true, autoPool: 'msr', autoTarget: 0.85 };
    const r = buildReport({ templateId: 'fink', params, loads: defaultLoadInputs() });
    if (!r.ok) throw new Error(r.error);
    const json = reportToObject(r.report, { templateId: 'fink', params, loads: defaultLoadInputs() }) as { autoLumber: AutoLumberResult; input: { params: Record<string, unknown> } };
    expect(json.autoLumber.settings).toEqual({ pool: 'msr', species: 'any', target: 0.85 });
    expect(json.autoLumber.roles.topChord.why.length).toBeGreaterThan(10);
    expect(json.input.params.autoLumber).toBe(true);
    const inputs = r.report.sections.find((s) => s.id === 'inputs')!;
    expect(JSON.stringify(inputs)).toContain('Lumber chosen automatically');
    const off = buildReport({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!off.ok) throw new Error(off.error);
    expect((reportToObject(off.report, { templateId: 'fink', params: {}, loads: defaultLoadInputs() }) as { autoLumber: unknown }).autoLumber).toBeNull();
  });
});

describe('the form', () => {
  const t = getTemplate('fink')!;
  const host = (): HTMLElement => {
    document.body.innerHTML = '';
    const h = document.createElement('div');
    document.body.append(h);
    return h;
  };
  const select = (h: HTMLElement, label: string, group: string): HTMLSelectElement => {
    const g = [...h.querySelectorAll('.ui-group')].find((x) => x.querySelector('.ui-group-title')?.textContent === group)!;
    const l = [...g.querySelectorAll('label')].find((x) => x.textContent === label) as HTMLLabelElement;
    return g.querySelector(`#${l.htmlFor}`) as HTMLSelectElement;
  };

  it('has the checkbox off by default, hides the options, and locks the size and grade fields while on', () => {
    const h = host();
    const form = createSchemaForm(h, t.paramSchema, {}, () => undefined);
    const box = [...h.querySelectorAll('label')].find((l) => l.textContent === 'Choose lumber automatically') as HTMLLabelElement;
    const chk = h.querySelector(`#${box.htmlFor}`) as HTMLInputElement;
    expect(chk.checked).toBe(false);
    const pool = [...h.querySelectorAll('label')].find((l) => l.textContent === 'Lumber to choose from')!.parentElement!;
    const target = [...h.querySelectorAll('label')].find((l) => l.textContent === 'Target CSI')!.closest('.ui-field') as HTMLElement;
    expect(pool.hidden).toBe(true);
    expect(target.hidden).toBe(true);
    expect(select(h, 'Size', 'Top chord').disabled).toBe(false);
    chk.click();
    expect(pool.hidden).toBe(false);
    expect(target.hidden).toBe(false);
    expect(select(h, 'Size', 'Top chord').disabled).toBe(true);
    expect(select(h, 'Species / grade', 'Webs').disabled).toBe(true);
    form.setValues({ topChordSection: '2x6' });
    expect(select(h, 'Size', 'Top chord').value).toBe('2x6');
    chk.click();
    expect(select(h, 'Size', 'Top chord').disabled).toBe(false);
  });
});
