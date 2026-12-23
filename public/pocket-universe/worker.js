/* Pocket Universe — the physics on a thread of its own.

   The page draws; this steps. It loads the same physics.js the page uses, so
   a body here moves exactly as it would there. Each frame the page asks for
   so much simulated time, and the answer comes back as the new state while
   the page is already drawing the last one, so the two overlap instead of
   taking turns. Physics keeps the same time budget it has on the page.

   Messages in:
     load     the page's universe as it stands (after anything the player did)
     advance  step this much simulated time, within this many milliseconds
   Message out:
     state    the bodies, the new trail points, and what happened on the way
              (impacts, rings, lines of text, merges and break-ups), which the
              page turns into sound and pictures. */

importScripts('physics.js');

const COLS = 9; // id, m, x, y, vx, vy, hue, tint, flags (as the page's snapshots)
let events = [];

Object.assign(hooks, {
  impact(energy, total, small, x, y, blackHole, starHit) { events.push(['impact', energy, total, small, x, y, blackHole, starHit]); },
  effect(e) { events.push(['effect', e.x, e.y, e.r0, e.color, e.size]); },
  flash(text) { events.push(['flash', text]); },
  merging(a, b) { events.push(['merging', a.id, b.id]); },
  shredded(s) { events.push(['shredded', s.id]); },
  replaced(from, to) { events.push(['replaced', from.id, to.id]); },
});

const flagsOf = (b) => (b.bh ? 1 : 0) | (b.comet ? 2 : 0) | (b.debris ? 4 : 0) | (b.noTidal ? 8 : 0) | (b.mine ? 16 : 0) | (b.target ? 32 : 0) | (b.frozen ? 64 : 0);

function rows() {
  const a = new Float64Array(bodies.length * COLS);
  bodies.forEach((b, i) => {
    const o = i * COLS, [vx, vy] = motionOf(b);
    a[o] = b.id; a[o + 1] = b.m; a[o + 2] = b.x; a[o + 3] = b.y; a[o + 4] = vx; a[o + 5] = vy; a[o + 6] = b.hue;
    a[o + 7] = b.tint ? packRGB(b.tint) : -1;
    a[o + 8] = flagsOf(b);
  });
  return a;
}

function load(m) {
  const a = m.rows, list = [];
  for (let o = 0; o < a.length; o += COLS) {
    const f = a[o + 8];
    list.push(makeBody(a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 1], {
      id: a[o], hue: a[o + 6], tint: a[o + 7] >= 0 ? unpackRGB(a[o + 7]) : null,
      bh: !!(f & 1), comet: !!(f & 2), debris: !!(f & 4), noTidal: !!(f & 8), mine: !!(f & 16), target: !!(f & 32), frozen: !!(f & 64),
    }));
  }
  bodies = list;
  simTime = m.simTime; nextId = m.nextId; merges = m.merges;
  spawnQueue = [];
  trailLast.clear();
  computeAcc();
}

/* Trail points are laid down here, between steps, by the same rule the page
   uses on its own: a point when a body has moved a couple of screen pixels,
   or a while has passed. Only new points are sent; the page keeps the rest. */
const trailLast = new Map();
function recordTrailPoints(out, now, zoom, life) {
  const minD2 = (2 / zoom) * (2 / zoom), maxGap = life / 24;
  for (const b of bodies) {
    const l = trailLast.get(b.id);
    if (l) {
      const dx = b.x - l[0], dy = b.y - l[1];
      if (dx * dx + dy * dy < minD2 && now - l[2] < maxGap) continue;
    }
    out.push(b.id, b.x, b.y, now);
    trailLast.set(b.id, [b.x, b.y, now]);
  }
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'load') { load(m); return; }
  if (m.type !== 'advance') return;
  const t0 = performance.now();
  events = [];
  const trail = [];
  let todo = m.want, done = 0, steps = 0;
  while (todo > 1e-9) {
    const h = Math.min(stepSize(), todo);
    step(h);
    steps++;
    todo -= h; done += h;
    if (m.trails) recordTrailPoints(trail, simTime + done, m.zoom, m.life);
    if (performance.now() - t0 > m.budget) break;
  }
  simTime += done;
  tidalCheck(done);
  cull(bodies.find(b => b.id === m.followId));
  if (trailLast.size > bodies.length) {
    const alive = new Set(bodies.map(b => b.id));
    for (const id of trailLast.keys()) if (!alive.has(id)) trailLast.delete(id);
  }
  const r = rows(), t = Float64Array.from(trail);
  postMessage({ type: 'state', epoch: m.epoch, want: m.want, done, steps, simTime, nextId, merges, rows: r, trail: t, events, ms: performance.now() - t0 }, [r.buffer, t.buffer]);
};
