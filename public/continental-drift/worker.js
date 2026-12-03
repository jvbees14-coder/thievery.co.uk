/* Continental Drift — the simulation runs here, off the page's thread, so the
   map stays smooth on a phone while the plates work. The page asks for a few
   steps at a time and gets back a snapshot to draw; edits (push, split,
   hotspots) come in as messages. */
importScripts('sim.js', 'worlds.js', 'daily.js');

let world = null, mode = 'sandbox', puzzle = null, daily = null;
let quakeSent = 0;

function load(msg) {
  world = CD.createWorld(msg.seed || 1);
  mode = msg.scene === 'history' ? 'history' : msg.scene === 'daily' ? 'daily' : 'sandbox';
  puzzle = null; daily = null;
  if (msg.scene === 'earth') CDW.buildEarthToday(world);
  else if (msg.scene === 'history') CDW.buildHistory(world);
  else if (msg.scene === 'pangaea') CDW.buildPangaea(world);
  else if (msg.scene === 'daily') {
    const r = CDDaily.makeDaily(msg.day);
    if (!r) {
      // shouldn't happen, but never leave the page waiting
      CDW.buildRandom(world, msg.seed || 1, { moving: true }); mode = 'sandbox';
      postMessage({ type: 'note', text: 'Today’s puzzle couldn’t be made, so here’s a random world.', bad: true });
    } else {
      world = r.world; puzzle = r.puzzle;
      daily = { moves: 0, startT: world.t, done: false, failed: false, result: null };
    }
  } else CDW.buildRandom(world, msg.seed || 1, { moving: true });
  if (msg.seaShift) CD.setSeaShift(world, msg.seaShift);
  quakeSent = world.quakes.length;
  CD.computeElevation(world);
  post(true);
}

function plateInfo() {
  return world.plates.map(p => ({ id: p.id, name: p.name, hue: p.hue, alive: p.alive, w: p.w, area: p.area, contArea: p.contArea, speed: CD.plateSpeedCm(p) }));
}

function post(full, stepMs) {
  const elev = new Float32Array(world.elev);
  const owner = new Int16Array(world.owner);
  const btype = new Uint8Array(world.btype);
  const arc = new Uint8Array(CD.N);
  for (let c = 0; c < CD.N; c++) arc[c] = world.arcAct[c] > 0.15 ? 1 : 0;
  const newQ = world.quakes.filter(q => q._sent !== true);
  for (const q of newQ) q._sent = true;
  let check = null, marks = null;
  if (puzzle) {
    marks = CDDaily.markers(world, puzzle);
    check = CDDaily.check(world, puzzle);
    const myr = world.t - daily.startT;
    if (!daily.done && !daily.failed) {
      if (check.done) { daily.done = true; daily.result = { moves: daily.moves, myr }; }
      else if (myr >= puzzle.limit) daily.failed = true;
    }
  }
  const msg = {
    type: 'frame', t: world.t, sea: world.sea, elev, owner, btype, arc,
    plates: plateInfo(), hotspots: world.hotspots.map(h => ({ lat: h.lat, lon: h.lon, name: h.name })),
    quakes: newQ.map(q => ({ lat: q.lat, lon: q.lon, M: q.M, type: q.type, t: q.t })),
    quakeCount: world.quakeCount, biggest: world.biggest && { M: world.biggest.M, type: world.biggest.type, t: world.biggest.t },
    stepMs: stepMs || 0, mode, kinematic: !!world.kinematic, seaShift: world.seaShiftM,
    history: world.history ? { eras: world.history.eras, start: world.history.start, end: world.history.end } : null,
    puzzle: puzzle && full ? puzzle : undefined, puzzleOn: !!puzzle, check, marks, daily,
  };
  postMessage(msg, [elev.buffer, owner.buffer, btype.buffer, arc.buffer]);
}

function cellVec(lat, lon) { return CD.vecLL(lat, lon); }
function move() { if (daily && !daily.done && !daily.failed) daily.moves++; }

onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') return load(m);
    if (!world) return;
    if (m.type === 'run') {
      const dt = m.dt || 1;
      let n = m.steps | 0;
      // history stops at its end, with a shorter last step if need be
      const end = mode === 'history' && world.history ? world.history.end : Infinity;
      if (world.t + n * dt > end) n = Math.max(0, Math.ceil((end - world.t) / dt - 1e-6));
      // the daily clock starts with the player's first move
      if (daily && (daily.done || daily.failed || !daily.moves)) n = 0;
      const t0 = performance.now();
      for (let k = 0; k < n; k++) CD.step(world, Math.min(dt, end - world.t));
      if (!n) CD.computeElevation(world);
      post(false, n ? (performance.now() - t0) / n : 0);
    } else if (m.type === 'ff') {
      // fast-forward (history jumps): the same 1 Myr steps as normal play (the
      // model splits them when a plate moves fast), with progress as we go
      const dt = 1;
      const target = m.to;
      while (world.t < target - 1e-6) {
        CD.step(world, Math.min(dt, target - world.t));
        if (world.steps % 12 === 0) postMessage({ type: 'progress', t: world.t, from: m.from, to: target });
      }
      // don't replay the skipped years' earthquakes all at once
      for (const q of world.quakes) if (q.t < world.t - 1) q._sent = true;
      post(false);
    } else if (m.type === 'push') {
      CD.pushPlate(world, m.pid, m.r, m.d, m.speed); move(); post(false);
    } else if (m.type === 'stop') {
      CD.stopPlate(world, m.pid); move(); post(false);
    } else if (m.type === 'stopAll') {
      for (const p of world.plates) p.w = [0, 0, 0]; move(); post(false);
    } else if (m.type === 'split') {
      const r = CD.splitPlate(world, m.a, m.b, m.spread || 25);
      if (typeof r === 'string') postMessage({ type: 'note', text: r, bad: true });
      else { move(); postMessage({ type: 'split', id: r.id }); }
      post(false);
    } else if (m.type === 'hotspot') {
      const v = cellVec(m.lat, m.lon);
      const i = world.hotspots.findIndex(h => CD.dot(cellVec(h.lat, h.lon), v) > Math.cos(3.2 * CD.DEG));
      if (i >= 0) { world.hotspots.splice(i, 1); postMessage({ type: 'note', text: 'Hotspot removed' }); }
      else if (world.hotspots.length >= 16) { postMessage({ type: 'note', text: 'That’s plenty of hotspots. Tap one to remove it.', bad: true }); return post(false); }
      else { CD.addHotspot(world, m.lat, m.lon, 'Your hotspot'); postMessage({ type: 'note', text: 'Mantle plume placed: whatever drifts over it gets a volcano' }); }
      move(); post(false);
    } else if (m.type === 'sea') {
      CD.setSeaShift(world, m.m); CD.computeElevation(world); post(false);
    } else if (m.type === 'release') {
      // history → sandbox from here: plates keep their current motion
      world.kinematic = null; world.history = null; world.seaCurve = null; mode = 'sandbox';
      CD.setWaterForSea(world, world.sea);
      post(false);
    } else if (m.type === 'inspect') {
      const info = CD.inspect(world, CD.cellLL(m.lat, m.lon));
      postMessage({ type: 'inspect', id: m.id, info: info && { ...info, plate: { id: info.plate.id, name: info.plate.name, hue: info.plate.hue, speed: CD.plateSpeedCm(info.plate) } } });
    }
  } catch (err) {
    postMessage({ type: 'error', text: String(err && err.stack || err) });
  }
};
