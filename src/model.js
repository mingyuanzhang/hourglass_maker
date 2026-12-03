// The hourglass is two identical printed halves joined at the neck by a sleeve,
// with a thin washer between them whose hole is the orifice. A half is a solid
// of revolution: its inside radius R(s) is stored every DS mm, where s is the
// distance from the washer (s = 0) to the inside of the cap (s = height).

export const DS = 0.5;            // profile spacing, mm
export const BORE_R = 4;          // inside radius of the neck tube, mm
export const BORE_LEN = 9;        // straight neck tube (the spigot), mm
export const WALL = 1.6;          // wall thickness, mm (4 lines of 0.4 mm)
export const CAP = 1.6;           // cap (end) thickness, mm
export const WASHER_T = 1.2;      // washer thickness, mm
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

// Below about five grains across, a hole jams now and then.
export const jamRisk = (D, salt = SALT) => D < 6 * salt.grain;

export class Glass {
  constructor(height = 42, R = null) {
    this.height = height;
    if (R) this.R = Float64Array.from(R);
    else {
      const n = Math.round(height / DS) + 1;
      this.R = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const s = i * DS;
        const u = (s - BORE_LEN) / (height - BORE_LEN);
        this.R[i] = s <= BORE_LEN ? BORE_R : BORE_R + 14 * Math.sin(Math.PI * Math.min(1, u * 0.8 + 0.1)) + Math.min(s - BORE_LEN, 4);
      }
      this.enforce(-1, Infinity);
    }
  }
  clone() { return new Glass(this.height, this.R); }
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

  // Keep the neck a straight tube, every radius inside [BORE_R, maxR], and
  // every wall within 45° of vertical. The anchor (the sample being pulled)
  // wins: the rest of the wall gives way around it, like hot glass.
  enforce(anchor, maxR) {
    const R = this.R, n = this.n, bore = Math.round(BORE_LEN / DS), step = MAX_SLOPE * DS;
    for (let i = 0; i < n; i++) R[i] = i <= bore ? BORE_R : Math.min(maxR, Math.max(BORE_R, R[i]));
    if (anchor > bore) R[anchor] = Math.min(R[anchor], BORE_R + (anchor - bore) * step);
    for (let pass = 0; pass < 3; pass++) {
      if (anchor > bore) {
        for (let i = anchor + 1; i < n; i++) R[i] = Math.min(R[i - 1] + step, Math.max(R[i - 1] - step, R[i]));
        for (let i = anchor - 1; i > bore; i--) R[i] = Math.min(R[i + 1] + step, Math.max(R[i + 1] - step, R[i]));
      }
      for (let i = bore + 1; i < n; i++) R[i] = Math.min(R[i - 1] + step, Math.max(R[i - 1] - step, R[i]));
    }
  }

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

  // Stretch or squash the bulb (not the neck tube) to a new height.
  setHeight(h, maxR) {
    h = Math.max(BORE_LEN + 8, h);
    const old = this, n = Math.round(h / DS) + 1, R = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * DS;
      R[i] = s <= BORE_LEN ? BORE_R : old.r(BORE_LEN + (s - BORE_LEN) * (old.height - BORE_LEN) / (h - BORE_LEN));
    }
    this.height = (n - 1) * DS;
    this.R = R;
    this.enforce(-1, maxR);
  }

  maxRadius() { return Math.max(...this.R); }
  outerWidth() { return 2 * (this.maxRadius() + WALL); }
  totalHeight() { return 2 * (this.height + CAP) + WASHER_T; }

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

// Salt in the lower half: a heap whose peak is at depth up below the washer.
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
