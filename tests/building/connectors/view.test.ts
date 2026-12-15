// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { connectorReportBlocks, designConnectors, renderConnectors } from '@/building/connectors';
import type { ConnectorOptions } from '@/building/connectors';
import type { BaseReactions } from '@/building/contract';

const reactions: BaseReactions = {
  points: [
    { id: 'P1', x: 0, y: 0, kind: 'post', loads: { D: { fx: 0, fy: 0, fz: -4000 }, W: { fx: 400, fy: 0, fz: 2500 } } },
    { id: 'H1', x: 100, y: 0, kind: 'holddown', loads: { W: { fx: 0, fy: 0, fz: 6000 }, D: { fx: 0, fy: 0, fz: -800 } } },
  ],
  lines: [{ id: 'L1', x0: 0, y0: 0, x1: 0, y1: 240, loadsPlf: { W: { fx: 0, fy: 100, fz: 0 }, D: { fx: 0, fy: 0, fz: -300 } } }],
};
const bearings = [{ id: 'T1', x: 24, y: 0, loads: { W: { fx: 0, fy: 0, fz: 800 } } }];
const wood: ConnectorOptions = { fc: 3000, material: 'wood', species: 'DF-SP', sdc: 'B', postNominal: '4x4' };
const steel: ConnectorOptions = { ...wood, material: 'steel' };

describe('designConnectors', () => {
  it('wood: FoundationConnector[] for the points, the sill line and the truss ties; rows for each', () => {
    const r = designConnectors(reactions, bearings, wood);
    expect(r.ok).toBe(true);
    const kinds = r.connectors.map((c) => c.kind).sort();
    expect(kinds).toContain('post-base');
    expect(kinds).toContain('holddown');
    expect(kinds).toContain('anchor-bolt');
    for (const c of r.connectors) {
      expect(typeof c.id).toBe('string');
      expect(typeof c.label).toBe('string');
      expect(c.embedment).toBeGreaterThanOrEqual(0);
      expect(c.footprint.width).toBeGreaterThan(0);
      expect(c.ratio).toBeLessThanOrEqual(1);
    }
    expect(r.details.rows.length).toBe(4);
    expect(r.details.disclaimer).toMatch(/NOT a substitute/);
    expect(r.notes.join(' ')).toMatch(/ASCE 7-22 2\.4\.1/);
  });
  it('steel: a welded base plate with anchor rods on every post, the sill and the ties are the wood hardware', () => {
    const r = designConnectors(reactions, bearings, steel);
    expect(r.ok).toBe(true);
    expect(r.details.basePlates.map((b) => b.at)).toEqual(['P1', 'H1']);
    const bp = r.connectors.filter((c) => c.kind === 'base-plate');
    expect(bp.length).toBe(2);
    expect(bp[0]!.label).toMatch(/^PL .* A36, \d F1554/);
    expect(bp[0]!.embedment).toBeGreaterThan(0);
    expect(r.connectors.some((c) => c.kind === 'anchor-bolt')).toBe(true);
  });
  it('f\'c changes the embedment of the steel anchors', () => {
    const e = (fc: 3000 | 4000 | 5000): number => designConnectors(reactions, [], { ...steel, fc }).connectors.find((c) => c.at === 'H1')!.embedment;
    expect(e(5000)).toBeLessThanOrEqual(e(3000));
  });
  it('ok is false and the failure is listed when nothing in the catalog covers a location', () => {
    const big: BaseReactions = { points: [{ id: 'X', x: 0, y: 0, kind: 'holddown', loads: { W: { fx: 0, fy: 0, fz: 90000 } } }], lines: [] };
    const r = designConnectors(big, [], wood);
    expect(r.ok).toBe(false);
    expect(r.connectors.length).toBe(0);
    expect(r.details.failures.length).toBe(1);
    expect(r.notes.join(' ')).toMatch(/no catalog connector/);
  });
  it('uses the labels for the locations', () => {
    const r = designConnectors(reactions, [], { ...wood, labels: { P1: 'Corner post NE' } });
    expect(r.details.rows.some((x) => x.location === 'Corner post NE')).toBe(true);
  });
});

describe('report blocks', () => {
  it('wood: heading, status paragraph, connector table, notes list', () => {
    const blocks = connectorReportBlocks(designConnectors(reactions, bearings, wood));
    expect(blocks[0]).toEqual({ kind: 'heading', text: 'Connectors to the foundation' });
    const table = blocks.find((b) => b.kind === 'table');
    expect(table && table.kind === 'table' && table.id).toBe('connectors');
    if (table && table.kind === 'table') {
      expect(table.columns.length).toBe(7);
      expect(table.rows.length).toBe(5); // 4 rows + 1 post cap
      for (const r of table.rows) expect(r.length).toBe(7);
    }
    expect(blocks.some((b) => b.kind === 'calcs')).toBe(false);
    expect(blocks[blocks.length - 1]!.kind).toBe('list');
  });
  it('steel: calculation cards for the base plates', () => {
    const blocks = connectorReportBlocks(designConnectors(reactions, [], steel));
    const calcs = blocks.find((b) => b.kind === 'calcs');
    expect(calcs && calcs.kind === 'calcs' && calcs.cards.length).toBe(2);
    if (calcs && calcs.kind === 'calcs') {
      expect(calcs.cards[0]!.lines.join(' ')).toMatch(/Weld/);
      expect(calcs.cards[0]!.lines.join(' ')).toMatch(/ca,min = 1\.81 in \(anchors snug tight/);
    }
  });
  it('a failing design is called out', () => {
    const big: BaseReactions = { points: [{ id: 'X', x: 0, y: 0, kind: 'holddown', loads: { W: { fx: 0, fy: 0, fz: 90000 } } }], lines: [] };
    const blocks = connectorReportBlocks(designConnectors(big, [], wood));
    const p = blocks[1];
    expect(p && p.kind === 'paragraph' && p.style).toBe('fail');
    const t = blocks.find((b) => b.kind === 'table');
    expect(t && t.kind === 'table' && t.status).toEqual(['fail']);
  });
});

describe('renderConnectors', () => {
  it('renders the table, the disclaimer and the notes', () => {
    const c = document.createElement('div');
    c.textContent = 'STALE-CONTENT';
    renderConnectors(c, designConnectors(reactions, bearings, wood));
    expect(c.textContent).not.toContain('STALE-CONTENT');
    expect(c.querySelectorAll('table.connectors-table tbody tr').length).toBe(5);
    expect(c.querySelector('.connectors-disclaimer')!.textContent).toMatch(/Simpson/);
    expect(c.querySelectorAll('.connectors-notes li').length).toBeGreaterThan(2);
    expect(c.querySelectorAll('.baseplate-detail').length).toBe(0);
  });
  it('renders the base plate details for steel and marks failures', () => {
    const c = document.createElement('div');
    renderConnectors(c, designConnectors(reactions, [], steel));
    expect(c.querySelectorAll('.baseplate-detail').length).toBe(2);
    const big: BaseReactions = { points: [{ id: 'X', x: 0, y: 0, kind: 'holddown', loads: { W: { fx: 0, fy: 0, fz: 90000 } } }], lines: [] };
    const d = document.createElement('div');
    renderConnectors(d, designConnectors(big, [], wood));
    expect(d.querySelector('tr.fail')).not.toBeNull();
    expect(d.textContent).toContain('No catalog connector');
  });
});
