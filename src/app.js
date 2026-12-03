import { Glass, WALL, END, THROAT, THREAD_LEN, HEAD, SALT, MIN_HOLE, MAX_HOLE, flowRate, jamRisk, plan, stateAt, fillForMass, massForFill } from './model.js';
import { bodyProfile, plugProfile, sectionAt, PLUG_LEN, printSet, toSTL, filament } from './print.js';
import { LEVELS, FREE, stars } from './levels.js';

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
    this.progress = store.get('stars', {});
    this.calibration = store.get('calibration', 1);
    this.speed = 4;
    this.sigma = 9;
    this.undo = [];
    this.particles = [];
    this.saltPattern = makeSaltPattern();
    this.buildLevelList();
    this.load(store.get('level', 'half'));
    this.bind();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
  }

  // ---------- levels ----------
  buildLevelList() {
    const list = $('levels');
    list.innerHTML = '';
    for (const lv of [...LEVELS, FREE]) {
      const b = document.createElement('button');
      b.className = 'level';
      b.dataset.id = lv.id;
      const n = this.progress[lv.id] || 0;
      b.innerHTML = `<span>${lv.name}</span><span class="stars">${lv.target ? '★'.repeat(n) + '☆'.repeat(3 - n) : ''}</span>`;
      b.onclick = () => this.load(lv.id);
      list.appendChild(b);
    }
  }
  load(id) {
    const lv = [...LEVELS, FREE].find(l => l.id === id) || LEVELS[0];
    this.level = lv;
    store.set('level', lv.id);
    // 'design2': the one-piece glass. Older saves (washer version) are ignored,
    // and a save with any bad number is dropped rather than breaking the page.
    const saved = store.get('design2.' + lv.id, null);
    const ok = saved && [saved.height, saved.grams, saved.D].every(Number.isFinite) && saved.height > 0
      && Array.isArray(saved.R) && saved.R.length > 2 && saved.R.every(Number.isFinite);
    if (ok) {
      this.D = lv.hole || Math.min(MAX_HOLE, Math.max(MIN_HOLE, saved.D));
      this.glass = new Glass(saved.height, saved.R, this.D / 2);
      this.glass.enforce(-1, this.maxR());
      this.grams = Math.min(saved.grams, massForFill(this.glass, this.glass.height));
    } else {
      this.D = lv.hole || MIN_HOLE;
      this.glass = new Glass(Math.min(40, this.maxHeight()), null, this.D / 2);
      this.glass.enforce(-1, this.maxR());
      this.grams = Math.round(massForFill(this.glass, this.glass.height * 0.55));
    }
    this.undo = [];
    this.upside = false;
    this.reset();
    for (const b of document.querySelectorAll('.level')) b.classList.toggle('on', b.dataset.id === lv.id);
    $('goal').innerHTML = lv.target
      ? `Runs for <b>${fmt(lv.target)}</b> · fits <b>${lv.box[0]} × ${lv.box[1]} mm</b> · filament ≤ <b>${lv.filament} g</b>${lv.hole ? ` · hole fixed at <b>${lv.hole} mm</b>` : ''}`
      : `Any time · fits <b>${lv.box[0]} × ${lv.box[1]} mm</b>`;
    $('hint').textContent = lv.hint;
    $('hole').disabled = !!lv.hole;
    $('hole').value = this.D;
    this.refresh();
  }
  save() { store.set('design2.' + this.level.id, { height: this.glass.height, R: [...this.glass.R], grams: this.grams, D: this.D }); }
  maxR() { return this.level.box[0] / 2 - WALL; }
  maxHeight() { return this.level.box[1] / 2 - END; }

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
    const r = this.result = this.plan;
    const fil = filament(this.glass);
    const n = stars(this.level, r, fil);
    if (n > (this.progress[this.level.id] || 0)) { this.progress[this.level.id] = n; store.set('stars', this.progress); this.buildLevelList(); }
    for (const b of document.querySelectorAll('.level')) b.classList.toggle('on', b.dataset.id === this.level.id);
    this.showResult(n, fil);
  }
  showResult(n, fil) {
    const r = this.result, lv = this.level;
    const lines = [];
    if (r.choked) lines.push(`<b class="bad">Choked at ${fmt(r.time)}.</b> The heap below reached the neck with ${r.stuck.toFixed(1)} g still on top. Use less salt or give the bottom more room.`);
    else lines.push(`Ran for <b>${fmt(r.time)}</b>${lv.target ? ` (target ${fmt(lv.target)}, ${((r.time / lv.target - 1) * 100).toFixed(1).replace(/^(\d)/, '+$1')} %)` : ''}.`);
    if (r.residue > 0.3) lines.push(`${r.residue.toFixed(1)} g stayed behind on flat spots.`);
    if (r.jam) lines.push(`<span class="bad">A ${this.D} mm hole is under ten grains wide: real salt may jam.</span>`);
    if (lv.target) lines.push(`<span class="stars big">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span> ${n === 3 ? 'Perfect.' : n === 2 ? `Over the ${lv.filament} g filament budget (${fil.toFixed(0)} g).` : n === 1 ? 'Within 10 %. Get within 2 % for two stars.' : 'Not within 10 % yet.'}`);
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
    $('hole').oninput = e => { this.D = +e.target.value; this.glass.setNeck(this.D / 2, this.maxR()); this.grams = Math.min(this.grams, massForFill(this.glass, this.glass.height)); this.edited(); };
    $('export').onclick = () => this.export();
    $('calibrate').onclick = () => this.calibrate();
    $('uncalibrate').onclick = () => { this.calibration = 1; store.set('calibration', 1); this.edited(); };
    this.setSpeed(4);
  }
  setSpeed(s) { this.speed = s; for (const k of [1, 4, 16]) $('speed' + k).classList.toggle('on', k === s); }
  skip() { if (this.phase === 'edit') this.start(); if (this.phase === 'run') this.finish(); }
  popUndo() {
    const u = this.undo.pop();
    if (!u) return;
    this.glass = new Glass(u.height, u.R, this.D / 2);
    this.grams = u.grams;
    this.edited();
  }
  pushUndo() {
    this.undo.push({ height: this.glass.height, R: [...this.glass.R], grams: this.grams });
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
    if (s > g.height - tol / 2 && s < g.height + THREAD_LEN + HEAD + tol && ax < g.maxRadius() + WALL + tol) return { kind: 'height', off: s - g.height };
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
      g.setHeight(Math.min(this.maxHeight(), s - this.drag.off), this.maxR());
      this.grams = Math.min(grams, massForFill(g, g.height));
    } else if (this.drag.kind === 'fill') this.grams = massForFill(g, Math.max(0, Math.min(g.height, s)));
    this.grams = Math.min(this.grams, massForFill(g, g.height));
    this.edited();
  }
  up(e) { if (this.drag) { this.drag = null; this.save(); } }

  // ---------- panel ----------
  refresh() {
    const g = this.glass, fil = filament(g);
    const rate = flowRate(this.D, this.calibration);
    $('holeval').textContent = `${this.D.toFixed(1)} mm`;
    $('rate').textContent = `${rate.toFixed(2)} g/s${jamRisk(this.D) ? ' · may jam' : ''}`;
    $('salt').textContent = `${this.grams.toFixed(1)} g (${(this.grams / SALT.density / 1000).toFixed(1)} cm³)`;
    $('size').textContent = `${g.outerWidth().toFixed(0)} × ${g.totalHeight().toFixed(0)} mm`;
    $('fil').textContent = `${fil.toFixed(0)} g`;
    $('fil').classList.toggle('bad', isFinite(this.level.filament) && fil > this.level.filament);
    $('cal').textContent = this.calibration === 1 ? 'Not calibrated: book values for table salt.' : `Your salt and print flow ×${this.calibration.toFixed(3)} the book rate.`;
    $('uncalibrate').hidden = this.calibration === 1;
    $('predict').innerHTML = this.tuneAdvice();
  }
  // With the plug, the time is tuned by the salt: grams = target × rate.
  tuneAdvice() {
    const p = plan(this.glass, this.fill(), this.D, this.calibration), target = this.level.target;
    let html = `With ${this.grams.toFixed(1)} g it runs <b>${fmt(p.time)}</b>.`;
    if (target) {
      const want = target * p.rate, room = massForFill(this.glass, this.glass.height), diff = want - this.grams;
      const fits = !plan(this.glass, fillForMass(this.glass, want), this.D, this.calibration).choked && want <= room;
      html += Math.abs(diff) < 0.05 ? ' Right on target.'
        : ` For ${fmt(target)}, use <b>${want.toFixed(1)} g</b>: ${diff > 0 ? 'add' : 'take out'} ${Math.abs(diff).toFixed(1)} g through the plug.${fits ? '' : ' <span class="bad">That much will not fit: reshape the glass.</span>'}`;
    }
    return html;
  }
  calibrate() {
    const measured = parseFloat($('measured').value);
    if (!(measured > 0)) { $('measured').focus(); return; }
    const book = plan(this.glass, this.fill(), this.D, 1).time;
    this.calibration = book / measured;
    store.set('calibration', this.calibration);
    this.edited();
  }
  export() {
    const mesh = printSet(this.glass);
    const blob = new Blob([toSTL(mesh)], { type: 'model/stl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `hourglass-${this.level.id}-${Math.round(this.grams)}g-${this.D.toFixed(1)}mm.stl`;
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
    const ctx = this.ctx, W = this.w, H = this.h, lv = this.level, g = this.glass;
    const [bw, bh] = lv.box;
    this.sc = Math.min((H - 110) / bh, (W - 60) / bw, 6);
    this.cx = W / 2; this.cy = H / 2 + 2;
    const sc = this.sc;
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b2622'); bg.addColorStop(1, '#171412');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    // The box it has to fit in.
    ctx.save();
    ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,240,220,0.22)'; ctx.lineWidth = 1;
    const by = this.cy;
    ctx.strokeRect(this.cx - bw / 2 * sc, by - bh / 2 * sc, bw * sc, bh * sc);
    ctx.restore();
    ctx.fillStyle = 'rgba(255,240,220,0.35)'; ctx.font = '12px system-ui'; ctx.textAlign = 'left';
    ctx.fillText(`${bw} × ${bh} mm`, this.cx - bw / 2 * sc + 4, by + bh / 2 * sc - 6);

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
    const zTop = END + 2 * g.height + THREAD_LEN;
    const body = bodyProfile(g), plug = plugProfile(g);
    const shape = (prof, a, sx, toY, fill, stroke) => {
      ctx.beginPath();
      sectionAt(prof, a).forEach(([r, z], i) => { const X = sx * r, Y = f * toY(z); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 0.35; ctx.strokeStyle = stroke; ctx.stroke();
    };
    for (const [sx, a] of [[1, 0], [-1, Math.PI]]) {
      shape(body, a, sx, z => z - zt, 'rgba(190,225,245,0.30)', 'rgba(220,240,255,0.75)');
      // The plug, screwed in: head out, face flush with the end of the bulb.
      shape(plug, -a, sx, z => zTop + HEAD - z - zt, 'rgba(190,225,245,0.36)', 'rgba(220,240,255,0.75)');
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
    const sub = this.level.target ? `target ${fmt(this.level.target)}` : 'free play';
    ctx.fillText(`${sub}${this.phase === 'run' ? ` · ${this.speed}× speed` : ''}`, 24, 64);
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
