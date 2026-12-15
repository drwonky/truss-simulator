import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { riseToAngle } from '@/units';
import { buildReport, keyDimensions, type ReportInput } from '@/report/data';
import { buildCutPieces, groupMembers, type CutPiece } from '@/report/cuts';
import { ftIn, nd } from '@/report/format';
import { buildShopDrawing, shopFileName, shopInputFromReport, type ShopDrawing, type ShopSheet } from '@/report/shopDrawing';
import { jointAngles, leftWallFace, localPieces, memberAngles, panelPoints } from '@/report/shopGeometry';
import type { Report } from '@/report/types';

function make(templateId: string, params: ReportInput['params'] = {}, over: Partial<ReportInput> = {}): Report {
  const r = buildReport({ templateId, params, loads: defaultLoadInputs(), generatedAt: new Date('2026-03-05T12:00:00'), ...over });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}

/** The cut list made again from the truss, independently of the report's own copy. */
function freshPieces(report: Report): CutPiece[] {
  const { truss, run } = report.data;
  return buildCutPieces({ truss, depthOf: (id) => run.ctx.members[id]?.d ?? 3.5, groups: groupMembers(truss) });
}

const texts = (sheets: ShopSheet[]): string[] => sheets.flatMap((s) => s.commands.filter((c) => c.kind === 'text').map((c) => (c.kind === 'text' ? c.text : '')));
const ang = (a: number): string => `${nd(a, 1)}°`;

const CASES: [string, ReportInput['params']][] = [
  ['fink', {}],
  ['scissor', { span: 240, pitch: riseToAngle(8.5), bottomPitch: riseToAngle(4) }],
  ['a-frame', {}],
];

describe.each(CASES)('shop drawing of %s: labels are the cut list values', (id, params) => {
  const report = make(id, params);
  const shop = buildShopDrawing(shopInputFromReport(report));
  const pieces = freshPieces(report);
  const assembly = shop.sheets[0]!;
  const tableSheets = shop.sheets.filter((s) => s.id === 'tables');
  const pieceSheets = shop.sheets.filter((s) => s.id === 'pieces');

  it('is made of an assembly sheet, tables and piece sheets, every one Letter landscape with a title block', () => {
    expect(shop.width).toBe(792);
    expect(shop.height).toBe(612);
    expect(assembly.id).toBe('assembly');
    expect(tableSheets.length).toBeGreaterThanOrEqual(1);
    expect(pieceSheets.length).toBeGreaterThanOrEqual(1);
    shop.sheets.forEach((s, i) => {
      const t = texts([s]);
      expect(t).toContain(`${i + 1} of ${shop.sheets.length}`); // sheet n of m
      expect(t).toContain(report.meta.date);
      expect(t.some((x) => x.startsWith(`${report.meta.templateName} truss`))).toBe(true);
      expect(s.title.length).toBeGreaterThan(0);
    });
    expect(assembly.scale).toMatch(/^1:\d/);
  });

  it('the assembly callout of every piece carries its id, name and long point from the cut list, and the end angles', () => {
    const all = texts([assembly]);
    for (const p of pieces) {
      const entry = assembly.labels.find((l) => l.kind === 'callout' && l.pieceId === p.id);
      expect(entry, p.id).toBeDefined();
      const lines = entry!.text.split(' | ');
      expect(lines[0]).toContain(p.id);
      expect(entry!.text).toContain(ftIn(p.longPoint));
      // The text on the sheet is what the label says.
      for (const l of lines) expect(all, l).toContain(l);
      const angles = (e: CutPiece['start']): string => {
        const a = e.angles.filter((v) => v > 0.05);
        return a.length === 0 ? 'sq' : a.map(ang).join('+');
      };
      if (lines.length === 3) expect(lines[2]).toBe(`L ${angles(p.start)}   R ${angles(p.end)}`);
    }
  });

  it('the schedule table lists long point, short point, centerline and the end cuts of every piece', () => {
    const all = texts(tableSheets);
    const cut = (e: CutPiece['start']): string => {
      const a = e.angles.filter((v) => v > 0.05);
      return a.length === 0 ? 'square' : `${a.map(ang).join(' + ')}${e.longFace ? ` (long: ${e.longFace})` : ''}`;
    };
    for (const p of pieces) {
      expect(all).toContain(p.id);
      expect(all).toContain(ftIn(p.longPoint));
      expect(all).toContain(ftIn(p.shortPoint));
      expect(all).toContain(ftIn(p.centerline));
      expect(all).toContain(cut(p.start));
      expect(all).toContain(cut(p.end));
    }
  });

  it('every distinct piece has a detail with long point, short point, centerline, depth and each saw angle', () => {
    const all = texts(pieceSheets);
    const byId = new Map(pieces.map((p) => [p.id, p]));
    const shown = new Set<string>();
    for (const g of shop.groups) {
      const p = byId.get(g.rep.piece.id)!;
      for (const m of g.members) shown.add(m.local.piece.id);
      expect(all).toContain(`Long point ${ftIn(p.longPoint)}`);
      expect(all).toContain(`Short point ${ftIn(p.shortPoint)}`);
      expect(all).toContain(`Centerline ${ftIn(p.centerline)}`);
      expect(all).toContain(`Depth ${ftIn(p.depth)}`);
      for (const a of [...p.start.angles, ...p.end.angles]) expect(all).toContain(ang(a));
      // The long point edge is named.
      for (const e of [p.start, p.end]) if (e.longFace) expect(all.some((t) => t.includes(`Long point on the ${e.longFace} edge`))).toBe(true);
    }
    // Every piece is in a group, once.
    expect([...shown].sort()).toEqual(pieces.map((p) => p.id).sort());
    expect(shop.groups.reduce((s, g) => s + g.members.length, 0)).toBe(pieces.length);
  });

  it('measured geometry agrees with the cut list: long point, short point, saw angles, interior angles', () => {
    const locals = localPieces(report.data.truss, pieces);
    for (const lp of locals) {
      const p = lp.piece;
      expect(lp.length).toBeCloseTo(p.longPointExact, 6);
      expect(Math.round((lp.shortRight - lp.shortLeft) * 16) / 16).toBeCloseTo(p.shortPoint, 6);
      expect(lp.left.map((f) => f.sawAngle).sort()).toEqual([...p.start.angles].sort());
      expect(lp.right.map((f) => f.sawAngle).sort()).toEqual([...p.end.angles].sort());
      for (const f of [...lp.left, ...lp.right]) {
        // A single cut face between two corners: the angles on the piece are 90 -/+ the saw angle.
        if (f.aCorner && f.bCorner) {
          expect(Math.min(f.angleA, f.angleB)).toBeCloseTo(90 - f.sawAngle, 4);
          expect(Math.max(f.angleA, f.angleB)).toBeCloseTo(90 + f.sawAngle, 4);
          // Face length across the board: depth / cos(saw angle).
          expect(f.length).toBeCloseTo(p.depth / Math.cos((f.sawAngle * Math.PI) / 180), 4);
        }
      }
      // Marks are in order along the board and include both ends.
      expect(lp.marks.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < lp.marks.length; i++) expect(lp.marks[i]!.u).toBeGreaterThanOrEqual(lp.marks[i - 1]!.u);
      expect(lp.marks[lp.marks.length - 1]!.u - lp.marks[0]!.u).toBeCloseTo(p.centerline, 4);
    }
  });
});

describe('piece grouping', () => {
  it('Fink: mirrored top chords and web pairs are one piece with quantity 2 (opposite hand)', () => {
    const report = make('fink');
    const shop = buildShopDrawing(shopInputFromReport(report));
    // 7 pieces: 2 top chords, 1 bottom chord, 4 webs -> 4 distinct (top chord x2, bottom chord, 2 web pairs)
    expect(report.data.cutList).toHaveLength(7);
    expect(shop.groups).toHaveLength(4);
    const tc = shop.groups.find((g) => g.rep.piece.role === 'topChord')!;
    expect(tc.members).toHaveLength(2);
    expect(tc.members[1]!.relation).toBe('mirror');
    expect(texts(shop.sheets)).toContain('P1, P2   Top chord   C1-2 to C3-4   (quantity 2)');
    expect(texts(shop.sheets).some((t) => t.includes('P2 opposite hand, the mirror image'))).toBe(true);
    expect(shop.groups.filter((g) => g.rep.piece.role === 'web').map((g) => g.members.length)).toEqual([2, 2]);
  });

  it('pieces with different layouts are not combined even when their cuts match', () => {
    const report = make('scissor', { span: 240, pitch: riseToAngle(8.5), bottomPitch: riseToAngle(4) });
    const shop = buildShopDrawing(shopInputFromReport(report));
    expect(shop.groups.length).toBeLessThan(report.data.cutList.length);
    // The center post is alone (its V cut at both ends is its own shape).
    const post = shop.groups.find((g) => g.rep.piece.memberNames.includes('W4-10'))!;
    expect(post.members).toHaveLength(1);
  });
});

describe('scissor 20 ft span, 8.5/12 top and 4/12 bottom: dimensions are sane', () => {
  const report = make('scissor', { span: 240, pitch: riseToAngle(8.5), bottomPitch: riseToAngle(4) });
  const truss = report.data.truss;
  const shop = buildShopDrawing(shopInputFromReport(report));
  const all = texts(shop.sheets);
  const kd = keyDimensions(truss);

  it('span 20 ft out to out of the walls, 24 ft overall with 2 ft overhangs, face at the model origin', () => {
    expect(kd.span).toBeCloseTo(240, 6);
    expect(kd.overall).toBeCloseTo(288, 6);
    expect(kd.overhangL).toBeCloseTo(24, 6);
    expect(leftWallFace(truss)).toBeCloseTo(0, 6);
    expect(all).toContain(ftIn(240));
    expect(all).toContain(ftIn(288));
  });

  it('pitch triangles: 8.50 and 4.00 per 12 with their angles', () => {
    const a = shop.sheets[0]!;
    expect(a.labels.filter((l) => l.kind === 'pitch').map((l) => l.text).sort()).toEqual([`4.00/12 18.4°`, `8.50/12 35.3°`]);
    const t = texts([a]);
    expect(t).toContain('8.50');
    expect(t).toContain('4.00');
    expect(t).toContain('35.3°');
    expect(t).toContain('18.4°');
  });

  it('member angles to horizontal: 35.3 deg top chords, 18.4 deg bottom chords, 4/12 = 18.43 deg', () => {
    const rows = memberAngles(truss);
    const tc = rows.filter((r) => r.role === 'topChord');
    expect(tc.every((r) => Math.abs(r.degrees - (Math.atan(8.5 / 12) * 180) / Math.PI) < 1e-6)).toBe(true);
    const bc = rows.filter((r) => r.role === 'bottomChord' && r.degrees > 1);
    expect(bc.length).toBeGreaterThan(0);
    expect(bc.every((r) => Math.abs(r.degrees - (Math.atan(4 / 12) * 180) / Math.PI) < 1e-6)).toBe(true);
    // The center post is vertical.
    expect(rows.find((r) => r.name === 'W4-10')!.degrees).toBeCloseTo(90, 6);
  });

  it('peak is at mid span, at the working point height; heel working point near the wall face', () => {
    const pp = panelPoints(truss);
    const peak = pp.find((r) => r.role.includes('peak'))!;
    expect(peak.x).toBeCloseTo(120, 6);
    // Rise of the top chord working line from the heel (x = 0.41... in) to the peak at 8.5/12.
    const heel = pp.find((r) => r.role.includes('heel'))!;
    expect(peak.y - heel.y).toBeCloseTo(((120 - heel.x) * 8.5) / 12, 3);
    expect(heel.x).toBeGreaterThan(0);
    expect(heel.x).toBeLessThan(4);
    // Overall height: the working point plus up to half the vertical board depth, so between 86 in and 92 in.
    const top = Math.max(...report.data.cutList.flatMap((p) => p.outline.map((q) => q.y)));
    expect(top).toBeGreaterThan(peak.y);
    expect(top).toBeLessThan(peak.y + 4);
    expect(all).toContain(ftIn(top));
  });

  it('the included angle at the heel is top chord pitch minus bottom chord pitch, 16.9 deg; the peak is 109.4 deg', () => {
    const a = shop.sheets[0]!;
    const joints = a.labels.filter((l) => l.kind === 'joint').map((l) => l.text);
    expect(joints.some((t) => t.includes('Heel 16.9°'))).toBe(true);
    expect(joints.some((t) => t.includes('Peak 109.4°'))).toBe(true);
    // And in the table of joint angles at the heel.
    const heelRow = jointAngles(truss).find((j) => j.role.includes('heel') && Math.abs(j.degrees - 16.88) < 0.05);
    expect(heelRow).toBeDefined();
  });

  it('the center post has a double cut at each end: every face and the points between the cuts are written', () => {
    const post = report.data.cutList.find((p) => p.memberNames.includes('W4-10'))!;
    expect(post.end.angles).toHaveLength(4);
    expect(all.some((t) => t.startsWith('Cut 1 (upper): saw 72.7° from square'))).toBe(true);
    expect(all.some((t) => t.startsWith('Cut 4 (lower): saw 72.7° from square'))).toBe(true);
    expect(all.some((t) => t.startsWith('Point between cuts 1 and 2: '))).toBe(true);
    expect(all.some((t) => t.startsWith('Point between cuts 3 and 4: '))).toBe(true);
    expect(all.some((t) => t.startsWith('Point between the cuts: '))).toBe(true); // the V cut at the other end
  });

  it('end cuts: 35.3 deg plumb cuts at the peak ends, face length depth over cosine, long and short points bracket the centerline', () => {
    const tc = report.data.cutList.find((p) => p.memberNames.includes('C3-4'))!;
    expect(tc.end.angles[0]).toBeCloseTo(35.311, 2);
    expect(tc.end.against).toEqual(['plumb']);
    const lp = localPieces(truss, report.data.cutList).find((l) => l.piece.id === tc.id)!;
    // Face length of a plumb cut on a 3.5 in board at 35.3 deg: 3.5 / cos(35.3) = 4.29 in.
    expect(lp.right[0]!.length).toBeCloseTo(3.5 / Math.cos((35.311 * Math.PI) / 180), 3);
    // Every piece: the long point is not shorter than the short point and within two depths of the centerline.
    for (const p of report.data.cutList) {
      expect(p.longPoint).toBeGreaterThan(p.shortPoint - 1e-9);
      expect(p.longPoint - p.centerline).toBeLessThan(p.depth * 2);
    }
  });
});

describe('shop drawing in general', () => {
  it('file name follows the report name', () => {
    expect(shopFileName(make('fink'))).toBe('truss-shop-drawing-fink-2026-03-05.pdf');
  });

  it('works for every template and stays inside the sheet', () => {
    for (const id of ['king-post', 'queen-post', 'howe', 'pratt', 'fan', 'mono', 'dual-pitch', 'gambrel', 'attic']) {
      const shop: ShopDrawing = buildShopDrawing(shopInputFromReport(make(id)));
      expect(shop.sheets.length, id).toBeGreaterThanOrEqual(3);
      for (const s of shop.sheets) {
        for (const c of s.commands) {
          const pts = c.kind === 'stroke' ? c.points : c.kind === 'fill' ? c.polygon : [c.at];
          for (const p of pts) {
            expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${id} ${s.title}`).toBe(true);
            // Text may sit just outside the frame (the small print); nothing is far off the page.
            expect(p.x).toBeGreaterThan(-5);
            expect(p.x).toBeLessThan(800);
            expect(p.y).toBeGreaterThan(-5);
            expect(p.y).toBeLessThan(620);
          }
        }
      }
    }
  });

  it('steel trusses: HSS size, wall and grade on the piece details', () => {
    const report = make('fink', { material: 'steel' });
    const shop = buildShopDrawing(shopInputFromReport(report));
    const t = texts(shop.sheets);
    expect(t.some((x) => x.includes('HSS 2x3x11ga') && x.includes('nominal wall') && x.includes('A500 Gr. C'))).toBe(true);
    expect(t.some((x) => x.includes('     Weight '))).toBe(true);
    expect(shop.groups.length).toBeGreaterThan(0);
  });
});

describe('shop drawing of a steel truss with a spliced chord', () => {
  const report = make('fink', { material: 'steel', span: 252 });
  const steel = report.data.steel!;
  const sp = steel.splices[0]!;
  const shop = buildShopDrawing(shopInputFromReport(report));
  const piece = report.data.cutList.find((p) => p.id === sp.pieceId)!;
  const detail = shop.sheets.filter((s) => s.id === 'pieces').flatMap((s) => s.labels).filter((l) => l.pieceId === sp.pieceId);

  it('puts the splice dimension and the segment lengths of the SteelSplice on the piece detail', () => {
    const dim = detail.find((l) => l.kind === 'splice' && l.text.startsWith('Splice at'))!;
    expect(dim.text).toBe(`Splice at ${ftIn(sp.at)} from the left long point`);
    const segs = detail.filter((l) => l.kind === 'segment').map((l) => l.text);
    expect(segs).toEqual([
      `a ${sp.segments[0]!.id} ${ftIn(sp.segments[0]!.length)} cut, Bar ${sp.segments[0]!.bar}`,
      `b ${sp.segments[1]!.id} ${ftIn(sp.segments[1]!.length)} cut, Bar ${sp.segments[1]!.bar}`,
    ]);
    const all = texts(shop.sheets.filter((s) => s.id === 'pieces'));
    for (const l of [dim.text, ...segs]) expect(all).toContain(l);
    const plates = detail.find((l) => l.kind === 'splice' && l.text.includes('Fillet weld'))!.text;
    expect(plates).toContain(`${nd(sp.weldSize, 3)} in E70XX, ${nd(sp.weldLength, 3)} in`);
    for (const pl of sp.plates) expect(plates).toContain(`${pl.qty} x ${pl.label}: ${nd(pl.thickness, 3)} x ${nd(pl.width, 3)} x ${nd(pl.length, 3)} in`);
  });

  it('shows the bar assignments of the cut list in the piece schedule', () => {
    const all = texts(shop.sheets.filter((s) => s.id === 'tables'));
    const cutlist = report.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.id === 'cutlist');
    const rows = (cutlist as { rows: string[][] }).rows;
    for (const p of report.data.cutList) {
      const stock = rows.find((r) => r[0] === p.id)!.at(-1)!;
      // The cell may wrap in the table; its first words are always there.
      expect(all.join(' ')).toContain(stock.split(' ')[0]!);
    }
    expect(piece.steel!.splice).toBeDefined();
    expect(all.some((t) => t.includes(`Bar ${sp.segments[0]!.bar}`))).toBe(true);
    expect(all.some((t) => t.includes(`Bar ${sp.segments[1]!.bar}`))).toBe(true);
    expect(all.some((t) => /Bar \d+ \(20 ft\)/.test(t))).toBe(true);
  });

  it('notes the splice in the callout and the red mark on the assembly sheet', () => {
    const assembly = shop.sheets[0]!;
    expect(assembly.labels.find((l) => l.kind === 'callout' && l.pieceId === sp.pieceId)!.text).toContain(`spliced ${ftIn(sp.at)} from L`);
    expect(texts([assembly])).toContain(`SPLICE ${sp.pieceId}`);
  });

  it('has a cutting plan sheet after the tables with a row for every bar', () => {
    const ids = shop.sheets.map((s) => s.id);
    const k = ids.indexOf('cutting-plan');
    expect(k).toBeGreaterThan(ids.lastIndexOf('tables') - 1);
    expect(ids.lastIndexOf('tables')).toBe(k - 1);
    expect(ids.indexOf('pieces')).toBe(k + 1);
    const plan = shop.sheets.filter((s) => s.id === 'cutting-plan');
    const t = texts(plan);
    for (const b of steel.bars) {
      expect(plan.flatMap((s) => s.labels).filter((l) => l.kind === 'bar' && l.text.startsWith(`Bar ${b.bar} `)).length).toBe(b.pieceIds.length);
      expect(t).toContain(String(b.bar));
      expect(t).toContain(ftIn(b.dropIn));
    }
  });

  it('draws pieces with mirrored splices once and keeps others apart', () => {
    for (const g of shop.groups) {
      const a = g.rep.piece.steel?.splice;
      for (const m of g.members) {
        const b = m.local.piece.steel?.splice;
        expect(!!a).toBe(!!b);
        if (a && b) expect([a.at, g.rep.length - a.at].some((v) => Math.abs(v - b.at) < 0.07)).toBe(true);
      }
    }
  });
});

describe('shop drawing of a wood truss', () => {
  it('has no cutting plan sheet and no splice text', () => {
    // A 14 ft span: no piece is longer than the stock board, so nothing is spliced.
    const shop = buildShopDrawing(shopInputFromReport(make('fink', { span: 168 })));
    expect(shop.sheets.some((s) => s.id === 'cutting-plan')).toBe(false);
    expect(texts(shop.sheets).filter((t) => /SPLICE|Weld splice|\bBar \d/.test(t))).toEqual([]);
  });
});
