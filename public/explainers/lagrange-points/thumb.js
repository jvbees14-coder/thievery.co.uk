// How Lagrange points work: the index card's picture. A star and a planet
// seen turning together, the five points marked, and small bodies circling
// slowly at L4 and L5.

import { TOKENS } from '../shared/draw.js';
import { lagrangePoints } from './art.js';

export const colours = TOKENS;
const MU = 0.02;
const L = lagrangePoints(MU);

export function thumb(ctx, w, h, t, col) {
  const D = Math.min(w, h) * 0.36, cx = w * 0.46, cy = h / 2;
  const at = (x, y) => [cx + x * D, cy - y * D];
  ctx.strokeStyle = col.separator; ctx.lineWidth = 1; ctx.setLineDash([3, 5]);
  ctx.beginPath(); ctx.arc(...at(-MU, 0), D, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = col.accent;
  ctx.beginPath(); ctx.arc(...at(-MU, 0), Math.max(5, h * 0.05), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = col['hiw-ink-1'];
  ctx.beginPath(); ctx.arc(...at(1 - MU, 0), Math.max(3, h * 0.025), 0, Math.PI * 2); ctx.fill();
  const r = Math.max(2.5, h * 0.022);
  for (const [name, [x, y]] of Object.entries(L)) {
    const [px, py] = at(x, y);
    ctx.strokeStyle = col.label; ctx.lineWidth = Math.max(1.2, h * 0.008);
    ctx.beginPath(); ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath(); ctx.stroke();
    if (name === 'L4' || name === 'L5') {
      ctx.fillStyle = col['hiw-ink-3'];
      for (let i = 0; i < 6; i++) {
        const a = t * 0.6 + i * 1.05, rr = D * (0.06 + 0.03 * (i % 3));
        ctx.beginPath(); ctx.arc(px + Math.cos(a) * rr, py + Math.sin(a) * rr * 0.6, Math.max(1.2, h * 0.01), 0, Math.PI * 2); ctx.fill();
      }
    }
  }
}
