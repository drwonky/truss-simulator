import { describe, expect, it } from 'vitest';
import { defaultLoadInputs } from '@/loads';
import { buildReport } from '@/report/data';
import { groupPieces, jointAngles, leftWallFace, localPieces, memberAngles, panelPoints, pieceFrame } from '@/report/shopGeometry';
import type { Report } from '@/report/types';

function make(templateId: string): Report {
  const r = buildReport({ templateId, params: {}, loads: defaultLoadInputs() });
  if (!r.ok) throw new Error(r.error);
  return r.report;
}

describe('piece frames', () => {
  it('a piece laid flat starts at its left long point and every outline point is inside the board band', () => {
    for (const id of ['fink', 'scissor', 'a-frame', 'gambrel', 'attic']) {
      const { truss, cutList } = make(id).data;
      for (const lp of localPieces(truss, cutList)) {
        const xs = lp.outline.map((p) => p.x);
        expect(Math.min(...xs), `${id} ${lp.piece.id}`).toBeCloseTo(0, 6);
        expect(Math.max(...lp.outline.map((p) => Math.abs(p.y)))).toBeCloseTo(lp.piece.depth / 2, 6);
        expect(lp.slopeDeg).toBeGreaterThanOrEqual(0);
        expect(lp.slopeDeg).toBeLessThanOrEqual(90 + 1e-9);
        const f = pieceFrame(truss, lp.piece);
        expect(Math.hypot(f.axis.x, f.axis.y)).toBeCloseTo(1, 9);
      }
    }
  });
});

describe('layout marks', () => {
  it('the web feet on a chord surround the working point they belong to', () => {
    const { truss, cutList } = make('fink').data;
    const locals = localPieces(truss, cutList);
    const bc = locals.find((l) => l.piece.role === 'bottomChord')!;
    const webMarks = bc.marks.filter((m) => m.others.some((o) => o.name.startsWith('W')));
    expect(webMarks.length).toBe(2);
    for (const m of webMarks) {
      const feet = m.others.filter((o) => o.footLo !== null);
      expect(feet.length).toBeGreaterThan(0);
      expect(Math.min(...feet.map((o) => o.footLo!))).toBeLessThanOrEqual(m.u + 0.01);
      expect(Math.max(...feet.map((o) => o.footHi!))).toBeGreaterThanOrEqual(m.u - 0.01);
    }
    // The two bearing points are marked.
    expect(bc.marks.filter((m) => m.bearing)).toHaveLength(2);
    // Marks along the bottom chord of a 28 ft Fink: the web points are 9 ft 3 3/16 in and 18 ft 7 3/16 in from the left long point.
    expect(webMarks.map((m) => Math.round(m.u * 16) / 16)).toEqual([9 * 12 + 3.1875, 18 * 12 + 7.1875]);
  });
});

describe('identical and mirrored pieces', () => {
  it('Fink pieces group as top chord x2 (mirror), bottom chord, web pairs (mirror)', () => {
    const { truss, cutList } = make('fink').data;
    const groups = groupPieces(localPieces(truss, cutList));
    expect(groups.map((g) => [g.rep.piece.role, g.members.map((m) => m.relation)])).toEqual([
      ['topChord', ['same', 'mirror']],
      ['bottomChord', ['same']],
      ['web', ['same', 'mirror']],
      ['web', ['same', 'mirror']],
    ]);
  });

  it('A-frame rafters are mirror images; the collar tie is alone', () => {
    const { truss, cutList } = make('a-frame').data;
    const groups = groupPieces(localPieces(truss, cutList));
    expect(groups).toHaveLength(2);
    expect(groups[0]!.members.map((m) => m.relation)).toEqual(['same', 'mirror']);
  });
});

describe('truss tables', () => {
  it('panel points are measured from the outside face of the left wall', () => {
    const { truss } = make('fink').data;
    expect(leftWallFace(truss)).toBeCloseTo(0, 9);
    const pts = panelPoints(truss);
    expect(pts).toHaveLength(truss.nodes.length);
    expect(pts.find((p) => p.point === 4)!.role).toBe('peak');
    expect(pts.find((p) => p.point === 4)!.x).toBeCloseTo(168, 6); // mid span of 28 ft
    expect(pts.find((p) => p.point === 2)!.role).toBe('heel');
    expect(pts.find((p) => p.point === 1)!.x).toBeCloseTo(-24, 6); // tail tip, 2 ft past the wall face
    expect(pts.map((p) => p.point)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('A-frame: 12/12 rafters make 45 degrees and a 90 degree peak', () => {
    const { truss } = make('a-frame').data;
    expect(memberAngles(truss).filter((m) => m.role === 'topChord').every((m) => Math.abs(m.degrees - 45) < 1e-6)).toBe(true);
    const peak = jointAngles(truss).filter((j) => j.role.includes('peak'));
    expect(peak).toHaveLength(1);
    expect(peak[0]!.degrees).toBeCloseTo(90, 6);
  });

  it('Fink joint angles: heel 26.6 deg between top and bottom chord, web angles at the bottom chord; none outside the roof', () => {
    const { truss } = make('fink').data;
    const rows = jointAngles(truss);
    const heel = rows.filter((j) => j.role.includes('heel') && j.point === 2);
    expect(heel.map((j) => Math.round(j.degrees * 10) / 10)).toEqual([26.6]);
    // Around a bottom chord point the angles add up to 180 (the inside of the truss).
    const at10 = rows.filter((j) => j.point === 10);
    expect(at10.reduce((s, j) => s + j.degrees, 0)).toBeCloseTo(180, 4);
  });
});
