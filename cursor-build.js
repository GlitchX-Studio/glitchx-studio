/* Cursor Swarm: a swarm of fake cursors builds the page in front of the visitor.
   Switch off: delete the cursor-build lines in index.html <head>. */
(() => {
'use strict';
// ======================= SETTINGS =======================
const START_DELAY = 2500;    // ms of empty page before the first cursors appear
const HERO_CURSORS = 30;     // cursors for nav + hero
const SECTION_CURSORS = 20;  // cursors for each section after that
const MAX_ON_SCREEN = 40;    // extra jobs wait in a queue
const HERO_TIME = 4500;      // ms to build nav + hero
const SECTION_TIME = 2500;   // ms to build each later section
const SPEED = 1;             // multiplies every timing (0.5 = twice as fast, 2 = half speed)
const FAILSAFE = 8000;       // a started section still unfinished after this shows instantly
// ========================================================

const html = document.documentElement;
clearTimeout(window.cbFail);
if (!html.classList.contains('cb') || html.classList.contains('cb-done')) return;
if (matchMedia('(prefers-reduced-motion: reduce)').matches || !Element.prototype.animate) { html.classList.add('cb-done'); return; }

const MOBILE = innerWidth < 768;
const K = SPEED * (MOBILE ? 0.8 : 1);          // phones: a bit faster
const COLORS = ['#3cc8f0', '#2ad4c6', '#9fe8ff', '#7aa8ff', '#5ee6ff'];
const GUIDE = '#ff5ac8';
const STOP = new Error('cb-stop');
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.random() * a.length | 0];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const tr = (x, y) => `translate(${x}px,${y}px)`;
const mk = (cls, parent, css) => { const e = document.createElement('div'); e.className = cls; if (css) Object.assign(e.style, css); parent.append(e); return e; };
const docRect = el => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, r: r.right + scrollX, b: r.bottom + scrollY }; };

// sine ease-in-out that overshoots ~4% at the end, then settles (human hand)
const ease = t => { const v = 0.5 - Math.cos(Math.PI * t) / 2 - 1; return 1 + 2 * v * v * v + v * v; };

// curved path a -> b (cubic bezier bent sideways), sampled with the easing baked in
function curvePts(a, b, curve = 0.22, n = 24) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, s = (Math.random() < .5 ? -1 : 1) * d * curve * rnd(.4, 1);
  const nx = -dy / d * s, ny = dx / d * s;
  const p1 = { x: a.x + dx * .3 + nx, y: a.y + dy * .3 + ny }, p2 = { x: a.x + dx * .7 + nx * .4, y: a.y + dy * .7 + ny * .4 };
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = ease(i / n), m = 1 - t, A = m * m * m, B = 3 * m * m * t, C = 3 * m * t * t, D = t * t * t;
    pts.push({ x: A * a.x + B * p1.x + C * p2.x + D * b.x, y: A * a.y + B * p1.y + C * p2.y + D * b.y });
  }
  return pts;
}

// every animation and wait belongs to a section, so a section can be sped up or finished at once
function track(sec, a) {
  if (sec.done) { a.cancel(); throw STOP; }
  a.playbackRate = sec.rate; sec.anims.add(a);
  a.finished.then(() => sec.anims.delete(a), () => {});
  return a;
}
const play = (sec, el, kf, ms, o) => track(sec, el.animate(kf, { duration: Math.max(1, ms), fill: 'both', ...o }));
function wait(sec, ms) { const a = new Animation(new KeyframeEffect(null, null, Math.max(1, ms))); a.play(); return track(sec, a).finished; }

// ---------- cursor icons: [svg, hotspot x, hotspot y] in a 24px box ----------
const OUT = (d, w = 1.5) => `<path d="${d}" fill="none" stroke="#0b1220" stroke-width="${w + 2}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round"/>`;
const FILL = d => `<path d="${d}" fill="#fff" stroke="#0b1220" stroke-width="1.3" stroke-linejoin="round"/>`;
const ICONS = {
  arrow: [FILL('M5.5 3.2v15.6c0 .5.6.7.9.4l3.5-3.4 2.4 5.5c.2.4.6.5 1 .4l1.7-.8c.4-.2.5-.6.4-1l-2.4-5.4h4.8c.5 0 .7-.6.4-.9L6.4 2.8c-.3-.3-.9-.1-.9.4z'), 5.6, 3.4],
  ibeam: [OUT('M9 3.5c1.6 0 3 .6 3 2v13c0 1.4-1.4 2-3 2M15 3.5c-1.6 0-3 .6-3 2v13c0 1.4 1.4 2 3 2'), 12, 12],
  hand: [FILL('M9 14.5V4.6a1.6 1.6 0 0 1 3.2 0v5.2a1.6 1.6 0 0 1 3.2 0v.8a1.6 1.6 0 0 1 3.2 0v1.4a1.5 1.5 0 0 1 3 0V15c0 3.6-2.7 6.5-6.3 6.5h-1.4c-2.1 0-3.5-.9-4.7-2.4l-3.6-4.1a1.6 1.6 0 0 1 2.4-2.1z') +
    '<path d="M12.2 10v2.6M15.4 10.8v2M18.6 12.2v1.4" stroke="#0b1220" stroke-width="1" stroke-linecap="round"/>', 10.6, 3.2],
  grab: [FILL('M7.6 13V8a1.5 1.5 0 0 1 3 0v3.2V5.6a1.5 1.5 0 0 1 3 0v5.6V6.2a1.5 1.5 0 0 1 3 0v5.2V8.4a1.5 1.5 0 0 1 3 0V15c0 3.6-2.6 6.4-6.2 6.4h-1.3c-2 0-3.4-.8-4.6-2.3l-3.4-4a1.5 1.5 0 0 1 2.3-1.9z'), 13, 12],
  grabbing: [FILL('M7.6 13.4v-1.6a1.5 1.5 0 0 1 3 0v.6-1.8a1.5 1.5 0 0 1 3 0v1.6-1.2a1.5 1.5 0 0 1 3 0v1.4-.6a1.5 1.5 0 0 1 3 0V15c0 3.6-2.6 6.4-6.2 6.4h-1.3c-2 0-3.4-.8-4.6-2.3l-2.4-2.9a1.5 1.5 0 0 1 2.1-2z'), 13, 14],
  cross: [OUT('M12 3v6.5M12 14.5V21M3 12h6.5M14.5 12H21', 1.6) + '<circle cx="12" cy="12" r="1.6" fill="#fff" stroke="#0b1220" stroke-width="1"/>', 12, 12],
};

// ---------- cursors ----------
let layer, live = 0;
const queue = [];
const slot = () => live < MAX_ON_SCREEN ? (live++, Promise.resolve()) : new Promise(r => queue.push(r));
const free = () => { const next = queue.shift(); next ? next() : live--; };

function cursor(sec, color, at) {
  const el = mk('cb-cur', sec.layer), inner = mk('cb-in', el), ico = mk('cb-ico', inner), tag = document.createElement('span');
  tag.className = 'cb-tag'; inner.append(tag);
  el.style.setProperty('--c', color); el.style.transform = tr(at.x, at.y);
  const c = { sec, el, inner, ico, tag, color, x: at.x, y: at.y, icon: '', speed: rnd(.82, 1.2), fit: 1 };
  c.d = ms => ms * K * c.speed * c.fit;
  play(sec, inner, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }], 260 * K, { easing: 'cubic-bezier(.2,.9,.3,1.3)' });
  return c;
}
function look(c, icon, label) {
  if (c.icon !== icon) {
    const [svg, hx, hy] = ICONS[c.icon = icon];
    c.ico.innerHTML = `<svg viewBox="0 0 24 24">${svg}</svg>`;
    Object.assign(c.ico.style, { left: -hx + 'px', top: -hy + 'px', transformOrigin: `${hx}px ${hy}px` });
  }
  if (label != null) c.tag.textContent = label;
}
function glide(c, pts, ms, easing = 'linear') {
  const last = pts[pts.length - 1]; c.x = last.x; c.y = last.y;
  return play(c.sec, c.el, pts.map(p => ({ transform: tr(p.x, p.y), ...(p.o != null && { offset: p.o }) })), ms, { easing }).finished;
}
function goTo(c, p, curve) {
  const d = Math.hypot(p.x - c.x, p.y - c.y);
  return glide(c, curvePts(c, p, curve), c.d(clamp(300 + d * .32, 380, 950)));
}
const press = c => play(c.sec, c.ico, [{ transform: 'scale(1)' }, { transform: 'scale(.78)' }], c.d(90)).finished;
const release = c => play(c.sec, c.ico, [{ transform: 'scale(.78)' }, { transform: 'scale(1)' }], c.d(150), { easing: 'cubic-bezier(.3,1.6,.5,1)' }).finished;
function ripple(c) {
  const r = mk('cb-rip', c.sec.layer, { left: c.x + 'px', top: c.y + 'px' });
  r.style.setProperty('--c', c.color);
  play(c.sec, r, [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 0 }], c.d(520), { easing: 'cubic-bezier(.2,.8,.2,1)' })
    .finished.then(() => r.remove(), () => r.remove());
}
async function click(c) { await wait(c.sec, c.d(rnd(80, 180))); await press(c); ripple(c); await release(c); }
async function bye(c) {
  ripple(c);
  await play(c.sec, c.inner, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.3)' }], c.d(260), { delay: c.d(60), easing: 'cubic-bezier(.5,0,.75,0)' }).finished;
}
// start point just outside the screen edge nearest the target (document coords)
function edge(r) {
  const vw = innerWidth, vh = innerHeight, cx = clamp(r.left + r.width / 2, 0, vw), cy = clamp(r.top + r.height / 2, 0, vh);
  const d = [cx, vw - cx, cy, vh - cy], order = [0, 1, 2, 3].sort((a, b) => d[a] - d[b]), e = order[Math.random() < .7 ? 0 : 1];
  const along = (v, max) => clamp(v + rnd(-180, 180), 20, max - 20);
  const p = e === 0 ? { x: -40, y: along(cy, vh) } : e === 1 ? { x: vw + 40, y: along(cy, vh) } : e === 2 ? { x: along(cx, vw), y: -40 } : { x: along(cx, vw), y: vh + 40 };
  return { x: p.x + scrollX, y: p.y + scrollY };
}
// off-screen point at the side, where a dragged item is picked up
function side(el) {
  const r = el.getBoundingClientRect(), left = r.left + r.width / 2 < innerWidth / 2;
  return { x: (left ? -r.width / 2 - 40 : innerWidth + r.width / 2 + 40) + scrollX, y: r.top + r.height / 2 + rnd(-70, 70) + scrollY, left };
}

// ---------- planning: which element gets which job ----------
const RULES = [ // first match wins; data-build="kind" (or "none") on any element overrides
  ['.liquid > *', 'glow'],
  ['.blobwrap', 'halo'],
  ['.tags > *, .contact > *, ul > li, ol > li', 'drag'],
  ['h1, h2, h3, h4, h5, h6, .stats b, nav b', 'type'],
  ['.card', 'box'],
  ['nav img, .blobwrap img, img[alt*="logo" i], svg', 'trace'],
  ['img, video, picture, canvas, iframe', 'box'],
  ['a, button, select, input, textarea', 'pop'],
  ['p, blockquote, figcaption, label, small, span, b, strong', 'lines'],
];
const LEAF = new Set(['glow', 'drag', 'type', 'trace', 'pop', 'lines']);
// structure first (0), then content (1), then details (2)
const PHASE = { paint: 0, glow: 0, halo: 0, guide: 0, line: 0, box: 0, type: 1, lines: 1, trace: 1, pop: 2, drag: 2 };
// rough length of each job at normal speed (ms, travel included); used to fit jobs into the section time
const NOM = { paint: 1850, glow: 1700, halo: 1650, guide: 1500, line: 1400, box: 1700, type: 2000, lines: 1750, trace: 2000, pop: 1900, drag: 1300 };
const SKIP_TAGS = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|LINK|BR)$/;

const hasText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
function hasPaint(el) {
  const s = getComputedStyle(el);
  return s.backgroundImage !== 'none' || !/(, 0\)|transparent)$/.test(s.backgroundColor) || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderBottomWidth) > 0;
}
function words(h) { // letter spans (.ch) grouped into words
  const out = []; let prev;
  h.querySelectorAll('.ch').forEach(ch => {
    if (!prev || prev.nextSibling !== ch) out.push([]);
    out[out.length - 1].push(ch); prev = ch;
  });
  return out;
}
function guideTasks(sec) { // design-tool helpers: guide lines + spacing marks
  const h = sec.main.querySelector('h1, h2'); if (!h) return [];
  const wrap = h.closest('.wrap') || sec.main, next = h.nextElementSibling;
  const out = [{ kind: 'guide', g: 'v', el: wrap, center: sec.hero }, { kind: 'guide', g: 'h', el: h, wrap }];
  if (next) out.push({ kind: 'guide', g: 'gap', a: h, b: next });
  if (sec.hero) {
    const before = h.previousElementSibling, after = next && next.nextElementSibling;
    if (before) out.push({ kind: 'guide', g: 'gap', a: before, b: h });
    if (after) out.push({ kind: 'guide', g: 'gap', a: next, b: after });
  }
  return out;
}
function plan(sec) {
  const jobs = [], add = (kind, el, x) => jobs.push({ phase: PHASE[kind], tasks: [{ kind, el, ...x }] });
  const walk = (el, top) => {
    if (SKIP_TAGS.test(el.tagName)) return;
    const r = el.getBoundingClientRect();
    if (r.width * r.height < 1 || getComputedStyle(el).opacity === '0') return; // nothing to see: shows with its section
    let kind = el.dataset.build;
    if (kind === 'none') return;
    if (!kind && top && hasPaint(el)) kind = 'paint';
    kind = kind || (RULES.find(([s]) => el.matches(s)) || [])[1];
    if (kind === 'type' && el.querySelector('.ch')) { // split headline: one cursor per word
      words(el).forEach(w => { w.forEach(l => l.classList.add('cb-t')); add('type', el, { letters: w }); });
      return;
    }
    if (kind) {
      el.classList.add('cb-t'); add(kind, el);
      const j = jobs[jobs.length - 1];
      if (kind === 'box' && !el.matches('.card')) j.phase = 1;   // images are content
      if (kind === 'trace' && r.width < 100) j.phase = 2;         // small icons are details
      if (kind === 'type' && getComputedStyle(el, '::after').content !== 'none') add('line', el); // underline
      if (LEAF.has(kind) || (kind === 'paint' && hasText(el))) return;
    }
    [...el.children].forEach(ch => walk(ch, false));
  };
  sec.roots.forEach(r => walk(r, true));
  guideTasks(sec).forEach(t => jobs.push({ phase: 0, helper: true, tasks: [t] }));
  jobs.sort((a, b) => a.phase - b.phase);
  // fit the cursor budget: drop helpers first, then merge neighbouring jobs (same kind preferred)
  for (let i = jobs.length - 1; jobs.length > sec.cap && i >= 0; i--) if (jobs[i].helper) jobs.splice(i, 1);
  while (jobs.length > sec.cap) {
    let best = 0, score = Infinity;
    for (let i = 0; i < jobs.length - 1; i++) {
      const s = jobs[i].tasks.length + jobs[i + 1].tasks.length + (jobs[i].tasks[0].kind === jobs[i + 1].tasks[0].kind ? 0 : 50);
      if (s < score) { score = s; best = i; }
    }
    jobs[best].tasks.push(...jobs.splice(best + 1, 1)[0].tasks);
  }
  sec.jobs = jobs;
}

// ---------- sections & waves ----------
const sections = [];
let ready = false, io, skipBtn;
function makeSections() {
  const kids = [...document.body.children].filter(e => !SKIP_TAGS.test(e.tagName));
  const h = Math.max(0, kids.findIndex(e => e.matches('header, .hero')));
  [kids.slice(0, h + 1), ...kids.slice(h + 1).map(e => [e])].forEach((roots, i) => sections.push({
    roots, main: roots[roots.length - 1], hero: i === 0, rate: 1, anims: new Set(), started: false, done: false,
    cap: Math.max(1, Math.round((i ? SECTION_CURSORS : HERO_CURSORS) / (MOBILE ? 3 : 1))),
    T: (i ? SECTION_TIME : HERO_TIME) * K,
  }));
}
function startWave(sec) {
  sec.started = true; sec.t0 = performance.now(); sec.left = sec.jobs.length;
  sec.layer = mk('cb-sec', layer);
  sec.roots.forEach(r => r.classList.contains('cb-t') || r.classList.add('cb-v'));
  sec.fail = setTimeout(() => guard(() => finishSection(sec)), FAILSAFE * Math.max(1, SPEED));
  if (!sec.left) return completeSection(sec);
  const win = [[0, .2], [.14, .42], [.32, .56]]; // spawn windows per phase, as a share of the section time
  [0, 1, 2].forEach(p => {
    const list = sec.jobs.filter(j => j.phase === p);
    list.forEach((j, i) => run(sec, j, sec.T * (win[p][0] + (win[p][1] - win[p][0]) * (list.length > 1 ? i / (list.length - 1) : 0)) + rnd(0, 80) * K));
  });
}
function startPoint(t) {
  if (t.kind === 'drag') return (t.S = side(t.el));
  return edge((t.el || t.a).getBoundingClientRect());
}
async function run(sec, job, delay) {
  try { await wait(sec, delay); } catch { return jobDone(sec, job); }
  await slot();
  let c;
  try {
    if (sec.done) throw STOP;
    c = cursor(sec, job.helper ? GUIDE : pick(COLORS), startPoint(job.tasks[0]));
    const budget = Math.max(sec.T - (performance.now() - sec.t0) - 300 * K, 600 * K) / job.tasks.length;
    for (const t of job.tasks) { c.fit = clamp(budget / (NOM[t.kind] * K), .45, 1.15); await TASK[t.kind](c, t); }
    await bye(c);
  } catch (e) {
    if (e !== STOP && (!e || e.name !== 'AbortError')) console.warn('cursor-build:', e);
  } finally {
    if (c) c.el.remove();
    free(); jobDone(sec, job);
  }
}
function reveal(t) {
  if (t.kind === 'guide') return;
  (t.letters || [t.el]).forEach(e => e.classList.add('cb-v'));
  if (t.kind === 'line') t.el.classList.add('cb-line');
  if (t.kind === 'pop' && t.el.matches('.btn')) t.el.classList.add('cb-paint');
}
function jobDone(sec, job) { job.tasks.forEach(reveal); if (!sec.done && --sec.left <= 0) completeSection(sec); }
function settle(sec) {
  sec.done = sec.started = true; clearTimeout(sec.fail);
  sec.jobs.forEach(j => j.tasks.forEach(reveal));
  sec.roots.forEach(r => r.classList.add('cb-v'));
}
function completeSection(sec) { // normal end: helpers' guides fade out
  if (sec.done) return;
  settle(sec);
  const L = sec.layer;
  L.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500 * K, delay: 200 * K, fill: 'forwards' }).finished.then(() => L.remove(), () => L.remove());
  allDone();
}
function finishSection(sec) { // instant end: skip, off-screen, failsafe
  if (sec.done) return;
  settle(sec);
  sec.roots.forEach(r => r.classList.add('cb-now'));
  sec.anims.forEach(a => a.cancel()); sec.anims.clear();
  document.querySelectorAll('.cb-flash, .cb-drag').forEach(e => e.classList.remove('cb-flash', 'cb-drag'));
  if (sec.layer) sec.layer.remove();
  allDone();
}
function speedUp(sec) { if (sec.rate > 1) return; sec.rate = 3; sec.anims.forEach(a => { a.playbackRate = 3; }); }
function allDone() {
  if (!sections.every(s => s.done)) return;
  html.classList.add('cb-done');
  skipBtn.remove(); removeEventListener('keydown', onKey); io.disconnect();
  setTimeout(() => layer.remove(), 1500);
}
function check(sec, e) {
  if (sec.done) return;
  const r = e ? e.boundingClientRect : sec.main.getBoundingClientRect(), vh = innerHeight;
  if (r.bottom <= 0 || (sec.started && r.top >= vh)) return finishSection(sec); // off screen: finish instantly
  if (!ready) return;
  const seen = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) / Math.max(1, Math.min(r.height, vh));
  if (!sec.started) { if (seen >= .25 || (sec.hero && seen > 0)) startWave(sec); }
  else if (r.top < -.35 * Math.min(r.height, vh)) speedUp(sec); // scrolled past it: hurry up
}
function skipAll() { ready = true; sections.forEach(finishSection); }
function onKey(e) { if (e.key === 'Escape' || e.key === 'Tab') skipAll(); } // keyboard users get the whole page at once
function guard(fn) { try { fn(); } catch (e) { console.error('cursor-build:', e); bail(); } }
function bail() { html.classList.add('cb-done'); document.querySelectorAll('.cb-layer, #cb-skip').forEach(e => e.remove()); }

function boot() {
  if (getComputedStyle(document.body).visibility !== 'hidden') return bail(); // stylesheet missing: show the page
  html.style.setProperty('--cbt', 450 * K + 'ms');
  makeSections(); sections.forEach(plan);
  layer = mk('cb-layer', document.body); layer.setAttribute('aria-hidden', 'true');
  skipBtn = document.createElement('button');
  skipBtn.type = 'button'; skipBtn.id = 'cb-skip'; skipBtn.innerHTML = 'Skip intro <kbd>Esc</kbd>';
  skipBtn.onclick = () => guard(skipAll);
  document.body.prepend(skipBtn); // first in reading order, so screen readers meet it before the hidden content
  addEventListener('keydown', onKey);
  io = new IntersectionObserver(es => es.forEach(e => guard(() => check(e.target.cbSec, e))), { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  sections.forEach(s => { s.main.cbSec = s; io.observe(s.main); });
  setTimeout(() => guard(() => { ready = true; sections.forEach(s => check(s)); }), START_DELAY);
}

// ---------- the jobs ----------
const cls = el => [...el.classList].find(k => !k.startsWith('cb-'));
function codeName(el) { // label on the cursor, written like code
  const tn = el.tagName.toLowerCase(), p = el.parentElement;
  if (tn === 'img') return /logo/i.test(el.alt) || el.closest('nav, .blobwrap') ? 'img.logo' : 'img';
  if (el.id) return `${tn}#${el.id}`;
  if (cls(el)) return '.' + cls(el);
  if (p && cls(p)) return `.${cls(p)} > ${tn}`;
  return `<${tn}>`;
}
function lineBoxes(el) { // text line boxes (viewport coords), one per line
  const rg = document.createRange(), out = [];
  rg.selectNodeContents(el);
  [...rg.getClientRects()].filter(r => r.width > 1 && r.height > 1).sort((a, b) => a.top - b.top).forEach(r => {
    const l = out[out.length - 1];
    if (l && r.top < l.b - 4) { l.l = Math.min(l.l, r.left); l.r = Math.max(l.r, r.right); l.b = Math.max(l.b, r.bottom); }
    else out.push({ l: r.left, r: r.right, t: r.top, b: r.bottom });
  });
  return out;
}
const still = el => getComputedStyle(el).animationName !== 'none'; // has its own transform animation: don't touch transform

const TASK = {
  // headings: I-beam clicks, text types in letter by letter behind a caret
  async type(c, t) {
    const { sec } = c, el = t.el;
    look(c, 'ibeam', `<${el.tagName.toLowerCase()}>`);
    let L, rights;
    if (t.letters) {
      const rs = t.letters.map(l => l.getBoundingClientRect());
      L = { l: rs[0].left, r: rs[rs.length - 1].right, t: Math.min(...rs.map(r => r.top)), b: Math.max(...rs.map(r => r.bottom)) };
      rights = rs.map(r => r.right);
    } else {
      const lines = lineBoxes(el);
      if (lines.length !== 1) return TASK.lines(c, t);
      L = lines[0];
    }
    const sx = scrollX, sy = scrollY, y = (L.t + L.b) / 2 + sy;
    await goTo(c, { x: L.l + sx, y });
    await click(c);
    const n = t.letters ? t.letters.length : Math.max(1, el.textContent.trim().length), dur = c.d(clamp(n * 55, 260, 950));
    const caret = mk('cb-caret', sec.layer, { left: L.l + sx + 'px', top: L.t + sy + 'px', height: L.b - L.t + 'px' });
    caret.style.setProperty('--c', c.color);
    if (t.letters) {
      t.letters.forEach((l, i) => {
        l.classList.add('cb-v');
        play(sec, l, [{ opacity: 0, transform: 'translateY(.3em) scale(.5)' }, { opacity: 1, transform: 'none' }], c.d(180), { delay: dur * i / n, fill: 'backwards', easing: 'cubic-bezier(.2,.9,.3,1.35)' });
      });
      const kf = rights.map((r, i) => ({ transform: `translateX(${r - L.l}px)`, offset: i / n, easing: 'steps(1, end)' }));
      play(sec, caret, [...kf, { transform: `translateX(${rights[n - 1] - L.l}px)`, offset: 1 }], dur);
    } else {
      el.classList.add('cb-v');
      const R = el.getBoundingClientRect(), cut = x => `inset(-40% ${R.right - x}px -40% -12px)`;
      play(sec, el, [{ clipPath: cut(L.l) }, { clipPath: cut(L.r) }], dur, { easing: `steps(${n}, end)`, fill: 'backwards' });
      play(sec, caret, [{ transform: 'none' }, { transform: `translateX(${L.r - L.l}px)` }], dur, { easing: `steps(${n}, end)` });
    }
    await glide(c, [{ x: L.l + sx, y }, { x: L.r + sx + 4, y }], dur);
    caret.classList.add('blink');
    await wait(sec, c.d(380));
    caret.remove();
  },

  // paragraphs: line by line, each line swept left to right
  async lines(c, t) {
    const { sec } = c, el = t.el, L = lineBoxes(el);
    look(c, 'ibeam', `<${el.tagName.toLowerCase()}>`);
    if (!L.length) return;
    const R = el.getBoundingClientRect(), sx = scrollX, sy = scrollY, W = R.width;
    await goTo(c, { x: L[0].l + sx, y: (L[0].t + L[0].b) / 2 + sy });
    await click(c);
    const total = L.reduce((s, l) => s + l.r - l.l, 0) || 1, dur = c.d(clamp(L.length * 260, 320, 1300)), clip = [], path = [];
    let acc = 0;
    L.forEach(l => {
      const T = l.t - R.top - 2, B = l.b - R.top + 2, y = (l.t + l.b) / 2 + sy, o0 = acc / total, o1 = (acc += l.r - l.l) / total;
      const poly = x => `polygon(-20px -60px, ${W + 20}px -60px, ${W + 20}px ${T}px, ${x}px ${T}px, ${x}px ${B}px, -20px ${B}px)`;
      clip.push({ clipPath: poly(l.l - R.left), offset: o0 }, { clipPath: poly(l.r - R.left), offset: o1 });
      path.push({ x: l.l + sx, y, o: o0 }, { x: l.r + sx, y, o: o1 });
    });
    el.classList.add('cb-v');
    play(sec, el, clip, dur, { fill: 'backwards' });
    await glide(c, path, dur);
  },

  // cards + images: drag a selection box corner to corner, the element grows inside it
  async box(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), w = R.w, h = R.h;
    look(c, 'cross', codeName(el));
    await goTo(c, { x: R.x, y: R.y });
    await wait(sec, c.d(rnd(60, 140))); await press(c);
    const dur = c.d(720), E = 'cubic-bezier(.65,0,.25,1)';
    const sel = mk('cb-sel', sec.layer, { left: R.x + 'px', top: R.y + 'px', width: w + 'px', height: h + 'px' });
    sel.style.setProperty('--c', c.color);
    const part = (k, from, to) => { const e = mk(k, sel); play(sec, e, [{ transform: from }, { transform: to }], dur, { easing: E }); return e; };
    part('f', 'scale(0)', 'scale(1)');
    part('x', 'scaleX(0)', 'scaleX(1)');
    part('y', 'scaleY(0)', 'scaleY(1)');
    part('x', 'translate(0,0) scaleX(0)', `translate(0,${h}px) scaleX(1)`);
    part('y', 'translate(0,0) scaleY(0)', `translate(${w}px,0) scaleY(1)`);
    part('k', 'translate(0,0)', 'translate(0,0)');
    part('k', 'translate(0,0)', `translate(${w}px,0)`);
    part('k', 'translate(0,0)', `translate(0,${h}px)`);
    part('k', 'translate(0,0)', `translate(${w}px,${h}px)`);
    const lbl = part('l', 'translate(0,0)', `translate(${w}px,${h}px)`), la = lbl.getAnimations()[0];
    el.classList.add('cb-v');
    const rad = getComputedStyle(el).borderTopLeftRadius;
    play(sec, el, [{ clipPath: `inset(0 100% 100% 0 round ${rad})` }, { clipPath: `inset(0 0 0 0 round ${rad})` }], dur, { easing: E, fill: 'backwards' });
    const tick = () => { // live size label (reads animation time only, no layout)
      if (!lbl.isConnected) return;
      const p = la.effect.getComputedTiming().progress ?? 1;
      lbl.textContent = `${Math.round(w * p)} × ${Math.round(h * p)}`;
      if (la.playState === 'running') requestAnimationFrame(tick);
    };
    tick();
    await glide(c, [{ x: R.x, y: R.y }, { x: R.r, y: R.b }], dur, E);
    await release(c);
    play(sec, sel, [{ opacity: 1 }, { opacity: 0 }], c.d(320), { delay: c.d(200) }).finished.then(() => sel.remove(), () => {});
  },

  // logos + icons: trace the outline, then the fill fades in
  async trace(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), cx = R.x + R.w / 2, cy = R.y + R.h / 2, rx = R.w / 2 + 3, ry = R.h / 2 + 3;
    look(c, 'cross', codeName(el));
    await goTo(c, { x: cx, y: cy - ry });
    await wait(sec, c.d(rnd(60, 120))); await press(c);
    const ring = mk('cb-ring', sec.layer, { left: cx - rx + 'px', top: cy - ry + 'px', width: rx * 2 + 'px', height: ry * 2 + 'px',
      borderRadius: Math.abs(R.w - R.h) < 4 ? '50%' : getComputedStyle(el).borderRadius });
    ring.style.setProperty('--c', c.color);
    const N = 24, dur = c.d(820), clip = [], path = [];
    for (let k = 0; k <= N; k++) { // pie-shaped clip that sweeps round with the cursor
      const th = 2 * Math.PI * k / N, pts = ['50% 50%'];
      for (let j = 0; j <= 24; j++) { const a = -Math.PI / 2 + th * j / 24; pts.push(`${50 + 75 * Math.cos(a)}% ${50 + 75 * Math.sin(a)}%`); }
      clip.push({ clipPath: `polygon(${pts})` });
      path.push({ x: cx + rx * Math.cos(-Math.PI / 2 + th), y: cy + ry * Math.sin(-Math.PI / 2 + th) });
    }
    play(sec, ring, clip, dur);
    await glide(c, path, dur);
    await release(c);
    el.classList.add('cb-v');
    play(sec, el, still(el) ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(.82)' }, { opacity: 1, transform: 'none' }],
      c.d(480), { fill: 'backwards', easing: 'cubic-bezier(.3,1.5,.5,1)' });
    play(sec, ring, [{ opacity: 1 }, { opacity: 0, transform: 'scale(1.12)' }], c.d(520), { delay: c.d(260) }).finished.then(() => ring.remove(), () => {});
    await wait(sec, c.d(200));
  },

  // buttons + links: click, ripple, spring in, then the colour gets painted in
  async pop(c, t) {
    const { sec } = c, el = t.el, R = docRect(el);
    look(c, 'hand', codeName(el));
    await goTo(c, { x: R.x + R.w * rnd(.3, .7), y: R.y + R.h * rnd(.35, .7) });
    await click(c);
    el.classList.add('cb-v');
    await play(sec, el, still(el) ? [{ opacity: 0 }, { opacity: 1 }] :
      [{ opacity: 0, transform: 'scale(.35)' }, { opacity: 1, transform: 'scale(1.12)', offset: .55 }, { transform: 'scale(.95)', offset: .8 }, { opacity: 1, transform: 'none' }],
      c.d(520), { fill: 'backwards', easing: 'cubic-bezier(.25,.8,.35,1)' }).finished;
    if (el.matches('.btn')) {
      const y = R.y + R.h / 2;
      await glide(c, curvePts(c, { x: R.x + 6, y }, .1), c.d(220));
      await press(c);
      el.classList.add('cb-paint');
      await glide(c, [{ x: R.x + 6, y }, { x: R.r - 6, y }], 450 * K, 'cubic-bezier(.6,0,.2,1)');
      await release(c);
    } else if (el.matches('nav a')) {
      el.classList.add('cb-flash'); await wait(sec, c.d(380)); el.classList.remove('cb-flash');
    }
  },

  // list items: grab from the side, carry in, drop into the slot with a bounce
  async drag(c, t) {
    const { sec } = c, el = t.el, r = el.getBoundingClientRect(), G = { x: r.left + r.width / 2 + scrollX, y: r.top + r.height / 2 + scrollY };
    const S = t.S || side(el);
    look(c, 'grab', codeName(el));
    if (Math.hypot(c.x - S.x, c.y - S.y) > 80) await goTo(c, S, .1); // fetch the next item
    look(c, 'grabbing'); await press(c);
    const pts = curvePts(c, G, .16), dur = c.d(clamp(480 + Math.abs(G.x - S.x) * .35, 650, 1150)), tilt = S.left ? -7 : 7;
    el.classList.add('cb-v', 'cb-drag');
    play(sec, el, pts.map((p, i) => ({ transform: `translate(${p.x - G.x}px,${p.y - G.y}px) rotate(${tilt * (1 - i / (pts.length - 1))}deg)` })), dur, { fill: 'backwards' });
    await glide(c, pts, dur);
    el.classList.remove('cb-drag');
    look(c, 'grab'); await release(c);
    play(sec, el, [{ transform: 'none' }, { transform: 'translateY(-4px) scale(1.05)', offset: .35 }, { transform: 'translateY(1px) scale(.99)', offset: .7 }, { transform: 'none' }], c.d(340), { fill: 'none' });
    await wait(sec, c.d(140));
  },

  // background glows: brush across, the glow fades in
  async glow(c, t) {
    const { sec } = c, el = t.el, r = el.getBoundingClientRect(), vw = innerWidth, vh = innerHeight, sx = scrollX, sy = scrollY;
    look(c, 'arrow', codeName(el));
    const x0 = clamp(r.left + r.width * .2, 30, vw - 30) + sx, x1 = clamp(r.right - r.width * .2, 30, vw - 30) + sx;
    const y0 = clamp(r.top + r.height * .3, 40, vh - 40) + sy, y1 = clamp(r.bottom - r.height * .3, 40, vh - 40) + sy;
    await goTo(c, { x: x0, y: y0 });
    await press(c);
    const dur = c.d(820), pts = [];
    for (let i = 0; i <= 24; i++) { const u = i / 24; pts.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u + Math.sin(u * Math.PI * 3) * 28 }); }
    const o = +getComputedStyle(el).opacity;
    el.classList.add('cb-v');
    play(sec, el, [{ opacity: 0 }, { opacity: o }], dur, { fill: 'backwards', easing: 'ease-in-out' });
    await glide(c, pts, dur, 'ease-in-out');
    await release(c);
  },

  // glow ring behind the logo: circle round it, the halo opens up
  async halo(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), cx = R.x + R.w / 2, cy = R.y + R.h / 2, rr = R.w / 2 + 34;
    look(c, 'arrow', codeName(el));
    await goTo(c, { x: cx + rr, y: cy });
    await press(c);
    const dur = c.d(760), pts = [];
    for (let i = 0; i <= 24; i++) { const a = 2 * Math.PI * i / 24; pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }); }
    el.classList.add('cb-v');
    play(sec, el, [{ clipPath: 'circle(0px at 50% 50%)' }, { clipPath: `circle(${R.w}px at 50% 50%)` }], dur, { fill: 'backwards', easing: 'cubic-bezier(.4,0,.2,1)' });
    await glide(c, pts, dur);
    await release(c);
  },

  // section backgrounds / borders: sweep across, paint follows with a slanted edge
  async paint(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), h = Math.min(R.h, innerHeight), yA = R.y + h * .3, yB = R.y + h * .7;
    look(c, 'arrow', codeName(el));
    await goTo(c, { x: R.x + 12, y: yA });
    await press(c);
    const dur = c.d(R.h > 200 ? 950 : 700), E = 'cubic-bezier(.55,0,.25,1)', pts = [];
    for (let i = 0; i <= 24; i++) { const u = i / 24; pts.push({ x: R.x + 12 + (R.w - 24) * u, y: yA + (yB - yA) * u + Math.sin(u * Math.PI * 2) * Math.min(40, h * .15) }); }
    el.classList.add('cb-v');
    play(sec, el, [{ clipPath: 'polygon(0% 0%, 0% 0%, -30% 100%, 0% 100%)' }, { clipPath: 'polygon(0% 0%, 130% 0%, 100% 100%, 0% 100%)' }], dur, { fill: 'backwards', easing: E });
    await glide(c, pts, dur, E);
    await release(c);
  },

  // dividers (h2 underline): drag along it, the line draws end to end
  async line(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), a = getComputedStyle(el, '::after');
    const w = parseFloat(a.width) || 50, y = R.b - (parseFloat(a.height) || 3) / 2;
    look(c, 'cross', `${el.tagName.toLowerCase()}::after`);
    await goTo(c, { x: R.x, y });
    await wait(sec, c.d(rnd(50, 120))); await press(c);
    el.classList.add('cb-line');
    await glide(c, [{ x: R.x, y }, { x: R.x + w, y }], 450 * K, 'cubic-bezier(.6,0,.2,1)');
    await release(c);
  },

  // helpers: guide lines + spacing marks, faded out when the section is done
  async guide(c, t) {
    const { sec } = c;
    let a, b, kind;
    if (t.g === 'v') {
      const W = docRect(t.el), S = docRect(sec.main), x = t.center ? W.x + W.w / 2 : W.x + parseFloat(getComputedStyle(t.el).paddingLeft);
      a = { x, y: S.y + 6 }; b = { x, y: S.y + Math.min(S.h, innerHeight) - 6 }; kind = 'v';
    } else if (t.g === 'h') {
      const H = docRect(t.el), W = docRect(t.wrap), cs = getComputedStyle(t.wrap);
      a = { x: W.x + parseFloat(cs.paddingLeft), y: H.y }; b = { x: W.r - parseFloat(cs.paddingRight), y: H.y }; kind = 'h';
    } else {
      const A = docRect(t.a), B = docRect(t.b), x = Math.max(8, Math.min(A.x, B.x) - 14);
      a = { x, y: A.b }; b = { x, y: B.y }; kind = 'm';
      if (b.y - a.y < 4) return;
    }
    look(c, 'cross', kind === 'm' ? `gap: ${Math.round(b.y - a.y)}px` : '.guide');
    await goTo(c, a);
    await press(c);
    const len = Math.hypot(b.x - a.x, b.y - a.y), dur = c.d(clamp(300 + len * .5, 420, 800)), E = 'cubic-bezier(.6,0,.3,1)', v = kind !== 'h';
    const g = mk('cb-gd ' + kind, sec.layer, { left: a.x + 'px', top: a.y + 'px', [v ? 'height' : 'width']: len + 'px' });
    play(sec, g, [{ transform: v ? 'scaleY(0)' : 'scaleX(0)' }, { transform: 'none' }], dur, { easing: E });
    await glide(c, [a, b], dur, E);
    await release(c);
    if (kind === 'm') {
      [a, b].forEach(p => mk('cb-gd t', sec.layer, { left: p.x + 'px', top: p.y + 'px' }));
      const lbl = mk('cb-gl', sec.layer, { left: a.x + 6 + 'px', top: (a.y + b.y) / 2 - 8 + 'px' });
      lbl.textContent = Math.round(b.y - a.y) + 'px';
      play(sec, lbl, [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], c.d(220));
    }
  },
};

guard(boot);
})();
