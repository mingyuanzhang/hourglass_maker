import test from 'node:test';
import assert from 'node:assert/strict';
import { Glass, DS, THROAT, OPEN_MIN, WALL, END, THREAD_LEN, HEAD, SALT, flowRate, plan, stateAt, fillForMass, massForFill, upperVolume, lowerVolume } from '../src/model.js';
import { bodyMesh, plugMesh, printSet, checkClosed, overhangs, meshVolume, sectionVolume, meanSection, bodyProfile, plugProfile, filament } from '../src/print.js';
import { LEVELS, stars } from '../src/levels.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

// A bulb of radius rb: 45° cone up from the neck tube, straight side, 45° cone down to the cap radius rc.
// The throat is the hole: radius D / 2, then a 45° funnel.
function bulb(height, rb, rc = rb, maxR = Infinity, D = 4) {
  const g = new Glass(height, null, D / 2);
  for (let i = 0; i < g.n; i++) {
    const s = i * DS;
    g.R[i] = Math.min(rb, D / 2 + Math.max(0, s - THROAT), rc + (height - s));
  }
  g.enforce(-1, maxR);
  return g;
}

test('Beverloo flow for table salt through a 3 mm hole is about 0.6 g/s', () => {
  close(flowRate(3), 0.615, 0.01);
  assert.ok(flowRate(2.6) < flowRate(3));
  assert.equal(flowRate(0.5), 0);
});

test('walls never pass 45°, the throat is the hole, the end opens wide enough', () => {
  const g = new Glass(45, null, 2.2);
  g.pull(30, 40, 6, 25);
  g.pull(20, 2, 3, 25);
  g.setHeight(25, 25);
  g.setHeight(60, 25);
  for (let i = 0; i < g.n; i++) {
    if (i * DS <= THROAT) assert.equal(g.R[i], 2.2);
    assert.ok(g.R[i] >= 2.2 - 1e-9 && g.R[i] <= 25 + 1e-9);
    if (i) assert.ok(Math.abs(g.R[i] - g.R[i - 1]) <= DS + 1e-9, `slope at ${i}`);
  }
  g.pull(g.height - 1, 2, 4, 25);
  assert.ok(g.endRadius() >= OPEN_MIN - 1e-9, 'the fill opening stays open');
  g.setNeck(2.8, 25);
  assert.equal(g.R[0], 2.8);
});

test('fill and mass are inverses; volumes of a cylinder-ish glass match', () => {
  const g = bulb(40, 15);
  for (const grams of [5, 12, 20]) close(massForFill(g, fillForMass(g, grams)), grams, 0.01);
  // Level salt above the crater tip equals the full fill volume.
  const fill = 30;
  close(upperVolume(g, fill, 1e3, 4), g.volume(fill), 1e-6);
  assert.equal(lowerVolume(g, g.height), 0);
});

test('the funnel drains completely', () => {
  const steep = bulb(40, 14);
  const p = plan(steep, 25, 4);
  assert.ok(!p.choked);
  assert.ok(p.residue < 0.5, `residue ${p.residue}`);
  // Every wall is 45° or steeper, more than salt's 34°: nothing stays behind.
  close(p.time, p.passes / p.rate, 1e-9);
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

test('the body and plug are closed and print without support', () => {
  const g = new Glass(45, null, 2);
  g.pull(30, 22, 8, 30);
  for (const [mesh, prof] of [[bodyMesh(g), bodyProfile(g)], [plugMesh(g), plugProfile(g)]]) {
    assert.ok(checkClosed(mesh).closed);
    assert.equal(overhangs(mesh), 0);
    const v = sectionVolume(meanSection(prof));
    close(meshVolume(mesh), v, v * 0.01, 'mesh vs Pappus');
  }
  const set = printSet(g);
  assert.ok(checkClosed(set).closed);
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 2; i < set.positions.length; i += 3) { zmin = Math.min(zmin, set.positions[i]); zmax = Math.max(zmax, set.positions[i]); }
  close(zmin, 0, 1e-9, 'everything stands on the bed');
  close(zmax + HEAD, g.totalHeight(), 1e-6, 'body height plus plug head');
});

// Screw the plug in, in the computer. Collar point j sits j·TZ below the rim;
// plug point i sits (i + 1)·TZ above the head. With the head on the rim, plug
// point j - 1 faces collar point j; backed out by `out` steps, plug point
// j - 1 + out does. At each depth, find the best turn of the plug and check
// the gap all round, everywhere they face each other.
test('the plug screws into the collar: clearance all the way in, threads engage', async () => {
  const { THREAD_H, THREAD_CLR, THREAD_P } = await import('../src/model.js');
  const { sectionAt } = await import('../src/print.js');
  const g = new Glass(40, null, 2);
  const collar = bodyProfile(g).filter(p => p[2] === 'in');                   // from the rim down
  const plug = plugProfile(g).filter(p => p[2] === 'out');                    // from the head up
  const r = (pt, a) => sectionAt([pt], a)[0][0];
  const A = 180, angles = Array.from({ length: A }, (_, i) => i / A * 2 * Math.PI);
  const gapAt = out => {
    let best = -Infinity;
    for (let f = 0; f < 240; f++) {
      const phi = f / 240 * 2 * Math.PI;
      let gap = Infinity;
      for (let j = 1; j < collar.length && gap > best; j++) {
        const pz = plug[j - 1 + out];
        if (pz) for (const a of angles) gap = Math.min(gap, r(collar[j], a) - r(pz, phi - a));
      }
      best = Math.max(best, gap);
    }
    return best;
  };
  close(gapAt(0), THREAD_CLR, 0.03, 'radial clearance when closed');
  // On the way in, it always has room.
  for (const t of [0.5, 1, 1.5, 2, 2.5]) {
    const out = Math.round(t * THREAD_P / 0.125), gap = gapAt(out);
    assert.ok(gap >= THREAD_CLR - 0.03, `room ${t} turns from closed: ${gap.toFixed(3)}`);
  }
  // Engagement when closed: plug crests reach past collar ridge tips by 0.5 mm or more.
  let engaged = 0;
  for (let j = 1; j < collar.length; j++) {
    const pz = plug[j - 1];
    if (!pz) continue;
    const ridge = Math.min(...angles.map(a => r(collar[j], a))), crest = Math.max(...angles.map(a => r(pz, a)));
    if (crest - ridge >= THREAD_H - THREAD_CLR - 0.2) engaged++;
  }
  assert.ok(engaged * 0.125 >= 2 * THREAD_P, `engaged length ${engaged * 0.125} mm`);
  assert.ok(g.endRadius() - THREAD_H > 6, 'the opening is still wide for pouring');
});

// Every level must have a three-star answer: some printable glass in the box,
// with a hole the level allows, that runs to the target without choking and
// within the filament budget.
test('every level can be solved', () => {
  for (const lv of LEVELS) {
    const maxR = lv.box[0] / 2 - WALL, maxH = lv.box[1] / 2 - END;
    const holes = lv.hole ? [lv.hole] : [4.0, 4.3, 4.6, 5.0, 5.5, 6.0];
    let best = null;
    for (let h = 20; h <= maxH; h += 2) for (let rb = 8; rb <= maxR; rb += 1) for (const rc of [rb, rb * 0.6]) {
      for (const D of holes) {
        const g = bulb(h, rb, rc, maxR, D);
        const fil = filament(g);
        if (fil > lv.filament) continue;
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
