/* Continental Drift — the daily puzzle.

   One puzzle a day, the same for everybody, made from the date (UTC): a random
   world from the day's seed, one goal of four kinds, and where it is. Markers
   ride on their plate, as a real city would. Nothing moves until you move it.

   Kinds:
     range   — raise a mountain range in the marked part of a continent
     port    — bring the sea to an inland city (split the continent and rift it)
     islands — grow an island chain across the marked stretch of ocean
     join    — join two cities across a sea with land (close the ocean)

   Score: fewest moves (each push, stop, split or hotspot is one), then the
   fewest million years. The page keeps the streak; this file only needs sim.js
   and worlds.js and runs inside the worker. */
(function (root) {
'use strict';
const CD = root.CD || (typeof require !== 'undefined' ? require('./sim.js') : null);
const CDW = root.CDW || (typeof require !== 'undefined' ? require('./worlds.js') : null);
const { W, H, N, VX, VY, VZ, RES, DEG } = CD;   // ring radii are in degrees; grid distances are ×RES cells

const KINDS = ['range', 'port', 'islands', 'join'];
const LIMIT = 60;   // Myr
const INFO = {
  range: { title: 'Raise a range', emoji: '⛰️', goal: 'Push plates together so the ground inside the ring rises above 3.5 km.' },
  port: { title: 'Bring the sea', emoji: '⚓', goal: 'This city is far inland. Split its continent and pull it apart until the sea reaches the city.' },
  islands: { title: 'Island chain', emoji: '🌋', goal: 'Grow a chain of volcanic islands at least 700 km long inside the ring.' },
  join: { title: 'Close the sea', emoji: '🌉', goal: 'Join the two cities by land: drive their continents together.' },
};
const TARGET = { range: 3.5, islands: 700 };

const dayKey = (now) => new Date(now == null ? Date.now() : now).toISOString().slice(0, 10);
const dayNum = (key) => Math.floor(Date.parse(key + 'T00:00:00Z') / 86400000);
const keyOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

/** Cells within ang radians of unit vector v. */
function cellsNear(v, ang) {
  const out = [];
  const [lat, lon] = CD.llVec(v);
  const dLat = ang / CD.DEG + 1;
  const j0 = Math.max(0, Math.floor((90 - lat - dLat) * H / 180)), j1 = Math.min(H - 1, Math.ceil((90 - lat + dLat) * H / 180));
  const cosA = Math.cos(ang);
  for (let j = j0; j <= j1; j++) for (let i = 0; i < W; i++) {
    const c = j * W + i;
    if (VX[c] * v[0] + VY[c] * v[1] + VZ[c] * v[2] >= cosA) out.push(c);
  }
  return out;
}
const vecOf = (c) => [VX[c], VY[c], VZ[c]];

/** A marker riding on a plate: where it is now (world cell), or -1 if its crust is gone. */
function markerCell(world, m) {
  let p = world.plates[m.pid];
  if (!p || !p.alive || !p.mask[m.li]) {
    // Split off onto a new plate? A split copies the parent's frame, so the same
    // local cell is the same bit of crust on the plate that split from it.
    const from = (q) => { for (let x = q; x; x = world.plates[x.parent]) if (x.parent === m.pid) return true; return false; };
    const q = world.plates.find(q => q.alive && q.mask[m.li] && from(q));
    if (q) { p = q; m.pid = q.id; }
    else if (p && p.alive) {
      // its crust was used up (a collision ate the coast): move to the nearest crust left on the plate
      const i0 = m.li % W, j0 = (m.li - i0) / W;
      let found = -1;
      for (let r = 1; r <= 6 * RES && found < 0; r++) for (let dj = -r; dj <= r && found < 0; dj++) for (let di = -r; di <= r; di++) {
        const j = j0 + dj; if (j < 0 || j >= H) continue;
        const k = j * W + ((i0 + di) % W + W) % W;
        if (p.mask[k]) { found = k; break; }
      }
      if (found < 0) return -1;
      m.li = found;
    } else return -1;
  }
  return CD.worldOfLocal(p, m.li);
}
function anchor(world, c) { return { pid: world.owner[c], li: world.lidx[c] }; }

/** Make the day's world and puzzle. Returns { world, puzzle }. */
function makeDaily(day) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const seed = CD.hashStr('continental-drift ' + day + ' ' + attempt);
    const rng = CD.mulberry32(seed);
    const kind = KINDS[Math.floor(CD.mulberry32(CD.hashStr('cd-kind ' + day))() * KINDS.length)];
    const world = CD.createWorld(seed);
    CDW.buildRandom(world, seed, { plates: 7 + Math.floor(rng() * 3), land: 0.3 });
    CD.computeElevation(world);
    const pz = place(world, kind, rng);
    if (pz) {
      Object.assign(pz, { day, kind, limit: LIMIT, seed, ...INFO[kind], target: TARGET[kind] });
      // Hold the sea where it starts. A random world isn't in balance: its old
      // floor deepens faster than new ridges make up for, so a free sea would
      // fall hundreds of metres and strand coasts the player is aiming for.
      const sea0 = world.sea;
      world.seaCurve = () => sea0;
      return { world, puzzle: pz };
    }
  }
  return null;
}

function landAt(world, c) { return world.elev[c] - world.sea > 0; }
function contAt(world, c) { const p = world.plates[world.owner[c]]; return p ? p.cont[world.lidx[c]] : 0; }
function distToOther(world, c, maxR) {
  // cells to the nearest cell of another plate (chebyshev on the grid, roughly)
  const o = world.owner[c], i0 = c % W, j0 = (c - i0) / W;
  for (let r = 1; r <= maxR; r++) {
    for (let dj = -r; dj <= r; dj++) {
      const j = j0 + dj; if (j < 0 || j >= H) continue;
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const k = j * W + ((i0 + di) % W + W) % W;
        if (world.owner[k] !== o) return r;
      }
    }
  }
  return 99;
}
function distToSea(world, c, maxR) {
  const i0 = c % W, j0 = (c - i0) / W;
  for (let r = 0; r <= maxR; r++) {
    for (let dj = -r; dj <= r; dj++) {
      const j = j0 + dj; if (j < 0 || j >= H) continue;
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const k = j * W + ((i0 + di) % W + W) % W;
        if (!landAt(world, k)) return r;
      }
    }
  }
  return 99;
}
const midLat = (c) => Math.abs(CD.LATC[c]) < 55;

function place(world, kind, rng) {
  const pick = (ok, tries) => { for (let t = 0; t < (tries || 6000); t++) { const c = Math.floor(rng() * N); if (midLat(c) && ok(c)) return c; } return -1; };
  if (kind === 'range') {
    const c = pick(c => contAt(world, c) > 0.9 && landAt(world, c) && world.elev[c] - world.sea < 1.0 && (() => { const d = distToOther(world, c, 6 * RES); return d >= 2 * RES && d <= 4 * RES; })() && distToSea(world, c, 3 * RES) >= RES);
    if (c < 0) return null;
    // the whole ring must start low
    const near = cellsNear(vecOf(c), 3.5 * DEG);
    if (near.some(k => world.elev[k] - world.sea > 1.6)) return null;
    return { zone: anchor(world, c), radius: 3.5 };
  }
  if (kind === 'port') {
    const c = pick(c => contAt(world, c) > 0.9 && landAt(world, c) && distToSea(world, c, 12 * RES) >= 6 * RES && distToOther(world, c, 12 * RES) >= 4 * RES);
    if (c < 0) return null;
    return { city: anchor(world, c) };
  }
  if (kind === 'islands') {
    const c = pick(c => contAt(world, c) < 0.1 && distToSea(world, c, 0) === 0 && distToOther(world, c, 8 * RES) >= 5 * RES && distToSea(world, c, 0) === 0 && (() => { for (const k of cellsNear(vecOf(c), 9 * DEG)) if (landAt(world, k)) return false; return true; })());
    if (c < 0) return null;
    return { zone: anchor(world, c), radius: 6.5 };
  }
  if (kind === 'join') {
    // two coastal cities on different plates facing each other across 3-7 cells of sea
    // pick from the coastal cells (a small share of the grid, smaller the finer it is)
    const coast = [];
    for (let c = 0; c < N; c++) if (midLat(c) && landAt(world, c) && contAt(world, c) >= 0.9 && distToSea(world, c, 1) === 1) coast.push(c);
    if (!coast.length) return null;
    for (let t = 0; t < 4000; t++) {
      const a = coast[Math.floor(rng() * coast.length)];
      const va = vecOf(a);
      const ang = rng() * Math.PI * 2;
      const [lat, lon] = CD.llVec(va);
      for (let d = 3; d <= 8; d++) {
        const b = CD.cellLL(lat + Math.sin(ang) * d, lon + Math.cos(ang) * d / Math.max(0.3, Math.cos(lat * CD.DEG)));
        if (world.owner[b] === world.owner[a] || contAt(world, b) < 0.9 || !landAt(world, b)) continue;
        const g = seaGap(world, a, b, 9 * RES);
        if (g < 2 * RES || g > 8 * RES) continue;
        return { city: anchor(world, a), city2: anchor(world, b) };
      }
    }
    return null;
  }
  return null;
}

/** Fewest sea cells on any path from a to b (0-1 BFS: land is free, sea costs one). */
const GAP = { dist: null, dq: null, seen: null };
function seaGap(world, a, b, maxCost) {
  maxCost = maxCost || 40 * RES;
  // buffers are kept between calls; only the cells reached are reset afterwards
  if (!GAP.dist) { GAP.dist = new Int16Array(N).fill(32767); GAP.dq = new Int32Array(N * 2); GAP.seen = new Int32Array(N); }
  const { dist, dq, seen } = GAP;
  let ns = 0, h = N, t = N, found = 99;
  dist[a] = 0; dq[t++] = a; seen[ns++] = a;
  const sea = world.sea, e = world.elev;
  while (h < t) {
    const c = dq[h++];
    if (c === b) { found = dist[c]; break; }
    const i = c % W, j = (c - i) / W;
    for (let n = 0; n < 4; n++) {
      const k = n === 0 ? (j > 0 ? c - W : -1) : n === 1 ? (j < H - 1 ? c + W : -1) : n === 2 ? j * W + (i + 1) % W : j * W + (i + W - 1) % W;
      if (k < 0) continue;
      const w = e[k] > sea ? 0 : 1, nd = dist[c] + w;
      if (nd < dist[k] && nd <= maxCost) {
        if (dist[k] === 32767) seen[ns++] = k;
        dist[k] = nd; if (w) dq[t++] = k; else dq[--h] = k;
      }
    }
  }
  for (let m = 0; m < ns; m++) dist[seen[m]] = 32767;
  return found;
}

/** How the puzzle stands now. */
function check(world, pz) {
  const out = { done: false, value: 0, text: '' };
  if (pz.kind === 'range') {
    const c = markerCell(world, pz.zone);
    if (c < 0) { out.text = 'The marked crust has gone'; return out; }
    let best = -99;
    for (const k of cellsNear(vecOf(c), pz.radius * DEG)) best = Math.max(best, world.elev[k] - world.sea);
    out.value = best; out.done = best >= pz.target;
    out.text = `Highest ground in the ring: ${(Math.max(0, best) * 1000).toFixed(0)} m of ${pz.target * 1000} m`;
    out.frac = Math.max(0, Math.min(1, best / pz.target));
  } else if (pz.kind === 'port') {
    const c = markerCell(world, pz.city);
    if (c < 0) { out.text = 'The city has gone under'; out.done = true; return out; }
    const d = distToSea(world, c, 14 * RES);
    // within ~220 km: a rifted margin keeps a strip of land a hundred km or two wide
    out.value = d; out.done = d <= 2 * RES;
    out.text = d <= 2 * RES ? 'The sea has reached the city' : (d > 14 * RES ? 'The sea is over 1,500 km away' : `The sea is about ${(d * CD.CELL_KM).toFixed(0)} km away`);
    out.frac = Math.max(0, Math.min(1, 1 - (d - 2 * RES) / (pz.d0 || 8 * RES)));
    if (pz.d0 == null) pz.d0 = Math.max(2, d - 2 * RES);
  } else if (pz.kind === 'islands') {
    const c = markerCell(world, pz.zone);
    if (c < 0) { out.text = 'The marked sea floor has gone'; return out; }
    const isl = [];
    for (const k of cellsNear(vecOf(c), pz.radius * DEG)) if (world.elev[k] > world.sea && contAt(world, k) < 0.5) isl.push(vecOf(k));
    let span = 0;
    for (let a = 0; a < isl.length; a++) for (let b = a + 1; b < isl.length; b++) span = Math.max(span, Math.acos(Math.min(1, CD.dot(isl[a], isl[b]))));
    const km = isl.length ? span * CD.R_KM + CD.CELL_KM : 0;
    out.value = km; out.done = km >= pz.target;
    out.text = isl.length ? `Island chain: ${km.toFixed(0)} km of ${pz.target} km` : 'No islands in the ring yet';
    out.frac = Math.min(1, km / pz.target);
  } else if (pz.kind === 'join') {
    const a = markerCell(world, pz.city), b = markerCell(world, pz.city2);
    if (a < 0 || b < 0) { out.text = 'A city has gone'; return out; }
    const g = seaGap(world, a, b);
    out.value = g; out.done = g === 0;
    out.text = g === 0 ? 'Joined by land' : `Sea between them: about ${g > 30 * RES ? 'over 3,000' : (g * CD.CELL_KM).toFixed(0)} km`;
    if (pz.g0 == null) pz.g0 = Math.max(1, g);
    out.frac = Math.max(0, Math.min(1, 1 - g / pz.g0));
  }
  return out;
}

/** Where to draw the markers now: [{kind, lat, lon, radius?}]. */
function markers(world, pz) {
  const out = [];
  const add = (m, type, radius) => { const c = markerCell(world, m); if (c >= 0) out.push({ type, lat: CD.LATC[c], lon: CD.LONC[c], radius }); };
  if (pz.zone) add(pz.zone, 'zone', pz.radius);
  if (pz.city) add(pz.city, 'city');
  if (pz.city2) add(pz.city2, 'city');
  return out;
}

/** Share line: the day, the kind, moves and time. Never where or how. */
function shareText(pz, res, streak, url) {
  const bar = '🟩'.repeat(Math.min(10, Math.max(1, Math.round(res.myr / 6)))) ;
  return [
    `Continental Drift · ${pz.day}`,
    `${pz.emoji} ${pz.title}: done in ${res.moves} move${res.moves === 1 ? '' : 's'}, ${Math.round(res.myr)} million years`,
    bar,
    streak > 1 ? `🔥 ${streak}-day streak` : '',
    url || '',
  ].filter(Boolean).join('\n');
}

const api = { KINDS, INFO, LIMIT, dayKey, dayNum, keyOf, makeDaily, check, markers, shareText, cellsNear, seaGap };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CDDaily = api;
})(typeof self !== 'undefined' ? self : this);
