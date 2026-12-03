import { BORE_R, BORE_LEN, WALL, CAP, WASHER_T, DS } from './model.js';

// Printed parts, in millimetres, Z up, each standing on Z = 0.
// - Half (print two): cap on the bed, neck tube (spigot) on top.
// - Sleeve: a tube both spigots push into.
// - Washers: discs with the orifice; notches on the rim number them 1–4.
export const SPIGOT_R = BORE_R + WALL;           // outside of the neck tube
export const FIT = 0.12;                          // sleeve clearance on the radius
export const SLEEVE_IN = SPIGOT_R + FIT;
export const SLEEVE_OUT = SLEEVE_IN + 1.6;
export const SLEEVE_LEN = 2 * (BORE_LEN - 1.5) + WASHER_T;
export const WASHER_R = SLEEVE_IN - 0.1;
export const WASHER_STEP = 0.15;                  // printed holes come out small: a set of four sizes
export const PETG = 0.00127;                      // g/mm³
const SEG = 128;

// Closed cross-section of a half, as (r, z) points from the axis at the bottom
// round the outside, over the spigot rim, down the inside, to the axis inside.
export function halfProfile(glass) {
  const H = glass.height, n = glass.n, top = H + CAP;
  const outer = [], inner = [];
  for (let i = n - 1; i >= 0; i--) {
    const s = i * DS, R = glass.R[i];
    const k = s <= BORE_LEN ? 0 : glass.slope(i);
    outer.push([R + WALL * Math.hypot(1, k), top - s]);
    inner.push([R, top - s]);
  }
  const pts = [[0, 0], [outer[0][0], 0], ...outer, ...inner.reverse(), [0, CAP]];
  return thin(pts);
}

// Drop points that lie on a straight line between their neighbours.
function thin(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cross) > 1e-6) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// Revolve a profile whose first and last points sit on the axis. Those two
// become single shared vertices, so the surface is closed.
export function lathe(profile, seg = SEG, radiusAt = null) {
  const M = profile.length, ring = M - 2;
  const positions = [0, 0, profile[0][1], 0, 0, profile[M - 1][1]];
  for (let k = 0; k < seg; k++) {
    const a = k / seg * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    for (let j = 1; j < M - 1; j++) {
      const f = radiusAt ? radiusAt(a, j) : 1;
      positions.push(profile[j][0] * f * c, profile[j][0] * f * s, profile[j][1]);
    }
  }
  const at = (k, j) => j === 0 ? 0 : j === M - 1 ? 1 : 2 + (k % seg) * ring + j - 1;
  const indices = [];
  for (let k = 0; k < seg; k++) {
    for (let j = 0; j < M - 1; j++) {
      if (j > 0) indices.push(at(k, j), at(k + 1, j), at(k, j + 1));
      if (j + 1 < M - 1) indices.push(at(k + 1, j), at(k + 1, j + 1), at(k, j + 1));
    }
  }
  return orient({ positions: Float64Array.from(positions), indices: Uint32Array.from(indices) });
}

// Flip winding if needed so normals point out (positive volume).
function orient(mesh) {
  if (meshVolume(mesh) < 0) {
    const idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  }
  return mesh;
}

// A ring (tube or washer) as a closed rectangle section that does not touch
// the axis: revolve it as a torus-like band.
export function ring(rIn, rOut, height, seg = SEG, outerAt = null) {
  const sec = [[rIn, 0], [rOut, 0], [rOut, height], [rIn, height]];
  const positions = [], indices = [];
  for (let k = 0; k < seg; k++) {
    const a = k / seg * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    for (const [r0, z] of sec) {
      const r = r0 === rOut && outerAt ? outerAt(a) : r0;
      positions.push(r * c, r * s, z);
    }
  }
  const at = (k, j) => (k % seg) * 4 + (j % 4);
  for (let k = 0; k < seg; k++) {
    for (let j = 0; j < 4; j++) indices.push(at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j), at(k + 1, j + 1), at(k, j + 1));
  }
  return orient({ positions: Float64Array.from(positions), indices: Uint32Array.from(indices) });
}

export function halfMesh(glass) { return lathe(halfProfile(glass)); }
export const sleeveMesh = () => ring(SLEEVE_IN, SLEEVE_OUT, SLEEVE_LEN);

// Washer number `count` (1–4) has that many notches in its rim.
export function washerMesh(D, count) {
  const notch = 0.6, width = 0.12;   // notch depth (mm) and half-width (radians)
  const outerAt = a => {
    for (let i = 0; i < count; i++) {
      const c = i / count * 2 * Math.PI;
      const d = Math.abs(((a - c + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (d < width) return WASHER_R - notch;
    }
    return WASHER_R;
  };
  return ring(D / 2, WASHER_R, WASHER_T, 192, outerAt);
}
export const washerSizes = D => [0, 1, 2, 3].map(i => +(D + i * WASHER_STEP).toFixed(2));

export function translate(mesh, dx, dy) {
  const p = Float64Array.from(mesh.positions);
  for (let i = 0; i < p.length; i += 3) { p[i] += dx; p[i + 1] += dy; }
  return { positions: p, indices: mesh.indices };
}
export function merge(meshes) {
  let nv = 0, ni = 0;
  for (const m of meshes) { nv += m.positions.length; ni += m.indices.length; }
  const positions = new Float64Array(nv), indices = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const m of meshes) {
    positions.set(m.positions, ov);
    for (let i = 0; i < m.indices.length; i++) indices[oi + i] = m.indices[i] + ov / 3;
    ov += m.positions.length; oi += m.indices.length;
  }
  return { positions, indices };
}

// Everything for one hourglass on one plate: two halves, a sleeve and four washers.
export function printSet(glass, D) {
  const rh = glass.maxRadius() + WALL, gap = 6;
  const parts = [
    translate(halfMesh(glass), 0, 0),
    translate(halfMesh(glass), 2 * rh + gap, 0),
  ];
  const y = -(rh + gap + SLEEVE_OUT);
  parts.push(translate(sleeveMesh(), -rh + SLEEVE_OUT, y));
  washerSizes(D).forEach((d, i) => parts.push(translate(washerMesh(d, i + 1), -rh + 2 * SLEEVE_OUT + gap + WASHER_R + i * (2 * WASHER_R + 3), y)));
  return merge(parts);
}

// Filament for the set, grams (two halves, sleeve, one washer).
export function filament(glass) {
  const half = sectionVolume(halfProfile(glass));
  const sleeve = Math.PI * (SLEEVE_OUT ** 2 - SLEEVE_IN ** 2) * SLEEVE_LEN;
  const washer = Math.PI * (WASHER_R ** 2 - 1.5 ** 2) * WASHER_T;
  return (2 * half + sleeve + 4 * washer) * PETG;
}

// Volume of revolution of a closed (r, z) polygon (Pappus, exact for polygons).
export function sectionVolume(pts) {
  let v = 0;
  for (let i = 0; i < pts.length; i++) {
    const [r1, z1] = pts[i], [r2, z2] = pts[(i + 1) % pts.length];
    v += (r1 * r1 + r1 * r2 + r2 * r2) * (z2 - z1);
  }
  return Math.abs(v) * Math.PI / 3;
}

export function meshVolume(mesh) {
  const p = mesh.positions, idx = mesh.indices;
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

// Every edge used once in each direction by exactly two triangles.
export function checkClosed(mesh) {
  const directed = new Map(), idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const key = idx[t + e] + ',' + idx[t + (e + 1) % 3];
      directed.set(key, (directed.get(key) || 0) + 1);
    }
  }
  let open = 0, repeated = 0;
  for (const [key, count] of directed) {
    if (count > 1) repeated++;
    const [a, b] = key.split(',');
    if (!directed.has(b + ',' + a)) open++;
  }
  return { closed: open === 0 && repeated === 0, open, repeated };
}

// Down-facing triangles steeper than `limit` from vertical need support,
// unless they lie on the bed.
export function overhangs(mesh, limitDeg = 46) {
  const p = mesh.positions, idx = mesh.indices, lim = -Math.sin(limitDeg * Math.PI / 180);
  let bad = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    const onBed = Math.max(p[a + 2], p[b + 2], p[c + 2]) < 1e-6;
    if (nz / l < lim && !onBed) bad++;
  }
  return bad;
}

export function toSTL(mesh, header = 'Hourglass print set. Units: mm.') {
  const { positions: p, indices: idx } = mesh;
  const count = idx.length / 3;
  const buffer = new ArrayBuffer(84 + count * 50), view = new DataView(buffer);
  for (let i = 0; i < Math.min(80, header.length); i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, count, true);
  let o = 84;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const x of [nx / l, ny / l, nz / l, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]) { view.setFloat32(o, x, true); o += 4; }
    view.setUint16(o, 0, true); o += 2;
  }
  return buffer;
}
