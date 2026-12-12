import { describe, expect, it } from 'vitest';
import { nestPieces, type NestPiece } from '@/report/nesting';

const P = (id: string, length: number, key = 'a'): NestPiece => ({ id, length, key });

describe('nestPieces', () => {
  it('packs first-fit decreasing and is deterministic', () => {
    const pieces = [P('s', 50), P('l', 150), P('m', 100), P('m2', 100), P('t', 20)];
    const bars = nestPieces(pieces, 240, 0);
    expect(bars.map((b) => b.pieceIds)).toEqual([['l', 's', 't'], ['m', 'm2']]);
    expect(nestPieces([...pieces].reverse(), 240, 0)).toEqual(bars);
  });

  it('charges one kerf between consecutive cuts and reports the drop', () => {
    const bars = nestPieces([P('a', 100), P('b', 100), P('c', 39)], 240, 0.25);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.used).toBeCloseTo(239.5, 9);
    expect(bars[0]!.drop).toBeCloseTo(0.5, 9);
  });

  it('does not let the kerf push a piece over the stock length', () => {
    expect(nestPieces([P('a', 120), P('b', 120)], 240, 0)).toHaveLength(1);
    const bars = nestPieces([P('a', 120), P('b', 120)], 240, 0.125);
    expect(bars).toHaveLength(2);
    expect(bars.map((b) => b.drop)).toEqual([120, 120]);
  });

  it('never mixes keys', () => {
    const bars = nestPieces([P('a', 10, 'x'), P('b', 10, 'y')], 240, 0);
    expect(bars).toHaveLength(2);
    expect(bars.map((b) => [b.key, b.number])).toEqual([['x', 1], ['y', 1]]);
  });

  it('gives a piece longer than the stock a bar of its own, flagged', () => {
    const bars = nestPieces([P('big', 250), P('a', 10)], 240, 0.125);
    const big = bars.find((b) => b.pieceIds[0] === 'big')!;
    expect(big.oversize).toBe(true);
    expect(big.pieceIds).toEqual(['big']);
    expect(big.drop).toBe(0);
    expect(bars.find((b) => b.pieceIds[0] === 'a')!.oversize).toBe(false);
  });

  it('returns nothing for no pieces', () => {
    expect(nestPieces([], 240, 0.125)).toEqual([]);
  });
});
