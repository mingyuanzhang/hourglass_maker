// Real-browser check: installed Chrome, driven over the DevTools protocol.
// Shapes a glass with real mouse events, runs it, and writes screenshots under
// artifacts/. If Chrome won't start from Node, start it yourself with
// --headless=new --remote-debugging-port=0 --user-data-dir=DIR and set CHROME_PROFILE=DIR.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = join(root, 'artifacts');
mkdirSync(artifacts, { recursive: true });
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const delay = ms => new Promise(r => setTimeout(r, ms));
const external = process.env.CHROME_PROFILE;
const profile = external || mkdtempSync(join(tmpdir(), 'hourglass-browser-'));
const browser = external ? null : spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });

const pending = new Map();
const errors = [];
let serial = 0, ws;
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
async function run(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const shot = async name => { await delay(300); const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(artifacts, name), Buffer.from(data, 'base64')); };
const key = async (key, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); };
const A = 'window.hourglass.app';
// Page position of a point in mm (x across, y up from the throat).
const screen = (x, y) => run(`(() => { const a = ${A}, r = a.canvas.getBoundingClientRect(); return [r.left + a.cx + ${x} * a.sc, r.top + a.cy - ${y} * a.sc]; })()`);
async function drag(path, steps = 20) {
  await settle();
  const pts = [];
  for (const [x, y] of path) pts.push(await screen(x, y));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts[0][0], y: pts[0][1] });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pts[0][0], y: pts[0][1], button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const u = i / steps * (pts.length - 1), a = Math.min(Math.floor(u), pts.length - 2), t = u - a;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts[a][0] + (pts[a + 1][0] - pts[a][0]) * t, y: pts[a][1] + (pts[a + 1][1] - pts[a][1]) * t, button: 'left', buttons: 1 });
    await delay(16);
  }
  const end = pts[pts.length - 1];
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end[0], y: end[1], button: 'left', buttons: 0, clickCount: 1 });
}
// The view zooms to fit the glass after each edit: wait for it to stop.
async function settle() { for (let i = 0; i < 100 && !(await run(`Math.abs(${A}.fit - ${A}.sc) < 1e-3 * ${A}.fit`)); i++) await delay(50); }
// Headless frames come slowly and unevenly: wait for a state, not a fixed time.
const until = async (test, ms = 10000) => { const end = Date.now() + ms; let st; do { st = await state(); if (test(st)) return st; await delay(100); } while (Date.now() < end); return st; };
const state = () => run(`(() => { const a = ${A}, g = a.glass; return { height: g.height, maxR: g.maxRadius(), grams: a.grams, fill: a.fill(), phase: a.phase, t: a.t, r30: g.r(30) }; })()`);

try {
  let port;
  for (let i = 0; i < 300 && !port; i++) { try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch {} await delay(100); }
  assert.ok(port, 'Chrome starts');
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id) { const e = pending.get(m.id); pending.delete(m.id); m.error ? e.reject(Error(m.error.message)) : e.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(join(root, 'index.html')).href });
  for (let i = 0; i < 100 && !(await run('!!window.hourglass')); i++) await delay(100);
  assert.ok(await run('!!window.hourglass'), 'app starts from file://');
  // Saves from older versions (or broken ones) must not break the page.
  for (const bad of [
    ["design2.half", { height: 40, R: [4, 4, 5], grams: 20, D: 4 }],
    ['design3', { height: 40, R: [2, 3, null], grams: null, D: 4 }],
  ]) {
    await run(`localStorage.clear(); localStorage.setItem('hourglass.' + ${JSON.stringify(bad[0])}, ${JSON.stringify(JSON.stringify(bad[1]))}); ${A}.load()`);
    const st = await state();
    assert.ok([st.height, st.grams, st.fill, st.maxR].every(Number.isFinite), `old or broken save ${bad[0]} is ignored`);
    assert.ok(!/NaN/.test(await run('document.querySelector("aside").innerText')), 'no NaN in the panel');
  }
  await run(`localStorage.clear(); ${A}.load()`);
  assert.equal(await run('document.getElementById("warn").hidden'), true, 'the default glass has nothing to warn about');
  await shot('01-start.png');

  // Blow the bulb out at s = 30 mm on the right wall of the top half.
  const s0 = await state();
  const y = 0.6 + 30;
  await drag([[s0.r30, y], [s0.r30 + 8, y], [s0.r30 + 10, y]]);
  const s1 = await state();
  console.log('wall at 30 mm', s0.r30.toFixed(1), '->', s1.r30.toFixed(1));
  assert.ok(s1.r30 > s0.r30 + 3, 'dragging the wall blows it out');
  // Stretch the glass by its top cap.
  const capY = 0.6 + s1.height + 0.8;
  await drag([[0, capY], [0, capY + 8]]);
  const s2 = await state();
  console.log('height', s1.height, '->', s2.height);
  assert.ok(s2.height > s1.height + 4, 'dragging the cap stretches it');
  // Raise the salt line.
  await drag([[0, 0.6 + s2.fill], [0, 0.6 + s2.fill + 6]]);
  const s3 = await state();
  console.log('salt', s2.grams.toFixed(1), '->', s3.grams.toFixed(1), 'g');
  assert.ok(s3.grams > s2.grams + 2, 'dragging the salt line adds salt');
  await shot('02-shaped.png');

  await key(' ', 'Space', 32);
  const s4 = await until(st => st.t > 1);
  assert.equal(s4.phase, 'run');
  assert.ok(s4.t > 1, 'clock runs');
  await shot('03-running.png');
  await key('Enter', 'Enter', 13);
  await delay(200);
  const s5 = await state();
  assert.equal(s5.phase, 'done');
  const result = await run('document.getElementById("result").innerText');
  console.log('result:', result.replace(/\n+/g, ' | '));
  await shot('04-done.png');

  await key(' ', 'Space', 32);
  assert.equal((await until(st => st.phase === 'run')).phase, 'run', 'turning over runs again');
  await shot('05-turned.png');

  await key('z', 'KeyZ', 90);
  await delay(100);
  assert.ok(Math.abs((await state()).grams - s2.grams) < 0.01, 'undo restores the salt');

  // Export gives two separate files: body and cap.
  await run(`${A}.downloads = []; ${A}.download = (mesh, name) => ${A}.downloads.push([name, mesh.indices.length / 3])`);
  await key('e', 'KeyE', 69);
  await run(`document.getElementById('exportCap').click()`);
  const files = await run(`${A}.downloads`);
  console.log('downloads', files);
  assert.deepEqual(files.map(f => f[0].replace(/^.*-/, '')), ['body.stl', 'cap.stl', 'cap.stl'], 'E gives body + cap; the cap button gives the cap');
  assert.ok(files.every(f => f[1] > 0));
  // The neck is free: type a wide one.
  await run(`(() => { const el = document.getElementById('holenum'); el.value = '12'; el.dispatchEvent(new Event('change')); })()`);
  const wide = await run(`[${A}.D, ${A}.glass.R[0]]`);
  console.log('neck', wide);
  assert.deepEqual(wide, [12, 6], 'a 12 mm neck');
  // A flat shoulder is allowed, and flagged in red.
  await run(`${A}.reset(); ${A}.glass.pull(10, 40, 2); ${A}.edited()`);
  assert.ok((await run(`${A}.sags.length`)) > 0, 'flat walls are flagged');
  assert.match(await run('document.getElementById("warn").innerText'), /flatter than 45/);
  await delay(800);
  await shot('06-free-shape.png');
  assert.deepEqual(errors, [], 'no page errors');
  console.log('Browser check passed. Screenshots are in artifacts/.');
} catch (error) {
  console.error(error); console.error('Page errors:', errors); process.exitCode = 1;
} finally {
  ws?.close();
  if (browser) { browser.kill(); await delay(300); rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); }
}
