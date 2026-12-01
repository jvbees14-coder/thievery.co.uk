// ---------------------------------------------------------------------------
// Pocket Universe, on the server's side of it: the daily puzzle's board and
// the public gallery.
//
// The game is static files in public/pocket-universe/ and never talks to the
// server while it plays. Two things reach it from there, and only from
// signed-in members:
//
// THE DAILY BOARD. A solved daily puzzle is not sent as a score. It is sent as
// its moves (each a throw or a change of course, stamped with the tick it was
// made before), and those moves are played through here in the game's own
// physics.js and daily.js, run as the browser runs them, each replay in a
// fresh vm context so one cannot leak into the next. What goes on the board is
// what that replay found: solved or not, in how many moves and ticks. The
// physics is deterministic for a seeded day (its random numbers come from the
// date), so an honest solve replays exactly. As with Lockup's board:
//
//   - replays run in slices with the event loop let in between, so a long one
//     is never one long pause for the card tables;
//   - only so many at once, and an account has one at a time;
//   - the first solve of the day is the one that counts;
//   - boards are `universe.daily[YYYY-MM-DD][userId]`, kept a fortnight.
//
// THE GALLERY. A member can publish a universe (its share code and a name)
// for anybody to load. The code is decoded and checked here before it is
// kept, exactly as strictly as the game checks one it is given. Anything
// published is up at once; members can like it or report it, and something
// three members have reported is hidden from everybody but the admin, who can
// remove it or clear the reports. A member can take down their own.
//
// Each entry carries a sketch, worked out here from its code when it is
// published: where its biggest bodies are and what they are, a few hundred
// bytes the gallery draws as a preview. An entry can say it is a remix of
// another, and the admin can feature one at the top (the universe of the week).
//
// SHARED ROOMS. Members can open a room with a four-letter code, the way
// Switchhead does, and share one sky. The host's page runs the physics and
// sends the sky over every so often; everybody else's page shows it and
// sends their throws to the host. The server relays both and decodes
// neither: a sky is the host's to describe, and a throw is checked as plain
// numbers before it is passed on. The host can start a race: everybody gets
// the same puzzle, dealt from a key the server makes up, and a solve is
// played back here exactly as a daily one is before it counts.
//
// A closed account takes its board rows, its gallery entries and its likes
// and reports with it (removeAllFor, called from flashcards.js).
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as Accounts from './accounts.js';
import * as Stats from './stats.js';
import { data, touch, available } from './store.js';

const GAME_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'pocket-universe');
const PHYSICS = fs.readFileSync(path.join(GAME_DIR, 'physics.js'), 'utf8');
const DAILY = fs.readFileSync(path.join(GAME_DIR, 'daily.js'), 'utf8');

const KEEP_DAYS = 14;
const SLICE = 400;          // daily ticks between one breath and the next
const AT_ONCE = 2;
const BOARD_SHOWN = 50;
const MAX_ACTIONS = 40;

export const todayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const dayNumber = (key) => Math.floor(Date.parse(key + 'T00:00:00Z') / 86_400_000);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RACE_RE = /^race-[A-Z0-9]{4}-\d{1,4}-[A-Za-z0-9_-]{8}$/;

function root() {
  const db = data();
  db.universe ??= {};
  db.universe.daily ??= {};
  db.universe.gallery ??= {};
  return db.universe;
}

// --- replaying a solve ----------------------------------------------------------

let inHand = 0;
const busy = new Set();
const breath = () => new Promise((resolve) => setImmediate(resolve));

/** A fresh copy of the game's rules, with nothing left over from another replay. */
function freshGame() {
  const ctx = vm.createContext({ Math, Date, console: { log() {}, warn() {}, error() {} } });
  vm.runInContext(PHYSICS, ctx, { filename: 'pocket-universe/physics.js' });
  vm.runInContext(DAILY, ctx, { filename: 'pocket-universe/daily.js' });
  return ctx;
}

/** Only plain moves, with plain numbers: anything else is refused before it is run. */
function cleanActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_ACTIONS) return null;
  const out = [];
  for (const a of actions) {
    if (!a || typeof a !== 'object') return null;
    if (a.kind === 'launch') out.push({ tick: a.tick, kind: 'launch', x: a.x, y: a.y, vx: a.vx, vy: a.vy });
    else if (a.kind === 'set') out.push({ tick: a.tick, kind: 'set', id: a.id, vx: a.vx, vy: a.vy });
    else return null;
  }
  for (const a of out) {
    for (const [k, v] of Object.entries(a)) {
      if (k === 'kind') continue;
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    }
    if (!Number.isInteger(a.tick) || (a.kind === 'set' && !Number.isInteger(a.id))) return null;
  }
  return out;
}

/** Plays a day's moves through. Resolves with what the rules found, or `{ busy: true }`.
 *  A race's solve (`wait`) queues for a slot for up to half a minute rather than being turned away. */
export async function replay(userId, day, actions, { wait = false } = {}) {
  const clean = cleanActions(actions);
  if (!clean || !(DAY_RE.test(day) || (wait && RACE_RE.test(day)))) return { ok: false };
  if (wait) {
    for (let i = 0; i < 300 && (busy.has(userId) || inHand >= AT_ONCE); i++) await new Promise((r) => setTimeout(r, 100));
  }
  if (busy.has(userId) || inHand >= AT_ONCE) return { ok: false, busy: true };
  busy.add(userId);
  inHand += 1;
  try {
    const ctx = freshGame();
    ctx.__day = day;
    ctx.__actions = clean;
    const runner = vm.runInContext('dailyRunner(__day, __actions)', ctx);
    for (;;) {
      const result = runner.run(SLICE);
      if (result) return { ok: !!result.ok, won: !!result.won, moves: result.moves, ticks: result.ticks };
      await breath();
    }
  } catch {
    return { ok: false };
  } finally {
    busy.delete(userId);
    inHand -= 1;
  }
}

// --- the board ------------------------------------------------------------------

function prune(now = Date.now()) {
  const all = root().daily;
  const oldest = dayNumber(todayKey(now)) - KEEP_DAYS;
  for (const key of Object.keys(all)) if (dayNumber(key) < oldest) delete all[key];
}

export function hasSolved(userId, key = todayKey()) {
  return !!(available() && data().universe?.daily?.[key]?.[userId]);
}

/** A replayed solve goes on the board, if it is the account's first that day. */
export function record(userId, key, { moves, ticks }) {
  if (!userId || !available()) return false;
  const day = (root().daily[key] ??= {});
  if (day[userId]) return false;
  day[userId] = { moves, ticks, at: Date.now() };
  Stats.recordUniverse(userId, { dayNumber: dayNumber(key), moves });
  prune();
  touch();
  return true;
}

/** Fewest moves, then fewest ticks, then whoever got there first. No account id leaves here. */
export function board(key = todayKey(), viewerId = null) {
  const day = (available() && data().universe?.daily?.[key]) || {};
  return Object.entries(day)
    .map(([userId, row]) => ({ userId, ...row }))
    .sort((a, b) => a.moves - b.moves || a.ticks - b.ticks || a.at - b.at)
    .slice(0, BOARD_SHOWN)
    .map((r) => ({ name: Accounts.byId(r.userId)?.displayName || 'A closed account', moves: r.moves, ticks: r.ticks, you: r.userId === viewerId }));
}

export function today(viewerId = null) {
  const key = todayKey();
  const out = { day: key, board: board(key, viewerId), signedIn: !!viewerId, played: viewerId ? hasSolved(viewerId, key) : false };
  if (viewerId) {
    const u = Stats.forUser(viewerId).universe;
    out.me = { streak: u.streak, best: u.best, solved: u.solved, average: u.average, races: u.races, raceWins: u.raceWins };
  }
  return out;
}

/** For the hall's tile: whether this account has solved today's, and its streak. */
export function forUser(userId) {
  const u = Stats.forUser(userId).universe;
  return { played: hasSolved(userId), streak: u.streak, solved: u.solved };
}

// --- the gallery ------------------------------------------------------------------

const GALLERY_MAX = 500;
const PER_MEMBER = 20;
const CODE_MAX = 60_000;
const NAME_MAX = 60;
const HIDE_AT = 3;           // reports from this many members hide an entry until the admin looks
const PAGE = 30;

/** A share code, decoded and checked as the game checks one. Throws with a reason. */
export function readCode(code) {
  const fail = (msg) => { throw Object.assign(new Error(msg), { status: 400 }); };
  if (typeof code !== 'string' || code.length > CODE_MAX) fail('That universe is too big to publish.');
  const m = /^PU([01]):([A-Za-z0-9_-]+)$/.exec(code.trim());
  if (!m) fail('That is not a Pocket Universe code.');
  let raw;
  try {
    const bytes = Buffer.from(m[2], 'base64url');
    raw = m[1] === '1' ? zlib.inflateRawSync(bytes, { maxOutputLength: 4_000_000 }) : bytes;
  } catch { fail('That code is damaged.'); }
  let u;
  try { u = JSON.parse(raw.toString('utf8')); } catch { fail('That code is damaged.'); }
  if (!u || u.v !== 1 || !Array.isArray(u.b) || u.b.length === 0 || u.b.length > 1600) fail('That code is from an unknown version, or is empty.');
  for (const row of u.b) {
    if (!Array.isArray(row) || row.length < 8 || !row.slice(0, 8).every((v) => typeof v === 'number' && Number.isFinite(v))) fail('That code is damaged.');
    if (row[0] <= 0 || row[0] > 1e6) fail('That code has a body with no mass.');
  }
  return { bodies: u.b.length, rows: u.b };
}

/* A preview of a universe, small enough to send with every gallery row: up to
   SKETCH_MAX of its heaviest bodies, placed in a 0-100 box around the centre
   of mass (out to where most of the mass is), each [x, y, size, hue, kind]
   with kind 0 for anything ordinary, 1 for a star and 2 for a black hole. */
const SKETCH_MAX = 80;
export function sketchOf(rows) {
  let M = 0, cx = 0, cy = 0;
  for (const r of rows) { M += r[0]; cx += r[0] * r[1]; cy += r[0] * r[2]; }
  if (!(M > 0)) return [];
  cx /= M; cy /= M;
  const top = rows.slice().sort((a, b) => b[0] - a[0]).slice(0, SKETCH_MAX);
  const ds = top.map((r) => Math.hypot(r[1] - cx, r[2] - cy)).sort((a, b) => a - b);
  const reach = Math.max(ds[Math.floor(ds.length * 0.9)] || 0, 1) * 1.1;
  return top.map((r) => {
    const flags = r[7] | 0;
    const kind = flags & 1 ? 2 : r[0] >= 200 ? 1 : 0;
    return [
      Math.round(50 + (r[1] - cx) / reach * 50), Math.round(50 + (r[2] - cy) / reach * 50),
      Math.min(9, Math.max(1, Math.round(Math.cbrt(r[0]) * 0.8))), Math.round(((r[5] % 360) + 360) % 360), kind,
    ];
  });
}

const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

export function publish(user, { name, code, remixOf }) {
  const title = cleanName(name);
  if (!title) throw Object.assign(new Error('Give it a name.'), { status: 400 });
  const { bodies, rows } = readCode(code);
  const g = root().gallery;
  const all = Object.values(g);
  if (all.length >= GALLERY_MAX) throw Object.assign(new Error('The gallery is full for now. Try again another day.'), { status: 409 });
  if (all.filter((e) => e.userId === user.id).length >= PER_MEMBER) {
    throw Object.assign(new Error(`You have ${PER_MEMBER} in the gallery already. Take one down to publish another.`), { status: 409 });
  }
  const id = crypto.randomBytes(6).toString('base64url');
  // A remix names what it came from, as it was called and who made it then,
  // so the credit outlives the original being taken down.
  const from = typeof remixOf === 'string' && Object.hasOwn(g, remixOf) ? g[remixOf] : null;
  const remix = from ? { id: from.id, name: from.name, author: Accounts.byId(from.userId)?.displayName || 'A closed account' } : null;
  g[id] = { id, userId: user.id, name: title, code: code.trim(), n: bodies, at: Date.now(), likes: [], reports: [], sketch: sketchOf(rows), remix };
  touch();
  return id;
}

function entry(id) {
  const e = typeof id === 'string' && Object.hasOwn(root().gallery, id) ? root().gallery[id] : null;
  if (!e) throw Object.assign(new Error('That universe is not in the gallery any more.'), { status: 404 });
  return e;
}
const shown = (e, viewer) => e.reports.length < HIDE_AT || (viewer && Accounts.isAdmin(viewer));

/** An entry published before sketches were kept gets one the first time it is listed. */
function sketchFor(e) {
  if (!e.sketch) {
    try { e.sketch = sketchOf(readCode(e.code).rows); } catch { e.sketch = []; }
    touch();
  }
  return e.sketch;
}

/** A page of the gallery, newest or most liked first, with the featured entry apart. Codes are fetched one at a time. */
export function list(viewer, { sort = 'new', offset = 0 } = {}) {
  const admin = !!(viewer && Accounts.isAdmin(viewer));
  const gallery = available() ? data().universe?.gallery || {} : {};
  const all = Object.values(gallery).filter((e) => shown(e, viewer));
  const remixes = new Map();
  for (const e of all) if (e.remix) remixes.set(e.remix.id, (remixes.get(e.remix.id) || 0) + 1);
  all.sort(sort === 'top' ? (a, b) => b.likes.length - a.likes.length || b.at - a.at : (a, b) => b.at - a.at);
  const start = Math.max(0, Math.min(Number(offset) || 0, all.length));
  const row = (e) => ({
    id: e.id, name: e.name, author: Accounts.byId(e.userId)?.displayName || 'A closed account', bodies: e.n, at: e.at,
    likes: e.likes.length, liked: !!(viewer && e.likes.includes(viewer.id)), mine: !!(viewer && e.userId === viewer.id),
    sketch: sketchFor(e), remixes: remixes.get(e.id) || 0,
    remix: e.remix ? { ...e.remix, here: Object.hasOwn(gallery, e.remix.id) } : null,
    ...(admin ? { reports: e.reports.length } : {}),
  });
  const fid = available() ? data().universe?.featured?.id : null;
  const featured = fid && Object.hasOwn(gallery, fid) && shown(gallery[fid], viewer) ? row(gallery[fid]) : null;
  return { total: all.length, signedIn: !!viewer, admin, featured, items: all.slice(start, start + PAGE).map(row) };
}

/** The admin puts an entry at the top of the gallery, or takes it down from there. One at a time. */
export function feature(user, id) {
  if (!Accounts.isAdmin(user)) throw Object.assign(new Error('Not found.'), { status: 404 });
  entry(id);
  const u = root();
  if (u.featured?.id === id) { u.featured = null; touch(); return { featured: false }; }
  u.featured = { id, at: Date.now() };
  touch();
  return { featured: true };
}

export function get(viewer, id) {
  const e = entry(id);
  if (!shown(e, viewer)) throw Object.assign(new Error('That universe is not in the gallery any more.'), { status: 404 });
  return { id: e.id, name: e.name, code: e.code };
}

export function like(user, id) {
  const e = entry(id);
  const i = e.likes.indexOf(user.id);
  if (i >= 0) e.likes.splice(i, 1); else e.likes.push(user.id);
  touch();
  return { likes: e.likes.length, liked: i < 0 };
}

export function report(user, id) {
  const e = entry(id);
  if (e.userId === user.id) throw Object.assign(new Error('You can take your own down instead.'), { status: 400 });
  if (!e.reports.includes(user.id)) { e.reports.push(user.id); touch(); }
  return { reported: true };
}

/** Its owner or the admin can take an entry down. */
export function remove(user, id) {
  const e = entry(id);
  if (e.userId !== user.id && !Accounts.isAdmin(user)) throw Object.assign(new Error('Not found.'), { status: 404 });
  delete root().gallery[id];
  if (root().featured?.id === id) root().featured = null;
  touch();
  return { removed: true };
}

/** The admin has looked at a reported entry and is keeping it. */
export function keep(user, id) {
  if (!Accounts.isAdmin(user)) throw Object.assign(new Error('Not found.'), { status: 404 });
  entry(id).reports = [];
  touch();
  return { kept: true };
}

/** A closed account comes off every board, out of the gallery, and out of every like and report. */
export function removeAllFor(userId) {
  if (!data().universe) return;
  const u = root();
  for (const day of Object.values(u.daily)) delete day[userId];
  for (const [id, e] of Object.entries(u.gallery)) {
    if (e.userId === userId) { delete u.gallery[id]; if (u.featured?.id === id) u.featured = null; continue; }
    e.likes = e.likes.filter((x) => x !== userId);
    e.reports = e.reports.filter((x) => x !== userId);
  }
}

// --- shared rooms ---------------------------------------------------------------
//
// A room is memory only, like the card tables: a code, who is in it, the last
// sky its host sent, and a race if one is on. Nothing in it is stored, and it
// is forgotten ROOM_TTL_MS after the last person leaves. The host is whoever
// has been in it longest; if they go, the next one takes the sky over from
// the last copy they were sent.

const ROOM_TTL_MS = 10 * 60_000;
const ROOM_MAX = 8;
const SKY_MAX = 15_000;            // characters; the socket takes 16 KB a message
const SKY_EVERY_MS = 150;          // a host cannot send skies faster than this
const THROWS_PER_SECOND = 6;
const RACE_MS = 10 * 60_000;       // a race is settled after this, solved or not
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;
const rooms = new Map();

export const openRooms = () => rooms.size;
const sendTo = (ws, obj) => { if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
const ctxOf = (ws) => ws.universe || null;

function newRoom() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  } while (rooms.has(code));
  const room = { code, members: [], sky: null, skyAt: 0, race: null, raceN: 0, emptySince: Date.now() };
  rooms.set(code, room);
  return room;
}

function viewFor(room, member) {
  const r = room.race;
  return {
    type: 'universe:room', code: room.code, you: member.name, host: room.members[0] === member,
    members: room.members.map((m, i) => ({ name: m.name, host: i === 0, you: m === member })),
    race: r && {
      key: r.key, n: r.n, startedAt: r.startedAt, endsAt: r.startedAt + RACE_MS, settled: r.settled,
      entries: [...r.entries.values()].map((e) => ({
        name: e.name, status: e.status, moves: e.moves, ticks: e.ticks, you: e.userId === member.userId, winner: !!e.winner,
      })),
    },
  };
}
function push(room) { for (const m of room.members) sendTo(m.ws, viewFor(room, m)); }

function leaveRoom(ws) {
  const ctx = ctxOf(ws);
  if (!ctx) return;
  ws.universe = null;
  const { room, member } = ctx;
  if (member.ws !== ws) return;
  const wasHost = room.members[0] === member;
  room.members.splice(room.members.indexOf(member), 1);
  if (!room.members.length) { room.emptySince = Date.now(); return; }
  // The new host carries on from the last sky they were sent.
  if (wasHost && room.sky) sendTo(room.members[0].ws, { type: 'universe:sky', code: room.sky, take: true });
  if (room.race && !room.race.settled) {
    const e = room.race.entries.get(member.userId);
    if (e && e.status === 'playing') e.status = 'left';
    settleIfDone(room);
  }
  push(room);
}

function joinRoom(ws, msg, account) {
  let room;
  if (msg.type === 'universe:create') room = newRoom();
  else {
    const code = String(msg.code || '').trim().toUpperCase();
    if (!ROOM_CODE_RE.test(code)) throw new Error('A room code is four letters and numbers.');
    room = rooms.get(code);
    if (!room) throw new Error(`Room ${code} isn't open. Check the code, or start a room of your own.`);
  }
  if (ws.universe) leaveRoom(ws);
  // The same account in a second tab takes its place over rather than taking another.
  const old = room.members.find((m) => m.userId === account.id);
  if (old) {
    if (old.ws && old.ws !== ws) { old.ws.universe = null; sendTo(old.ws, { type: 'universe:superseded' }); }
    old.ws = ws;
    ws.universe = { room, member: old };
  } else {
    if (room.members.length >= ROOM_MAX) throw new Error(`That room is full (${ROOM_MAX} people).`);
    const member = { userId: account.id, name: account.displayName, ws, throws: [] };
    room.members.push(member);
    ws.universe = { room, member };
  }
  const me = ws.universe.member;
  if (room.race && !room.race.settled && !room.race.entries.has(account.id)) {
    room.race.entries.set(account.id, { userId: account.id, name: account.displayName, status: 'playing' });
  }
  push(room);
  if (room.sky && room.members[0] !== me) sendTo(ws, { type: 'universe:sky', code: room.sky });
  if (room.race && !room.race.settled) sendTo(ws, { type: 'universe:race', key: room.race.key });
}

const finite = (v, lim) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;

/** A throw from somebody who is not the host, checked as numbers and passed to the host. */
function relayThrow(room, member, msg) {
  const now = Date.now();
  member.throws = member.throws.filter((t) => now - t < 1000);
  if (member.throws.length >= THROWS_PER_SECOND) return;
  member.throws.push(now);
  const t = { x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy, m: msg.m };
  if (![t.x, t.y].every((v) => finite(v, 1e7)) || ![t.vx, t.vy].every((v) => finite(v, 1e4)) || !finite(t.m, 1e6) || t.m <= 0) return;
  sendTo(room.members[0].ws, { type: 'universe:throw', ...t, bh: !!msg.bh, comet: !!msg.comet, name: member.name });
}

function startRace(room) {
  room.raceN += 1;
  const key = `race-${room.code}-${room.raceN}-${crypto.randomBytes(6).toString('base64url')}`;
  const entries = new Map(room.members.map((m) => [m.userId, { userId: m.userId, name: m.name, status: 'playing' }]));
  room.race = { key, n: room.raceN, startedAt: Date.now(), entries, settled: false };
  for (const m of room.members) sendTo(m.ws, { type: 'universe:race', key });
  push(room);
}

/** Fewest moves wins, then the fewest ticks, then whoever's solve arrived first.
 *  Settled once nobody is still playing, or when time is up. */
function settleIfDone(room, force = false) {
  const r = room.race;
  if (!r || r.settled) return;
  const all = [...r.entries.values()];
  if (!force && all.some((e) => e.status === 'playing' || e.status === 'checking')) return;
  r.settled = true;
  for (const e of all) if (e.status === 'playing' || e.status === 'checking') e.status = 'out of time';
  const solved = all.filter((e) => e.status === 'solved').sort((a, b) => a.moves - b.moves || a.ticks - b.ticks || a.at - b.at);
  if (solved.length) solved[0].winner = true;
  // A race with one person in it is practice, and is not counted.
  if (all.length > 1) for (const e of all) Stats.recordUniverseRace(e.userId, { won: !!e.winner });
}

async function finishRace(room, member, msg) {
  const r = room.race;
  if (!r || r.settled || msg.key !== r.key) return;
  const e = r.entries.get(member.userId);
  if (!e || e.status !== 'playing') return;
  if (msg.type === 'universe:giveup') { e.status = 'gave up'; settleIfDone(room); push(room); return; }
  e.status = 'checking';
  push(room);
  const result = await replay(member.userId, r.key, msg.actions, { wait: true });
  if (room.race !== r || r.settled) return;
  if (result.ok && result.won) Object.assign(e, { status: 'solved', moves: result.moves, ticks: result.ticks, at: Date.now() });
  else {
    e.status = 'playing';
    sendTo(member.ws, { type: 'universe:error', message: result.busy ? 'The checker was busy. Solve it again to send it.' : 'That solve could not be played back. Try again.' });
  }
  settleIfDone(room);
  push(room);
}

/** Messages for Pocket Universe's rooms, all prefixed `universe:`. False for anything else. */
export function socket(ws, msg) {
  if (typeof msg.type !== 'string' || !msg.type.startsWith('universe:')) return false;
  try {
    const account = ws.account ? Accounts.byId(ws.account) : null;
    if (!account) throw new Error('Sign in on thievery.co.uk to share a sky.');
    if (msg.type === 'universe:create' || msg.type === 'universe:join') { joinRoom(ws, msg, account); return true; }
    if (msg.type === 'universe:leave') { leaveRoom(ws); return true; }
    const ctx = ctxOf(ws);
    if (!ctx) throw new Error('You are not in a room.');
    const { room, member } = ctx;
    const host = room.members[0] === member;
    switch (msg.type) {
      case 'universe:sky': {
        if (!host || typeof msg.code !== 'string' || msg.code.length > SKY_MAX || !/^PR1:[A-Za-z0-9_-]+$/.test(msg.code)) break;
        const now = Date.now();
        if (now - room.skyAt < SKY_EVERY_MS) break;
        room.sky = msg.code; room.skyAt = now;
        for (const m of room.members) if (m !== member) sendTo(m.ws, { type: 'universe:sky', code: msg.code });
        break;
      }
      case 'universe:throw':
        if (!host) relayThrow(room, member, msg);
        break;
      case 'universe:race':
        if (!host) throw new Error('Only the host can start a race.');
        if (room.race && !room.race.settled) throw new Error('A race is already on.');
        startRace(room);
        break;
      case 'universe:finish':
      case 'universe:giveup':
        finishRace(room, member, msg).catch(() => {});
        break;
      case 'universe:endrace':
        if (!host) throw new Error('Only the host can end a race.');
        settleIfDone(room, true);
        push(room);
        break;
    }
  } catch (err) {
    sendTo(ws, { type: 'universe:error', message: err.message || 'Something went wrong.' });
  }
  return true;
}

/** A socket has closed: whoever it was leaves their room. */
export function closed(ws) { leaveRoom(ws); }

/** Forget empty rooms, and settle races that have run out of time. Called from the server's sweep. */
export function sweep(now = Date.now()) {
  for (const [code, room] of rooms) {
    if (!room.members.length) {
      if (now - room.emptySince > ROOM_TTL_MS) rooms.delete(code);
      continue;
    }
    if (room.race && !room.race.settled && now - room.race.startedAt > RACE_MS) { settleIfDone(room, true); push(room); }
  }
}
