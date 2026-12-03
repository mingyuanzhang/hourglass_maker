// The hourglass is one print: two bulbs that share a neck. The narrowest point
// of the neck (the throat) is the hole the salt runs through, and the walls
// funnel into it at 45° or steeper, so no salt is left on a ledge. One end is
// a flat floor (on the print bed); the other is a threaded opening for pouring
// the salt in, closed by a flat screw-in plug. Inside, both bulbs have the same
// shape: the inside radius R(s) is stored every DS mm, where s is the distance
// from the throat (s = 0) to the end of a bulb (s = height).

export const DS = 0.5;            // profile spacing, mm
export const THROAT = 0.5;        // straight land at the throat on each side, mm
export const WALL = 1.6;          // wall thickness, mm (4 lines of 0.4 mm)
export const NECK_OUT = 7.5;      // the outside of the neck is at least this radius, so it is not a weak point, mm
export const OPEN_MIN = 8;        // the ends are at least this radius, so salt pours in, mm
// Thread sizes follow the screws in ../python3d that print and turn: a coarse
// triangular thread, 1.2 mm deep, with 0.5 mm of radial clearance.
export const THREAD_LEN = 10;     // threaded collar above the top bulb, mm
export const THREAD_P = 3;        // thread pitch, mm (flanks 39° from vertical: printable)
export const THREAD_H = 1.2;      // thread depth, mm
export const THREAD_CLR = 0.5;    // radial clearance between plug and collar, mm
export const NOSE = 1.5;          // plain lead-in at the collar rim and the plug tip, so they line up before the threads meet, mm
export const HEAD = 2.4;          // plug head thickness, mm
// Each end beyond its bulb: collar and plug head on top, and a solid copy of
// them at the bottom (fake head and seam), so the outside looks symmetric.
export const END = THREAD_LEN + HEAD;
export const MAX_SLOPE = 1;       // |dR/ds| ≤ 1: walls within 45° of vertical, printable without support

// Table salt. Grain size and bulk density are typical for fine table salt;
// the angle of repose is the slope of a heap of it.
export const SALT = {
  grain: 0.4,                     // mm
  density: 0.0012,                // g/mm³ (1.2 g/cm³ poured)
  repose: 34 * Math.PI / 180,
  beverlooC: 0.58,
  beverlooK: 1.5,
};
const G = 9810;                   // mm/s²

// Beverloo's law: grains through a round hole flow at a steady rate that does
// not depend on how much is above them. That is why hourglasses keep time.
export function flowRate(D, calibration = 1, salt = SALT) {
  const e = D - salt.beverlooK * salt.grain;
  if (e <= 0) return 0;
  return calibration * salt.beverlooC * salt.density * Math.sqrt(G) * e ** 2.5;   // g/s
}

// Beverloo's law holds only once the hole is wide enough that grains cannot
// bridge it. Real table salt (cubic, a little sticky in damp air) jammed in a
// printed 3 mm hole, so holes start at 4 mm and under ten grains is flagged.
export const MIN_HOLE = 4.0, MAX_HOLE = 6.0;
export const jamRisk = (D, salt = SALT) => D < 10 * salt.grain;

export class Glass {
  constructor(height = 42, R = null, neck = MIN_HOLE / 2) {
    this.height = height;
    this.neck = neck;                 // throat radius = half the hole
    if (R) this.R = Float64Array.from(R);
    else {
      const n = Math.round(height / DS) + 1;
      this.R = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const u = i * DS / height;
        this.R[i] = neck + 16 * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.05)) + 4;
      }
    }
    this.enforce(-1, Infinity);
  }
  clone() { return new Glass(this.height, this.R, this.neck); }
  get D() { return 2 * this.neck; }
  get n() { return this.R.length; }
  r(s) {                                // inside radius at s, linear between samples
    if (s <= 0) return this.R[0];
    const x = s / DS, i = Math.floor(x);
    if (i >= this.n - 1) return this.R[this.n - 1];
    return this.R[i] + (this.R[i + 1] - this.R[i]) * (x - i);
  }
  slope(i) {
    const a = this.R[Math.max(0, i - 1)], b = this.R[Math.min(this.n - 1, i + 1)];
    return (b - a) / (DS * (Math.min(this.n - 1, i + 1) - Math.max(0, i - 1)));
  }

  // Keep the throat at the hole's radius, every radius inside [throat, maxR],
  // every wall within 45° of vertical (which is also steeper than salt's
  // repose, so the funnel drains), and the end wide enough to pour salt in.
  // The anchor (the sample being pulled) wins: the rest of the wall gives way
  // around it, like hot glass.
  enforce(anchor, maxR) {
    const R = this.R, n = this.n, th = Math.round(THROAT / DS), step = MAX_SLOPE * DS, r0 = this.neck;
    for (let i = 0; i < n; i++) R[i] = i <= th ? r0 : Math.min(maxR, Math.max(r0, R[i]));
    if (anchor > th) R[anchor] = Math.min(R[anchor], r0 + (anchor - th) * step);
    for (let pass = 0; pass < 3; pass++) {
      if (anchor > th) {
        for (let i = anchor + 1; i < n; i++) R[i] = Math.min(R[i - 1] + step, Math.max(R[i - 1] - step, R[i]));
        for (let i = anchor - 1; i > th; i--) R[i] = Math.min(R[i + 1] + step, Math.max(R[i + 1] - step, R[i]));
      }
      for (let i = th + 1; i < n; i++) R[i] = Math.min(R[i - 1] + step, Math.max(R[i - 1] - step, R[i]));
    }
    // The opening: raise the end to OPEN_MIN with a 45° cone (keeps the slope rule).
    const open = Math.min(OPEN_MIN, maxR);
    for (let i = n - 1; i > th; i--) R[i] = Math.max(R[i], Math.min(open - (n - 1 - i) * step, r0 + (i - th) * step));
  }
  setNeck(r, maxR) { this.neck = r; this.enforce(-1, maxR); }

  // Pull the wall at s towards radius target, with a soft falloff of width sigma.
  pull(s, target, sigma, maxR) {
    const i0 = Math.max(0, Math.min(this.n - 1, Math.round(s / DS)));
    const delta = target - this.R[i0];
    for (let i = 0; i < this.n; i++) {
      const w = Math.exp(-((((i - i0) * DS) / sigma) ** 2));
      this.R[i] += w * delta;
    }
    this.enforce(i0, maxR);
  }

  // Stretch or squash the bulb to a new height.
  setHeight(h, maxR) {
    h = Math.max(16, h);
    const old = this, n = Math.round(h / DS) + 1, R = new Float64Array(n);
    for (let i = 0; i < n; i++) R[i] = old.r(i * DS * old.height / h);
    this.height = (n - 1) * DS;
    this.R = R;
    this.enforce(-1, maxR);
  }

  maxRadius() { return Math.max(...this.R); }
  outerWidth() { return 2 * (this.maxRadius() + WALL); }
  endRadius() { return this.R[this.n - 1]; }
  // Two bulbs and two ends (the real plug end and its copy).
  totalHeight() { return 2 * (this.height + END); }

  // Inside volume of one half up to s = top, mm³.
  volume(top = this.height) {
    return integrate(this, 0, Math.min(top, this.height), (s, R) => Math.PI * R * R);
  }
}

// Midpoint sum over thin slices; the last slice may be partial.
function integrate(glass, a, b, area, ds = 0.25) {
  let v = 0;
  for (let s = a; s < b; s += ds) {
    const h = Math.min(ds, b - s), m = s + h / 2;
    v += area(m, glass.r(m)) * h;
  }
  return v;
}

// Salt in the upper half. It starts level at the fill height. As it drains a
// crater opens over the hole: a cone at the angle of repose whose tip ring is
// at height zc on the hole's rim. Salt stays below the crater surface and
// below the fill level. Where the wall is flatter than the repose angle, salt
// is left lying on it when zc reaches the hole.
export function upperArea(s, R, fill, zc, D) {
  if (s > fill) return 0;
  const rmin = s <= zc ? 0 : D / 2 + (s - zc) / Math.tan(SALT.repose);
  return rmin >= R ? 0 : Math.PI * (R * R - rmin * rmin);
}
export function upperVolume(glass, fill, zc, D) {
  return integrate(glass, 0, Math.min(fill, glass.height), (s, R) => upperArea(s, R, fill, zc, D));
}

// Salt in the lower half: a heap whose peak is at depth up below the throat.
export function lowerArea(u, R, up) {
  if (u <= up) return 0;
  const rr = Math.min(R, (u - up) / Math.tan(SALT.repose));
  return Math.PI * rr * rr;
}
export function lowerVolume(glass, up) {
  return integrate(glass, 0, glass.height, (u, R) => lowerArea(u, R, up));
}

function solveDecreasing(f, target, lo, hi) {      // f decreasing on [lo, hi]
  for (let k = 0; k < 48; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
function solveIncreasing(f, target, lo, hi) {
  for (let k = 0; k < 48; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Fill height that holds a given mass of salt (grams), level in the upper half.
export function fillForMass(glass, grams) {
  const v = grams / SALT.density;
  if (v >= glass.volume()) return glass.height;
  return solveIncreasing(s => glass.volume(s), v, 0, glass.height);
}
export const massForFill = (glass, fill) => glass.volume(fill) * SALT.density;

// The whole run of one turn, worked out in advance: how much salt can leave
// the top (some may stay on flat ledges), how much the bottom can take before
// the heap reaches the hole and chokes it, and so how long it runs.
export function plan(glass, fill, D, calibration = 1) {
  const rate = flowRate(D, calibration);
  const start = upperVolume(glass, fill, glass.height + 1e3, D);
  const residue = upperVolume(glass, fill, 0, D);
  const canLeave = (start - residue) * SALT.density;
  const canTake = lowerVolume(glass, 0) * SALT.density;
  const passes = Math.min(canLeave, canTake);
  const choked = canTake < canLeave - 1e-6;
  return {
    rate, grams: start * SALT.density, passes, residue: residue * SALT.density,
    choked, stuck: choked ? canLeave - canTake : 0,
    time: rate > 0 ? passes / rate : Infinity,
    jam: jamRisk(D),
  };
}

// State of the run after `grams` have passed: crater height above, heap peak below.
export function stateAt(glass, fill, D, grams) {
  const start = upperVolume(glass, fill, glass.height + 1e3, D);
  const vUp = Math.max(0, start - grams / SALT.density);
  const zc = vUp >= start - 1e-9 ? glass.height + 1e3
    : solveIncreasing(z => upperVolume(glass, fill, z, D), vUp, 0, fill + glass.maxRadius() * Math.tan(SALT.repose) + 1);
  const vLow = grams / SALT.density;
  const up = vLow <= 0 ? glass.height : solveDecreasing(u => lowerVolume(glass, u), vLow, 0, glass.height);
  return { zc, up };
}
