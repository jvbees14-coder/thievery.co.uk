/* Pocket Universe — the daily puzzle.

   One puzzle a day, the same for everybody, worked out from the date (UTC):
   which kind it is and exactly where everything starts. It runs on the page
   while somebody plays it and again on the server when they send it in, and
   the board holds what the server's run found, never what the page said.

   For the two runs to agree to the last bit, the puzzle does three things
   ordinary play does not:
     - time moves in fixed ticks (DAILY_TICK), each stepped the same way;
     - every move (a throw, or a change of course) is written down against
       the tick it was made before, and the server makes it at that tick;
     - the random numbers the physics draws (when something shatters, or is
       torn apart by tides) come from a generator seeded from the date.
   The page runs this file's functions, not copies of them, so there is only
   one set of rules. It needs physics.js loaded first.

   The kinds of puzzle are the challenges' own (catch a moon, bullseye,
   rescue), with their numbers drawn from the day. The score is the fewest
   moves (throws plus course changes), then the fewest ticks. */

const DAILY_TICK = 0.125;
const DAILY_YEAR = 785;
const DAILY_KINDS = ['moon', 'bullseye', 'rescue'];
const DAILY_MAX_ACTIONS = 40;

function dailySeed(day, salt) {
  let h = 2166136261;
  const s = `pocket-universe ${day} ${salt}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const dailyDayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

function dailyCircular(host, r, a, m, opts) {
  const x = host.x + Math.cos(a) * r, y = host.y + Math.sin(a) * r;
  const v = circularVelocity(host, x, y);
  return makeBody(x, y, v.vx, v.vy, m, opts);
}

/** The day's puzzle: what it is, its limits and its numbers. Draws nothing on the board. */
function dailyPuzzle(day) {
  seedRandom(dailySeed(day, 'kind'));
  const kind = DAILY_KINDS[Math.floor(rng() * DAILY_KINDS.length)];
  const p = { daily: true, day, kind, id: 'daily-' + day, mass: undefined, zone: null, launches: 0, edits: 0 };
  if (kind === 'moon') {
    Object.assign(p, {
      title: 'Catch a moon', launches: 3, edits: 0, mass: 0, maxTicks: Math.round(3 * DAILY_YEAR / DAILY_TICK),
      goal: 'Throw a moon so it orbits the gas giant (green ring) for 300 time units. Fewest throws wins.',
      giantM: rand(40, 80), giantR: rand(260, 340), giantA: rand(0, Math.PI * 2),
    });
  } else if (kind === 'bullseye') {
    Object.assign(p, {
      title: 'Bullseye', launches: 2, edits: 0, mass: 2, maxTicks: Math.round(3 * DAILY_YEAR / DAILY_TICK),
      goal: 'Hit the green-ringed planet with a planet thrown from outside the dashed circle. Fewest throws wins.',
      zone: { x: 0, y: 0, r: 520, label: 'throw from outside this circle' },
      targetR: rand(320, 400), targetA: rand(0, Math.PI * 2), giantM: rand(30, 50), giantR: rand(170, 230), giantA: rand(0, Math.PI * 2),
    });
  } else {
    Object.assign(p, {
      title: 'Rescue mission', launches: 0, edits: 2, maxTicks: Math.round(1.5 * DAILY_YEAR / DAILY_TICK) + 1,
      goal: 'The blue planet is falling into the star. Change its course (drag it, or Brake, Boost, Circularize) so it survives 1.5 years. Fewest changes wins.',
      fallR: rand(190, 250), fallA: rand(0, Math.PI * 2), fallK: rand(0.25, 0.4), otherR: rand(400, 460), otherA: rand(0, Math.PI * 2),
    });
  }
  seedRandom(null);
  return p;
}

/** Sets the universe up for the puzzle and returns the run's state. */
function dailyStart(p) {
  bodies = []; nextId = 1; simTime = 0; merges = 0; spawnQueue = [];
  const sun = makeBody(0, 0, 0, 0, 1000);
  bodies.push(sun);
  if (p.kind === 'moon') {
    bodies.push(dailyCircular(sun, p.giantR, p.giantA, p.giantM, { hue: 25, target: true }));
  } else if (p.kind === 'bullseye') {
    bodies.push(dailyCircular(sun, p.targetR, p.targetA, 2, { hue: 130, target: true }));
    bodies.push(dailyCircular(sun, p.giantR, p.giantA, p.giantM, { hue: 20 }));
  } else {
    const x = Math.cos(p.fallA) * p.fallR, y = Math.sin(p.fallA) * p.fallR;
    const v = Math.sqrt(G * sun.m / p.fallR) * p.fallK;
    bodies.push(makeBody(x, y, -Math.sin(p.fallA) * v, Math.cos(p.fallA) * v, 3, { hue: 205, target: true }));
    bodies.push(dailyCircular(sun, p.otherR, p.otherA, 2, { hue: 30 }));
  }
  computeAcc();
  // From here on the physics draws its random numbers from the day.
  seedRandom(dailySeed(p.day, 'physics'));
  return { ticks: 0, launches: 0, edits: 0, hold: 0, hit: false, firstLaunch: -1 };
}

/** Pieces that hit the target count only if one of them was thrown by the player. */
function dailyOnMerge(st, a, b) {
  if ((a.target && b.mine) || (b.target && a.mine)) st.hit = true;
}

/** One tick: the same steps, in the same order, wherever it runs. */
function dailyTick() {
  let todo = DAILY_TICK;
  while (todo > 1e-9) {
    const h = Math.min(stepSize(), todo);
    step(h);
    todo -= h;
  }
  simTime += DAILY_TICK;
  tidalCheck(DAILY_TICK);
  cull(null);
}

const dailyFinite = (v, lim) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;

/** A move, made before the tick it is stamped with. False if the puzzle would not allow it. */
function dailyApply(p, st, act) {
  if (!act || typeof act !== 'object') return false;
  if (act.kind === 'launch') {
    if (st.launches >= p.launches) return false;
    if (![act.x, act.y].every(v => dailyFinite(v, 1e6)) || ![act.vx, act.vy].every(v => dailyFinite(v, 1e4))) return false;
    if (p.zone && len(act.x - p.zone.x, act.y - p.zone.y) < p.zone.r) return false;
    const m = [0.3, 0.08, 3, 30][p.mass] ?? 0.3;
    const b = makeBody(act.x, act.y, act.vx, act.vy, m, { mine: true });
    b.born = simTime;
    bodies.push(b);
    computeAcc();
    if (resolveCollisions()) computeAcc();
    if (st.launches === 0) st.firstLaunch = st.ticks;
    st.launches++;
    return true;
  }
  if (act.kind === 'set') {
    if (st.edits >= p.edits) return false;
    if (![act.vx, act.vy].every(v => dailyFinite(v, 1e4))) return false;
    const b = bodies.find(x => x.id === act.id);
    if (!b) return false;
    b.vx = act.vx; b.vy = act.vy;
    st.edits++;
    return true;
  }
  return false;
}

/** After each tick: won, lost, or how it stands. */
function dailyCheck(p, st) {
  const target = bodies.find(b => b.target);
  if (p.kind === 'moon') {
    if (!target) return { lose: 'The gas giant is gone.' };
    const ok = bodies.some(b => b.mine && b !== target && strongestPull(b.x, b.y, b) === target && isBoundTo(b, target));
    st.hold = ok ? st.hold + DAILY_TICK : 0;
    if (st.hold >= 300) return { win: true };
    if (st.launches >= p.launches && !bodies.some(b => b.mine)) return { lose: 'Out of moons.' };
    if (st.ticks >= p.maxTicks) return { lose: 'Time is up.' };
    return { progress: `In orbit <b>${Math.floor(st.hold)} / 300</b>` };
  }
  if (p.kind === 'bullseye') {
    if (st.hit) return { win: true };
    if (!target) return { lose: 'Something else got the target first.' };
    if (st.launches >= p.launches && !bodies.some(b => b.mine)) return { lose: 'Your planets are gone.' };
    if (st.firstLaunch >= 0 && (st.ticks - st.firstLaunch) * DAILY_TICK > 2 * DAILY_YEAR) return { lose: 'Missed. Two years passed.' };
    if (st.ticks >= p.maxTicks) return { lose: 'Time is up.' };
    return { progress: st.launches ? 'Planet away…' : 'Waiting for your throw' };
  }
  if (!target) return { lose: 'The planet was destroyed.' };
  if (st.ticks * DAILY_TICK >= 1.5 * DAILY_YEAR) return { win: true };
  return { progress: `Survived <b>${(st.ticks * DAILY_TICK / DAILY_YEAR).toFixed(2)} / 1.50 yr</b>` };
}

/** The whole run from a list of moves, a slice at a time (for the server). */
function dailyRunner(day, actions) {
  const p = dailyPuzzle(day);
  if (!Array.isArray(actions) || actions.length > DAILY_MAX_ACTIONS) return { run: () => ({ ok: false }) };
  let last = 0;
  for (const a of actions) {
    if (!a || !Number.isInteger(a.tick) || a.tick < last || a.tick > p.maxTicks) return { run: () => ({ ok: false }) };
    last = a.tick;
  }
  const st = dailyStart(p);
  hooks.merging = (a, b) => dailyOnMerge(st, a, b);
  let ai = 0;
  return {
    run(n) {
      for (let k = 0; k < n; k++) {
        while (ai < actions.length && actions[ai].tick === st.ticks) {
          if (!dailyApply(p, st, actions[ai++])) return { ok: false };
        }
        dailyTick();
        st.ticks++;
        const r = dailyCheck(p, st);
        if (r.win) return { ok: true, won: true, ticks: st.ticks, moves: st.launches + st.edits };
        if (r.lose) return { ok: true, won: false };
      }
      return null;
    },
  };
}
