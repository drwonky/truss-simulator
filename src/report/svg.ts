/**
 * DrawCommands (y down) as an SVG string: for the in-app preview of the shop drawing. Pure, no DOM.
 * Draw order follows the layers, like the PDF; text is escaped.
 */
import type { DrawCommand } from '@/viz/types';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v: number): string => String(Math.round(v * 100) / 100);

export function commandsToSvg(commands: readonly DrawCommand[], width: number, height: number): string {
  const ordered = commands.map((c, i) => ({ c, i })).sort((a, b) => a.c.layer - b.c.layer || a.i - b.i);
  const parts: string[] = [];
  for (const { c } of ordered) {
    if (c.kind === 'stroke') {
      if (c.points.length < 2) continue;
      const pts = c.points.map((p) => `${num(p.x)},${num(p.y)}`).join(' ');
      parts.push(`<polyline points="${pts}" fill="none" stroke="${esc(c.color)}" stroke-width="${num(Math.max(0.2, c.width))}" stroke-linecap="round" stroke-linejoin="round"${c.alpha < 1 ? ` stroke-opacity="${c.alpha}"` : ''}/>`);
    } else if (c.kind === 'fill') {
      if (c.polygon.length < 3) continue;
      const pts = c.polygon.map((p) => `${num(p.x)},${num(p.y)}`).join(' ');
      parts.push(`<polygon points="${pts}" fill="${esc(c.color)}"${c.alpha < 1 ? ` fill-opacity="${c.alpha}"` : ''}/>`);
    } else {
      if (c.text === '') continue;
      const anchor = c.align === 'left' ? 'start' : c.align === 'right' ? 'end' : 'middle';
      const rot = Math.abs(c.rotation) > 1e-6 ? ` transform="rotate(${num((c.rotation * 180) / Math.PI)} ${num(c.at.x)} ${num(c.at.y)})"` : '';
      parts.push(`<text x="${num(c.at.x)}" y="${num(c.at.y)}" dy="0.35em" font-size="${num(c.size)}" fill="${esc(c.color)}" text-anchor="${anchor}" font-family="Helvetica, Arial, sans-serif"${rot}>${esc(c.text)}</text>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Shop drawing, assembly elevation"><rect width="${width}" height="${height}" fill="#ffffff"/>${parts.join('')}</svg>`;
}
