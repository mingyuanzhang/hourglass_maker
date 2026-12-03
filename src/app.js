import { Glass, END, CAP, THROAT, SALT, MIN_HOLE, MAX_HOLE, MAX_R, flowRate, jamRisk, plan, stateAt, fillForMass, massForFill } from './model.js';
import { bodyProfile, diskProfile, overhangEdges, bodyMesh, diskMesh, toSTL, filament } from './print.js';

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('hourglass.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hourglass.' + k, JSON.stringify(v)); } catch {} },
};
const fmt = t => {
  if (!isFinite(t)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)} s`;
};

class App {
  constructor() {
    this.canvas = $('view');
    this.ctx = this.canvas.getContext('2d');
    this.calibration = store.get('calibration', 1);
    this.speed = 4;
    this.sigma = 9;
    this.undo = [];
    this.particles = [];
    this.saltPattern = makeSaltPattern();
    this.load();
    this.bind();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
  }

  // ---------- design ----------
  load() {
    // 'design3': the glued-disk glass. Older saves (levels, plugs) are ignored,
    // and a save with any bad number is dropped rather than breaking the page.
    const saved = store.get('design3', null);
    const ok = saved && [saved.height, saved.grams, saved.D].every(Number.isFinite) && saved.height > 0
      && Array.isArray(saved.R) && saved.R.length > 2 && saved.R.every(Number.isFinite);
    if (ok) {
      this.D = Math.min(MAX_HOLE, Math.max(MIN_HOLE, saved.D));
      this.glass = new Glass(saved.height, saved.R, this.D / 2);
      this.grams = Math.max(0, Math.min(saved.grams, massForFill(this.glass, this.glass.height)));
    } else {
      this.D = 4;
      this.glass = new Glass(40, null, this.D / 2);
      this.grams = Math.round(massForFill(this.glass, this.glass.height * 0.55));
    }
    this.undo = [];
    this.upside = false;
    this.reset();
    this.refresh();
  }
  save() { store.set('design3', { height: this.glass.height, R: [...this.glass.R], grams: this.grams, D: this.D }); }
  maxR() { return MAX_R; }

  // ---------- run ----------
  reset() { this.phase = 'edit'; this.t = 0; this.passed = 0; this.result = null; this.particles = []; this.flipT = 0; }
  fill() { return fillForMass(this.glass, this.grams); }
  start() {
    if (this.phase === 'run') return;
    if (this.phase === 'done') { this.phase = 'flip'; this.flipT = 0; return; }
    this.plan = plan(this.glass, this.fill(), this.D, this.calibration);
    this.phase = 'run'; this.t = 0; this.passed = 0; this.result = null;
    $('result').hidden = true;
    this.refresh();
  }
  finish() {
    this.phase = 'done';
    this.passed = this.plan.passes;
    this.t = this.plan.time;
    this.result = this.plan;
    this.showResult();
  }
  showResult() {
    const r = this.result;
    const lines = [];
    if (r.choked) lines.push(`<b class="bad">Choked at ${fmt(r.time)}.</b> The heap below reached the neck with ${r.stuck.toFixed(1)} g still on top. Use less salt or give the bottom more room.`);
    else lines.push(`Ran for <b>${fmt(r.time)}</b>.`);
    if (r.residue > 0.3) lines.push(`${r.residue.toFixed(1)} g stayed behind on flat spots.`);
    if (r.jam) lines.push(`<span class="bad">A ${this.D} mm hole is under ten grains wide: real salt may jam.</span>`);
    $('result').innerHTML = lines.map(l => `<p>${l}</p>`).join('');
    $('result').hidden = false;
  }

  // ---------- input ----------
  bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', e => this.down(e));
    c.addEventListener('pointermove', e => this.move(e));
    c.addEventListener('pointerup', e => this.up(e));
    c.addEventListener('pointerleave', () => { this.hover = null; });
    c.addEventListener('wheel', e => { e.preventDefault(); this.sigma = Math.max(3, Math.min(30, this.sigma * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
    addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); this.start(); }
      else if (e.key === 'z' || e.key === 'Z') this.popUndo();
      else if (e.key === '[') this.sigma = Math.max(3, this.sigma - 1.5);
      else if (e.key === ']') this.sigma = Math.min(30, this.sigma + 1.5);
      else if (e.key === '1') this.setSpeed(1);
      else if (e.key === '2') this.setSpeed(4);
      else if (e.key === '3') this.setSpeed(16);
      else if (e.key === 'Enter') this.skip();
      else if (e.key === 'e' || e.key === 'E') this.export();
    });
    $('turn').onclick = () => this.start();
    $('skip').onclick = () => this.skip();
    for (const s of [1, 4, 16]) $('speed' + s).onclick = () => this.setSpeed(s);
    const setHole = v => {
      if (!(v > 0)) return;
      this.D = Math.min(MAX_HOLE, Math.max(MIN_HOLE, v));
      this.glass.setNeck(this.D / 2, this.maxR());
      this.grams = Math.min(this.grams, massForFill(this.glass, this.glass.height));
      this.edited();
    };
    $('hole').oninput = e => setHole(+e.target.value);
    $('holenum').onchange = e => setHole(parseFloat(e.target.value));
    $('exportBody').onclick = () => this.export('body');
    $('exportCap').onclick = () => this.export('cap');
    $('calibrate').onclick = () => this.calibrate();
    $('uncalibrate').onclick = () => { this.calibration = 1; store.set('calibration', 1); this.edited(); };
    this.setSpeed(4);
  }
  setSpeed(s) { this.speed = s; for (const k of [1, 4, 16]) $('speed' + k).classList.toggle('on', k === s); }
  skip() { if (this.phase === 'edit') this.start(); if (this.phase === 'run') this.finish(); }
  popUndo() {
    const u = this.undo.pop();
    if (!u) return;
    this.D = u.D;
    this.glass = new Glass(u.height, u.R, this.D / 2);
    this.grams = u.grams;
    this.edited();
  }
  pushUndo() {
    this.undo.push({ height: this.glass.height, R: [...this.glass.R], grams: this.grams, D: this.D });
    if (this.undo.length > 60) this.undo.shift();
  }
  edited() {
    if (this.phase !== 'edit') this.reset();
    $('result').hidden = true;
    this.save();
    this.refresh();
  }

  // Mouse in mm: x across, y up from the throat.
  mm(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left - this.cx) / this.sc, -(e.clientY - r.top - this.cy) / this.sc];
  }
  // What is under the mouse: the cap (height), the salt line, or the wall.
  pick([x, y]) {
    if (this.phase === 'run' || this.phase === 'flip') return null;
    const g = this.glass, half = y >= 0 ? 1 : -1, s = Math.abs(y), ax = Math.abs(x), tol = 10 / this.sc;
    if (s > g.height - tol / 2 && s < g.height + END + tol && ax < g.maxRadius() + 2 * tol) return { kind: 'height', off: s - g.height };
    const fill = this.fill();
    if (half > 0 && this.phase === 'edit' && Math.abs(s - fill) < 7 / this.sc && ax < g.r(fill)) return { kind: 'fill' };
    if (s > THROAT + 1 && s < g.height && Math.abs(ax - g.r(s)) < 14 / this.sc) return { kind: 'wall', s };
    return null;
  }
  down(e) {
    const p = this.mm(e), hit = this.pick(p);
    if (!hit) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.pushUndo();
    if (this.phase !== 'edit') this.reset();
    this.drag = hit;
    this.move(e);
  }
  move(e) {
    const p = this.mm(e);
    this.mouse = p;
    if (!this.drag) { this.hover = this.pick(p); this.canvas.style.cursor = this.hover ? (this.hover.kind === 'wall' ? 'ew-resize' : 'ns-resize') : 'default'; return; }
    const [x, y] = p, s = Math.abs(y), g = this.glass;
    if (this.drag.kind === 'wall') g.pull(this.drag.s, Math.abs(x), this.sigma, this.maxR());
    else if (this.drag.kind === 'height') {
      const grams = this.grams;
      g.setHeight(s - this.drag.off, this.maxR());
      this.grams = Math.min(grams, massForFill(g, g.height));
    } else if (this.drag.kind === 'fill') this.grams = massForFill(g, Math.max(0, Math.min(g.height, s)));
    this.grams = Math.min(this.grams, massForFill(g, g.height));
    this.edited();
  }
  up(e) { if (this.drag) { this.drag = null; this.save(); } }

  // ---------- panel ----------
  refresh() {
    const g = this.glass, fil = filament(g);
    const rate = flowRate(this.D, this.calibration), p = plan(g, this.fill(), this.D, this.calibration);
    $('holeval').textContent = `${this.D.toFixed(1)} mm`;
    $('hole').value = this.D;
    if (document.activeElement !== $('holenum')) $('holenum').value = this.D.toFixed(1);
    $('runs').textContent = p.choked ? `chokes at ${fmt(p.time)}` : fmt(p.time);
    $('runs').classList.toggle('bad', p.choked);
    $('rate').textContent = `${rate.toFixed(2)} g/s`;
    $('salt').textContent = `${this.grams.toFixed(1)} g (${(this.grams / SALT.density / 1000).toFixed(1)} cm³)`;
    $('size').textContent = `${g.outerWidth().toFixed(0)} × ${g.totalHeight().toFixed(0)} mm`;
    $('opening').textContent = `${(2 * g.endRadius()).toFixed(1)} mm`;
    $('fil').textContent = `${fil.toFixed(0)} g`;
    this.sags = overhangEdges(bodyProfile(g));
    const warn = [];
    if (jamRisk(this.D)) warn.push(`A ${this.D.toFixed(1)} mm hole is under ten grains of salt wide: real salt may jam.`);
    if (p.choked) warn.push(`Too much salt: the heap below reaches the neck with ${p.stuck.toFixed(1)} g still on top.`);
    if (p.residue > 0.3) warn.push(`${p.residue.toFixed(1)} g stays behind on walls flatter than salt's 34° slope.`);
    if (this.sags.length) warn.push('Red walls are flatter than 45° and print in the air. Supports can\'t come out of a closed glass, so expect sag there.');
    if (2 * g.endRadius() < 6) warn.push('The fill hole is narrow: pour slowly through a paper funnel.');
    if (g.outerWidth() > 220 || g.totalHeight() > 250) warn.push('Bigger than most printer beds (about 220 × 220 × 250 mm).');
    $('warn').innerHTML = warn.map(w => `<p>${w}</p>`).join('');
    $('warn').hidden = !warn.length;
    $('cal').textContent = this.calibration === 1 ? 'Not calibrated: book values for table salt.' : `Your salt and print flow ×${this.calibration.toFixed(3)} the book rate.`;
    $('uncalibrate').hidden = this.calibration === 1;
  }
  calibrate() {
    const measured = parseFloat($('measured').value);
    if (!(measured > 0)) { $('measured').focus(); return; }
    const book = plan(this.glass, this.fill(), this.D, 1).time;
    this.calibration = book / measured;
    store.set('calibration', this.calibration);
    this.edited();
  }
  // Two files: the body and the cap, each standing on the bed.
  export(part = 'both') {
    const name = `hourglass-${Math.round(this.grams)}g-${this.D.toFixed(1)}mm`;
    if (part !== 'cap') this.download(bodyMesh(this.glass), `${name}-body.stl`, 'Hourglass body, open top up. Units: mm.');
    if (part !== 'body') this.download(diskMesh(this.glass), `${name}-cap.stl`, 'Hourglass cap: glue over the fill hole. Units: mm.');
  }
  download(mesh, filename, header) {
    const blob = new Blob([toSTL(mesh, header)], { type: 'model/stl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------- frame ----------
  resize() {
    const dpr = devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = r.width; this.h = r.height;
  }
  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.phase === 'run') {
      this.t += dt * this.speed;
      this.passed = Math.min(this.plan.passes, this.plan.rate * this.t);
      if (this.t >= this.plan.time) this.finish();
    } else if (this.phase === 'flip') {
      this.flipT += dt / 0.7;
      if (this.flipT >= 1) { this.upside = !this.upside; this.reset(); this.start(); }
    }
    this.draw(dt);
    requestAnimationFrame(t => this.frame(t));
  }

  draw(dt) {
    const ctx = this.ctx, W = this.w, H = this.h, g = this.glass;
    // Zoom to fit the glass, but hold still while it is being dragged.
    const fit = this.fit = Math.min((H - 110) / (g.totalHeight() * 1.15 + 10), (W - 60) / (g.outerWidth() * 1.4 + 20), 8);
    if (!this.sc || !isFinite(this.sc)) this.sc = fit;
    else if (!this.drag) this.sc += (fit - this.sc) * Math.min(1, dt * 6);
    this.cx = W / 2; this.cy = H / 2 + 2;
    const sc = this.sc;
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b2622'); bg.addColorStop(1, '#171412');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(this.cx, this.cy);
    if (this.phase === 'flip') ctx.rotate(Math.PI * easeInOut(this.flipT));
    ctx.scale(sc, -sc);                       // mm, y up
    this.drawSalt(ctx, dt);
    this.drawGlass(ctx);
    ctx.restore();

    this.drawOverlay(ctx);
  }

  flipSign() { return this.upside ? -1 : 1; }

  drawSalt(ctx, dt) {
    const g = this.glass, D = this.D, half = 0, fill = this.fill();
    let zc = g.height + 1e3, up = g.height;
    if (this.phase === 'run' || this.phase === 'done' || this.phase === 'flip') ({ zc, up } = stateAt(g, fill, D, this.passed));
    ctx.save();
    ctx.fillStyle = this.saltPattern;
    const tanA = Math.tan(SALT.repose), step = 0.35;
    // Above: salt between the wall and the crater, below the fill level.
    ctx.beginPath();
    for (let s = 0; s < Math.min(fill, g.height); s += step) {
      const R = g.r(s + step / 2), rmin = s + step / 2 <= zc ? 0 : D / 2 + (s + step / 2 - zc) / tanA;
      if (rmin >= R) continue;
      const h = Math.min(step, fill - s) + 0.02;
      if (rmin <= 0) ctx.rect(-R, half + s, 2 * R, h);
      else { ctx.rect(-R, half + s, R - rmin, h); ctx.rect(rmin, half + s, R - rmin, h); }
    }
    // Below: the heap.
    for (let u = up; u < g.height; u += step) {
      const R = g.r(u + step / 2), rr = Math.min(R, (u + step / 2 - up) / tanA);
      if (rr <= 0) continue;
      ctx.rect(-rr, -half - u - step - 0.02, 2 * rr, step + 0.04);
    }
    ctx.fill();
    // The falling stream.
    if (this.phase === 'run') {
      const w = Math.max(0.6, D * 0.8);
      ctx.fillStyle = 'rgba(240,232,220,0.85)';
      ctx.fillRect(-w / 2, -half - up, w, up + half);
      for (let i = 0; i < 6 * this.speed; i++) this.particles.push({ x: (Math.random() - 0.5) * w, y: -half, v: 30 + Math.random() * 40 });
      ctx.fillStyle = '#fff';
      for (const p of this.particles) { p.v += 9810 * dt * 0.08; p.y -= p.v * dt; ctx.fillRect(p.x - 0.15, p.y, 0.3, 0.3); }
      this.particles = this.particles.filter(p => p.y > -half - up).slice(-400);
    }
    ctx.restore();
  }

  drawGlass(ctx) {
    const g = this.glass, half = 0, zt = END + g.height, f = this.flipSign();
    const zTop = CAP + 2 * g.height;
    const body = bodyProfile(g), disk = diskProfile(g);
    const shape = (prof, toY, fill, stroke) => {
      // One outline: the right half, then the left half back, so no line runs down the axis.
      const outline = [...prof.map(([r, z]) => [r, z]), ...prof.slice().reverse().map(([r, z]) => [-r, z])];
      ctx.beginPath();
      outline.forEach(([X, z], i) => { const Y = f * toY(z); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 0.35; ctx.strokeStyle = stroke; ctx.stroke();
    };
    shape(body, z => z - zt, 'rgba(190,225,245,0.30)', 'rgba(220,240,255,0.75)');
    // The disk, glued over the fill hole.
    shape(disk, z => zTop + z - zt, 'rgba(190,225,245,0.36)', 'rgba(220,240,255,0.75)');
    // Walls that would print in the air (only shown while shaping).
    if (this.phase === 'edit' && this.sags?.length) {
      ctx.strokeStyle = 'rgba(255,90,70,0.95)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
      ctx.beginPath();
      for (const sx of [1, -1]) for (const [r1, z1, r2, z2] of this.sags) { ctx.moveTo(sx * r1, f * (z1 - zt)); ctx.lineTo(sx * r2, f * (z2 - zt)); }
      ctx.stroke();
    }
    // A soft sheen inside each bulb, off to the left like a window light.
    for (const sy of [1, -1]) {
      ctx.save();
      ctx.beginPath();
      for (let s = 0; s <= g.height; s += 1) ctx.lineTo(-g.r(s), sy * (half + s));
      for (let s = g.height; s >= 0; s -= 1) ctx.lineTo(g.r(s), sy * (half + s));
      ctx.clip();
      const R = g.maxRadius(), sheen = ctx.createLinearGradient(-R, 0, R, 0);
      sheen.addColorStop(0, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.18, 'rgba(255,255,255,0.10)');
      sheen.addColorStop(0.3, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.85, 'rgba(255,255,255,0)');
      sheen.addColorStop(0.93, 'rgba(255,255,255,0.05)');
      sheen.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(-R, sy > 0 ? half : -half - g.height, 2 * R, g.height);
      ctx.restore();
    }
  }

  drawOverlay(ctx) {
    const g = this.glass, sc = this.sc, half = 0;
    const X = x => this.cx + x * sc, Y = y => this.cy - y * sc;
    if (this.phase === 'edit') {
      // Salt line.
      const fill = this.fill(), R = g.r(fill);
      ctx.strokeStyle = this.hover?.kind === 'fill' || this.drag?.kind === 'fill' ? '#ffd38a' : 'rgba(255,211,138,0.55)';
      ctx.setLineDash([4, 3]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(X(-R), Y(half + fill)); ctx.lineTo(X(R), Y(half + fill)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd38a'; ctx.font = '12px system-ui'; ctx.textAlign = 'left';
      ctx.fillText(`${this.grams.toFixed(1)} g salt`, X(R) + 8, Y(half + fill) + 4);
      // Cap grips.
      for (const sy of [1, -1]) {
        const y = sy * (g.height + END + 2), on = this.hover?.kind === 'height' || this.drag?.kind === 'height';
        ctx.fillStyle = on ? '#9fd6ff' : 'rgba(159,214,255,0.35)';
        ctx.fillRect(X(-6), Y(y) - 2, 12 * sc, 4);
      }
    }
    // Brush.
    if ((this.hover?.kind === 'wall' || this.drag?.kind === 'wall') && this.mouse) {
      const s = this.drag?.s ?? this.hover.s, [mx, my] = this.mouse, side = Math.sign(mx) || 1;
      for (const sy of [1, -1]) {
        const x = side * (this.drag ? Math.abs(mx) : g.r(s));
        ctx.strokeStyle = 'rgba(255,170,90,0.8)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(X(x), Y(sy * (half + s - this.sigma))); ctx.lineTo(X(x), Y(sy * (half + s + this.sigma))); ctx.stroke();
        const glow = ctx.createRadialGradient(X(x), Y(sy * (half + s)), 0, X(x), Y(sy * (half + s)), this.sigma * sc);
        glow.addColorStop(0, 'rgba(255,140,60,0.35)'); glow.addColorStop(1, 'rgba(255,140,60,0)');
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(X(x), Y(sy * (half + s)), this.sigma * sc, 0, 7); ctx.fill();
      }
    }
    // Clock.
    ctx.textAlign = 'left'; ctx.fillStyle = '#f4e9da'; ctx.font = '600 30px ui-monospace, Menlo, monospace';
    const shown = this.phase === 'edit' || this.phase === 'flip' ? 0 : this.t;
    ctx.fillText(fmt(shown), 22, 44);
    ctx.font = '13px system-ui'; ctx.fillStyle = 'rgba(244,233,218,0.6)';
    if (this.phase === 'run') ctx.fillText(`${this.speed}× speed`, 24, 64);
    if (this.phase === 'edit') {
      ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(244,233,218,0.55)';
      ctx.fillText('Drag the glass to shape it · drag the salt line · Space to turn it over', this.w / 2, this.h - 14);
    }
  }
}

function easeInOut(t) { t = Math.min(1, Math.max(0, t)); return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; }

function makeSaltPattern() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = '#e9e2d6'; x.fillRect(0, 0, 96, 96);
  for (let i = 0; i < 900; i++) {
    const v = 190 + Math.random() * 65 | 0;
    x.fillStyle = `rgb(${v},${v - 6},${v - 16})`;
    x.fillRect(Math.random() * 96, Math.random() * 96, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
  }
  const p = x.createPattern(c, 'repeat');
  // The salt is drawn in mm; scale the texture so a grain is a fraction of a mm.
  p.setTransform?.(new DOMMatrix().scale(0.08, -0.08));
  return p;
}

window.hourglass = { app: new App() };
