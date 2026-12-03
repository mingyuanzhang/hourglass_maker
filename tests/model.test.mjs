import test from 'node:test';
import assert from 'node:assert/strict';
import { Glass, DS, THROAT, WALL, CAP, flowRate, plan, stateAt, fillForMass, massForFill, upperVolume, lowerVolume } from '../src/model.js';
import { bodyMesh, diskMesh, checkClosed, overhangs, overhangEdges, meshVolume, sectionVolume, bodyProfile, diskProfile, diskRadius } from '../src/print.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

// A bulb of radius rb: 45° cone up from the neck tube, straight side, 45° cone down to the cap radius rc.
// The throat is the hole: radius D / 2, then a 45° funnel.
function bulb(height, rb, rc = rb, maxR = Infinity, D = 4) {
  const g = new Glass(height, null, D / 2);
  for (let i = 0; i < g.n; i++) {
    const s = i * DS;
    g.R[i] = Math.min(rb, D / 2 + Math.max(0, s - THROAT), rc + (height - s));
  }
  g.enforce(maxR);
  return g;
}

test('Beverloo flow for table salt through a 3 mm hole is about 0.6 g/s', () => {
  close(flowRate(3), 0.615, 0.01);
  assert.ok(flowRate(2.6) < flowRate(3));
  assert.equal(flowRate(0.5), 0);
});

test('the shape is free: any angle, any neck; only the throat is the narrowest point', () => {
  const g = new Glass(45, null, 2.2);
  g.pull(30, 40, 3, Infinity);                 // a steep, flat shoulder
  g.pull(10, 30, 1, Infinity);
  let steepest = 0;
  for (let i = 1; i < g.n; i++) steepest = Math.max(steepest, Math.abs(g.R[i] - g.R[i - 1]) / DS);
  assert.ok(steepest > 3, `walls can be flatter than 45° (slope ${steepest.toFixed(1)})`);
  g.pull(g.height - 1, 0, 2, Infinity);
  for (let i = 0; i < g.n; i++) {
    if (i * DS <= THROAT) assert.equal(g.R[i], 2.2);
    assert.ok(g.R[i] >= 2.2 - 1e-9);
  }
  g.setNeck(0.5, Infinity);
  assert.equal(g.R[0], 0.5);
  g.setNeck(12, Infinity);
  assert.ok(g.R.every(r => r >= 12), 'a wide neck pushes the walls out');
});

test('the wall is the same thickness at any angle', () => {
  const g = new Glass(40, null, 2);
  g.pull(20, 30, 2, Infinity);
  const O = g.outer();
  // Every inside point is at least WALL from the outside polyline, and every
  // outside point is about WALL from the inside.
  for (let i = 0; i < g.n; i++) {
    let dIn = Infinity;
    for (let j = 0; j < g.n; j++) dIn = Math.min(dIn, Math.hypot(O[i] - g.R[j], (i - j) * DS));
    assert.ok(dIn >= WALL - 1e-9 && dIn <= WALL + 0.15, `outside at ${i * DS} is ${dIn.toFixed(2)} from the inside`);
  }
});

test('fill and mass are inverses; volumes of a cylinder-ish glass match', () => {
  const g = bulb(40, 15);
  for (const grams of [5, 12, 20]) close(massForFill(g, fillForMass(g, grams)), grams, 0.01);
  // Level salt above the crater tip equals the full fill volume.
  const fill = 30;
  close(upperVolume(g, fill, 1e3, 4), g.volume(fill), 1e-6);
  assert.equal(lowerVolume(g, g.height), 0);
});

test('a 45° funnel drains completely; a flat shoulder keeps some salt', () => {
  const steep = bulb(40, 14);
  const p = plan(steep, 25, 4);
  assert.ok(!p.choked);
  assert.ok(p.residue < 0.5, `residue ${p.residue}`);
  close(p.time, p.passes / p.rate, 1e-9);
  const flat = bulb(40, 14);
  for (let i = 0; i < flat.n; i++) if (i * DS > THROAT) flat.R[i] = 14;   // flat floor round the hole
  assert.ok(plan(flat, 25, 4).residue > 2, 'salt lies on the flat floor');
});

test('too much salt chokes: the heap reaches the neck', () => {
  const g = bulb(40, 14);
  const full = plan(g, g.height, 4);
  assert.ok(full.choked, 'a full top cannot fit below');
  const ok = plan(g, g.height * 0.5, 4);
  assert.ok(!ok.choked);
});

test('run state moves monotonically from full top to heap below', () => {
  const g = bulb(40, 14), fill = 22, D = 4, p = plan(g, fill, D);
  let lastZ = Infinity, lastUp = Infinity;
  for (let k = 1; k <= 10; k++) {
    const { zc, up } = stateAt(g, fill, D, p.passes * k / 10);
    assert.ok(zc <= lastZ + 1e-6 && up <= lastUp + 1e-6);
    lastZ = zc; lastUp = up;
  }
  assert.ok(lastUp > 0, 'heap stays below the neck when not choked');
});

test('the body and disk are closed, stack up, and the disk covers the hole', () => {
  const g = new Glass(45, null, 2);
  g.pull(30, 22, 8, Infinity);
  for (const [mesh, prof] of [[bodyMesh(g), bodyProfile(g)], [diskMesh(g), diskProfile(g)]]) {
    assert.ok(checkClosed(mesh).closed);
    const v = sectionVolume(prof);
    close(meshVolume(mesh), v, v * 0.01, 'mesh vs Pappus');
  }
  const body = bodyProfile(g);
  const zTop = Math.max(...body.map(p => p[1]));
  close(zTop + CAP, g.totalHeight(), 1e-6, 'body plus disk is the full hourglass');
  // The top is open: the inside reaches the rim at the end radius.
  assert.ok(body.some(([r, z]) => z === zTop && Math.abs(r - g.endRadius()) < 1e-9), 'open at the top');
  assert.ok(diskRadius(g) >= g.endRadius() + WALL - 1e-9, 'the disk covers the hole and the rim');
  close(diskRadius(g), Math.max(...body.filter(p => p[1] === zTop).map(p => p[0])), 1e-9, 'disk is flush with the rim');
  // Two separate files, each standing on the bed at the origin.
  for (const mesh of [bodyMesh(g), diskMesh(g)]) {
    let zmin = Infinity, cx = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) { zmin = Math.min(zmin, mesh.positions[i + 2]); cx += mesh.positions[i]; }
    close(zmin, 0, 1e-9, 'stands on the bed');
    close(cx / (mesh.positions.length / 3), 0, 1e-6, 'centred');
  }
});

test('the sag warning matches the mesh: none for the default glass, some for a flat shoulder', () => {
  const g = new Glass(40, null, 2);
  assert.equal(overhangEdges(bodyProfile(g)).length, 0);
  assert.equal(overhangs(bodyMesh(g)), 0);
  assert.equal(overhangs(diskMesh(g)), 0);
  g.pull(12, 30, 2, Infinity);
  assert.ok(overhangEdges(bodyProfile(g)).length > 0);
  assert.ok(overhangs(bodyMesh(g)) > 0);
});
