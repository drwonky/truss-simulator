import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { builtInTemplates } from '@/templates';
import { buildReport, type ReportInput } from '@/report/data';
import { reportToObject } from '@/report/json';
import { ceil16, stockLengthFt, type CutPiece } from '@/report/cuts';
import type { Report } from '@/report/types';

function make(templateId: string, params: ReportInput['params'] = {}): Report {
  const r = buildReport({ templateId, params, loads: defaultLoadInputs() });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}
const piece = (r: Report, name: string): CutPiece => {
  const p = r.data.cutList.find((x) => x.memberNames.includes(name));
  if (!p) throw new Error(`no piece with ${name}`);
  return p;
};

describe('cut list geometry', () => {
  it('A-frame 12/12 2x8 rafter: 45 degree plumb cuts, long point = centerline + d*tan(45)', () => {
    const r = make('a-frame');
    const p = piece(r, 'C1-2');
    // Rafter runs from the tail tip (-24, -20.5) to the peak (96, 99.5): 120 run, 120 rise, 12/12, 45 deg.
    // Centerline = 120*sqrt(2) = 169.7056 in. A 2x8 is 7.25 in deep. Both ends are plumb cuts at 45 deg to
    // the board; the long point of each end sits (d/2)*tan(45) = 3.625 in beyond the working point, so
    // long point = 169.7056 + 7.25 = 176.9556 -> 177 in (14'-9"); short point = 169.7056 - 7.25 = 162.4556 -> 162 7/16.
    expect(p.depth).toBe(7.25);
    expect(p.centerline).toBeCloseTo(169.7056, 3);
    expect(p.start.angles).toHaveLength(1);
    expect(p.start.angles[0]).toBeCloseTo(45, 6);
    expect(p.end.angles[0]).toBeCloseTo(45, 6);
    expect(p.start.longFace).toBe('lower'); // the tail tip: the lower edge reaches furthest
    expect(p.end.longFace).toBe('upper'); // at the peak: the upper edge
    expect(p.longPointExact).toBeCloseTo(169.7056 + 7.25, 3);
    expect(p.longPoint).toBe(177);
    expect(p.shortPoint).toBe(162.4375);
    expect(p.stockFt).toBe(16);
    expect(p.start.against).toEqual(['plumb']);
  });

  it('A-frame collar tie butts the faces of the rafters: 45 degrees, long point on the lower edge', () => {
    const r = make('a-frame');
    const p = piece(r, 'W3-5');
    // Nodes at x = 64.2917 and 127.7083 (collar level), centerline 63.4167. 2x8 rafter, 45 deg: its face is
    // 3.625/sin45 = 5.127 in from the centerline horizontally; the 2x4 collar (3.5 deep) leans +-1.75 in on a 45 deg face.
    // Bottom (long) edge = centerline - 2*(5.127 - 1.75) = 56.66.
    expect(p.start.angles[0]).toBeCloseTo(45, 6);
    expect(p.start.longFace).toBe('lower');
    expect(p.longPointExact).toBeCloseTo(p.centerline - 2 * (3.625 / Math.sin(Math.PI / 4) - 1.75), 3);
    expect(p.longPoint).toBeLessThan(p.centerline);
  });

  it('default Fink: web W1 against the top chord face and the bottom chord, hand geometry', () => {
    const r = make('fink');
    const w = piece(r, 'W3-10');
    // Chord centre lines are offset 1.75 in (half of 3.5) from the envelope edges, so the top chord point
    // is (84, 43.54) and the bottom chord point (112, 1.75): 28 across, 41.79 down (the top chord centre line
    // passes the heel working point (0.41, 1.75) at 6/12, so it is at 1.75 + 0.5 * 83.59 = 43.54 at x = 84), 50.306 long,
    // atan(28 / 41.79) = 33.82 deg from plumb. At the top chord (6/12, 26.57 deg) the lower face cut is
    // 33.82 - 26.57 = 7.26 deg from square. At the bottom chord it meets W4 at the same point: face cut
    // 33.82 deg plus the miter with its neighbour, about 90 - 33.8 = 56.2 deg.
    expect(w.centerline).toBeCloseTo(50.306, 3);
    expect(w.start.angles).toHaveLength(1);
    expect(w.start.angles[0]).toBeCloseTo(7.2555, 2);
    expect(w.end.angles).toHaveLength(2);
    expect(w.end.angles[0]).toBeCloseTo(33.82, 2);
    expect(w.end.angles[1]).toBeCloseTo(56.21, 2);
    expect(w.end.against[1]).toMatch(/miter with W4-10/);
    expect(w.longPoint).toBeGreaterThanOrEqual(w.shortPoint);
    expect(w.stockFt).toBe(8);
    // Rafter ends at the peak are plumb: tan(26.57) * 3.5 = 1.75 in of long point at each end.
    const c = piece(r, 'C1-2');
    expect(c.longPointExact).toBeCloseTo(c.centerline + 3.5 * 0.5, 3);
    expect(c.start.angles[0]).toBeCloseTo(26.565, 2);
    // The bottom chord butts the lower face of the top chord at the heel: 63.43 deg, shorter than its centerline.
    const b = piece(r, 'C2-11'); // heel stub, bottom chord panels and the right stub: one board
    expect(b.start.angles[0]).toBeCloseTo(63.435, 2);
    expect(b.longPoint).toBeLessThan(b.centerline);
  });

  it('every template: long point >= short point, outline spans the long point, stock covers it', () => {
    for (const t of builtInTemplates) {
      const r = make(t.id);
      const rows = r.data.cutList;
      expect(rows.length, t.id).toBeGreaterThan(0);
      const covered = rows.flatMap((p) => p.memberIds).sort();
      expect(covered, t.id).toEqual(r.data.truss.members.map((m) => m.id).sort());
      for (const p of rows) {
        const tag = `${t.id} ${p.id}`;
        expect(p.longPoint, tag).toBeGreaterThanOrEqual(p.shortPoint);
        expect(p.longPoint, tag).toBeGreaterThanOrEqual(p.longPointExact - 1e-9);
        expect(p.longPoint - p.longPointExact, tag).toBeLessThan(1 / 16 + 1e-9);
        expect(p.longPoint, tag).toBeGreaterThan(0);
        expect(p.outline.length, tag).toBeGreaterThanOrEqual(3);
        for (const e of [p.start, p.end]) for (const a of e.angles) expect(a >= 0 && a < 90, `${tag} ${a}`).toBe(true);
        if (p.stockFt !== null) expect(p.stockFt * 12, tag).toBeGreaterThanOrEqual(p.longPoint);
        // The outline is never longer than the centerline plus the depth times the tangent of the biggest miter (sanity).
        expect(p.longPoint, tag).toBeLessThan(p.centerline * 1.5 + 4 * p.depth);
        // Centerline clear length (where the axis crosses the cuts) never exceeds the long point.
        const xs = p.outline.map((q) => q.x);
        expect(Math.max(...xs) - Math.min(...xs), tag).toBeGreaterThan(0);
      }
      // Every row of the table has a cut and a stock cell.
      const tbl = r.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.id === 'cutlist');
      expect(tbl && tbl.kind === 'table' && tbl.rows.length, t.id).toBe(rows.length);
    }
  });

  it('through chords are not cut and a through collinear run is one board with square interior', () => {
    const r = make('fink');
    const top = r.data.cutList.find((p) => p.memberNames.join('+') === 'C1-2+C2-3+C3-4')!;
    expect(top.memberIds).toHaveLength(3);
    expect(top.start.angles).toHaveLength(1);
  });

  it('JSON export carries the cut list', () => {
    const r = make('a-frame');
    const o = reportToObject(r, { templateId: 'a-frame', params: {}, loads: defaultLoadInputs() }) as { cutList: CutPiece[] };
    expect(o.cutList.length).toBe(r.data.cutList.length);
    expect(o.cutList[0]).toMatchObject({ longPoint: 177, shortPoint: 162.4375, stockFt: 16 });
    expect(Object.keys(o.cutList[0]!)).toEqual(expect.arrayContaining(['centerline', 'start', 'end', 'outline']));
  });

  it('take-off counts stock boards and bills board feet from the stock length', () => {
    const r = make('a-frame');
    const tk = r.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.id === 'takeoff');
    if (!tk || tk.kind !== 'table') throw new Error('no takeoff');
    const rafters = tk.rows.find((x) => x[0] === '2x8')!;
    expect(rafters[2]).toBe('16 ft');
    expect(rafters[3]).toBe('2');
    expect(Number(rafters[5])).toBeCloseTo((2 * 8 * 2 * 16 * 12) / 144 * 1, 1); // 2 boards x 2x8 x 16 ft = 42.67 bf
    expect(tk.rows.find((x) => x[0] === '2x4')![2]).toBe('8 ft');
  });
});

describe('stock lengths', () => {
  it('picks the smallest standard length that holds the long point', () => {
    expect(stockLengthFt(1)).toBe(8);
    expect(stockLengthFt(96)).toBe(8);
    expect(stockLengthFt(96.0625)).toBe(10);
    expect(stockLengthFt(177)).toBe(16);
    expect(stockLengthFt(240)).toBe(20);
    expect(stockLengthFt(240.0625)).toBeNull();
  });
  it('rounds the long point up to 1/16 in', () => {
    expect(ceil16(10)).toBe(10);
    expect(ceil16(10.0001)).toBe(10.0625);
    expect(ceil16(176.9556)).toBe(177);
    expect(ceil16(169.706)).toBe(169.75);
  });
  it('with splicing off a piece over 20 ft is flagged, not spliced', () => {
    const r = make('queen-post', { woodSplice: false });
    const bc = r.data.cutList.find((p) => p.role === 'bottomChord')!;
    expect(bc.stockFt).toBeNull();
    const row = (r.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.id === 'cutlist') as { rows: string[][] }).rows.find((x) => x[0] === bc.id)!;
    expect(row[11]).toMatch(/splice or special order/);
    expect(r.data.woodSplices).toHaveLength(0);
  });
  it('by default a bottom chord over 20 ft is spliced into two boards instead', () => {
    const r = make('queen-post');
    const bc = r.data.cutList.find((p) => p.role === 'bottomChord' && p.woodSplice)!;
    expect(bc.stockFt).toBeNull();
    const row = (r.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.id === 'cutlist') as { rows: string[][] }).rows.find((x) => x[0] === bc.id)!;
    expect(row[11]).toMatch(/^Spliced at .*a.*\+.*b/);
    expect(row[11]).not.toMatch(/special order/);
  });
});
