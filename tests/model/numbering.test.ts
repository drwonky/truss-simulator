import { describe, expect, it } from 'vitest';
import { builtInTemplates, getTemplate } from '@/templates';
import { memberName } from '@/model/numbering';
import type { TrussModel } from '@/model/types';

const names = (t: TrussModel): Record<string, string> => Object.fromEntries(t.members.map((m) => [m.id, m.name!]));
const points = (t: TrussModel): Record<string, number> => Object.fromEntries(t.nodes.map((n) => [n.id, n.point!]));

describe('panel point numbering', () => {
  it('Fink without overhang: 1 at the left heel, clockwise over the top, back along the bottom', () => {
    const t = getTemplate('fink')!.build({ overhang: 0 });
    // The bearing nodes (bearing centre on the bottom chord, inside the heel working point) follow the
    // heel on the way back along the bottom, so the heel stub is C1-9 (left) and C5-6 (right).
    expect(points(t)).toMatchObject({ heelL: 1, tcL: 2, peak: 3, tcR: 4, heelR: 5, bearingR: 6, bcR: 7, bcL: 8, bearingL: 9 });
    const n = Object.values(names(t)).sort();
    expect(n).toEqual(['C1-2', 'C1-9', 'C2-3', 'C3-4', 'C4-5', 'C5-6', 'C6-7', 'C7-8', 'C8-9', 'W2-8', 'W3-7', 'W3-8', 'W4-7'].sort());
  });

  it('with an overhang the left tail tip is point 1', () => {
    const t = getTemplate('fink')!.build({ overhang: 18 });
    const p = points(t);
    expect(p.tailL).toBe(1);
    expect(p.heelL).toBe(2);
    expect(p.tailR).toBe(p.heelR! + 1);
  });

  it('more webs add panel points and chord segments', () => {
    const t4 = getTemplate('fink')!.build({ overhang: 0 });
    const t7 = getTemplate('fink')!.build({ overhang: 0, webs: 7 });
    expect(t7.nodes.length).toBeGreaterThan(t4.nodes.length);
    expect(t7.members.filter((m) => m.role !== 'web').length).toBeGreaterThan(t4.members.filter((m) => m.role !== 'web').length);
    // The centre post of a 7-web Fink runs from the peak to the middle of the bottom chord.
    const peak = t7.nodes.find((n) => n.id === 'peak')!.point!;
    const mid = t7.nodes.find((n) => n.id === 'bmid')!.point!;
    expect(Object.values(names(t7))).toContain(`W${Math.min(peak, mid)}-${Math.max(peak, mid)}`);
  });

  it.each(builtInTemplates.map((t) => t.id))('%s: points 1..n unique, names unique and well formed', (id) => {
    const t = getTemplate(id)!.build({});
    const nums = t.nodes.map((n) => n.point!).sort((a, b) => a - b);
    expect(nums).toEqual(t.nodes.map((_, i) => i + 1));
    const ns = t.members.map((m) => m.name!);
    expect(new Set(ns).size).toBe(ns.length);
    for (const m of t.members) expect(m.name).toMatch(m.role === 'web' ? /^W\d+-\d+$/ : /^C\d+-\d+$/);
    // Point 1 is the leftmost point on the top chord.
    const top = new Set(t.members.filter((m) => m.role === 'topChord').flatMap((m) => [m.start, m.end]));
    const first = t.nodes.find((n) => n.point === 1)!;
    expect(top.has(first.id)).toBe(true);
    expect(first.x).toBe(Math.min(...t.nodes.filter((n) => top.has(n.id)).map((n) => n.x)));
  });

  it('memberName falls back to the id', () => {
    const t = getTemplate('fink')!.build({ overhang: 0 });
    expect(memberName(t, t.members[0]!.id)).toBe(t.members[0]!.name);
    expect(memberName(t, 'nope')).toBe('nope');
    expect(memberName(null, 'x')).toBe('x');
  });
});
