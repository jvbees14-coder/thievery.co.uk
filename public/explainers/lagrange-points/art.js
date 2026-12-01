// How Lagrange points work: the physics and the pictures the scene and the
// thumbnail share.
//
// Chapters 1 to 3 are the restricted three-body problem in the frame that
// turns with the planet: a star of mass 1 − μ and a planet of mass μ, one unit
// apart, going round their shared centre once every 2π units of time, and a
// small body too light to pull on either. In that frame the star sits at
// (−μ, 0) and the planet at (1 − μ, 0), and the small body feels their
// gravity, the outward (centrifugal) push of the turning frame, and the
// sideways (Coriolis) push of moving in it:
//
//   x'' =  2y' + x − (1 − μ)(x + μ)/r1³ − μ(x − 1 + μ)/r2³
//   y'' = −2x' + y − (1 − μ)y/r1³      − μy/r2³
//
// It is stepped with fourth-order Runge–Kutta. The five Lagrange points are
// where those pulls and pushes balance on a body at rest in the frame.

export const TAU = Math.PI * 2;

function accel(x, y, vx, vy, mu) {
  const dx1 = x + mu, dx2 = x - 1 + mu;
  const r1 = Math.sqrt(dx1 * dx1 + y * y), r2 = Math.sqrt(dx2 * dx2 + y * y) + 1e-9;
  const a1 = (1 - mu) / (r1 * r1 * r1), a2 = mu / (r2 * r2 * r2);
  return [2 * vy + x - a1 * dx1 - a2 * dx2, -2 * vx + y - a1 * y - a2 * y];
}

/** One Runge–Kutta step of a body [x, y, vx, vy] in the turning frame. */
export function rk4(p, h, mu) {
  const [x, y, vx, vy] = p;
  const [ax1, ay1] = accel(x, y, vx, vy, mu);
  const x2 = x + vx * h / 2, y2 = y + vy * h / 2, vx2 = vx + ax1 * h / 2, vy2 = vy + ay1 * h / 2;
  const [ax2, ay2] = accel(x2, y2, vx2, vy2, mu);
  const x3 = x + vx2 * h / 2, y3 = y + vy2 * h / 2, vx3 = vx + ax2 * h / 2, vy3 = vy + ay2 * h / 2;
  const [ax3, ay3] = accel(x3, y3, vx3, vy3, mu);
  const x4 = x + vx3 * h, y4 = y + vy3 * h, vx4 = vx + ax3 * h, vy4 = vy + ay3 * h;
  const [ax4, ay4] = accel(x4, y4, vx4, vy4, mu);
  p[0] = x + h / 6 * (vx + 2 * vx2 + 2 * vx3 + vx4);
  p[1] = y + h / 6 * (vy + 2 * vy2 + 2 * vy3 + vy4);
  p[2] = vx + h / 6 * (ax1 + 2 * ax2 + 2 * ax3 + ax4);
  p[3] = vy + h / 6 * (ay1 + 2 * ay2 + 2 * ay3 + ay4);
}

/** The pull along the line through star and planet, for a body at rest at x. */
function lineForce(x, mu) {
  const d1 = x + mu, d2 = x - 1 + mu;
  return x - (1 - mu) * d1 / Math.abs(d1 * d1 * d1) - mu * d2 / Math.abs(d2 * d2 * d2);
}
function solve(lo, hi, mu) {
  let a = lo, b = hi, fa = lineForce(a, mu);
  for (let i = 0; i < 80; i++) {
    const m = (a + b) / 2, fm = lineForce(m, mu);
    if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}

/** The five points, each [x, y] in the turning frame. */
export function lagrangePoints(mu) {
  const h = Math.cbrt(mu / 3);
  return {
    L1: [solve(1 - mu - h * 3, 1 - mu - 1e-6, mu), 0],
    L2: [solve(1 - mu + 1e-6, 1 - mu + h * 3, mu), 0],
    L3: [solve(-1.5, -mu - 1e-3, mu), 0],
    L4: [0.5 - mu, Math.sqrt(3) / 2],
    L5: [0.5 - mu, -Math.sqrt(3) / 2],
  };
}

/** The effective potential (the Jacobi landscape): higher is a harder climb. */
export function potential(x, y, mu) {
  const r1 = Math.hypot(x + mu, y), r2 = Math.hypot(x - 1 + mu, y);
  return -(x * x + y * y) / 2 - (1 - mu) / r1 - mu / r2;
}

/** The landscape, drawn once into a small image in a few bands of colour. */
export function landscape(w, h, mu, toWorld, inks) {
  const img = new ImageData(w, h);
  const ref = potential(...lagrangePoints(mu).L1, mu);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [x, y] = toWorld(i, j);
      const v = potential(x, y, mu);
      // Bands a little apart in height, deeper (darker) toward each body.
      const band = Math.floor((v - ref) * 14);
      const t = Math.max(0, Math.min(1, 0.5 + band * 0.06));
      const c = inks[Math.abs(band) % 2];
      const o = (j * w + i) * 4;
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2];
      img.data[o + 3] = Math.round(255 * (0.08 + 0.22 * (1 - t)));
    }
  }
  return img;
}
