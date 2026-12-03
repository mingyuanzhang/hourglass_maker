import { WALL, CAP, DS } from './model.js';

// Printed parts, in millimetres, Z up, each standing on Z = 0.
// - Body (one print): floor on the bed, lower bulb, throat, upper bulb, and
//   an open top: the end of the upper bulb is the fill hole, with a flat rim.
// - Disk: flat, as wide as the rim. Pour the salt in, then glue it on.
export const PETG = 0.00127;                      // g/mm³
const SEG = 128;                                  // angular segments

// Closed cross-section of the body as (r, z) points: from the axis on the
// bed, up the outside, across the top rim, down the inside to the floor.
export function bodyProfile(glass) {
  const H = glass.height, n = glass.n, O = glass.outer();
  const zt = CAP + H;                                // throat height
  const outer = [], inner = [];
  for (let i = n - 1; i >= 0; i--) { outer.push([O[i], zt - i * DS]); inner.push([glass.R[i], zt - i * DS]); }
  for (let i = 1; i < n; i++) { outer.push([O[i], zt + i * DS]); inner.push([glass.R[i], zt + i * DS]); }
  return [[0, 0], [O[n - 1], 0], ...thin(outer), ...thin(inner.reverse()), [0, CAP]];
}

// The lid: a flat disk as wide as the body's rim.
export const diskRadius = glass => glass.outer()[glass.n - 1];
export const diskProfile = glass => [[0, 0], [diskRadius(glass), 0], [diskRadius(glass), CAP], [0, CAP]];

// Edges of a profile that face down more than `limitDeg` from vertical, off
// the bed: printed in the air, they sag. Inside the closed glass a support
// could never be taken out, so the game only warns about them.
// The profile runs anticlockwise, so an edge's outward normal is (dz, -dr).
export function overhangEdges(profile, limitDeg = 46) {
  const lim = Math.sin(limitDeg * Math.PI / 180), out = [];
  for (let i = 0; i < profile.length; i++) {
    const [r1, z1] = profile[i], [r2, z2] = profile[(i + 1) % profile.length];
    const l = Math.hypot(r2 - r1, z2 - z1);
    if (l < 1e-12 || Math.max(z1, z2) < 1e-6) continue;
    if ((r2 - r1) / l > lim) out.push([r1, z1, r2, z2]);
  }
  return out;
}

// Drop points that lie on a straight line between their neighbours.
function thin(pts) {
  if (pts.length < 3) return pts;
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
export function lathe(profile, seg = SEG) {
  const M = profile.length, ring = M - 2;
  const positions = [0, 0, profile[0][1], 0, 0, profile[M - 1][1]];
  for (let k = 0; k < seg; k++) {
    const a = k / seg * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    for (let j = 1; j < M - 1; j++) {
      const r = profile[j][0];
      positions.push(r * c, r * s, profile[j][1]);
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

export const bodyMesh = glass => lathe(bodyProfile(glass));
export const diskMesh = glass => lathe(diskProfile(glass));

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

// Everything for one hourglass on one plate: the body and its disk.
export function printSet(glass) {
  const rb = Math.max(...glass.outer()), rd = diskRadius(glass);
  return merge([bodyMesh(glass), translate(diskMesh(glass), rb + 6 + rd, 0)]);
}

// Filament for body and disk, grams.
export function filament(glass) {
  return (sectionVolume(bodyProfile(glass)) + sectionVolume(diskProfile(glass))) * PETG;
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
