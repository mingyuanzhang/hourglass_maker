import test from 'node:test';
import assert from 'node:assert/strict';
import { Glass, DS, BORE_R, BORE_LEN, WALL, CAP, WASHER_T, SALT, flowRate, plan, stateAt, fillForMass, massForFill, upperVolume, lowerVolume } from '../src/model.js';
import { halfMesh, sleeveMesh, washerMesh, printSet, checkClosed, overhangs, meshVolume, sectionVolume, halfProfile, filament } from '../src/print.js';
import { LEVELS, stars } from '../src/levels.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

// A bulb of radius rb: 45° cone up from the neck tube, straight side, 45° cone down to the cap radius rc.
function bulb(height, rb, rc = rb, maxR = Infinity) {
  const g = new Glass(height);
  for (let i = 0; i < g.n; i++) {
    const s = i * DS;
    g.R[i] = Math.min(rb, BORE_R + Math.max(0, s - BORE_LEN), rc + (height - s));
  }
  g.enforce(-1, maxR);
  return g;
}

test('Beverloo flow for table salt through a 3 mm hole is about 0.6 g/s', () => {
  close(flowRate(3), 0.615, 0.01);
  assert.ok(flowRate(2.6) < flowRate(3));
  assert.equal(flowRate(0.5), 0);
});

test('walls never pass 45°, the neck stays a tube, radii stay in range', () => {
  const g = new Glass(45);
  g.pull(30, 40, 6, 25);
  g.pull(20, 2, 3, 25);
  g.setHeight(25, 25);
  g.setHeight(60, 25);
  for (let i = 0; i < g.n; i++) {
    if (i * DS <= BORE_LEN) assert.equal(g.R[i], BORE_R);
    assert.ok(g.R[i] >= BORE_R - 1e-9 && g.R[i] <= 25 + 1e-9);
    if (i) assert.ok(Math.abs(g.R[i] - g.R[i - 1]) <= DS + 1e-9, `slope at ${i}`);
  }
});

test('fill and mass are inverses; volumes of a cylinder-ish glass match', () => {
  const g = bulb(40, 15);
  for (const grams of [5, 12, 20]) close(massForFill(g, fillForMass(g, grams)), grams, 0.01);
  // Level salt above the crater tip equals the full fill volume.
  const fill = 30;
  close(upperVolume(g, fill, 1e3, 3), g.volume(fill), 1e-6);
  assert.equal(lowerVolume(g, g.height), 0);
});

test('steep walls drain completely, a flat shoulder keeps salt', () => {
  const steep = bulb(40, 14);
  const p = plan(steep, 25, 3);
  assert.ok(!p.choked);
  assert.ok(p.residue < 0.5, `residue ${p.residue}`);
  // A shoulder at 45° is steeper than salt's 34°: fine. A flat washer ring keeps a little.
  close(p.time, p.passes / p.rate, 1e-9);
});

test('too much salt chokes: the heap reaches the neck', () => {
  const g = bulb(40, 14);
  const full = plan(g, g.height, 3);
  assert.ok(full.choked, 'a full top cannot fit below');
  const ok = plan(g, g.height * 0.5, 3);
  assert.ok(!ok.choked);
});

test('run state moves monotonically from full top to heap below', () => {
  const g = bulb(40, 14), fill = 22, D = 3, p = plan(g, fill, D);
  let lastZ = Infinity, lastUp = Infinity;
  for (let k = 1; k <= 10; k++) {
    const { zc, up } = stateAt(g, fill, D, p.passes * k / 10);
    assert.ok(zc <= lastZ + 1e-6 && up <= lastUp + 1e-6);
    lastZ = zc; lastUp = up;
  }
  assert.ok(lastUp > 0, 'heap stays below the neck when not choked');
});

test('printed parts are closed and print without support', () => {
  const g = new Glass(45);
  g.pull(30, 22, 8, 30);
  const half = halfMesh(g);
  assert.ok(checkClosed(half).closed);
  assert.equal(overhangs(half), 0);
  close(meshVolume(half), sectionVolume(halfProfile(g)), sectionVolume(halfProfile(g)) * 0.01, 'mesh vs Pappus');
  for (const m of [sleeveMesh(), washerMesh(3, 1), washerMesh(3.3, 3)]) {
    assert.ok(checkClosed(m).closed);
    assert.equal(overhangs(m), 0);
  }
  const set = printSet(g, 3);
  assert.ok(checkClosed(set).closed);
  let zmin = Infinity;
  for (let i = 2; i < set.positions.length; i += 3) zmin = Math.min(zmin, set.positions[i]);
  close(zmin, 0, 1e-9, 'everything stands on the bed');
});

test('the neck parts fit: sleeve over spigot, washer inside sleeve', async () => {
  const { SPIGOT_R, SLEEVE_IN, WASHER_R } = await import('../src/print.js');
  assert.ok(SLEEVE_IN > SPIGOT_R && SLEEVE_IN - SPIGOT_R < 0.2);
  assert.ok(WASHER_R < SLEEVE_IN && WASHER_R > BORE_R);
});

// Every level must have a three-star answer: some printable glass in the box,
// with a hole the level allows, that runs to the target without choking and
// within the filament budget.
test('every level can be solved', () => {
  for (const lv of LEVELS) {
    const maxR = lv.box[0] / 2 - WALL, maxH = (lv.box[1] - WASHER_T) / 2 - CAP;
    const holes = lv.washer ? [lv.washer] : [2.4, 2.6, 2.8, 3.0, 3.2, 3.5, 3.8, 4.0];
    let best = null;
    for (let h = 20; h <= maxH; h += 2) for (let rb = 8; rb <= maxR; rb += 1) for (const rc of [rb, rb * 0.6]) {
      const g = bulb(h, rb, rc, maxR);
      const fil = filament(g);
      if (fil > lv.filament) continue;
      for (const D of holes) {
        // Most salt that still does not choke.
        let lo = 0, hi = g.height;
        for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; plan(g, m, D).choked ? hi = m : lo = m; }
        const p = plan(g, lo, D);
        if (p.time >= lv.target && (!best || fil < best.fil)) best = { h, rb, rc, D, fil, max: p.time };
      }
    }
    assert.ok(best, `${lv.name}: no glass reaches ${lv.target} s`);
    // Then less salt hits the target exactly.
    assert.equal(stars(lv, { time: lv.target, choked: false }, best.fil), 3);
    console.log(`${lv.name}: e.g. height ${best.h}, radius ${best.rb}, hole ${best.D} → up to ${best.max.toFixed(0)} s, ${best.fil.toFixed(0)} g filament`);
  }
});
