// ---------------------------------------------------------------------------
// How Lagrange points work: the scene.
//
// Chapters hill, points and trojans are the restricted three-body problem in
// the frame that turns with the planet (art.js): a star, a planet, and small
// bodies too light to pull back. hill puts a moon round the planet at a chosen
// share of its Hill radius; points draws the landscape and the five points;
// trojans fills L4 and L5 with asteroids and lets the planet's mass be set.
// roche is a moon of rubble swinging past a planet, held together until it
// comes inside the Roche limit, then let go piece by piece.
// ---------------------------------------------------------------------------

import { mount, fmt, alpha, TAU } from '../engine.js';
import { label, setFace, TOKENS, rgba } from '../shared/draw.js';
import { rk4, lagrangePoints, landscape } from './art.js';

const st = {
  mu: 0.001, moon: null, moonOut: 0.4, lost: false,
  swarm: [], land: null, landKey: '',
  roche: null, peri: 1.9,
  readout: null,
};
const SIM = TAU / 7;                 // one turn of the planet every 7 seconds of watching

// --- the turning frame -----------------------------------------------------------

function frame(w, h) {
  const D = Math.min(w * 0.4, (h - 80) * 0.44);
  return { D, cx: w * 0.48, cy: 56 + (h - 56) / 2 };
}
const scr = (f, x, y) => [f.cx + x * f.D, f.cy - y * f.D];

function bodiesDrawn(ctx, f, col, bg, mu) {
  const [sx, sy] = scr(f, -mu, 0), [px, py] = scr(f, 1 - mu, 0);
  ctx.fillStyle = col.accent;
  ctx.beginPath(); ctx.arc(sx, sy, 9, 0, TAU); ctx.fill();
  ctx.fillStyle = col['hiw-ink-1'];
  ctx.beginPath(); ctx.arc(px, py, 5, 0, TAU); ctx.fill();
  label(ctx, 'Star', sx, sy + 20, col['label-secondary'], bg, { size: 11, align: 'center' });
  label(ctx, 'Planet', px, py + 18, col['label-secondary'], bg, { size: 11, align: 'center' });
}

function step(list, dt, mu, h = 0.002) {
  let t = dt * SIM;
  while (t > 1e-9) {
    const k = Math.min(h, t);
    for (const p of list) if (!p.gone) rk4(p.s, k, mu);
    t -= k;
  }
}

// --- chapter 1: the moon zone ------------------------------------------------------

function newMoon() {
  const mu = st.mu, hill = Math.cbrt(mu / 3), d = hill * st.moonOut;
  // A round orbit around the planet, seen from the turning frame.
  const v = Math.sqrt(mu / d) - d;
  st.moon = { s: [1 - mu + d, 0, 0, v], trail: [] };
  st.lost = false;
}

function drawHill(ctx, f, col, bg, dt, api) {
  const mu = st.mu, hill = Math.cbrt(mu / 3);
  bodiesDrawn(ctx, f, col, bg, mu);
  const [px, py] = scr(f, 1 - mu, 0);
  ctx.strokeStyle = alpha(col['hiw-ink-1'], 0.7);
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.arc(px, py, hill * f.D, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'Hill sphere', px, py - hill * f.D - 10, col['hiw-ink-1'], bg, { size: 11, align: 'center' });
  if (!st.moon) newMoon();
  const m = st.moon;
  if (api.playing && api.motion) step([m], dt, mu, 0.0005);
  const [mx, my] = scr(f, m.s[0], m.s[1]);
  m.trail.push(mx, my);
  if (m.trail.length > 600) m.trail.splice(0, 2);
  ctx.strokeStyle = alpha(col['hiw-ink-2'], 0.6); ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < m.trail.length; i += 2) (i ? ctx.lineTo(m.trail[i], m.trail[i + 1]) : ctx.moveTo(m.trail[i], m.trail[i + 1]));
  ctx.stroke();
  ctx.fillStyle = col['hiw-ink-2'];
  ctx.beginPath(); ctx.arc(mx, my, 3.5, 0, TAU); ctx.fill();
  const away = Math.hypot(m.s[0] - (1 - mu), m.s[1]) / hill;
  if (!st.lost && away > 1.6) { st.lost = true; api.status('Gone: past the edge of the Hill sphere, the star took the moon.'); }
  st.readout?.set('hill', `${fmt(hill * 100, 1)}% of the way to the star`);
  st.readout?.set('moon', `${fmt(away, 2)} × the Hill radius`);
}

// --- chapter 2: the five points -------------------------------------------------------

function drawPoints(ctx, f, col, bg, w, h) {
  const mu = st.mu;
  const key = `${mu}:${w}x${h}:${col['hiw-ink-1']}`;
  if (st.landKey !== key) {
    const S = 3, iw = Math.ceil(w / S), ih = Math.ceil(h / S);
    const inks = [rgba(col['hiw-ink-1']), rgba(col['hiw-ink-4'])];
    const img = landscape(iw, ih, mu, (i, j) => [((i * S) - f.cx) / f.D, (f.cy - j * S) / f.D], inks);
    const c = document.createElement('canvas'); c.width = iw; c.height = ih;
    c.getContext('2d').putImageData(img, 0, 0);
    st.land = c; st.landKey = key;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(st.land, 0, 0, w, h);
  bodiesDrawn(ctx, f, col, bg, mu);
  const L = lagrangePoints(mu);
  for (const [name, [x, y]] of Object.entries(L)) {
    const [qx, qy] = scr(f, x, y);
    ctx.strokeStyle = col.label; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(qx, qy - 5); ctx.lineTo(qx + 5, qy); ctx.lineTo(qx, qy + 5); ctx.lineTo(qx - 5, qy); ctx.closePath(); ctx.stroke();
    label(ctx, name, qx + 8, qy - 9, col.label, bg, { size: 12 });
  }
  st.readout?.set('l1', `${fmt((1 - mu - L.L1[0]) * 100, 1)}% of the way in`);
  st.readout?.set('l4', '60° ahead and behind');
}

// --- chapter 3: Trojans -----------------------------------------------------------------

function newSwarm() {
  const mu = st.mu, L = lagrangePoints(mu);
  st.swarm = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (const p of [L.L4, L.L5]) {
    for (let i = 0; i < 22; i++) st.swarm.push({ s: [p[0] + rnd() * 0.06, p[1] + rnd() * 0.06, 0, 0], gone: false });
  }
}

function drawTrojans(ctx, f, col, bg, dt, api, w, h) {
  const mu = st.mu;
  bodiesDrawn(ctx, f, col, bg, mu);
  // The planet's path in the turning frame is the whole circle the swarms share.
  ctx.strokeStyle = alpha(col['label-tertiary'], 0.5); ctx.setLineDash([3, 6]);
  ctx.beginPath(); ctx.arc(...scr(f, -mu, 0), f.D, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
  if (api.playing && api.motion) step(st.swarm, dt, mu);
  let near = 0;
  const L = lagrangePoints(mu);
  for (const p of st.swarm) {
    if (p.gone) continue;
    if (Math.hypot(p.s[0], p.s[1]) > 2.5) { p.gone = true; continue; }
    const [x, y] = scr(f, p.s[0], p.s[1]);
    if (x < -10 || y < -10 || x > w + 10 || y > h + 10) continue;
    ctx.fillStyle = col['hiw-ink-3'];
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, TAU); ctx.fill();
    if (Math.min(Math.hypot(p.s[0] - L.L4[0], p.s[1] - L.L4[1]), Math.hypot(p.s[0] - L.L5[0], p.s[1] - L.L5[1])) < 0.35) near++;
  }
  for (const n of ['L4', 'L5']) { const [qx, qy] = scr(f, ...L[n]); label(ctx, n, qx + 10, qy, col.label, bg, { size: 12 }); }
  st.readout?.set('ratio', `${fmt(1 / mu - 1)} times`);
  st.readout?.set('near', `${near} of ${st.swarm.length}`);
}

// --- chapter 4: the Roche limit ------------------------------------------------------------

const ROCHE = 2.44;                  // planet radii, for a moon as dense as its planet
function newRoche() {
  const Q = 9, q = st.peri, a = (q + Q) / 2;
  const v = Math.sqrt(2 / Q - 1 / a);      // GM = 1, distances in planet radii
  const offs = [];
  for (let i = 0; i < 26; i++) { const r = 0.22 * Math.sqrt((i + 0.5) / 26), t = i * 2.39996; offs.push([Math.cos(t) * r, Math.sin(t) * r]); }
  st.roche = { c: [Q, 0, 0, v], offs, free: null, torn: false, trail: [] };
}
function kepler(p, h) {
  // Leapfrog under the planet's gravity alone (GM = 1).
  const r3 = Math.pow(p[0] * p[0] + p[1] * p[1], 1.5);
  p[2] -= p[0] / r3 * h / 2; p[3] -= p[1] / r3 * h / 2;
  p[0] += p[2] * h; p[1] += p[3] * h;
  const s3 = Math.pow(p[0] * p[0] + p[1] * p[1], 1.5);
  p[2] -= p[0] / s3 * h / 2; p[3] -= p[1] / s3 * h / 2;
}
function drawRoche(ctx, w, h, col, bg, dt, api) {
  const R = st.roche;
  const scale = Math.min(w * 0.42, (h - 80) * 0.46) / 9.5, cx = w * 0.62, cy = 56 + (h - 56) / 2;
  const at = (x, y) => [cx + x * scale, cy - y * scale];
  ctx.fillStyle = col['hiw-ink-1'];
  ctx.beginPath(); ctx.arc(cx, cy, scale, 0, TAU); ctx.fill();
  ctx.strokeStyle = alpha(col.danger, 0.7); ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.arc(cx, cy, ROCHE * scale, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
  label(ctx, 'Roche limit', cx, cy - ROCHE * scale - 10, col.danger, bg, { size: 11, align: 'center' });
  if (api.playing && api.motion) {
    let t = dt * 4;
    while (t > 1e-9) {
      const k = Math.min(0.01, t);
      if (!R.torn) {
        kepler(R.c, k);
        if (Math.hypot(R.c[0], R.c[1]) < ROCHE) {
          // Inside the limit the planet's pull across the moon beats the moon's own:
          // every piece goes its own way, moving as the moon was, turning with it.
          R.torn = true;
          const w0 = (R.c[0] * R.c[3] - R.c[1] * R.c[2]) / (R.c[0] * R.c[0] + R.c[1] * R.c[1]);
          R.free = R.offs.map(([ox, oy]) => [R.c[0] + ox, R.c[1] + oy, R.c[2] - w0 * oy, R.c[3] + w0 * ox]);
          api.status('Torn apart: inside the Roche limit the planet pulls the near side harder than the moon can hold it.');
        }
      } else {
        for (const p of R.free) if (Math.hypot(p[0], p[1]) > 1) kepler(p, k);
      }
      t -= k;
    }
  }
  const pts = R.torn ? R.free.map(p => [p[0], p[1]]) : R.offs.map(([ox, oy]) => [R.c[0] + ox, R.c[1] + oy]);
  ctx.fillStyle = col['hiw-ink-2'];
  for (const [x, y] of pts) { const [sx, sy] = at(x, y); ctx.beginPath(); ctx.arc(sx, sy, 2.2, 0, TAU); ctx.fill(); }
  st.readout?.set('peri', `${fmt(st.peri, 2)} × the planet's radius`);
  st.readout?.set('limit', `${fmt(ROCHE, 2)} × the planet's radius`);
}

// --- the frame and the chapters ------------------------------------------------------------

function draw(ctx, fr, api) {
  const col = api.colours;
  setFace(col['font-text']);
  const { w, h, dt } = fr;
  const bg = col['hiw-scene-bg'];
  const ch = api.chapter;
  if (ch === 'roche') { drawRoche(ctx, w, h, col, bg, dt, api); return api.playing && api.motion; }
  const f = frame(w, h);
  if (ch === 'hill') drawHill(ctx, f, col, bg, dt, api);
  else if (ch === 'points') { drawPoints(ctx, f, col, bg, w, h); return false; }
  else drawTrojans(ctx, f, col, bg, dt, api, w, h);
  return api.playing && api.motion;
}

const MASSES = [0.0001, 0.001, 0.01, 0.03, 0.05];
const massName = (mu) => `1 part in ${fmt(1 / mu)}`;

function chapter(id, api) {
  const ui = api.controls();
  api.status('');
  api.note({ hill: 'Seen turning with the planet', points: 'The landscape, seen turning with the planet', trojans: 'Seen turning with the planet', roche: 'A moon as dense as its planet' }[id]);
  if (id === 'hill') {
    st.mu = 0.01;
    ui.slider({ label: 'Moon\'s distance', min: 0.2, max: 1.4, step: 0.05, value: st.moonOut, format: (v) => `${fmt(v, 2)} × Hill radius`, onInput(v) { st.moonOut = v; newMoon(); api.status(''); api.invalidate(); } });
    ui.button({ label: 'Start again', onClick() { newMoon(); api.status(''); api.invalidate(); } });
    newMoon();
    st.readout = api.readout([{ key: 'hill', label: 'Hill radius' }, { key: 'moon', label: 'Moon is at' }]);
  } else if (id === 'points') {
    st.mu = 0.03;
    ui.slider({ label: 'Planet\'s share of the mass', min: 0, max: MASSES.length - 1, value: MASSES.indexOf(0.03), format: (i) => massName(MASSES[i]), onInput(i) { st.mu = MASSES[i]; api.invalidate(); } });
    st.readout = api.readout([{ key: 'l1', label: 'L1 from the planet' }, { key: 'l4', label: 'L4 and L5' }]);
  } else if (id === 'trojans') {
    st.mu = 0.001;
    ui.slider({ label: 'Planet\'s share of the mass', min: 0, max: MASSES.length - 1, value: 1, format: (i) => massName(MASSES[i]), onInput(i) { st.mu = MASSES[i]; newSwarm(); api.status(st.mu > 1 / 25.96 ? 'Heavier than the limit: watch the swarms.' : ''); api.invalidate(); } });
    ui.button({ label: 'Start again', onClick() { newSwarm(); api.invalidate(); } });
    newSwarm();
    st.readout = api.readout([{ key: 'ratio', label: 'Star outweighs planet' }, { key: 'near', label: 'Still near L4 or L5' }]);
  } else {
    ui.slider({ label: 'Closest approach', min: 1.4, max: 4, step: 0.1, value: st.peri, format: (v) => `${fmt(v, 1)} × radius`, onInput(v) { st.peri = v; newRoche(); api.status(''); api.invalidate(); } });
    ui.button({ label: 'Send it again', onClick() { newRoche(); api.status(''); api.invalidate(); } });
    newRoche();
    st.readout = api.readout([{ key: 'peri', label: 'Closest approach' }, { key: 'limit', label: 'Roche limit' }]);
  }
  api.invalidate();
}

mount({ colours: TOKENS, chapter, draw });
