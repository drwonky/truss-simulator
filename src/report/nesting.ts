/**
 * Nest cut pieces into stock bars (one-dimensional cutting stock). Pure and deterministic: the same
 * input always gives the same bars.
 *
 * Pieces of one key (tube size, wall and grade) are packed first-fit decreasing on their long point: sort
 * longest first (ties by id, so the order is stable), put each piece in the first bar where it still fits,
 * open a new bar when none has room. A saw kerf is lost between two consecutive cuts of a bar, so a bar
 * with n pieces uses the sum of the piece lengths plus (n - 1) kerfs; what is left is the drop (offcut).
 * A piece longer than the stock length gets a bar of its own, flagged `oversize` (splice or special order).
 */

export interface NestPiece {
  id: string;
  /** Length to cut, in (the long point). */
  length: number;
  /** Pieces nest together only when their keys are equal (tube size, wall, grade). */
  key: string;
}

export interface NestBar {
  /** Number of the bar within its key, from 1. */
  number: number;
  key: string;
  /** Piece ids in cut order (longest first). */
  pieceIds: string[];
  stockLength: number;
  /** Sum of the piece lengths plus the kerfs between them, in. */
  used: number;
  /** Stock length minus used, in (0 for an oversize piece). */
  drop: number;
  /** A single piece longer than the stock length: splice or special order. */
  oversize: boolean;
}

export function nestPieces(pieces: readonly NestPiece[], stockLength: number, kerf: number): NestBar[] {
  const eps = 1e-9;
  const keys = [...new Set(pieces.map((p) => p.key))].sort();
  const bars: NestBar[] = [];
  for (const key of keys) {
    const group = pieces.filter((p) => p.key === key).sort((a, b) => b.length - a.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const open: NestBar[] = [];
    for (const p of group) {
      if (p.length > stockLength + eps) {
        open.push({ number: 0, key, pieceIds: [p.id], stockLength: p.length, used: p.length, drop: 0, oversize: true });
        continue;
      }
      const bar = open.find((b) => !b.oversize && b.used + kerf + p.length <= b.stockLength + eps);
      if (bar) {
        bar.pieceIds.push(p.id);
        bar.used += kerf + p.length;
        bar.drop = bar.stockLength - bar.used;
      } else open.push({ number: 0, key, pieceIds: [p.id], stockLength, used: p.length, drop: stockLength - p.length, oversize: false });
    }
    open.forEach((b, i) => {
      b.number = i + 1;
    });
    bars.push(...open);
  }
  return bars;
}
