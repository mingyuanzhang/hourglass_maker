import { WALL, END, DS, NECK_OUT, THREAD_LEN, THREAD_P, THREAD_H, THREAD_CLR, HEAD, NOSE } from './model.js';

// Printed parts, in millimetres, Z up, each standing on Z = 0.
// - Body (one print): floor on the bed, lower bulb, throat, upper bulb, and a
//   collar with an inside thread at the top. No supports: every wall is
//   within 45° of vertical, and the top is open.
// - Plug: a flat knurled head on the bed with a threaded shank that screws
//   into the collar. Its face sits flush with the end of the upper bulb.
export const PETG = 0.00127;                      // g/mm³
const SEG = 128, TZ = 0.125;                      // angular segments; z step along threads

// 0 → 1 → 0 over one pitch: the thread's tooth.
const tooth = x => 1 - Math.abs(2 * (x - Math.floor(x)) - 1);
// Same helix for collar and plug (a flipped plug keeps its handedness).
const phase = (a, z) => z / THREAD_P - a / (2 * Math.PI);

// Outside radius of the wall over inside radius R with slope k.
function outerAt(glass, i) {
  const s = i * DS, k = s <= 0.5 ? 0 : glass.slope(i);
  return Math.max(glass.R[i] + WALL * Math.hypot(1, k), NECK_OUT);
}

// Closed cross-section of the body as (r, z, tag) points: from the axis on the
// bed, up the outside, over the collar rim, down the inside to the floor.
// Points tagged 'in' get the inside thread when revolved.
export function bodyProfile(glass) {
  const H = glass.height, n = glass.n, Ro = glass.endRadius();
  const zt = END + H;                              // throat height
  const zTop = END + 2 * H + THREAD_LEN, Rh = Ro + WALL;
  const outer = [], inner = [];
  for (let i = n - 1; i >= 0; i--) { outer.push([outerAt(glass, i), zt - i * DS]); inner.push([glass.R[i], zt - i * DS]); }
  for (let i = 1; i < n; i++) { outer.push([outerAt(glass, i), zt + i * DS]); inner.push([glass.R[i], zt + i * DS]); }
  const collar = [];
  // From the bulb, a 45° ring narrows to the ridge tips, so the thread starts
  // at full depth on top of it instead of hanging a ledge. The thread stops
  // NOSE short of the rim: a plain bore for the plug to enter.
  for (let z = zTop; z > zt + H + 1e-9; z -= TZ) {
    const u = z - zt - H;
    collar.push(u <= THREAD_H ? [Ro - u, z, 'in', 0] : [Ro, z, 'in', u > THREAD_LEN - NOSE ? 0 : 1]);
  }
  // The bottom end copies the top from outside: a knurled fake head, a groove
  // where the plug's seam would be, a plain collar, then a 45° step out to the bulb.
  const g = 0.4, o0 = outer[0][0];
  const fake = [[Rh, 0, 'knurl'], [Rh, HEAD - g, 'knurl'], [Rh - g, HEAD], [Rh, HEAD + g], [Rh, END - (o0 - Rh)]];
  const pts = [[0, 0], ...fake, ...thin(outer), [Rh, zt + H], [Rh, zTop], ...collar, ...thin(inner.reverse()), [0, END]];
  return pts;
}

export const PLUG_LEN = THREAD_LEN - 0.4;
// The plug, head down: (r, z, tag); 'out' gets the outside thread, 'knurl' the grip.
export function plugProfile(glass) {
  const Ro = glass.endRadius(), Rh = Ro + WALL, Rs = Ro - THREAD_CLR, top = HEAD + PLUG_LEN;
  const pts = [[0, 0], [Rh, 0, 'knurl'], [Rh, HEAD, 'knurl'], [Rs, HEAD]];
  // Thread from the head to NOSE short of the tip; the nose is plain, at the thread's root.
  for (let z = HEAD + TZ; z < top - 1e-9; z += TZ) pts.push([Rs, z, 'out', z > top - NOSE ? 0 : 1]);
  pts.push([Rs - THREAD_H, top], [0, top]);
  return pts;
}

function warp(a, [r, z, tag, amp = 1]) {
  if (tag === 'in') return r - amp * THREAD_H * tooth(phase(a, z));
  if (tag === 'out') return amp ? r - THREAD_H * tooth(phase(a, z)) : r - THREAD_H;
  if (tag === 'knurl') return r - 0.5 * (0.5 + 0.5 * Math.cos(30 * a));
  return r;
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
      const r = warp(a, profile[j]);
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

// The profile as cut at angle a, with threads and grip (for drawing).
export const sectionAt = (profile, a) => profile.map(pt => [warp(a, pt), pt[1]]);

// The profile with threads at their average depth (for volume).
export const meanSection = profile => profile.map(([r, z, tag, amp = 1]) => [tag === 'in' ? r - amp * THREAD_H / 2 : tag === 'out' ? r - (amp ? THREAD_H / 2 : THREAD_H) : tag === 'knurl' ? r - 0.25 : r, z]);

export const bodyMesh = glass => lathe(bodyProfile(glass));
export const plugMesh = glass => lathe(plugProfile(glass));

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

// Everything for one hourglass on one plate: the body and its plug.
export function printSet(glass) {
  const rb = glass.maxRadius() + WALL * Math.SQRT2, rp = glass.endRadius() + WALL;
  return merge([bodyMesh(glass), translate(plugMesh(glass), rb + 6 + rp, 0)]);
}

// Filament for body and plug, grams.
export function filament(glass) {
  return (sectionVolume(meanSection(bodyProfile(glass))) + sectionVolume(meanSection(plugProfile(glass)))) * PETG;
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
