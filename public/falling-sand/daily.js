/* Falling Sand — the daily challenge.

   One puzzle a day, the same for everybody, worked out from the date (UTC):
   which kind of puzzle, where everything sits, and how many different
   elements you may use. The world itself is not deterministic (the grains
   tumble a little differently each run), so the result is judged on what
   you used, not on replaying your moves.

   Score: fewest different elements, then fewest grains painted. The Heat and
   Cool brushes count as elements; some elements are off the menu for a
   puzzle because they would be the answer itself (no painting glass to
   "make glass"). Needs sim.js loaded first. */

const DAILY_W = 150, DAILY_H = 150;
const DAILY_HOLD = 90;   // the goal must hold for this many ticks (1.5 s) in a row
const DAILY_KINDS = ['cup', 'glass', 'melt', 'grow', 'rust', 'pond'];
const DAILY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dailySeed(day, salt) {
  let h = 2166136261;
  const s = `falling-sand ${day} ${salt}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dailyDayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** The day's puzzle: what to do, the limits, and a builder for its world. */
function dailyPuzzle(day) {
  const rng = mulberry32(dailySeed(day, 'puzzle'));
  const R = (a, b) => a + rng() * (b - a);
  const I = (a, b) => Math.floor(R(a, b + 1));
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  // Every run of six days has each kind of puzzle once, in a shuffled order.
  const dn = Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000);
  const order = DAILY_KINDS.slice(), srng = mulberry32(dailySeed(String(Math.floor(dn / 6)), 'order'));
  for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(srng() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
  const kind = order[((dn % 6) + 6) % 6];
  const W = DAILY_W, H = DAILY_H;
  const F = FS;
  const g = new F.Grid(W, H);
  const mirror = rng() < 0.5;
  const X = (x) => (mirror ? W - 1 - x : x);
  const rectM = (x0, y0, x1, y1, t, fix) => g.rect(Math.min(X(x0), X(x1)), y0, Math.max(X(x0), X(x1)), y1, t, fix);
  const lineM = (x0, y0, x1, y1, th, t, fix) => g.line(X(x0), y0, X(x1), y1, th, t, fix);
  const zoneM = (x0, y0, x1, y1) => [Math.min(X(x0), X(x1)), y0, Math.max(X(x0), X(x1)), y1];
  // Every puzzle stands on bedrock the player can't paint over.
  g.rect(0, H - 3, W - 1, H - 1, F.STONE, true);
  const p = { day, kind, W, H, limit: 3, banned: [F.CLONE, F.VOID], goal: null, overlay: [] };

  if (kind === 'cup') {
    const tw = I(30, 40), th = I(24, 32), tx0 = 8, ty0 = I(12, 20);
    const tx1 = tx0 + tw + 2, ty1 = ty0 + th + 2;
    // No metal or ice plug: water rusts metal and room air melts ice, so those
    // would open by themselves. Glass can't be burnt or eaten: the way past it
    // is to sink something dense into the tank so the water overflows.
    const plug = pick([F.WOOD, F.STONE, F.GLASS]);
    rectM(tx0, ty0, tx0 + 1, ty1, F.STONE, true);            // tank walls
    rectM(tx1 - 1, ty0, tx1, ty1, F.STONE, true);
    rectM(tx0, ty1 - 1, tx1, ty1, F.STONE, true);
    rectM(tx0 + 2, ty0 + 6, tx1 - 2, ty1 - 2, F.WATER);       // water
    rectM(tx1 - 1, ty1 - 9, tx1, ty1 - 2, plug, true);        // the plug in the outlet
    const cw = I(26, 34), cx1 = W - I(8, 16), cx0 = cx1 - cw, cTop = I(H - 48, H - 38);
    rectM(cx0, cTop, cx0 + 2, H - 4, F.STONE, true);          // the cup
    rectM(cx1 - 2, cTop, cx1, H - 4, F.STONE, true);
    // A ramp from under the outlet, down to just past the cup's near rim.
    lineM(tx1 + 1, ty1 + 1, cx0 + 5, cTop - 6, 3, F.STONE, true);
    rectM(tx1 + 1, ty1 - 10, tx1 + 1, ty1 + 1, F.EMPTY);
    p.zone = zoneM(cx0 + 3, cTop, cx1 - 3, H - 4);
    p.need = Math.round(tw * (th - 4) * 0.3);
    p.banned.push(F.WATER, F.BRINE, F.ICE, F.STEAM);
    p.title = 'Fill the cup';
    p.text = `Get ${p.need} drops of the tank's water into the cup.`;
    p.goal = { els: [F.WATER, F.BRINE], rect: p.zone };
    p.check = (r) => ({ ok: r.zone >= p.need, progress: `${Math.min(r.zone, p.need)} / ${p.need} in the cup` });
    p.overlay.push({ rect: p.zone });
  } else if (kind === 'glass') {
    p.limit = 2;
    const lavaPool = rng() < 0.6;
    // A lava pool holds only so much heat, so it can make less glass than a heap.
    p.need = lavaPool ? I(3, 6) * 10 : I(8, 14) * 10;
    if (lavaPool) {
      // A pool of lava in a basin.
      const bw = I(34, 50), bx0 = I(20, W - bw - 20), by0 = H - I(16, 22);
      g.rect(bx0, by0, bx0 + 2, H - 4, F.STONE, true);
      g.rect(bx0 + bw - 2, by0, bx0 + bw, H - 4, F.STONE, true);
      g.rect(bx0 + 3, by0 + 5, bx0 + bw - 3, H - 4, F.LAVA);
    } else {
      // A heap of sand on a stone table.
      const tx0 = I(30, 60), tw = I(40, 56);
      g.rect(tx0, H - 30, tx0 + tw, H - 27, F.STONE, true);
      g.rect(tx0 + 4, H - 26, tx0 + 6, H - 4, F.STONE, true);
      g.rect(tx0 + tw - 6, H - 26, tx0 + tw - 4, H - 4, F.STONE, true);
      for (let x = 0; x < tw - 6; x++) { const hh = Math.round(12 * Math.sin(Math.PI * x / (tw - 6))); g.rect(tx0 + 3 + x, H - 31 - hh, tx0 + 3 + x, H - 31, F.SAND); }
    }
    p.banned.push(F.GLASS);
    p.title = 'Make glass';
    p.text = `Make ${p.need} grains of glass.`;
    p.check = (r) => ({ ok: r.counts[F.GLASS] >= p.need, progress: `${Math.min(r.counts[F.GLASS], p.need)} / ${p.need} glass` });
  } else if (kind === 'melt') {
    p.limit = 2;
    const cold = rng() < 0.45;
    const bw = I(40, 60), bx0 = Math.floor((W - bw) / 2) + I(-20, 20), bh = I(18, 26);
    g.rect(bx0 - 3, H - 4 - bh - 6, bx0 - 1, H - 4, F.STONE, true);
    g.rect(bx0 + bw + 1, H - 4 - bh - 6, bx0 + bw + 3, H - 4, F.STONE, true);
    g.T = cold ? -35 : -12;
    g.rect(bx0, H - 4 - bh, bx0 + bw, H - 4, F.ICE, true);
    g.T = undefined;
    if (rng() < 0.5) g.rect(bx0 - 10, H - 4 - bh - 14, bx0 + Math.floor(bw * 0.6), H - 4 - bh - 12, F.STONE, true);   // a roof over part of it
    p.banned.push(F.ICE);
    p.title = 'Thaw the block';
    // Room air would melt it eventually, so there's a clock: 60 seconds of world time.
    p.maxTicks = 60 * 60;
    p.text = `Melt every bit of the ice block within 60 seconds. It is at ${cold ? '−35' : '−12'} °C.`;
    p.check = (r) => ({ ok: r.counts[F.ICE] === 0, progress: `${r.counts[F.ICE]} ice left` });
  } else if (kind === 'grow') {
    p.limit = 2;
    const ground = H - 10;
    g.rect(0, ground, W - 1, H - 4, F.SAND);
    const lineRow = ground - I(32, 42);
    // A stone shelf across the middle with one gap to grow through.
    const sy = ground - I(14, 20), gap = I(20, W - 30), gw = I(5, 9);
    g.rect(0, sy, gap - 1, sy + 2, F.STONE, true);
    g.rect(gap + gw, sy, W - 1, sy + 2, F.STONE, true);
    p.row = lineRow;
    p.banned.push(F.PLANT);
    p.title = 'Reach the line';
    p.text = 'Grow a plant up to the dashed line.';
    p.check = (r) => {
      const top = r.firstRow[F.PLANT];
      return { ok: top >= 0 && top <= lineRow, progress: top >= 0 ? `${Math.max(0, top - lineRow)} rows to go` : 'no plant yet' };
    };
    p.overlay.push({ row: lineRow });
  } else if (kind === 'rust') {
    p.limit = 2;
    const bw = I(50, 70), bx0 = Math.floor((W - bw) / 2) + I(-15, 15), by = H - I(12, 18);
    g.rect(bx0 - 6, by - 12, bx0 - 4, H - 4, F.STONE, true);
    g.rect(bx0 + bw + 4, by - 12, bx0 + bw + 6, H - 4, F.STONE, true);
    g.rect(bx0, by, bx0 + bw, by + 3, F.METAL, true);
    g.rect(bx0 + 2, by + 4, bx0 + 4, H - 4, F.STONE, true);
    g.rect(bx0 + bw - 4, by + 4, bx0 + bw - 2, H - 4, F.STONE, true);
    p.need = I(5, 8) * 10;
    p.banned.push(F.RUST);
    p.title = 'Rust the beam';
    p.text = `Turn ${p.need} pieces of the iron beam to rust.`;
    p.check = (r) => ({ ok: r.counts[F.RUST] >= p.need, progress: `${Math.min(r.counts[F.RUST], p.need)} / ${p.need} rust` });
  } else {
    p.limit = 2;
    const bw = I(44, 64), bx0 = Math.floor((W - bw) / 2) + I(-20, 20), depth = I(10, 15), top = H - 4 - depth;
    g.rect(bx0 - 3, top - 4, bx0 - 1, H - 4, F.STONE, true);
    g.rect(bx0 + bw + 1, top - 4, bx0 + bw + 3, H - 4, F.STONE, true);
    g.rect(bx0, top, bx0 + bw, H - 4, F.WATER);
    if (rng() < 0.5) g.rect(bx0 - 20, top - 30, bx0 + bw + 20, top - 28, F.STONE, true);   // a low ceiling: steam can't just leave
    p.zone = [bx0, top - 4, bx0 + bw, H - 4];
    p.banned.push(F.WATER, F.BRINE);
    p.title = 'Empty the pond';
    p.text = 'Leave no liquid water in the pond.';
    p.goal = { els: [F.WATER, F.BRINE], rect: p.zone };
    p.check = (r) => ({ ok: r.zone === 0, progress: `${r.zone} drops of liquid left` });
    p.overlay.push({ rect: p.zone });
  }
  p.grid = g;
  return p;
}
