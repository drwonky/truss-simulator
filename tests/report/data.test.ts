import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { defaultLoadInputs } from '@/loads';
import { builtInTemplates, defaultParams, getTemplate } from '@/templates';
import { runChecks, walls } from '@/design';
import { defaultWallInput } from '@/design/walls';
import { buildReport, reportFileName, type ReportInput } from '@/report/data';
import { reportToJson, reportToObject } from '@/report/json';
import { riseToAngle } from '@/units';
import { ftIn } from '@/report/format';
import type { Report, ReportBlock } from '@/report/types';

const SECTION_IDS = ['summary', 'inputs', 'drawings', 'geometry', 'analysis', 'checks', 'calcs', 'walls', 'connectors', 'foundation', 'failure', 'references'];

function make(input: Partial<ReportInput> = {}): Report {
  const r = buildReport({ templateId: 'fink', params: {}, loads: defaultLoadInputs(), appVersion: '1.2.3', appCommit: 'abc1234', generatedAt: new Date('2026-03-05T12:00:00'), ...input });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}

type Table = Extract<ReportBlock, { kind: 'table' }>;
function tables(report: Report): Table[] {
  return report.sections.flatMap((s) => s.blocks.filter((b): b is Table => b.kind === 'table'));
}
function table(report: Report, id: string): Table {
  const t = tables(report).find((x) => x.id === id);
  if (!t) throw new Error(`no table ${id}`);
  return t;
}

describe('buildReport', () => {
  it('has every section, in order, with a title block', () => {
    const r = make();
    expect(r.sections.map((s) => s.id)).toEqual(SECTION_IDS);
    expect(r.meta).toMatchObject({ templateName: 'Fink', date: '2026-03-05', appVersion: '1.2.3', appCommit: 'abc1234' });
    expect(r.meta.disclaimer).toMatch(/not a sealed engineering design/i);
    expect(reportFileName(r, 'pdf')).toBe('truss-report-fink-2026-03-05.pdf');
    for (const s of r.sections) expect(s.blocks.length).toBeGreaterThan(0);
  });

  it('every table row has as many cells as the table has columns', () => {
    for (const t of builtInTemplates) {
      const r = make({ templateId: t.id });
      for (const tb of tables(r)) {
        for (const row of tb.rows) expect(row.length, `${t.id} ${tb.id}`).toBe(tb.columns.length);
        if (tb.status) expect(tb.status.length).toBe(tb.rows.length);
      }
    }
  });

  it('every built-in template makes a report without throwing', () => {
    for (const t of builtInTemplates) {
      const r = buildReport({ templateId: t.id, params: {}, loads: defaultLoadInputs() });
      expect(r.ok, t.id).toBe(true);
      if (r.ok) {
        expect(r.report.sections.map((s) => s.id)).toEqual(SECTION_IDS);
        expect(r.report.drawings.engineering.commands.length).toBeGreaterThan(20);
        expect(r.report.drawings.sketch.commands.length).toBeGreaterThan(20);
      }
    }
  });

  it('an unknown template or an unsolvable design is an error, not an exception', () => {
    expect(buildReport({ templateId: 'nope', params: {}, loads: [] })).toEqual({ ok: false, error: "Unknown template 'nope'" });
    const bad = buildReport({ templateId: 'fink', params: { span: 1 }, loads: defaultLoadInputs() });
    expect(bad.ok).toBe(false);
  });

  it('inputs: parameters carry the schema labels and units, lumber per role, loads and combinations', () => {
    const r = make();
    const params = table(r, 'params');
    const flat = params.rows.map((x) => x.join('=')).join('\n');
    expect(flat).toContain(`Span=28'-0"`);
    expect(flat).toContain('Top chord pitch=6/12');
    expect(flat).toContain('Truss spacing=2\'-0"');
    expect(table(r, 'lumber').rows.map((x) => x[0])).toEqual(['Top chord', 'Bottom chord', 'Web']);
    expect(table(r, 'lumber').rows[0]!.join(' ')).toMatch(/Spruce-Pine-Fir/);
    expect(table(r, 'loads').rows.length).toBe(4);
    expect(table(r, 'loads').rows.map((x) => x[1]).join(' ')).toMatch(/Snow 30 psf/);
    const combos = table(r, 'combos').rows.map((x) => x[0]);
    expect(combos).toEqual(r.data.run.combos.map((c) => c.combo.label));
    expect(table(r, 'combos').rows[0]![2]).toBe('0.90');
  });

  it('inputs: the ASCE 7 snow calculator steps are in the report and the JSON', () => {
    const calc = { edition: 'asce7-22', start: 'pf', value: 25, exposure: 'C', roofExposure: 'partially', thermal: 'cold', riskCategory: 'II', slippery: false } as const;
    const inp = { params: { pitch: riseToAngle(5) }, loads: [{ id: 'snow', type: 'snow' as const, psf: 25, calc }] };
    const r = make(inp);
    const sec = r.sections.find((x) => x.id === 'inputs')!;
    const lists = sec.blocks.filter((b): b is Extract<ReportBlock, { kind: 'list' }> => b.kind === 'list');
    const text = lists.flatMap((l) => l.items).join('\n');
    expect(text).toContain('θ = 22.6°');
    expect(text).toContain('Cs = 1 (Ct 1.1, non-slippery, Fig 7.4-1b');
    expect(text).toContain('ps = 25.0 psf');
    expect(table(r, 'loads').rows[0]![1]).toMatch(/calculated per ASCE 7-22 from flat roof snow pf 25 psf/);
    expect(reportToJson(r, { templateId: 'fink', ...inp })).toContain('Fig 7.4-1b');
  });

  it('unbalanced snow: report and JSON show the ASCE 7 7.6.1 calculation', () => {
    const calc = { edition: 'asce7-16', start: 'pf', value: 25, exposure: 'C', roofExposure: 'partially', thermal: 'cold', riskCategory: 'II', slippery: false } as const;
    const inp = { params: { pitch: riseToAngle(5) }, loads: [{ id: 'snow', type: 'snow' as const, psf: 25, calc, unbalanced: true }] };
    const r = make(inp);
    const text = r.sections.flatMap((x) => x.blocks.flatMap((b) => (b.kind === 'list' ? b.items : []))).join('\n');
    expect(text).toContain('general case');
    expect(text).toContain('pg = 32.47 psf');
    expect(text).toMatch(/hd = /);
    const obj = JSON.parse(reportToJson(r, { templateId: 'fink', ...inp })) as { analysis: { snowUnbalanced: { heavyLeft: { rule: string; pg: number } }[] } };
    expect(obj.analysis.snowUnbalanced[0]!.heavyLeft.rule).toBe('general');
    expect(obj.analysis.snowUnbalanced[0]!.heavyLeft.pg).toBeCloseTo(32.4675, 3);
  });

  it('steel truss report: bearing rows per limit state with the AISC J10 source, and the support the wall design gives', () => {
    const params = { material: 'steel', span: 252, topChordSteelSize: '2x2', topChordSteelWall: '0.12', bottomChordSteelSize: '1x2', bottomChordSteelWall: '0.065', bearingWidth: 2, heelHeight: 2 };
    const w = { ...defaultWallInput(), option: 'postBeam' as const };
    w.postBeam = { ...w.postBeam, system: 'steel' };
    const r = make({ templateId: 'dual-pitch', params, walls: w });
    const t = table(r, 'bearing');
    expect(t.rows).toHaveLength(6);
    expect(t.rows.map((x) => x[4]).join('|')).toMatch(/side wall local yielding.*side wall local crippling.*compression buckling/);
    expect(t.rows.every((x) => x[11] === 'OK')).toBe(true);
    expect(t.rows.map((x) => x[5]).join('|')).toContain('AISC 360-22 J10.3');
    expect(t.title).toMatch(/steel beam/);
  });

  it('results match the app: the same pipeline, checks and walls', () => {
    const r = make();
    const template = getTemplate('fink')!;
    const params = template.normalize({ ...defaultParams(template.paramSchema) });
    const out = runPipeline({ templateId: 'fink', params, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const checks = runChecks(out.run, out.truss, { support: walls.bearingSupportOf(out.run, out.truss, walls.defaultWallInput()) });
    // Governing member checks.
    const members = table(r, 'members');
    expect(members.rows.length).toBe(checks.members.envelope.length);
    checks.members.envelope.forEach((m, i) => {
      expect(members.rows[i]![0]).toBe(m.name);
      expect(members.rows[i]![7]).toBe(m.csi.toFixed(2));
      expect(members.rows[i]![9]).toBe(m.ok ? 'OK' : 'FAILS');
    });
    expect(r.summary.ok).toBe(checks.summary.ok);
    expect(r.summary.headline).toBe(checks.summary.headline);
    // Reactions of every combination and support.
    const reactions = table(r, 'reactions');
    expect(reactions.rows.length).toBe(out.run.combos.reduce((n, c) => n + c.reactions.length, 0));
    const first = out.run.combos[0]!.reactions[0]!;
    expect(reactions.rows[0]![3]).toBe(Math.round(first.ry).toLocaleString('en-US'));
    // One force row per member per solved combination; envelope row per member.
    expect(table(r, 'forces').rows.length).toBe(out.run.combos.filter((c) => c.outcome.ok).length * out.truss.members.length);
    expect(table(r, 'envelope').rows.length).toBe(out.truss.members.length);
    // Deflection, bearing and plate tables mirror the checks.
    expect(table(r, 'deflection').rows.length).toBe(checks.deflection.items.length);
    expect(table(r, 'bearing').rows.length).toBe(checks.bearing.length);
    expect(table(r, 'plates').rows.length).toBe(checks.plates!.joints.length);
    expect(r.data.checks.summary).toEqual(checks.summary);
  });

  it('calculation sheets carry the same CSI as the member table', () => {
    const r = make();
    const cards = r.sections.find((s) => s.id === 'calcs')!.blocks.find((b) => b.kind === 'calcs');
    expect(cards?.kind).toBe('calcs');
    if (cards?.kind !== 'calcs') return;
    const members = table(r, 'members');
    expect(cards.cards.length).toBe(members.rows.length);
    cards.cards.forEach((c, i) => {
      const last = c.lines[c.lines.length - 1]!;
      expect(last).toContain(`CSI = ${members.rows[i]![7]}`);
      expect(c.lines.join('\n')).toMatch(/Fb\* = Fb CD CF Cr Km/);
      expect(c.lines.join('\n')).toMatch(/CP = /);
    });
  });

  it('factors table lists CD, CM, Ct, CF, Cr, K, CT, CP and Km', () => {
    const f = table(make(), 'factors');
    expect(f.columns.map((c) => c.label)).toEqual(['Member', 'Governing load', 'CD', 'CM', 'Ct', 'CF (b/t/c)', 'Cr (b / c,t)', 'K', "L' (in)", "L'/d", 'CT', 'CP', 'Km']);
  });

  it('geometry: key dimensions, panel points, cut list, pieces', () => {
    const r = make();
    const pts = table(r, 'points');
    expect(pts.rows.length).toBe(r.data.truss.nodes.length);
    const mem = table(r, 'memberlist');
    expect(mem.rows.map((x) => x[0])).toEqual(r.data.truss.members.map((m) => m.name));
    const c12 = mem.rows[0]!;
    expect(c12[4]).toBe(ftIn(r.data.run.ctx.members[r.data.truss.members[0]!.id]!.length));
    expect(mem.rows.every((x) => x[8] !== '' && x[9] !== '')).toBe(true);
    const cut = table(r, 'cutlist');
    expect(cut.rows.length).toBe(r.data.cutList.length);
    expect(cut.rows.every((x) => x[10] !== '' && x[11] !== '' && x[12] !== '')).toBe(true);
    expect(cut.rows.some((x) => x[3]!.includes('+'))).toBe(true);
    const kd = r.sections.find((s) => s.id === 'geometry')!.blocks[0]!;
    expect(kd.kind === 'keyvalue' && kd.items.map((i) => i.value).join(' ')).toContain(`28'-0"`);
  });

  it('bolted connection: bolted tables instead of plate tables', () => {
    const r = make({ connection: 'bolted', bolt: { diameter: 0.625, perPiece: 3, plateThickness: 0.25 } });
    expect(tables(r).some((t) => t.id === 'bolted')).toBe(true);
    expect(tables(r).some((t) => t.id === 'plates')).toBe(false);
    expect(table(r, 'bolted').rows.length).toBe(r.data.checks.boltedRows.length);
  });

  it('failure sequence: a bolted truss with one small bolt fails, in order', () => {
    const r = make({ connection: 'bolted', bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.1875 } });
    const events = r.data.progressive.envelope.events;
    expect(events.length).toBeGreaterThan(0);
    const f = table(r, 'failures');
    expect(f.rows.length).toBe(events.length);
    expect(f.rows[0]![3]).toMatch(/lets go|breaks|snaps|crushes/);
    expect(r.summary.ok).toBe(false);
  });

  it('walls: stud wall by default, post and beam on request, thrust note for an A-frame', () => {
    const stud = make();
    expect(tables(stud).some((t) => t.id === 'studchecks')).toBe(true);
    expect(stud.data.walls?.stud).not.toBeNull();
    const w = stud.data.walls!;
    const pb = make({ walls: { option: 'postBeam', wall: 'auto', wallLength: 480, stud: { ...w.stud!.input }, postBeam: { system: 'wood', steel: { beamShape: 'any', grade: 'a500c' }, lumber: 'spf-no2', postSpecies: 'dfl-no2', postSpacing: 96, postHeight: 97.125, connection: 'top', material: 'any', boltDiameter: 0.625, notchDepth: 1.5, lateralPercent: 5, liveLimit: 240, totalLimit: 180 } } });
    expect(tables(pb).some((t) => t.id === 'beamalts')).toBe(true);
    expect(tables(pb).some((t) => t.id === 'studchecks')).toBe(false);
    const a = make({ templateId: 'a-frame' });
    const paras = a.sections.find((s) => s.id === 'walls')!.blocks.filter((b) => b.kind === 'paragraph').map((b) => (b.kind === 'paragraph' ? b.text : ''));
    expect(paras.join(' ')).toMatch(/Rafter thrust/);
  });

  it('references name NDS 2024, ASCE 7-22 and ANSI/TPI 1', () => {
    const r = make();
    const text = table(r, 'codes').rows.map((x) => x.join(' ')).join(' ');
    expect(text).toMatch(/NDS 2024/);
    expect(text).toMatch(/ASCE\/SEI 7-22/);
    expect(text).toMatch(/ANSI\/TPI 1/);
  });

  it('engineering drawing has every member name, every panel point number and the span dimension', () => {
    const r = make();
    const texts = r.drawings.engineering.commands.filter((c) => c.kind === 'text').map((c) => (c.kind === 'text' ? c.text : ''));
    for (const m of r.data.truss.members) expect(texts, m.name).toContain(m.name);
    for (const n of r.data.truss.nodes) expect(texts).toContain(String(n.point));
    expect(texts).toContain(`28'-0"`);
    expect(texts).toContain(`32'-0"`);
    const b = r.drawings.engineering.bounds;
    expect(b.x1).toBeGreaterThan(b.x0);
    expect(b.y1).toBeGreaterThan(b.y0);
  });
});

describe('JSON export', () => {
  it('is valid JSON with the inputs, model, results and checks', () => {
    const input: ReportInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), appVersion: 'x', appCommit: 'y' };
    const r = make();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const obj = JSON.parse(reportToJson(r, input)) as Record<string, any>;
    expect(obj.schema).toBe('truss-simulator-design/1');
    expect(obj.input.templateId).toBe('fink');
    expect(obj.input.params.span).toBe(336);
    expect(obj.input.loads.length).toBe(4);
    // 13 boards of the Fink plus the two heel stubs (bottom chord between a heel joint and its bearing).
    expect(obj.model.members.length).toBe(15);
    expect(obj.analysis.combinations.length).toBe(3);
    expect(obj.analysis.combinations[0].reactions.length).toBe(2);
    expect(obj.analysis.combinations[0].elements[0].stations).toBeUndefined();
    // The heel stubs are part of the heel joints, not checked as members.
    expect(obj.checks.members.envelope.length).toBe(13);
    expect(obj.checks.plates.joints.length).toBe(7);
    expect(obj.walls.summary).toMatch(/studs/);
    expect(obj.progressive.envelope.status).toBe('stable');
    expect(reportToObject(r, input).report).toBeDefined();
  });
});
