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

/** Plays a day's moves through. Resolves with what the rules found, or `{ busy: true }`. */
export async function replay(userId, day, actions) {
  const clean = cleanActions(actions);
  if (!clean || !DAY_RE.test(day)) return { ok: false };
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
  return { day: key, board: board(key, viewerId), signedIn: !!viewerId, played: viewerId ? hasSolved(viewerId, key) : false };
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
  return { bodies: u.b.length };
}

const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

export function publish(user, { name, code }) {
  const title = cleanName(name);
  if (!title) throw Object.assign(new Error('Give it a name.'), { status: 400 });
  const { bodies } = readCode(code);
  const g = root().gallery;
  const all = Object.values(g);
  if (all.length >= GALLERY_MAX) throw Object.assign(new Error('The gallery is full for now. Try again another day.'), { status: 409 });
  if (all.filter((e) => e.userId === user.id).length >= PER_MEMBER) {
    throw Object.assign(new Error(`You have ${PER_MEMBER} in the gallery already. Take one down to publish another.`), { status: 409 });
  }
  const id = crypto.randomBytes(6).toString('base64url');
  g[id] = { id, userId: user.id, name: title, code: code.trim(), n: bodies, at: Date.now(), likes: [], reports: [] };
  touch();
  return id;
}

function entry(id) {
  const e = root().gallery[id];
  if (!e) throw Object.assign(new Error('That universe is not in the gallery any more.'), { status: 404 });
  return e;
}
const shown = (e, viewer) => e.reports.length < HIDE_AT || (viewer && Accounts.isAdmin(viewer));

/** A page of the gallery, newest or most liked first. Codes are fetched one at a time. */
export function list(viewer, { sort = 'new', offset = 0 } = {}) {
  const admin = !!(viewer && Accounts.isAdmin(viewer));
  const all = (available() ? Object.values(data().universe?.gallery || {}) : []).filter((e) => shown(e, viewer));
  all.sort(sort === 'top' ? (a, b) => b.likes.length - a.likes.length || b.at - a.at : (a, b) => b.at - a.at);
  const start = Math.max(0, Math.min(Number(offset) || 0, all.length));
  return {
    total: all.length, signedIn: !!viewer, admin,
    items: all.slice(start, start + PAGE).map((e) => ({
      id: e.id, name: e.name, author: Accounts.byId(e.userId)?.displayName || 'A closed account', bodies: e.n, at: e.at,
      likes: e.likes.length, liked: !!(viewer && e.likes.includes(viewer.id)), mine: !!(viewer && e.userId === viewer.id),
      ...(admin ? { reports: e.reports.length } : {}),
    })),
  };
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
    if (e.userId === userId) { delete u.gallery[id]; continue; }
    e.likes = e.likes.filter((x) => x !== userId);
    e.reports = e.reports.filter((x) => x !== userId);
  }
}
