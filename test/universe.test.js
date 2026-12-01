// Pocket Universe's daily board and gallery, over HTTP.
//
// This starts the real server against a throwaway data directory and plays
// the part of the game's page. For the daily board it works out today's
// puzzle with the game's own physics.js and daily.js (as the page does),
// solves it, sends the moves, and checks the board holds what the server's
// own replay found, and that what the page cannot have done is refused. For
// the gallery it publishes, browses, likes, reports and takes down, and checks
// who may do which, and that previews, remixes and the featured entry are
// right. For shared rooms it opens sockets as members would: the host's sky
// and a guest's throw are relayed, a race is dealt, played and settled, and
// somebody signed out is turned away.
//
//   npm run test:universe

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import vm from 'node:vm';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'thievery-universe-'));
const GAME = path.join(__dirname, '..', 'public', 'pocket-universe');
const ADMIN = { username: 'thehouse', password: 'a-long-enough-password' };

let PORT = 0;
let child = null;

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
      env: { ...process.env, PORT: '0', THIEVERY_DATA_DIR: DATA_DIR, THIEVERY_ADMIN_USERNAME: ADMIN.username, THIEVERY_ADMIN_PASSWORD: ADMIN.password },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.stdout.on('data', (d) => {
      const at = String(d).match(/running at http:\/\/localhost:(\d+)/);
      if (at) { PORT = Number(at[1]); resolve(); }
    });
    child.on('exit', (code) => reject(new Error(`server exited early (${code})`)));
  });
}

function visitor() {
  const jar = new Map();
  return {
    cookie: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    async call(url, { method = 'GET', body = null } = {}) {
      const headers = { Origin: `http://localhost:${PORT}` };
      if (body) headers['Content-Type'] = 'application/json';
      if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const res = await fetch(`http://localhost:${PORT}${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
      for (const raw of res.headers.getSetCookie?.() || []) {
        const [pair] = raw.split(';');
        const at = pair.indexOf('=');
        const value = pair.slice(at + 1).trim();
        if (value) jar.set(pair.slice(0, at).trim(), value); else jar.delete(pair.slice(0, at).trim());
      }
      const text = await res.text();
      let payload = {};
      try { payload = JSON.parse(text); } catch {}
      return { status: res.status, body: payload };
    },
  };
}

const ok = (res, what) => {
  assert.equal(res.status, 200, `${what}: expected 200, got ${res.status} — ${res.body.error || ''}`);
  return res.body;
};
let checks = 0;
function check(what, fn) {
  return Promise.resolve(fn()).then(() => { checks += 1; console.log('  ok  ' + what); });
}

// --- the game's own rules, as the page runs them --------------------------------

function game() {
  const ctx = vm.createContext({ Math, Date, console });
  vm.runInContext(fs.readFileSync(path.join(GAME, 'physics.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(GAME, 'daily.js'), 'utf8'), ctx);
  return ctx;
}

/** Plays a list of moves through, as the page (and the server) would. */
function playThrough(key, actions) {
  const run = game();
  run.__day = key; run.__actions = actions;
  const runner = vm.runInContext('dailyRunner(__day, __actions)', run);
  let result = null;
  while (!result) result = runner.run(2000);
  return result;
}

/** A solve of a puzzle (a day's, or a race's), made the way a player might: a
 *  move or a few, chosen to work, trying another way if the first does not. */
function solvePuzzle(key) {
  const ctx = game();
  ctx.__day = key;
  vm.runInContext('__p = dailyPuzzle(__day); __st = dailyStart(__p);', ctx);
  const p = ctx.__p;
  const find = (expr) => vm.runInContext(expr, ctx);
  const tries = [];
  if (p.kind === 'moon') {
    const g = find('bodies.find(b => b.target)');
    const a = 0.7, r = 25, v = Math.sqrt(g.m / r);
    tries.push([{ tick: 0, kind: 'launch', x: g.x + Math.cos(a) * r, y: g.y + Math.sin(a) * r, vx: g.vx - Math.sin(a) * v, vy: g.vy + Math.cos(a) * v }]);
  } else if (p.kind === 'rescue') {
    const v = find('(() => { const t = bodies.find(b => b.target), s = bodies.find(b => b.m === 1000); return circularVelocity(s, t.x, t.y); })()');
    tries.push([{ tick: 0, kind: 'set', id: find('bodies.find(b => b.target).id'), vx: v.vx, vy: v.vy }]);
  } else if (p.kind === 'bullseye') {
    const t = find('bodies.find(b => b.target)');
    const ang = Math.atan2(t.y, t.x), x = Math.cos(ang) * 560, y = Math.sin(ang) * 560, sp = 14;
    let ax = t.x, ay = t.y;
    for (let k = 0; k < 3; k++) { const T = Math.hypot(ax - x, ay - y) / sp; ax = t.x + t.vx * T; ay = t.y + t.vy * T; }
    const d = Math.hypot(ax - x, ay - y);
    tries.push([{ tick: 0, kind: 'launch', x, y, vx: (ax - x) / d * sp, vy: (ay - y) / d * sp }]);
  } else if (p.kind === 'star') {
    // Planets dropped from just outside the circle, one after another.
    for (const n of [5, 6, 7, 8]) {
      tries.push(Array.from({ length: n }, (_, i) => { const th = p.moonA + 2 + i * 1.3; return { tick: i * 300, kind: 'launch', x: Math.cos(th) * 275, y: Math.sin(th) * 275, vx: 0, vy: 0 }; }));
    }
  } else if (p.kind === 'lane') {
    // Gas giants on round orbits just inside or outside the lane, spread round it.
    const giant = (dr, off) => { const R = p.laneR + dr, th = p.laneA + off, v = Math.sqrt(1000 / R); return { tick: 0, kind: 'launch', x: Math.cos(th) * R, y: Math.sin(th) * R, vx: -Math.sin(th) * v, vy: Math.cos(th) * v }; };
    for (const n of [2, 3, 4]) for (const dr of [-25, 25, -15, 15]) {
      tries.push(Array.from({ length: n }, (_, i) => giant(i % 2 ? -dr : dr, p.laneArc / 2 + 0.5 + i * (Math.PI * 2 / n))));
    }
  } else if (p.kind === 'slingshot') {
    // One probe from the middle of the pad, at the top speed, round the compass.
    for (let a = 0; a < 360; a += 5) {
      const th = a * Math.PI / 180;
      tries.push([{ tick: 0, kind: 'launch', x: p.pad.x, y: p.pad.y, vx: Math.cos(th) * p.maxSpeed * 0.9999, vy: Math.sin(th) * p.maxSpeed * 0.9999 }]);
    }
  }
  for (const actions of tries) {
    const result = playThrough(key, actions);
    if (result.ok && result.won) return { kind: p.kind, actions, result };
  }
  return { kind: p.kind, actions: tries[0] || [], result: { ok: false } };
}
const solveToday = solvePuzzle;

/** A share code, made as the game makes one. */
function codeFor(bodies, { compressed = true } = {}) {
  const json = JSON.stringify({ v: 1, t: 0, z: 1, cx: 0, cy: 0, b: bodies });
  const bytes = compressed ? zlib.deflateRawSync(Buffer.from(json)) : Buffer.from(json);
  return `PU${compressed ? 1 : 0}:` + bytes.toString('base64url');
}
const SMALL = [[1000, 0, 0, 0, 0, 30, -1, 0], [3, 250, 0, 0, 2, 205, -1, 0]];

/** A socket as a member's page opens one, with what arrives kept in order. */
function socket(who) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}`, { headers: who.cookie() ? { Cookie: who.cookie() } : {} });
    const seen = [], waiting = [];
    ws.on('message', (data) => {
      const m = JSON.parse(String(data));
      seen.push(m);
      for (const w of waiting.slice()) if (w.type === m.type && seen.indexOf(m) >= w.from) { waiting.splice(waiting.indexOf(w), 1); w.resolve(m); }
    });
    let read = 0;
    const api = {
      seen,
      say: (obj) => ws.send(JSON.stringify(obj)),
      close: () => ws.close(),
      // The next message of this type that has not been read yet.
      next(type, ms = 20000) {
        const i = seen.findIndex((m, k) => k >= read && m.type === type);
        if (i >= 0) { read = i + 1; return Promise.resolve(seen[i]); }
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error(`no ${type} arrived`)), ms);
          waiting.push({ type, from: read, resolve: (m) => { clearTimeout(t); read = seen.indexOf(m) + 1; res(m); } });
        });
      },
    };
    ws.on('open', () => resolve(api));
    ws.on('error', reject);
  });
}

// ---------------------------------------------------------------------------

async function run() {
  await startServer();
  console.log(`universe: server on ${PORT}, data in ${DATA_DIR}\n`);

  const stranger = visitor(), alice = visitor(), bob = visitor(), carol = visitor(), dave = visitor(), admin = visitor();
  for (const [who, name] of [[alice, 'alice'], [bob, 'bob'], [carol, 'carol'], [dave, 'dave']]) {
    ok(await who.call('/api/site/register', { method: 'POST', body: { username: name, password: 'a-long-enough-password' } }), 'register');
  }
  ok(await admin.call('/api/site/login', { method: 'POST', body: ADMIN }), 'admin login');

  // --- the daily board -------------------------------------------------------

  const today = ok(await stranger.call('/api/site/universe/daily'), 'daily').day;
  const solve = solveToday(today);

  await check("the game's own rules solve today's puzzle", () => {
    assert.ok(solve.result.ok && solve.result.won, `today's ${solve.kind} puzzle was not solved by the test's move: ${JSON.stringify(solve.result)}`);
  });

  await check('anybody can read the board; only a member can go on it', async () => {
    const day = ok(await stranger.call('/api/site/universe/daily'), 'daily');
    assert.equal(day.signedIn, false);
    assert.deepEqual(day.board, []);
    assert.equal((await stranger.call('/api/site/universe/daily', { method: 'POST', body: { day: today, actions: solve.actions } })).status, 401);
  });

  await check('moves the puzzle refuses are refused, and nothing goes on the board', async () => {
    const bad = [
      { day: today, actions: [] },
      { day: today, actions: 'nonsense' },
      { day: today, actions: [{ tick: 0, kind: 'teleport' }] },
      { day: today, actions: [{ tick: 0, kind: 'launch', x: 'a', y: 0, vx: 0, vy: 0 }] },
      { day: today, actions: Array.from({ length: 50 }, (_, i) => ({ tick: i, kind: 'launch', x: 900, y: 0, vx: 0, vy: 0 })) },
      { day: '1999-01-01', actions: solve.actions },
    ];
    for (const body of bad) assert.equal((await alice.call('/api/site/universe/daily', { method: 'POST', body })).status, 400, JSON.stringify(body).slice(0, 80));
    // A move that is fine in itself but does not solve it: a throw (or change) that goes nowhere useful.
    const miss = solve.kind === 'rescue'
      ? [{ tick: 0, kind: 'set', id: solve.actions[0].id, vx: 0, vy: 0 }]
      : solve.kind === 'slingshot'
        ? [{ tick: 0, kind: 'launch', x: solve.actions[0].x, y: solve.actions[0].y, vx: 0, vy: 0 }]
        : [{ tick: 0, kind: 'launch', x: 1900, y: 1900, vx: 5, vy: 5 }];
    assert.equal((await alice.call('/api/site/universe/daily', { method: 'POST', body: { day: today, actions: miss } })).status, 400);
    assert.deepEqual(ok(await alice.call('/api/site/universe/daily'), 'daily').board, []);
  });

  await check('a solve is replayed, and the board holds what the replay found', async () => {
    const r = ok(await alice.call('/api/site/universe/daily', { method: 'POST', body: { day: today, actions: solve.actions } }), 'solve');
    assert.equal(r.counted, true);
    assert.deepEqual(r.result, { moves: solve.result.moves, ticks: solve.result.ticks });
    assert.equal(r.board.length, 1);
    assert.equal(r.board[0].name, 'alice');
    assert.equal(r.board[0].you, true);
    assert.equal(r.played, true);
    assert.ok(!JSON.stringify(r).includes('"userId"'), 'an account id left the server');
  });

  await check('a counted solve starts a streak, and the stats say so', async () => {
    const me = ok(await alice.call('/api/site/universe/daily'), 'daily').me;
    assert.equal(me.solved, 1);
    assert.equal(me.streak, 1);
    assert.equal(me.best, 1);
    assert.equal(me.average, solve.result.moves);
    assert.equal(ok(await stranger.call('/api/site/universe/daily'), 'daily').me, undefined, 'a stranger has no stats');
  });

  await check('only the first solve of the day counts', async () => {
    const again = ok(await alice.call('/api/site/universe/daily', { method: 'POST', body: { day: today, actions: solve.actions } }), 'again');
    assert.equal(again.counted, false);
    assert.equal(again.board.length, 1);
    const seen = ok(await bob.call('/api/site/universe/daily'), 'bob reads');
    assert.equal(seen.board[0].you, false);
  });

  // --- the gallery -------------------------------------------------------------

  await check('only a member can publish, and only a real universe', async () => {
    assert.equal((await stranger.call('/api/site/universe/gallery', { method: 'POST', body: { name: 'Mine', code: codeFor(SMALL) } })).status, 401);
    for (const body of [
      { name: '', code: codeFor(SMALL) },
      { name: 'No code', code: 'hello' },
      { name: 'Damaged', code: 'PU1:AAAA' },
      { name: 'Empty', code: codeFor([]) },
      { name: 'Massless', code: codeFor([[0, 0, 0, 0, 0, 0, -1, 0]]) },
      { name: 'Words', code: codeFor([['a', 0, 0, 0, 0, 0, -1, 0]]) },
    ]) assert.equal((await alice.call('/api/site/universe/gallery', { method: 'POST', body })).status, 400, body.name);
  });

  let aliceId, bobId;
  await check('a published universe is listed for anybody, and loads', async () => {
    aliceId = ok(await alice.call('/api/site/universe/gallery', { method: 'POST', body: { name: '  Twin\u0007 suns  ', code: codeFor(SMALL) } }), 'publish').id;
    bobId = ok(await bob.call('/api/site/universe/gallery', { method: 'POST', body: { name: 'Plain', code: codeFor(SMALL, { compressed: false }) } }), 'publish').id;
    const list = ok(await stranger.call('/api/site/universe/gallery'), 'list');
    assert.equal(list.total, 2);
    assert.equal(list.signedIn, false);
    const twin = list.items.find((i) => i.id === aliceId);
    assert.equal(twin.name, 'Twin suns', 'the name should be tidied');
    assert.equal(twin.author, 'alice');
    assert.equal(twin.bodies, 2);
    assert.equal(twin.reports, undefined, 'report counts are for the admin');
    assert.ok(!JSON.stringify(list).includes('"code"') && !JSON.stringify(list).includes('userId'), 'the list should carry neither codes nor account ids');
    assert.equal(ok(await stranger.call(`/api/site/universe/gallery/${aliceId}`), 'get').code, codeFor(SMALL));
    // The preview: the star in the middle, the planet out to one side.
    assert.equal(twin.sketch.length, 2);
    const [star, planet] = twin.sketch;
    assert.equal(star[4], 1, 'the heaviest body is a star');
    assert.ok(Math.abs(star[0] - 50) <= 2 && Math.abs(star[1] - 50) <= 2, 'the star is in the middle');
    assert.ok(planet[0] > 80 && planet[4] === 0, 'the planet is out to the right, and ordinary');
  });

  let remixId;
  await check('a remix credits its original, which counts its remixes', async () => {
    remixId = ok(await carol.call('/api/site/universe/gallery', { method: 'POST', body: { name: 'Twins, again', code: codeFor(SMALL), remixOf: aliceId } }), 'remix').id;
    ok(await dave.call('/api/site/universe/gallery', { method: 'POST', body: { name: 'Not a remix', code: codeFor(SMALL), remixOf: '__proto__' } }), 'bad remix');
    const list = ok(await stranger.call('/api/site/universe/gallery'), 'list');
    const remix = list.items.find((i) => i.id === remixId);
    assert.deepEqual(remix.remix, { id: aliceId, name: 'Twin suns', author: 'alice', here: true });
    assert.equal(list.items.find((i) => i.id === aliceId).remixes, 1);
    assert.equal(list.items.find((i) => i.name === 'Not a remix').remix, null);
    for (const i of list.items.filter((x) => x.name === 'Not a remix')) ok(await admin.call(`/api/site/universe/gallery/${i.id}`, { method: 'DELETE' }), 'tidy');
  });

  await check('only the admin features an entry, one at a time, at the top', async () => {
    assert.equal((await bob.call(`/api/site/universe/gallery/${bobId}/feature`, { method: 'POST', body: {} })).status, 404);
    assert.equal(ok(await admin.call(`/api/site/universe/gallery/${bobId}/feature`, { method: 'POST', body: {} }), 'feature').featured, true);
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').featured.id, bobId);
    ok(await admin.call(`/api/site/universe/gallery/${remixId}/feature`, { method: 'POST', body: {} }), 'feature another');
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').featured.id, remixId);
    assert.equal(ok(await admin.call(`/api/site/universe/gallery/${remixId}/feature`, { method: 'POST', body: {} }), 'unfeature').featured, false);
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').featured, null);
    ok(await admin.call(`/api/site/universe/gallery/${remixId}/feature`, { method: 'POST', body: {} }), 'feature again');
    ok(await carol.call(`/api/site/universe/gallery/${remixId}`, { method: 'DELETE' }), 'owner removes the featured one');
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').featured, null, 'a removed entry is not featured');
  });

  await check('likes toggle, and order by likes', async () => {
    assert.equal((await stranger.call(`/api/site/universe/gallery/${bobId}/like`, { method: 'POST', body: {} })).status, 401);
    assert.deepEqual(ok(await carol.call(`/api/site/universe/gallery/${bobId}/like`, { method: 'POST', body: {} }), 'like'), { likes: 1, liked: true });
    assert.deepEqual(ok(await dave.call(`/api/site/universe/gallery/${bobId}/like`, { method: 'POST', body: {} }), 'like'), { likes: 2, liked: true });
    assert.deepEqual(ok(await dave.call(`/api/site/universe/gallery/${bobId}/like`, { method: 'POST', body: {} }), 'unlike'), { likes: 1, liked: false });
    const top = ok(await stranger.call('/api/site/universe/gallery?sort=top'), 'top');
    assert.equal(top.items[0].id, bobId);
    assert.equal(ok(await carol.call('/api/site/universe/gallery'), 'list').items.find((i) => i.id === bobId).liked, true);
  });

  await check('three reports hide an entry from everybody but the admin, who can keep it', async () => {
    assert.equal((await alice.call(`/api/site/universe/gallery/${aliceId}/report`, { method: 'POST', body: {} })).status, 400, 'reporting your own');
    for (const who of [bob, carol, dave]) ok(await who.call(`/api/site/universe/gallery/${aliceId}/report`, { method: 'POST', body: {} }), 'report');
    assert.ok(!ok(await stranger.call('/api/site/universe/gallery'), 'list').items.some((i) => i.id === aliceId), 'still shown');
    assert.equal((await stranger.call(`/api/site/universe/gallery/${aliceId}`)).status, 404);
    const seen = ok(await admin.call('/api/site/universe/gallery'), 'admin list');
    assert.equal(seen.admin, true);
    assert.equal(seen.items.find((i) => i.id === aliceId).reports, 3);
    assert.equal((await bob.call(`/api/site/universe/gallery/${aliceId}/keep`, { method: 'POST', body: {} })).status, 404, 'keep is the admin\'s');
    ok(await admin.call(`/api/site/universe/gallery/${aliceId}/keep`, { method: 'POST', body: {} }), 'keep');
    assert.ok(ok(await stranger.call('/api/site/universe/gallery'), 'list').items.some((i) => i.id === aliceId), 'kept but not shown');
  });

  await check('an entry comes down at its owner\'s or the admin\'s word, nobody else\'s', async () => {
    assert.equal((await carol.call(`/api/site/universe/gallery/${bobId}`, { method: 'DELETE' })).status, 404);
    ok(await bob.call(`/api/site/universe/gallery/${bobId}`, { method: 'DELETE' }), 'owner removes');
    ok(await admin.call(`/api/site/universe/gallery/${aliceId}`, { method: 'DELETE' }), 'admin removes');
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').total, 0);
  });

  // --- shared rooms ------------------------------------------------------------

  await check('somebody signed out cannot open a room', async () => {
    const s = await socket(stranger);
    s.say({ type: 'universe:create' });
    assert.match((await s.next('universe:error')).message, /Sign in/);
    s.close();
  });

  await check('a room relays the host\'s sky to guests and a guest\'s throw to the host', async () => {
    const host = await socket(bob), guest = await socket(carol);
    host.say({ type: 'universe:create' });
    const opened = await host.next('universe:room');
    assert.equal(opened.host, true);
    assert.match(opened.code, /^[A-Z2-9]{4}$/);
    guest.say({ type: 'universe:join', code: opened.code.toLowerCase() });
    const joined = await guest.next('universe:room');
    assert.equal(joined.host, false);
    assert.deepEqual(joined.members.map((m) => m.name), ['bob', 'carol']);
    host.say({ type: 'universe:sky', code: 'PR1:abcDEF_-' });
    assert.equal((await guest.next('universe:sky')).code, 'PR1:abcDEF_-');
    guest.say({ type: 'universe:sky', code: 'PR1:notyours' });
    guest.say({ type: 'universe:throw', x: 10, y: -20, vx: 1.5, vy: 0, m: 3, bh: false });
    const thrown = await host.next('universe:throw');
    assert.deepEqual([thrown.x, thrown.y, thrown.vx, thrown.m, thrown.name], [10, -20, 1.5, 3, 'carol']);
    guest.say({ type: 'universe:throw', x: 'here', y: 0, vx: 0, vy: 0, m: 3 });
    guest.say({ type: 'universe:race' });
    assert.match((await guest.next('universe:error')).message, /host/);
    assert.ok(!host.seen.some((m) => m.type === 'universe:sky'), 'a guest\'s sky reached the host');
    assert.equal(host.seen.filter((m) => m.type === 'universe:throw').length, 1, 'a bad throw was passed on');
    // The host leaves: the guest takes over the last sky.
    host.close();
    const over = await guest.next('universe:sky');
    assert.equal(over.take, true);
    const now = await guest.next('universe:room');
    assert.equal(now.host, true);
    guest.close();
  });

  await check('a race deals one puzzle to everybody, plays each solve back, and names a winner', async () => {
    const host = await socket(bob), guest = await socket(carol), late = await socket(dave);
    host.say({ type: 'universe:create' });
    const { code } = await host.next('universe:room');
    guest.say({ type: 'universe:join', code });
    await guest.next('universe:room');
    host.say({ type: 'universe:race' });
    const { key } = await host.next('universe:race');
    assert.equal((await guest.next('universe:race')).key, key);
    assert.match(key, new RegExp(`^race-${code}-1-`));
    // Somebody joining mid-race is dealt in.
    late.say({ type: 'universe:join', code });
    assert.equal((await late.next('universe:race')).key, key);
    late.say({ type: 'universe:giveup', key });
    // A solve that doesn't solve it is turned back; one that does is counted.
    guest.say({ type: 'universe:finish', key, actions: [{ tick: 0, kind: 'launch', x: 1e5, y: 1e5, vx: 0, vy: 0 }] });
    assert.match((await guest.next('universe:error')).message, /played back/);
    const race = solvePuzzle(key);
    assert.ok(race.result.ok && race.result.won, `the race's ${race.kind} puzzle was not solved by the test`);
    guest.say({ type: 'universe:finish', key, actions: race.actions });
    let view;
    do view = await guest.next('universe:room'); while (!view.race.entries.some((e) => e.name === 'carol' && e.status === 'solved'));
    assert.equal(view.race.settled, false, 'bob is still playing');
    host.say({ type: 'universe:giveup', key });
    do view = await host.next('universe:room'); while (!view.race.settled);
    const carolRow = view.race.entries.find((e) => e.name === 'carol');
    assert.equal(carolRow.winner, true);
    assert.deepEqual([carolRow.moves, carolRow.ticks], [race.result.moves, race.result.ticks]);
    assert.equal(view.race.entries.find((e) => e.name === 'bob').status, 'gave up');
    const stats = ok(await carol.call('/api/site/universe/daily'), 'daily').me;
    assert.deepEqual([stats.races, stats.raceWins], [1, 1]);
    assert.deepEqual([ok(await bob.call('/api/site/universe/daily'), 'daily').me.raceWins], [0]);
    for (const s of [host, guest, late]) s.close();
  });

  await check('a closed account takes its board row and its gallery entries with it', async () => {
    ok(await alice.call('/api/site/universe/gallery', { method: 'POST', body: { name: 'Going', code: codeFor(SMALL) } }), 'publish');
    ok(await alice.call('/api/site/account', { method: 'DELETE', body: { confirm: 'alice', currentPassword: 'a-long-enough-password' } }), 'close');
    assert.equal(ok(await stranger.call('/api/site/universe/gallery'), 'list').total, 0);
    assert.deepEqual(ok(await stranger.call('/api/site/universe/daily'), 'daily').board, []);
  });

  await check('the game files the server replays with are served too', async () => {
    for (const f of ['physics.js', 'daily.js', 'worker.js']) {
      const res = await fetch(`http://localhost:${PORT}/pocket-universe/${f}`);
      assert.equal(res.status, 200, f);
      assert.ok((res.headers.get('content-type') || '').startsWith('text/javascript'), f);
      await res.arrayBuffer();
    }
  });

  console.log(`\n${checks} checks passed.`);
}

async function tidyUp() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  catch (err) { console.warn(`(could not remove ${DATA_DIR}: ${err.code || err.message})`); }
}

run()
  .then(async () => { await tidyUp(); process.exit(0); })
  .catch(async (err) => { console.error('\nFAILED:', err.message); await tidyUp(); process.exit(1); });
