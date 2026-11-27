/* Cursor Swarm + liquid motion: a swarm of fake cursors builds the page, then the whole page moves on springs.
   Switch off: delete the cursor-build lines in index.html <head> (the page falls back to its own simple motion). */
(() => {
'use strict';
// ======================= SETTINGS =======================
const MAX_ON_SCREEN = 40;    // extra jobs wait in a queue
const SPEED = 0.7;           // multiplies every timing (0.5 = twice as fast, 2 = half speed)
const FAILSAFE = 8000;       // a started section still unfinished after this pours in at once
const LIQUID = 1;            // 0 = off … 1 = full: goo, distortion, wobble (each tier scales it by its `liquid`)
const TRAILS = true;         // ribbon trail behind every cursor (its length is per tier)
const SMOOTH_SCROLL = true;  // inertia scrolling (Lenis, loaded from the CDN below) on the tiers that use it
const QUALITY = 'auto';      // 'auto' | 'high' | 'medium' | 'low'. ?quality=… in the URL wins; ?debug shows the tier + live fps
// Quality tiers. auto picks one before the show (quick device checks + a ~1 s benchmark), then steps down one tier,
// never up, if the page stays under FPS.watch. Layout, content and colours are the same on every tier.
//   heroCursors, sectionCursors   cursors for nav + hero, for each later section
//   startDelay, heroTime, sectionTime   ms of empty page before the show, ms to build the hero, each later section
//   liquid    0…1 wobble, squash and jelly (× LIQUID)       goo       arrival blob, droplets, drips, liquid-edged big reveals
//   trail     ms of ribbon behind each cursor (0 = none)    trailRes  × resolution of the effects canvas (trails, ripples)
//   displace  SVG water distortion (never on Safari/iOS)    blur      blur on letters, images and pour-ins
//   text      'letters' | 'words' | 'wipe' (the real text shows through a clip that follows the caret)
//   bgRes     CSS px per living-background pixel (0 = static CSS gradient)   bgFps   background redraws per second
//   smoothScroll  Lenis inertia (off: not even downloaded)  follower  'liquid' | 'simple' | 'none'
//   hovers    'spring' (magnetic, jelly) | 'css'            glass     nav + skip-button backdrop blur in px (0 = solid colour)
//   dpr       canvas resolution cap, × devicePixelRatio
const TIERS = {
  high:   { heroCursors: 30, sectionCursors: 20, startDelay: 2500, heroTime: 4500, sectionTime: 2500, liquid: 1,  goo: true,  trail: 200, trailRes: 1,  displace: true,  blur: true,  text: 'letters', bgRes: 8,  bgFps: 60, smoothScroll: true,  follower: 'liquid', hovers: 'spring', glass: 8, dpr: 2 },
  medium: { heroCursors: 15, sectionCursors: 10, startDelay: 2500, heroTime: 4000, sectionTime: 2200, liquid: .7, goo: false, trail: 110, trailRes: .5, displace: false, blur: false, text: 'words',   bgRes: 12, bgFps: 30, smoothScroll: true,  follower: 'simple', hovers: 'spring', glass: 4, dpr: 1.5 },
  low:    { heroCursors: 12, sectionCursors: 8,  startDelay: 1000, heroTime: 2600, sectionTime: 1600, liquid: 0,  goo: false, trail: 0,   trailRes: 1,  displace: false, blur: false, text: 'wipe',    bgRes: 0,  bgFps: 0,  smoothScroll: false, follower: 'none',   hovers: 'css',    glass: 0, dpr: 1 },
};
const FPS = { low: 40, medium: 55, watch: 50 }; // benchmark under low → LOW, under medium → MEDIUM; live fps under watch → one tier down
// ========================================================
const LENIS_URL = 'https://cdn.jsdelivr.net/npm/lenis@1.3.27/dist/lenis.min.js';
const LENIS_SRI = 'sha384-R18XzqnxvVLEF+BYfhpmDx30v7eP83fAckyfoRzK7/Uf6nGqufcmsk0eAKo7S3RU';

const html = document.documentElement;
if (!html.classList.contains('cb') || matchMedia('(prefers-reduced-motion: reduce)').matches) return void html.classList.add('cb-done');
const BUILD = !html.classList.contains('cb-done'); // false: the head failsafe already showed the page, so liquid motion only

const MOBILE = innerWidth < 768, HOVER = matchMedia('(hover: hover) and (pointer: fine)').matches;
const K = SPEED * (MOBILE ? 0.8 : 1);                 // phones: a bit faster
const UA = navigator.userAgent, WEBKIT = /AppleWebKit/.test(UA) && !/Chrome\/|Chromium|Edg\/|OPR\//.test(UA); // Safari and every iOS browser: SVG filters are slow there
const ARGS = new URLSearchParams(location.search), DEBUG = ARGS.has('debug');
let tier = '', Q = null, LQ = 0, GOO = false, SVGFX = false; // current tier (setTier): name, its TIERS row, liquid amount, goo on, SVG distortion on
const COLORS = ['#3cc8f0', '#2ad4c6', '#9fe8ff', '#7aa8ff', '#5ee6ff'], GUIDE = '#ff5ac8', ACCENT = '#3cc8f0';
const STOP = new Error('cb-stop');
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.random() * a.length | 0];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hyp = Math.hypot;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',');
const $$ = s => [...document.querySelectorAll(s)];
const mk = (cls, parent, css) => { const e = document.createElement('div'); e.className = cls; if (css) Object.assign(e.style, css); parent.append(e); return e; };
// shortcut: page coords read once per job, so a cursor on the sticky nav aims where it was if you scroll mid-hero-build; re-read per frame if that shows
const docRect = el => { const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, r: r.right + scrollX, b: r.bottom + scrollY }; };

// ---------- motion core: one spring, a few presets, ONE requestAnimationFrame loop ----------
const SOFT = { k: 120, c: 18 }, SNAPPY = { k: 420, c: 34 }, BOUNCY = { k: 320, c: 13 }; // k stiffness, c damping (mass 1)
const INK = { k: 230, c: 19 }, SETTLE = { k: 60, c: 13 }, WOBBLE = { k: 70, c: 6 };
class Spring {
  constructor(x = 0, p = SOFT) { this.x = this.t = x; this.v = 0; this.p = p; }
  to(t, p) { this.t = t; if (p) this.p = p; return this; }
  from(x) { this.x = x; return this; }                       // jump the value, keep the target and velocity
  snap(x) { this.x = this.t = x; this.v = 0; return this; }
  step(h) { this.v += ((this.t - this.x) * this.p.k - this.v * this.p.c) * h; this.x += this.v * h; }
  get rest() { return Math.abs(this.t - this.x) < 2e-3 && Math.abs(this.v) < 2e-2; }
}
// a spring that settles in about `ms` (z < 1: overshoots a hair, then settles); used for sweeps and fills
const timed = (ms, z = .8) => { const w = 4.6 / Math.max(.05, ms / 1000); return { k: w * w, c: 2 * z * w }; };
const sub = (dt, f) => { const n = Math.ceil(dt * 240 - 1e-6) || 1; for (let i = 0; i < n; i++) f(dt / n); }; // fixed small steps: same motion at 60/120/144 Hz

// a job returns true while it still moves something; when none does, the loop stops (no CPU) until input or new motion wakes it
const loop = new Set(); let raf = 0, last = 0, fresh = true, inFrame = false, again = false, frameMs = 0, lenis = null, lenisT = 0, lastInput = 0;
const V = { x: 0, y: 0, w: innerWidth, h: innerHeight }; // scroll + viewport, read once per frame before any job writes (no forced layout)
const every = f => (loop.add(f), wake(), f);
function wake() {
  if (inFrame) again = true;
  else if (!raf && !document.hidden) { last = performance.now(); fresh = true; raf = requestAnimationFrame(frame); }
}
function frame(now) {
  raf = 0; inFrame = true; again = false;
  const ms = now - last; last = now;
  const dt = fresh ? 1 / 60 : Math.min(.05, Math.max(0, ms) / 1000); // first frame after a wake has no real frame time; long frames never explode the physics
  frameMs = fresh ? 0 : ms;
  let busy = false;
  if (lenis) { // inertia scroll steps first, on its own clock (an idle gap never makes the next glide jump)
    try { lenisT += dt * 1000; lenis.raf(lenisT); busy = !!lenis.isScrolling; } catch (e) { console.warn('cursor-build: smooth scroll off:', e); lenis = null; }
  }
  V.x = scrollX; V.y = scrollY; V.w = innerWidth; V.h = innerHeight;
  for (const f of loop) {
    try { if (f(dt, now)) busy = true; }
    catch (e) { loop.delete(f); console.error('cursor-build:', e); if (f.vital) bail(); }
  }
  if (frameMs) watch(frameMs);
  fresh = inFrame = false;
  if (busy || again) raf = requestAnimationFrame(frame); else asleep();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else wake(); });
const poke = () => { lastInput = performance.now(); wake(); };
['wheel', 'pointerdown', 'pointermove', 'click', 'keydown', 'touchstart', 'scroll', 'resize'].forEach(t => addEventListener(t, poke, { passive: true }));

const timers = new Set(); // waits in loop time, so nothing needs its own timer
const later = (ms, fn) => { const t = { at: performance.now() + ms, fn }; timers.add(t); wake(); return t; };
const pause = ms => new Promise(r => later(ms, r));
every((dt, now) => { for (const t of timers) if (now >= t.at) { timers.delete(t); t.fn(); } return timers.size > 0; });

// ---------- quality tiers: picked before the show, then the page steps down (never up) if it can't keep up ----------
// ---- quality core (pure; motion.test.mjs checks it)
// device facts → tier name. A value the browser hides (undefined) never counts against it: the benchmark decides instead.
function pickTier(d) {
  if (d.mem <= 2 || d.cores <= 2 || d.saveData || /^(slow-)?2g$/.test(d.net) || d.fps < FPS.low) return 'low';
  if (d.mem <= 4 || d.cores <= 4 || d.phone || d.gl === false || d.fps < FPS.medium) return 'medium';
  return 'high';
}
// live fps, counted in 1.5 s windows of running frames; true after two slow windows in a row (≈3 s), so one step per ~3 s at most
function slow(w, ms) {
  w.t += ms; w.n++;
  if (w.t < 1500) return false;
  w.fps = w.n * 1000 / w.t; w.t = w.n = 0;
  w.bad = w.fps < FPS.watch ? w.bad + 1 : 0;
  if (w.bad < 2) return false;
  w.bad = 0; return true;
}
// ---- end quality core
const ORDER = ['low', 'medium', 'high'], onTier = [], fpsWin = { t: 0, n: 0, bad: 0, fps: 0 }, STORE = 'cb-tier';
const valid = q => ORDER.includes(q) ? q : null, lower = (a, b) => ORDER.indexOf(a) < ORDER.indexOf(b) ? a : b;
function facts() { // quick checks; software WebGL (SwiftShader, llvmpipe, Microsoft Basic Render Driver) counts as no WebGL
  const n = navigator, c = n.connection || {};
  const d = { mem: n.deviceMemory, cores: n.hardwareConcurrency, saveData: c.saveData, net: c.effectiveType, phone: matchMedia('(hover: none) and (pointer: coarse)').matches };
  try {
    const gl = document.createElement('canvas').getContext('webgl'), ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    d.gl = !!gl && !/swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const lose = gl && gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  } catch { d.gl = false; }
  return d;
}
function setTier(name, smooth) { // smooth: a step down mid-visit (heavy effects fade out); otherwise the page is still blank
  tier = name; Q = TIERS[name]; LQ = clamp(LIQUID, 0, 1) * Q.liquid; GOO = Q.goo && LQ > 0; SVGFX = Q.displace && !WEBKIT;
  ORDER.forEach(n => html.classList.toggle('q-' + n, n === name));
  html.style.setProperty('--glass', Q.glass + 'px');
  onTier.forEach(f => f(smooth));
  wake();
}
let forced = valid(ARGS.get('quality')) || valid(QUALITY), stored = null, watchFrom = Infinity, badge = null;
try { stored = valid(localStorage.getItem(STORE)); } catch { /* storage blocked: detect every visit */ }
const FACTS = forced ? null : facts();
// shortcut: a stored tier never expires, so one slow visit keeps later visits on it; store a date and let it lapse if that shows
setTier(forced || (stored ? lower(pickTier(FACTS), stored) : pickTier(FACTS)), false);
function stepDown() {
  if (tier === 'low') return;
  setTier(ORDER[ORDER.indexOf(tier) - 1], true);
  if (!forced) try { localStorage.setItem(STORE, tier); } catch { /* storage blocked */ }
  console.info(`cursor-build: under ${FPS.watch} fps, quality → ${tier}`);
}
function watch(ms) { // passive: counts the frames the loop runs anyway and never keeps it awake
  if (performance.now() < watchFrom) return; // the benchmark + the first second of the show don't count
  const down = slow(fpsWin, ms);
  if (!fpsWin.n) say(Math.round(fpsWin.fps) + ' fps');
  if (down && !forced) stepDown();
}
function asleep() { say('idle'); }
function say(s) { if (badge) badge.textContent = `${tier} · ${s}`; }
if (DEBUG) { // ?debug: a corner badge with tier + live fps, and hooks for testing
  badge = document.createElement('div'); badge.id = 'cb-debug'; badge.dataset.build = 'none'; badge.setAttribute('aria-hidden', 'true');
  document.body.append(badge); say('…'); onTier.push(() => say('…'));
  window.cbDebug = { facts: FACTS, tier: () => tier, idle: () => !raf, down: stepDown, watch: () => { forced = null; } };
}
// ~1 s hidden test run of the real kind of work at HIGH settings: a full swarm of springs with flocking, plus ribbons and
// glows drawn on the still-empty effects canvas with destination-out (nothing shows; the GPU still does the work)
function bench() {
  return new Promise(done => {
    const ps = Array.from({ length: TIERS.high.heroCursors }, () => ({ x: rnd(0, V.w), y: rnd(0, V.h), vx: 0, vy: 0, tr: [] }));
    const ft = [], d = Math.min(devicePixelRatio || 1, TIERS.high.dpr), g = fg;
    let run = 0;
    fx.width = V.w * d; fx.height = V.h * d;
    const job = (dt, now) => {
      let more = false;
      try {
        run += frameMs; if (run > 200 && frameMs) ft.push(frameMs); // the first 200 ms warm up
        for (const a of ps) {
          let ax = 0, ay = 0;
          for (const b of ps) { const dx = b.x - a.x, dy = b.y - a.y, r = hyp(dx, dy); if (r > .1 && r < 80) { ax -= dx / r * 900; ay -= dy / r * 900; } }
          const tx = V.w * (.5 + .35 * Math.cos(now / 900 + a.y * .01)), ty = V.h * (.5 + .35 * Math.sin(now / 700 + a.x * .01));
          sub(dt, h => { a.vx += ((tx - a.x) * 26 - a.vx * 6 + ax) * h; a.vy += ((ty - a.y) * 26 - a.vy * 6 + ay) * h; a.x += a.vx * h; a.y += a.vy * h; });
          a.tr.push({ x: a.x, y: a.y }); if (a.tr.length > 14) a.tr.shift();
        }
        g.setTransform(d, 0, 0, d, 0, 0); g.globalCompositeOperation = 'destination-out';
        for (const a of ps) {
          if (a.tr.length > 2) ribbon(g, a.tr, '60,200,240', 3.4);
          const gr = g.createRadialGradient(a.x, a.y, 0, a.x, a.y, 40);
          gr.addColorStop(0, 'rgba(60,200,240,.6)'); gr.addColorStop(1, 'rgba(60,200,240,0)');
          g.fillStyle = gr; g.fillRect(a.x - 40, a.y - 40, 80, 80);
        }
        more = run < 1200;
      } catch (e) { console.warn('cursor-build: benchmark skipped:', e); ft.length = 0; }
      g.globalCompositeOperation = 'source-over';
      if (more) return true;
      loop.delete(job); fxSize();
      ft.sort((a, b) => a - b); done(ft.length ? 1000 / ft[ft.length >> 1] : undefined); // median frame: one hitch doesn't decide
    };
    every(job).vital = true; // the head failsafe is already off: if this throws, show the page
  });
}

// ---------- element motion: each animated element gets springs; one writer composes them ----------
const ID = { x: 0, y: 0, s: 1, q: 0, r: 0, rx: 0, ry: 0, k: 0, o: 1, b: 0, d: 0 }; // q = squash (jelly), k = skew, b = blur, d = distortion
const KEYS = Object.keys(ID);
const moving = new Set();
const ownTransform = el => el.getAnimations().some(a => a.effect && a.effect.getKeyframes().some(f => 'transform' in f));
function mo(el) {
  let m = el.cbm;
  if (!m) { // its own animation + filter are read in the frame job, all at once (a read here mid-frame would force a style pass)
    m = el.cbm = { el, ind: el.classList.contains('cb-ink') ? false : null, base: '' }; // ink letters are ours: nothing to read
    for (const k in ID) m[k] = new Spring(ID[k], k === 'q' ? BOUNCY : k === 'd' ? WOBBLE : SNAPPY);
  }
  if (!moving.has(m)) { moving.add(m); el.classList.add('cb-anim'); wake(); }
  return m;
}
const near = (s, v) => Math.abs(s.x - v) < 1e-3;
function paint(m) {
  const st = m.el.style, sx = m.s.x * (1 + m.q.x), sy = m.s.x * (1 - m.q.x);
  const id = near(m.x, 0) && near(m.y, 0) && near(m.s, 1) && near(m.q, 0) && near(m.r, 0) && near(m.rx, 0) && near(m.ry, 0) && near(m.k, 0);
  if (m.ind) { // element runs its own CSS transform animation (spinning logo, floating halo): use the separate properties
    st.translate = id ? '' : `${m.x.x}px ${m.y.x}px`; st.rotate = id ? '' : m.r.x + 'deg'; st.scale = id ? '' : `${sx} ${sy}`;
  } else st.transform = id ? '' : `translate(${m.x.x}px,${m.y.x}px) perspective(800px) rotateX(${m.rx.x}deg) rotateY(${m.ry.x}deg) rotate(${m.r.x}deg) skewX(${m.k.x}deg) scale(${sx},${sy})`;
  st.opacity = m.o.x > .999 ? '' : clamp(m.o.x, 0, 1);
  const f = [m.fid ? `url(#${m.fid.id})` : '', m.b.x > .05 ? `blur(${m.b.x.toFixed(2)}px)` : '', m.base].filter(Boolean).join(' ');
  st.filter = f === m.base ? '' : f;
}
every(dt => {
  for (const m of moving) if (m.ind == null) { const f = getComputedStyle(m.el).filter; m.ind = ownTransform(m.el); m.base = f === 'none' ? '' : f; } // reads first, then writes
  let busy = false;
  for (const m of moving) {
    if (!m.el.isConnected) { if (m.fid) pool.push(m.fid); moving.delete(m); continue; } // taken off the page (skip button, guides, rings)
    const act = KEYS.map(k => m[k]).filter(s => s.v || s.x !== s.t); // springs exactly at rest cost nothing
    sub(dt, h => { for (const s of act) s.step(h); });
    if (Math.abs(m.d.x) > .05 || !m.d.rest) { // liquid distortion: borrow an SVG filter only while it wobbles
      if (!m.fid && SVGFX) m.fid = pool.pop();
      if (m.fid) m.fid.map.setAttribute('scale', m.d.x.toFixed(1));
    } else if (m.fid) { pool.push(m.fid); m.fid = null; }
    const still = !m.fid && KEYS.every(k => m[k].rest), home = still && KEYS.every(k => m[k].t === ID[k]);
    if (still) for (const k of KEYS) m[k].snap(m[k].t); // land exactly: a resting element costs nothing
    paint(m);
    if (home) { moving.delete(m); m.el.classList.remove('cb-anim'); } else if (!still) busy = true;
  }
  return busy; // resting away from home (a hovered card): stays listed, but the loop may sleep
});

// turbulence + displacement: an element seen through moving water. Pooled; heavy, so short and small.
const pool = [];
if (SVGFX) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true'); svg.dataset.build = 'none'; svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  svg.innerHTML = Array.from({ length: 6 }, (_, i) => `<filter id="lq-d${i}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${(.011 + i * .002).toFixed(3)} ${(.028 + i * .004).toFixed(3)}" numOctaves="1" seed="${i + 3}"/><feDisplacementMap in="SourceGraphic" scale="0" xChannelSelector="R" yChannelSelector="G"/></filter>`).join('');
  document.body.append(svg);
  svg.querySelectorAll('filter').forEach(f => pool.push({ id: f.id, map: f.lastChild }));
}
const distort = (el, amt) => { // HIGH only; big things (and Safari/iOS) get a cheap jelly wobble instead of the SVG filter
  if (!Q.displace) return;
  const r = el.getBoundingClientRect();
  if (SVGFX && r.width * r.height < 2.5e5 && (pool.length || (el.cbm && el.cbm.fid))) mo(el).d.from(amt * LQ).to(0);
  else { const m = mo(el); m.q.v = Math.max(m.q.v, amt * .012 * LQ); } // max, not +=: repeated kicks never pile up
};

// ---------- the whole page: inertia scroll, scroll stretch, living background, liquid mouse blob, springy hovers ----------
const DRIFT = { k: 6, c: 3.2 }, POUR = { k: 10, c: 5.5 };
const mouse = { x: -999, y: -999, vx: 0, vy: 0, on: false, t: 0 };
addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse') return;
  const dt = Math.max(.004, (e.timeStamp - mouse.t) / 1000);
  mouse.vx = mouse.on ? (e.clientX - mouse.x) / dt : 0; mouse.vy = mouse.on ? (e.clientY - mouse.y) / dt : 0;
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.t = e.timeStamp; mouse.on = true;
}, { passive: true });
document.addEventListener('mouseleave', () => { mouse.on = false; });
every(dt => { const f = Math.exp(-dt * 12); mouse.vx *= f; mouse.vy *= f; return Math.abs(mouse.vx) + Math.abs(mouse.vy) > 1; });
const idle = el => !el.cbBusy && (!BUILD || html.classList.contains('cb-done') || !!el.closest('.cb-v'));

// inertia scrolling, only on tiers that use it (LOW never downloads it); frame() steps it first, so every job sees this frame's scroll
function loadLenis() {
  if (!SMOOTH_SCROLL || !Q.smoothScroll || loadLenis.done) return;
  loadLenis.done = true;
  const s = document.createElement('script');
  s.src = LENIS_URL; s.integrity = LENIS_SRI; s.crossOrigin = 'anonymous'; s.async = true;
  s.onload = () => {
    try { if (Q.smoothScroll) { lenis = new Lenis({ anchors: true, lerp: .09 }); wake(); } } // anchors: nav links glide (the native jump still sets the hash + focus point)
    catch (e) { console.warn('cursor-build: smooth scroll off:', e); }
  };
  document.head.append(s);
}
onTier.push(() => { if (lenis && !Q.smoothScroll) { lenis.destroy(); lenis = null; } }); // stepped down to LOW: native scrolling from here on
if (!BUILD) { loadLenis(); watchFrom = performance.now() + 1000; } // page already shown: no benchmark, just the quick checks + the watchdog

// scroll speed stretches the content a little; a spring brings it back when scrolling stops
let scrollV = 0, lastY = scrollY;
const skew = new Spring(0, SOFT), wraps = $$('.hero > .wrap, section > .wrap');
every(dt => {
  const y = V.y, moved = y !== lastY; if (dt > 0) scrollV = (y - lastY) / dt; lastY = y;
  skew.to(clamp(-scrollV * .0011, -2.2, 2.2));
  sub(dt, h => skew.step(h));
  const s = Math.abs(skew.x) < .01 ? 0 : +skew.x.toFixed(3);
  for (const w of wraps) {
    const v = w.cbBusy ? 0 : s; // never while cursors are building inside
    if (v === w.cbSk) continue;
    w.cbSk = v; w.style.transform = v ? `skewY(${v}deg) scaleY(${(1 + Math.abs(v) * .012).toFixed(4)})` : ''; w.style.willChange = v ? 'transform' : '';
  }
  return moved || !skew.rest;
});

// living liquid background: the .liquid blobs redrawn on a tiny canvas (CSS upscaling blurs it for free)
let bg = !Q.bgRes ? null : (() => { // LOW: no canvas, a static CSS gradient (cursor-build.css)
  const liq = document.querySelector('.liquid'); if (!liq) return null;
  liq.classList.add('lq-on');
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), M = () => Math.max(innerWidth, innerHeight);
  cv.className = 'lq-bg'; cv.dataset.build = 'none'; liq.append(cv);
  const blobs = [...liq.querySelectorAll('i')].map((i, n) => {
    const cs = getComputedStyle(i), r = i.getBoundingClientRect(), c = cs.getPropertyValue('--c').trim();
    return { i, rgb: /^#[0-9a-f]{6}$/i.test(c) ? rgb(c) : '60,200,240', a: +cs.opacity || 1, ph: n * 1.9,
      hx: (r.left + r.width / 2) / innerWidth, hy: (r.top + r.height / 2) / innerHeight, hr: r.width / 2 / M(), fx: 0, fy: 0,
      x: new Spring(0, DRIFT), y: new Spring(0, DRIFT), amt: new Spring(BUILD ? 0 : 1, POUR), grow: new Spring(BUILD ? .3 : 1, POUR) };
  });
  const inks = [], waves = [];
  let W = 0, Hh = 0, sc = 8;
  const size = () => { sc = Q.bgRes || sc; W = cv.width = Math.ceil(innerWidth / sc); Hh = cv.height = Math.ceil(innerHeight / sc); };
  size(); addEventListener('resize', size);
  const spot = (x, y, r, c, a) => {
    if (a < .004 || r < 1) return;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(.5, `rgba(${c},${a * .55})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const stir = (x, y, vx, vy, k) => {
    for (const b of blobs) {
      const R = b.hr * Math.max(V.w, V.h) * 1.25, d = hyp(x - b.fx - b.x.x, y - b.fy - b.y.x);
      if (d < R) { const f = (1 - d / R) * k; b.x.v += vx * f; b.y.v += vy * f; }
    }
  };
  let alive = 1, clock = 0, drawn = 0, still = false;
  const job = (dt, now) => {
    // nobody around (no input for 4 s, no swarm): the drift calms to a stop and the canvas stops redrawing, so an idle page costs nothing
    alive += ((swarmOn || now - lastInput < 4000 ? 1 : 0) - alive) * (1 - Math.exp(-dt * 1.5));
    const t = clock += dt * alive, vw = V.w, vh = V.h, m = Math.max(vw, vh);
    if (mouse.on) stir(mouse.x, mouse.y, mouse.vx, mouse.vy, dt * 1.4);
    let busy = alive > .002 || inks.length > 0 || waves.length > 0;
    for (const b of blobs) {
      b.fx = (b.hx + Math.sin(t * .11 + b.ph) * .07) * vw; b.fy = (b.hy + Math.cos(t * .09 + b.ph * 1.3) * .06) * vh;
      if (b.grab) { b.x.to(b.grab.x - V.x - b.fx); b.y.to(b.grab.y - V.y - b.fy); } else { b.x.to(0); b.y.to(0); }
      sub(dt, h => { b.x.step(h); b.y.step(h); b.amt.step(h); b.grow.step(h); });
      if (!(b.x.rest && b.y.rest && b.amt.rest && b.grow.rest)) busy = true;
    }
    for (let i = inks.length; i--;) { const k = inks[i]; sub(dt, h => { k.r.step(h); k.a.step(h); }); if (k.a.x < .005) inks.splice(i, 1); }
    for (let i = waves.length; i--;) { const w = waves[i]; sub(dt, h => w.f.step(h)); if (w.f.x > .985) waves.splice(i, 1); }
    if (!busy) { if (still) return false; still = true; } else still = false; // one last draw at rest, then nothing
    if (busy && Q.bgFps < 60 && now - drawn < 1000 / Q.bgFps - 4) return true; // MEDIUM: redraws at ~30 fps
    drawn = now;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, Hh);
    g.setTransform(1 / sc, 0, 0, 1 / sc, 0, 0); g.globalCompositeOperation = 'lighter';
    for (const b of blobs) spot(b.fx + b.x.x, b.fy + b.y.x, b.hr * m * 1.25 * b.grow.x * (1 + Math.sin(t * .27 + b.ph) * .07), b.rgb, b.a * clamp(b.amt.x, 0, 1.2));
    for (const k of inks) spot(k.x, k.y, k.r.x, k.c, k.a.x);
    for (const w of waves) { // a section's background flows in behind a soft wave edge
      const f = clamp(w.f.x, 0, 1), top = w.y - V.y, x0 = w.x - V.x, edge = w.dir > 0 ? top + w.h : top, front = w.dir > 0 ? top + w.h * (1 - f) : top + w.h * f;
      g.beginPath(); g.moveTo(x0, edge);
      for (let x = 0; x <= w.w + 40; x += 40) g.lineTo(x0 + x, front + Math.sin(x / 170 + t * 2.2) * 22 * (1 - f * .5));
      g.lineTo(x0 + w.w, edge); g.closePath();
      const gr = g.createLinearGradient(0, front, 0, edge), a = .3 * (1 - f) * Math.min(1, f * 8);
      gr.addColorStop(0, `rgba(60,200,240,${a})`); gr.addColorStop(1, 'rgba(60,200,240,0)');
      g.fillStyle = gr; g.fill();
    }
    return busy;
  };
  every(job);
  onTier.push(() => { // HIGH ↔ MEDIUM: new resolution; LOW: the canvas fades out (CSS) while the static gradient fades in
    if (Q.bgRes) return size();
    later(600, () => { cv.remove(); loop.delete(job); bg = null; });
  });
  return {
    size, stir,
    blob: el => blobs.find(b => b.i === el),
    show: el => { blobs.forEach(b => { if (!el || b.i === el) { b.amt.to(1); b.grow.to(1); } }); wake(); },
    ink: (x, y, c, r) => { inks.push({ x, y, c, r: new Spring(r, POUR).to(r * 2.4), a: new Spring(.9, { k: 2.2, c: 3 }).to(0) }); wake(); },
    wave(el, dir) {
      const now = performance.now(); if (now - (el.cbWave || 0) < 1500) return; el.cbWave = now;
      const r = docRect(el); waves.push({ x: r.x, y: r.y, w: r.w, h: Math.min(r.h, innerHeight * 1.2), dir, f: new Spring(0, { k: 7, c: 5 }).to(1) }); wake();
    },
  };
})();
const heroEl = document.querySelector('.hero'); // its looping CSS decorations (title shine, logo halo) pause while it is off screen
if (heroEl) new IntersectionObserver(([e]) => html.classList.toggle('cb-hero-off', !e.isIntersecting)).observe(heroEl);
if (bg) { // moving between built sections: the next one's background flows in
  const wio = new IntersectionObserver(es => es.forEach(e => {
    if (bg && e.isIntersecting && (!BUILD || e.target.cbDone || html.classList.contains('cb-done'))) bg.wave(e.target, scrollV >= 0 ? 1 : -1);
  }), { threshold: .15 });
  $$('section, footer').forEach(s => wio.observe(s));
}

// real-mouse follower: a liquid blob that trails the pointer, stretches with speed and melts around buttons
const dot = document.getElementById('dot'), glow = document.getElementById('glow');
if (HOVER && dot && glow) {
  const P = { x: new Spring(0, SNAPPY), y: new Spring(0, SNAPPY), w: new Spring(10, BOUNCY), h: new Spring(10, BOUNCY), r: new Spring(5, BOUNCY) };
  const G = { x: new Spring(0, SOFT), y: new Spring(0, SOFT) }, st = new Spring(0, SNAPPY), all = [P.x, P.y, P.w, P.h, P.r, G.x, G.y, st];
  let over = null, box = null, shown = false, mode = Q.follower;
  document.addEventListener('pointerover', e => {
    over = e.target.closest ? e.target.closest('a, button, .card, .tags > *') : null;
    box = null;
    if (over && over.matches('.btn')) {
      const r = over.getBoundingClientRect(), m = over.cbm;
      box = { x: r.left + r.width / 2 - (m ? m.x.x : 0) + scrollX, y: r.top + r.height / 2 - (m ? m.y.x : 0) + scrollY, w: r.width, h: r.height, rad: parseFloat(getComputedStyle(over).borderTopLeftRadius) || 8 };
    }
  }, { passive: true });
  every(dt => {
    if (mode !== Q.follower) { mode = Q.follower; dot.style.width = dot.style.height = dot.style.borderRadius = ''; } // tier step: back to the plain CSS dot
    if (!mouse.on || mode === 'none') { if (shown) { dot.style.opacity = glow.style.opacity = 0; shown = false; } return false; }
    if (!shown) { P.x.snap(mouse.x); P.y.snap(mouse.y); G.x.snap(mouse.x); G.y.snap(mouse.y); dot.style.opacity = glow.style.opacity = 1; shown = true; }
    const liquid = mode === 'liquid';
    let tx = mouse.x, ty = mouse.y, w = 10, h = 10, r = 5;
    if (liquid && box && over.isConnected) { // hug the button (and follow its magnetic pull)
      const m = over.cbm, cx = box.x - V.x + (m ? m.x.x : 0), cy = box.y - V.y + (m ? m.y.x : 0);
      tx = cx + (mouse.x - cx) * .12; ty = cy + (mouse.y - cy) * .12; w = box.w + 12; h = box.h + 12; r = box.rad + 6;
    } else if (over) { w = h = liquid ? 44 : 30; r = w / 2; }
    dot.classList.toggle('lq-big', w > 12);
    P.x.to(tx); P.y.to(ty); P.w.to(w); P.h.to(h); P.r.to(r); G.x.to(mouse.x); G.y.to(mouse.y);
    st.to(liquid ? Math.min(hyp(P.x.v, P.y.v) / 3200, .45) * (w > 12 ? .25 : 1) : 0);
    sub(dt, k => all.forEach(s => s.step(k)));
    if (liquid) {
      const a = Math.atan2(P.y.v, P.x.v);
      dot.style.width = Math.max(2, P.w.x) + 'px'; dot.style.height = Math.max(2, P.h.x) + 'px'; dot.style.borderRadius = Math.max(1, P.r.x) + 'px';
      dot.style.transform = `translate(${P.x.x}px,${P.y.x}px) translate(-50%,-50%) rotate(${a}rad) scale(${1 + st.x},${1 - st.x * .5}) rotate(${-a}rad)`;
    } else dot.style.transform = `translate(${P.x.x}px,${P.y.x}px) translate(-50%,-50%) scale(${(P.w.x / 10).toFixed(3)})`; // MEDIUM: no goo, transform only
    glow.style.transform = `translate(${G.x.x}px,${G.y.x}px)`;
    return all.some(s => !s.rest);
  });
}

// hovers, one per kind of thing (LOW: the page's own CSS versions): magnetic jelly buttons, screenshots you scrub
// through, service titles that glide, contact rows whose name leans toward a swinging arrow
if (HOVER) {
  const spring = el => Q.hovers === 'spring' && idle(el); // 'css' (LOW): the page's own CSS hovers take over
  $$('.btn').forEach(b => {
    b.addEventListener('pointerenter', () => { if (!spring(b)) return; const m = mo(b); m.y.to(-3, SNAPPY); m.q.v += 2.6 * LQ; });
    b.addEventListener('pointermove', e => {
      if (!spring(b)) return;
      const m = mo(b), r = b.getBoundingClientRect();
      m.x.to((e.clientX - (r.left + r.width / 2 - m.x.x)) * .28, SNAPPY); m.y.to((e.clientY - (r.top + r.height / 2 - m.y.x)) * .35 - 3, SNAPPY);
    });
    b.addEventListener('pointerleave', () => { if (!b.cbm || b.cbBusy) return; const m = mo(b); m.x.to(0, BOUNCY); m.y.to(0, BOUNCY); m.q.v -= 1.8 * LQ; });
  });
  $$('.shot').forEach(f => { // the mouse's height in the frame picks the spot of the page shown; a soft spring glides there
    const img = f.querySelector('.view img'), view = img && img.parentElement;
    if (!img) return;
    f.addEventListener('pointermove', e => {
      if (!spring(f)) return;
      const r = view.getBoundingClientRect(), u = clamp((e.clientY - r.top) / r.height * 1.2 - .1, 0, 1);
      mo(img).y.to(-u * Math.max(0, img.offsetHeight - r.height), SOFT);
    });
    f.addEventListener('pointerleave', () => { if (img.cbm) mo(img).y.to(0, SOFT); });
  });
  $$('.svc').forEach(row => {
    const h = row.querySelector('h3'); if (!h) return;
    row.addEventListener('pointerenter', () => { if (!spring(h)) return; const m = mo(h); m.x.to(14, BOUNCY); m.k.v -= 30 * LQ; });
    row.addEventListener('pointerleave', () => { if (h.cbm && !h.cbBusy) mo(h).x.to(0, BOUNCY); });
  });
  $$('.reach .row').forEach(row => {
    const b = row.querySelector('b'), a = row.querySelector('.arr'); if (!b || !a) return;
    row.addEventListener('pointerenter', () => { if (!spring(row)) return; mo(b).x.to(18, SNAPPY); mo(a).r.to(45, BOUNCY); });
    row.addEventListener('pointerleave', () => { if (b.cbm) mo(b).x.to(0, BOUNCY); if (a.cbm) mo(a).r.to(0, BOUNCY); });
  });
}

// ======================= THE SWARM =======================
const SCHOOL = { k: 26, c: 6 }, TAG = { k: 170, c: 13 }, FOLLOW = { k: 900, c: 55 }, DRIP = { k: 120, c: 10 }, CARRY = { k: 260, c: 20 };
const curs = new Set(), goo = [], rings = [], waiters = new Set();
let swarmOn = false, fxDirty = false, gooK = GOO ? 1 : 0, trailMs = Q.trail; // gooK, trailMs ease to the tier's values, so a step down fades them out
onTier.push(smooth => { if (!smooth) { gooK = GOO ? 1 : 0; trailMs = Q.trail; } });

// waits run on each section's own clock, so a section can fast-forward (or stop) as a whole
function until(sec, ok) { return sec && sec.done ? Promise.reject(STOP) : new Promise((res, rej) => { waiters.add({ sec, ok, res, rej }); wake(); }); }
const wait = (sec, ms) => { const t = sec.clock + ms; return until(sec, () => sec.clock >= t); };
function stopWaiters(sec) { for (const w of waiters) if (w.sec === sec) { waiters.delete(w); w.rej(STOP); } }
// progress 0→1 on a spring that settles in about `ms` (z < 1 overshoots a hair); f(u) runs every frame
function drive(c, ms, f, z = .8) {
  const s = new Spring(0, timed(c.d(ms), z)).to(1), d = { s, f };
  c.drv = d; f(0);
  return until(c.sec, () => s.rest).finally(() => { if (c.drv === d) c.drv = null; });
}

// ---------- cursors ----------
let live = 0;
const queue = [];
const slot = () => live < MAX_ON_SCREEN ? (live++, Promise.resolve()) : new Promise(r => queue.push(r));
const free = () => { const next = queue.shift(); next ? next() : live--; };

function cursor(sec, color) {
  const el = mk('cb-cur', sec.layer), inner = mk('cb-in', el), ico = mk('cb-ico', inner), tag = document.createElement('span');
  tag.className = 'cb-tag'; inner.append(tag); el.style.setProperty('--c', color);
  const S = sec.school, b = sec.blob && sec.blob.rs.t > .5 ? sec.blob : null; // hero: droplets split off the arrival blob
  const x = b ? b.x : S.x.x + rnd(-30, 30), y = b ? b.y : S.y.x + rnd(-30, 30), a = rnd(0, 6.283), v = b ? rnd(380, 760) : 0;
  const c = { sec, el, inner, ico, tag, color, rgb: rgb(color), x, y, ax: x, ay: y, fx: 0, fy: 0, sp: SCHOOL, mode: 'school',
    vx: Math.cos(a) * v + (b ? 0 : (S.x.t - S.x.x) * .9), vy: Math.sin(a) * v + (b ? 0 : (S.y.t - S.y.x) * .9),
    orbit: { r: rnd(24, 96), a, w: rnd(1.5, 2.6) }, icon: '', trail: [], speed: rnd(.82, 1.2), fit: 1,
    press: new Spring(1, SNAPPY), drop: new Spring(0, SOFT), fade: new Spring(1, SNAPPY), st: new Spring(0, SNAPPY), tilt: new Spring(0, SNAPPY),
    tgx: new Spring(x, TAG), tgy: new Spring(y, TAG) };
  c.d = ms => ms * K * c.speed * c.fit;
  if (b) { c.drop.snap(1); c.morph = sec.clock + rnd(120, 380) * K; b.rs.to(Math.max(0, b.rs.t - b.r0 * 1.3 / sec.jobs.length)); }
  else if (sec.hero) c.press.snap(0).to(1, BOUNCY); // no goo (LIQUID 0): pop in
  look(c, 'arrow');
  curs.add(c); wake();
  return c;
}
function kill(c, now) { // now: gone at once (off screen); else it melts into a droplet and shrinks away
  if (now) { c.el.remove(); curs.delete(c); } else if (!c.dying) { c.dying = true; c.drop.to(1, SNAPPY); }
}
const ring = (x, y, rgbS, to = 30) => rings.push({ x, y, rgb: rgbS, to, ph: rnd(0, 6), r: new Spring(3, { k: 60, c: 9 }).to(to) });
const press = c => (c.press.to(.78, SNAPPY), until(c.sec, () => c.press.x < .8));
const release = c => (c.press.to(1, BOUNCY), until(c.sec, () => c.press.x > .96));
async function click(c) {
  await wait(c.sec, c.d(rnd(60, 150))); await press(c); ring(c.x, c.y, c.rgb, 26);
  const u = document.elementFromPoint(c.x - scrollX, c.y - scrollY), r = u && u.getBoundingClientRect();
  if (r && r.width * r.height < 9e4) distort(u, 14); // the ripple bends the small thing under it (never a whole section)
  await release(c);
}

// a real hand: one fast curved swoop that lands a little off, then small slower corrections
async function goTo(c, p) {
  const dx = p.x - c.x, dy = p.y - c.y, d = hyp(dx, dy);
  c.mode = 'aim';
  if (d > 3) {
    const T = c.d(clamp(300 + d * .32, 380, 950)) / 1000 * .8, w = 4.4 / T, ux = dx / d, uy = dy / d, miss = d * rnd(.03, .07);
    const kick = d * w * rnd(.18, .3) * (Math.random() < .5 ? -1 : 1); // sideways push: the path curves
    c.vx -= uy * kick; c.vy += ux * kick;
    c.sp = { k: w * w, c: 2 * .72 * w };
    c.ax = p.x + ux * miss * rnd(-.3, 1) - uy * miss * rnd(-1, 1); c.ay = p.y + uy * miss * rnd(-.3, 1) + ux * miss * rnd(-1, 1);
    await until(c.sec, () => hyp(c.ax - c.x, c.ay - c.y) < Math.max(4, miss * 1.3));
    const w2 = w * .75; c.sp = { k: w2 * w2, c: 2 * .9 * w2 };
    c.ax = p.x + rnd(-2, 2); c.ay = p.y + rnd(-2, 2);
    await until(c.sec, () => hyp(c.ax - c.x, c.ay - c.y) < 1.6);
  } else c.sp = SNAPPY;
  c.ax = p.x; c.ay = p.y;
  await until(c.sec, () => hyp(p.x - c.x, p.y - c.y) < .7 && hyp(c.vx, c.vy) < 40);
}
// departure: the cursor melts into a droplet that drips into what it built and splashes
async function bye(c, el) {
  if (!GOO) return kill(c); // no goo: it just shrinks away
  c.drop.to(1, SNAPPY);
  await until(c.sec, () => c.drop.x > .85);
  const R = el && el.isConnected ? docRect(el) : null;
  if (R && R.w && R.h) {
    c.mode = 'drip'; c.sp = DRIP; c.ax = clamp(c.x, R.x + 4, R.r - 4); c.ay = clamp(c.y + 26, R.y + 4, R.b - 4); c.vy += 160;
    await until(c.sec, () => hyp(c.ax - c.x, c.ay - c.y) < 4);
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + rnd(-1.3, 1.3), v = rnd(90, 230); goo.push({ x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rnd(1.5, 3), rgb: c.rgb, fly: true }); }
    ring(c.x, c.y, c.rgb, 16);
    const m = mo(el); m.q.v += .9 * LQ; m.y.v += 40 * LQ;
  }
  kill(c);
}
// an item lands in its slot: it wobbles, and a ripple runs through its neighbours as if the page were liquid
function land(el) {
  mo(el).q.v += 1.4 * LQ;
  const p = el.parentElement; if (!LQ || !p || !p.matches('.grid, .tags, .stats, ul, ol')) return;
  const a = el.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  for (const n of p.children) {
    if (n === el || !n.classList.contains('cb-v')) continue;
    const b = n.getBoundingClientRect(), d = hyp(b.left + b.width / 2 - ax, b.top + b.height / 2 - ay);
    if (d < 700) later(d * .45, () => { const k = mo(n); k.y.v += 160 * (1 - d / 750) * LQ; k.q.v += .5 * LQ; });
  }
}

// ---------- liquid shapes ----------
// wobbly circle as a clip-path (px in the element box); the wobble is what makes an edge read as liquid
function blob(cx, cy, r, ph, wob) {
  const p = [];
  for (let i = 0; i < 40; i++) {
    const a = i / 40 * 6.2832, rr = Math.max(0, r * (1 + wob * (Math.sin(a * 3 + ph) * .6 + Math.sin(a * 5 - ph * 1.3) * .4)));
    p.push(`${(cx + Math.cos(a) * rr).toFixed(1)}px ${(cy + Math.sin(a) * rr).toFixed(1)}px`);
  }
  return `polygon(${p})`;
}
function pie(th) { // ring drawn so far, as a pie-shaped clip
  const p = ['50% 50%'];
  for (let j = 0; j <= 24; j++) { const a = -Math.PI / 2 + th * j / 24; p.push(`${(50 + 75 * Math.cos(a)).toFixed(2)}% ${(50 + 75 * Math.sin(a)).toFixed(2)}%`); }
  return `polygon(${p})`;
}
function front(x, w, h, ph) { // what is left of a button's primer coat: everything right of a wobbling liquid front at x
  const p = [];
  for (let i = 0; i <= 8; i++) p.push(`${(x + Math.sin(i * .9 + ph) * 5 * LQ).toFixed(1)}px ${(h * i / 8).toFixed(1)}px`);
  return `polygon(${w + 20}px 0px, ${p}, ${w + 20}px ${h}px)`;
}
// LOW text: the real text shows through a clip that follows the caret. k: the current line (top/bottom, element px), x: caret (element px).
// below: everything under the line stays visible too (a heading's ::after underline lives there)
const wipe = (k, x, below) => `polygon(-20px -20px, 120% -20px, 120% ${k.t}px, ${x}px ${k.t}px, ${x}px ${k.b}px, ` +
  (below ? `120% ${k.b}px, 120% 400%, -20px 400%)` : `-20px ${k.b}px)`);

// ---------- ink letters: one overlay letter per character, exactly where the browser laid out the real text ----------
function inkify(el, sec, byWord) { // byWord (MEDIUM): the letters of a word on one line share one span
  const out = [], rg = document.createRange(), sx = scrollX, sy = scrollY, tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode());) {
    const cs = getComputedStyle(n.parentElement); let i = 0, prev = null;
    for (const ch of n.data) {
      if (ch.trim()) {
        rg.setStart(n, i); rg.setEnd(n, i + ch.length);
        const r = rg.getClientRects()[0];
        if (r && r.width) {
          if (byWord && prev && prev.end === i && Math.abs(prev.y - (r.top + sy)) < 1) { prev.ch += ch; prev.w = r.right + sx - prev.x; prev.end = i + ch.length; }
          else out.push(prev = { ch, cs, x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, end: i + ch.length });
        }
      }
      i += ch.length;
    }
  }
  for (const o of out) {
    const s = o.s = document.createElement('span'), cs = o.cs;
    s.className = 'cb-ink'; s.textContent = o.ch;
    Object.assign(s.style, { left: o.x + 'px', top: o.y + 'px', lineHeight: o.h + 'px', height: o.h + 'px', fontStyle: cs.fontStyle, fontWeight: cs.fontWeight,
      fontSize: cs.fontSize, fontFamily: cs.fontFamily, fontStretch: cs.fontStretch, letterSpacing: cs.letterSpacing, textTransform: cs.textTransform,
      color: /transparent|, 0\)$/.test(cs.color) ? ACCENT : cs.color });
    sec.layer.append(s);
  }
  for (const o of out) { rg.selectNodeContents(o.s); const r = rg.getBoundingClientRect(); o.dx = o.x - (r.left + sx); o.dy = o.y - (r.top + sy); } // one layout for all
  for (const o of out) if (Math.abs(o.dx) > .1 || Math.abs(o.dy) > .1) { o.s.style.left = o.x + o.dx + 'px'; o.s.style.top = o.y + o.dy + 'px'; }
  return out;
}
// one letter flows in on springs: rises, un-skews and (big text) un-blurs, overshooting a hair
function pour1(o, big) { // o.s: one span, or (MEDIUM / LOW headline) the letters of a word together
  for (const s of [].concat(o.s)) {
    s.style.visibility = 'visible';
    const m = mo(s), em = o.h || 20;
    m.y.from(em * (big ? .55 : .4)).to(0, INK); m.k.from(-14 * Math.max(.3, LQ)).to(0, INK); m.o.from(0).to(1, SNAPPY);
    if (Q.blur && big && em > 18) m.b.from(em * .12).to(0, SNAPPY);
  }
}
async function inked(c, t) { // overlay letters settled: the real text takes over, crisp
  if (!t.ink) return;
  await until(c.sec, () => t.ink.every(o => !moving.has(o.s.cbm)));
  t.el.classList.add('cb-v'); t.ink.forEach(o => o.s.remove()); t.ink = null;
}

// ---------- every frame: flocking, hand physics, squash & stretch, swinging tags ----------
function stepCursor(c, dt, now, mx, my) {
  const sec = c.sec, dtS = dt * sec.rate.x;
  if (c.drv) { sub(dtS, h => c.drv.s.step(h)); c.drv.f(c.drv.s.x); }
  if (c.mode === 'school') { // each fish circles the school's centre at its own radius
    const S = sec.school, o = c.orbit; o.a += o.w * S.spin * dtS;
    c.ax = S.x.x + Math.cos(o.a) * o.r; c.ay = S.y.x + Math.sin(o.a) * o.r * .6; c.sp = SCHOOL;
  }
  if (c.morph && sec.clock >= c.morph) { c.morph = 0; c.drop.to(0, SOFT); } // droplet → cursor
  if (c.dying && c.drop.x > .7) c.fade.to(0, SNAPPY);
  // keep apart and curve round the visitor's mouse; fades out near the target, where precision wins
  const care = c.mode === 'aim' ? clamp(hyp(c.ax - c.x, c.ay - c.y) / 140, 0, 1) : c.mode === 'school' ? 1 : 0;
  let fx = c.fx * care, fy = c.fy * care;
  const dx = c.x - mx, dy = c.y - my, d = hyp(dx, dy);
  if (d < 120 && care) { const f = (1 - d / 120) ** 2 * 5200 * care / (d || 1); fx += (dx - dy * .5) * f; fy += (dy + dx * .5) * f; }
  const pvx = c.vx, pvy = c.vy, sw = c.mode === 'swirl' ? c.swirl : 0;
  sub(dtS, h => {
    let ax = (c.ax - c.x) * c.sp.k - c.vx * c.sp.c + fx, ay = (c.ay - c.y) * c.sp.k - c.vy * c.sp.c + fy;
    if (sw) { ax -= (c.y - c.ay) * 16 * sw; ay += (c.x - c.ax) * 16 * sw; }
    c.vx += ax * h; c.vy += ay * h; c.x += c.vx * h; c.y += c.vy * h;
    c.press.step(h); c.drop.step(h); c.fade.step(h); c.st.step(h); c.tilt.step(h); c.tgx.step(h); c.tgy.step(h);
  });
  if (c.carry) { const { m, G } = c.carry; mo(m.el); m.x.to(c.x - G.x, CARRY); m.y.to(c.y - G.y, CARRY); m.r.to(clamp(c.vx * .012, -14, 14), CARRY); }
  const sp = hyp(c.vx, c.vy), ang = Math.atan2(c.vy, c.vx);
  const lat = dtS > 0 ? (c.vx * (c.vy - pvy) - c.vy * (c.vx - pvx)) / dtS / (sp + 60) : 0; // sideways acceleration: lean into turns
  c.st.to(Math.min(sp / 2600, .32) * LQ); c.tilt.to(clamp(lat * .005, -16, 16) * LQ); c.tgx.to(c.x); c.tgy.to(c.y);
  const icon = c.dying ? 0 : Math.max(0, c.press.x * (1 - c.drop.x));
  c.el.style.transform = `translate(${c.x.toFixed(2)}px,${c.y.toFixed(2)}px)`;
  c.ico.style.transform = `rotate(${ang}rad) scale(${1 + c.st.x},${1 - c.st.x * .45}) rotate(${-ang}rad) rotate(${c.tilt.x}deg) scale(${icon})`;
  const ox = clamp(c.tgx.x - c.x, -36, 36), oy = clamp(c.tgy.x - c.y, -36, 36);
  c.tag.style.transform = `translate(${ox}px,${oy}px) rotate(${clamp(-ox * .7, -18, 18)}deg) scale(${Math.max(0, 1 - c.drop.x * 1.4)})`;
  if (TRAILS) {
    const tr = c.trail, p = tr[tr.length - 1];
    if (trailMs > 1 && (!p || hyp(p.x - c.x, p.y - c.y) > .7)) tr.push({ x: c.x, y: c.y, t: now });
    while (tr.length && now - tr[0].t > trailMs) tr.shift();
  }
  if (sp > 500 && bg) bg.stir(c.x - V.x, c.y - V.y, c.vx, c.vy, dt * .25); // the swarm stirs the background
  if (c.dying && c.fade.x < .03) { c.el.remove(); curs.delete(c); }
}

function swarmFrame(dt, now) {
  const ease = 1 - Math.exp(-dt * 6); gooK += ((GOO ? 1 : 0) - gooK) * ease; trailMs += (Q.trail - trailMs) * ease; // ~0.5 s fade after a step down
  for (const s of sections) if (s.started) {
    sub(dt, h => s.rate.step(h));
    if (!s.done) s.clock += dt * 1000 * s.rate.x;
    if (s.school) sub(dt * s.rate.x, h => { s.school.x.step(h); s.school.y.step(h); });
  }
  if (Math.abs(scrollV) > 2600) { wasFast = true; sections.forEach(s => s.started && !s.done && s.vis && hurry(s)); } // fast scroll: fast-forward (s.vis: from the observer, no layout read)
  else if (wasFast) { wasFast = false; sections.forEach(s => check(s)); }
  const list = [...curs], mx = mouse.on ? mouse.x + V.x : -1e5, my = mouse.y + V.y;
  for (const c of list) c.fx = c.fy = 0;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { // separation + (in a school) alignment
    const a = list[i], b = list[j], dx = b.x - a.x, dy = b.y - a.y, d = hyp(dx, dy);
    if (d > 80 || d < .01 || a.dying || b.dying) continue;
    if (d < 32) { const f = (32 - d) / 32 * 1400 / d; a.fx -= dx * f; a.fy -= dy * f; b.fx += dx * f; b.fy += dy * f; }
    if (a.mode === 'school' && b.mode === 'school') { const ex = (b.vx - a.vx) * .9, ey = (b.vy - a.vy) * .9; a.fx += ex; a.fy += ey; b.fx -= ex; b.fy -= ey; }
  }
  for (const c of list) stepCursor(c, dt, now, mx, my);
  for (let i = goo.length; i--;) { // free goo: the arrival blob, splashes, the finale blob
    const g = goo[i];
    sub(dt, h => {
      if (g.rs) g.rs.step(h);
      if (g.q) g.q.step(h);
      if (g.fall != null) { // falls, stretched, then lands with a squash
        g.vy += 3400 * h; g.y += g.vy * h; g.q.to(-Math.min(g.vy / 5000, .28));
        if (g.y >= g.fall) { g.y = g.fall; g.fall = null; g.vy = 0; g.q.to(0); g.q.v += 7 * LQ; }
      }
      if (g.fly) { g.vy += 900 * h; g.x += g.vx * h; g.y += g.vy * h; g.r *= Math.exp(-2.6 * h); }
    });
    if ((g.fly && g.r < .35) || (g.rs && g.rs.t <= 0 && g.rs.x < .3)) goo.splice(i, 1);
  }
  for (let i = rings.length; i--;) { const k = rings[i]; sub(dt, h => k.r.step(h)); if (k.r.x > k.to * .97 || k.r.rest) rings.splice(i, 1); }
  for (const w of waiters) { let ok; try { ok = w.ok(); } catch { ok = true; } if (ok) { waiters.delete(w); w.res(); } }
  swarmOn = curs.size > 0 || goo.length > 0 || rings.length > 0 || waiters.size > 0 || sections.some(s => s.started && !s.done);
  if (swarmOn || fxDirty) drawFx(); // one more draw after the last thing leaves clears the canvas
  fxDirty = swarmOn;
  if (html.classList.contains('cb-done') && !swarmOn) { fx.remove(); later(1500, () => layer.remove()); loop.delete(swarmFrame); }
  return swarmOn; // between sections nothing moves: the loop sleeps
}

// ---------- one canvas for all of it: ribbon trails, goo, liquid ripples, pen tips ----------
let fx, fg, dpr = 1;
function fxSize() { dpr = Math.min(devicePixelRatio || 1, Q.dpr) * Q.trailRes; fx.width = html.clientWidth * dpr; fx.height = html.clientHeight * dpr; } // viewport without the scrollbar = the fixed canvas's CSS box
onTier.push(() => { if (fx) fxSize(); });
function ribbon(g, pts, rgbS, W) { // tapered: nothing at the tail, W wide at the cursor
  const n = pts.length, L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], dx = b.x - a.x, dy = b.y - a.y, d = hyp(dx, dy) || 1, w = W * (i / (n - 1)) ** 1.3 / 2;
    L.push([pts[i].x - dy / d * w, pts[i].y + dx / d * w]); R.push([pts[i].x + dy / d * w, pts[i].y - dx / d * w]);
  }
  const gr = g.createLinearGradient(pts[0].x, pts[0].y, pts[n - 1].x, pts[n - 1].y);
  gr.addColorStop(0, `rgba(${rgbS},0)`); gr.addColorStop(1, `rgba(${rgbS},.6)`);
  g.fillStyle = gr; g.beginPath(); g.moveTo(L[0][0], L[0][1]);
  for (const p of L) g.lineTo(p[0], p[1]);
  for (let i = R.length; i--;) g.lineTo(R[i][0], R[i][1]);
  g.closePath(); g.fill();
}
function bridge(g, a, b) { // liquid neck between two nearby circles (a is the bigger one); thins out and snaps as they part
  const d = hyp(b.x - a.x, b.y - a.y), r1 = a.r, r2 = b.r, maxD = (r1 + r2) * 2.2;
  if (d > maxD || d <= r1 - r2 || r2 < .5) return;
  let u1 = 0, u2 = 0;
  if (d < r1 + r2) { u1 = Math.acos(clamp((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d), -1, 1)); u2 = Math.acos(clamp((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d), -1, 1)); }
  const ang = Math.atan2(b.y - a.y, b.x - a.x), spread = Math.acos(clamp((r1 - r2) / d, -1, 1)), v = .5 * clamp((maxD - d) / (maxD * .5), 0, 1);
  const a1 = ang + u1 + (spread - u1) * v, a2 = ang - u1 - (spread - u1) * v;
  const a3 = ang + Math.PI - u2 - (Math.PI - u2 - spread) * v, a4 = ang - Math.PI + u2 + (Math.PI - u2 - spread) * v;
  const P = (x, y, t, r) => [x + Math.cos(t) * r, y + Math.sin(t) * r];
  const p1 = P(a.x, a.y, a1, r1), p2 = P(a.x, a.y, a2, r1), p3 = P(b.x, b.y, a3, r2), p4 = P(b.x, b.y, a4, r2);
  const hs = Math.min(v * 2.4, hyp(p1[0] - p3[0], p1[1] - p3[1]) / (r1 + r2)) * Math.min(1, d * 2 / (r1 + r2));
  const h1 = P(p1[0], p1[1], a1 - Math.PI / 2, r1 * hs), h2 = P(p2[0], p2[1], a2 + Math.PI / 2, r1 * hs);
  const h3 = P(p3[0], p3[1], a3 + Math.PI / 2, r2 * hs), h4 = P(p4[0], p4[1], a4 - Math.PI / 2, r2 * hs);
  g.fillStyle = `rgb(${a.rgb})`; g.beginPath(); g.moveTo(p1[0], p1[1]);
  g.bezierCurveTo(h1[0], h1[1], h3[0], h3[1], p3[0], p3[1]); g.lineTo(p4[0], p4[1]);
  g.bezierCurveTo(h4[0], h4[1], h2[0], h2[1], p2[0], p2[1]); g.closePath(); g.fill();
}
function drawFx() {
  const g = fg, sx = V.x, sy = V.y;
  g.setTransform(dpr, 0, 0, dpr, -sx * dpr, -sy * dpr); g.clearRect(sx, sy, V.w, V.h); // draw in page coordinates
  if (TRAILS) for (const c of curs) if (c.trail.length > 2 && c.drop.x < .5) ribbon(g, c.trail, c.rgb, 3.4 * (1 - c.drop.x * 2));
  const ds = [];
  if (gooK > .01) { // after a step down the goo shrinks away over ~0.5 s
    for (const c of curs) { const r = 7 * c.drop.x * c.fade.x * gooK; if (r > .4) ds.push({ x: c.x, y: c.y, r, rgb: c.rgb, q: 0 }); }
    for (const d of goo) { const r = (d.rs ? d.rs.x : d.r) * gooK; if (r > .3) ds.push({ x: d.x, y: d.y, r, rgb: d.rgb, q: d.q ? d.q.x : 0 }); }
  }
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) { const a = ds[i], b = ds[j]; a.r >= b.r ? bridge(g, a, b) : bridge(g, b, a); }
  for (const d of ds) { g.fillStyle = `rgb(${d.rgb})`; g.beginPath(); g.ellipse(d.x, d.y, d.r * (1 + d.q), d.r * (1 - d.q), 0, 0, 6.2832); g.fill(); }
  g.fillStyle = 'rgba(255,255,255,.5)'; // wet highlight
  for (const d of ds) if (d.r > 3) { g.beginPath(); g.ellipse(d.x - d.r * .35, d.y - d.r * .4, d.r * .28, d.r * .18, -.6, 0, 6.2832); g.fill(); }
  for (const k of rings) { // click ripple: a wobbling ring that thins out as it spreads
    const a = clamp(1 - (k.r.x - 3) / (k.to - 3), 0, 1); if (a < .02) continue;
    g.strokeStyle = `rgba(${k.rgb},${(a * .9).toFixed(3)})`; g.lineWidth = .6 + a * 1.8; g.beginPath();
    const wob = GOO ? .09 * LQ : 0; // MEDIUM / LOW: plain rings
    if (!wob) g.arc(k.x, k.y, k.r.x, 0, 6.2832);
    else for (let i = 0; i <= 32; i++) {
      const t = i / 32 * 6.2832, rr = k.r.x * (1 + wob * a * Math.sin(t * 5 + k.ph + k.r.x * .3));
      i ? g.lineTo(k.x + Math.cos(t) * rr, k.y + Math.sin(t) * rr) : g.moveTo(k.x + rr, k.y);
    }
    g.stroke();
  }
  for (const c of curs) if (c.pen) { // glowing pen tip while drawing lines
    const gr = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, 16);
    gr.addColorStop(0, `rgba(${c.rgb},.75)`); gr.addColorStop(1, `rgba(${c.rgb},0)`);
    g.fillStyle = gr; g.fillRect(c.x - 16, c.y - 16, 32, 32);
  }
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
  const walk = (el, top, box) => { // box: the card this element sits in
    if (SKIP_TAGS.test(el.tagName)) return;
    const r = el.getBoundingClientRect();
    if (r.width * r.height < 1 || getComputedStyle(el).opacity === '0') return; // nothing to see: shows with its section
    let kind = el.dataset.build;
    if (kind === 'none') return;
    if (!kind && top && hasPaint(el)) kind = 'paint';
    kind = kind || (RULES.find(([s]) => el.matches(s)) || [])[1];
    if (kind === 'type' && el.querySelector('.ch')) { // split headline: one cursor per word
      words(el).forEach(w => { w.forEach(l => l.classList.add('cb-t')); add('type', el, { letters: w, box }); });
      return;
    }
    if (kind) {
      el.classList.add('cb-t'); add(kind, el, { box });
      const j = jobs[jobs.length - 1];
      if (kind === 'box' && el.matches('img, video, picture, canvas, iframe')) j.phase = 1; // images are content; frames (cards, data-build="box") come first so their text never queues behind another frame's text
      if (kind === 'trace' && r.width < 100) j.phase = 2;         // small icons are details
      if (kind === 'type' && getComputedStyle(el, '::after').content !== 'none') add('line', el, { box }); // underline
      if (LEAF.has(kind) || (kind === 'paint' && hasText(el))) return;
    }
    [...el.children].forEach(ch => walk(ch, false, kind === 'box' ? el : box));
  };
  sec.roots.forEach(r => walk(r, true));
  guideTasks(sec).forEach(t => jobs.push({ phase: 0, helper: true, tasks: [t] }));
  jobs.sort((a, b) => a.phase - b.phase);
  jobs.forEach(j => j.tasks.forEach(t => { t.sec = sec; }));
  sec.jobs = jobs;
}
function fit(sec) { // the tier's cursor budget and build time, taken when the section starts (a step down applies to later sections)
  const jobs = sec.jobs, cap = Math.max(1, sec.hero ? Q.heroCursors : Q.sectionCursors);
  sec.T = (sec.hero ? Q.heroTime : Q.sectionTime) * K;
  // drop helpers first, then hand a card's content to the cursor that draws the card (it never waits on another cursor),
  // then merge neighbouring jobs (same kind preferred, but no cursor takes much more than its share:
  // one cursor drawing every box of a section in a row kept their text waiting until the failsafe)
  for (let i = jobs.length - 1; jobs.length > cap && i >= 0; i--) if (jobs[i].helper) jobs.splice(i, 1);
  const share = Math.ceil(jobs.reduce((n, j) => n + j.tasks.length, 0) / cap);
  for (let i = 0; jobs.length > cap && i < jobs.length;) {
    const box = jobs[i].tasks[0].box, home = box && jobs.find(j => j.tasks[0].el === box);
    if (home && home !== jobs[i] && home.tasks.length + jobs[i].tasks.length <= share) home.tasks.push(...jobs.splice(i, 1)[0].tasks); else i++;
  }
  while (jobs.length > cap) {
    let best = 0, score = Infinity;
    for (let i = 0; i < jobs.length - 1; i++) {
      const n = jobs[i].tasks.length + jobs[i + 1].tasks.length;
      const s = n + (jobs[i].tasks[0].kind === jobs[i + 1].tasks[0].kind ? 0 : 50) + (n > share ? 1000 : 0);
      if (s < score) { score = s; best = i; }
    }
    jobs[best].tasks.push(...jobs.splice(best + 1, 1)[0].tasks);
  }
}

// ---------- sections: each builds when it scrolls into view ----------
const sections = [];
let ready = false, wasFast = false, io, skipBtn, layer;
function makeSections() {
  const kids = [...document.body.children].filter(e => !SKIP_TAGS.test(e.tagName) && e.dataset.build !== 'none');
  const h = Math.max(0, kids.findIndex(e => e.matches('header, .hero')));
  [kids.slice(0, h + 1), ...kids.slice(h + 1).map(e => [e])].forEach((roots, i) => sections.push({
    roots, main: roots[roots.length - 1], hero: i === 0, rate: new Spring(1, SOFT), clock: 0, finale: [], started: false, done: false, // budget + time: fit()
  }));
}
function schoolFor(sec) { // hero: the blob lands on the headline; later sections: the swarm swims in from the nearest side
  const vw = innerWidth, vh = innerHeight, rs = sec.jobs.map(j => (j.tasks[0].el || j.tasks[0].a).getBoundingClientRect()), n = rs.length || 1;
  const cx = clamp(rs.reduce((s, r) => s + r.left + r.width / 2, 0) / n, 80, vw - 80), cy = clamp(rs.reduce((s, r) => s + r.top + r.height / 2, 0) / n, 90, vh - 90);
  let from = { x: cx < vw / 2 ? -60 : vw + 60, y: cy + rnd(-60, 60) }, home = { x: cx, y: cy };
  if (sec.hero) { // goo: the blob lands on the headline; no goo: the school flies in from the top
    const r = (sec.main.querySelector('h1') || sec.main).getBoundingClientRect();
    home = { x: r.left + r.width / 2, y: clamp(r.top + r.height / 2, 120, vh - 120) }; from = GOO ? home : { x: home.x, y: -60 };
  }
  const P = { k: 10, c: 6 };
  return { x: new Spring(from.x + scrollX, P).to(home.x + scrollX), y: new Spring(from.y + scrollY, P).to(home.y + scrollY), spin: Math.random() < .5 ? -1 : 1 };
}
async function arrival(sec) { // a liquid blob drops onto the page; the swarm splits off it
  const S = sec.school, b = { x: S.x.x, y: scrollY - 40, vy: 0, fall: S.y.x, r0: 26, rs: new Spring(26, BOUNCY), q: new Spring(0, BOUNCY), rgb: rgb(ACCENT) };
  goo.push(b); sec.blob = b;
  await until(sec, () => b.fall == null);
  await wait(sec, 110 * K);
}
function startWave(sec) {
  fit(sec); wake();
  sec.started = true; sec.clock = 0; sec.left = sec.jobs.length;
  sec.layer = mk('cb-sec', layer);
  sec.roots.forEach(r => { r.classList.contains('cb-t') || r.classList.add('cb-v'); r.querySelectorAll(':scope > .wrap').forEach(w => { w.cbBusy = true; }); });
  sec.fail = later(FAILSAFE * Math.max(1, SPEED), () => guard(() => inView(sec) ? pour(sec) : finishSection(sec)));
  if (bg && !sec.hero) bg.wave(sec.main, 1); // its background flows in as the swarm arrives
  if (!sec.left) return completeSection(sec);
  sec.school = schoolFor(sec);
  const A = sec.hero && GOO ? 450 * K : 0, win = [[0, .2], [.14, .42], [.32, .56]]; // peel-off windows per phase, as a share of the section time
  [0, 1, 2].forEach(p => {
    const list = sec.jobs.filter(j => j.phase === p);
    list.forEach((j, i) => { j.at = A + (sec.T - A) * (win[p][0] + (win[p][1] - win[p][0]) * (list.length > 1 ? i / (list.length - 1) : 0)) + rnd(0, 80) * K; });
  });
  (A ? arrival(sec) : Promise.resolve()).then(() => sec.jobs.forEach(j => run(sec, j)), () => {});
}
async function run(sec, job) {
  await slot();
  let c, last;
  try {
    if (sec.done) throw STOP;
    c = cursor(sec, job.helper ? GUIDE : pick(COLORS));
    await until(sec, () => sec.clock >= job.at); // swim with the school until it is this cursor's turn
    const budget = Math.max(sec.T - sec.clock - 300 * K, 600 * K) / job.tasks.length;
    for (const t of job.tasks) {
      if (t.box) await until(sec, () => t.box.classList.contains('cb-v') && !t.box.cbBusy); // a card's content waits until the card is drawn
      c.fit = clamp(budget / (NOM[t.kind] * K), .45, 1.15); last = t.el || t.b || t.a; await TASK[t.kind](c, t);
    }
    job.done = true;
    if (sec.hero && LQ && !job.helper && sec.left <= (MOBILE ? 3 : 5)) { sec.finale.push(c); c.mode = 'school'; c = null; } // the last few stay for the finale (LOW: none, a quick build)
    else await bye(c, last);
  } catch (e) {
    if (e !== STOP) console.warn('cursor-build:', e);
  } finally {
    if (c) kill(c, sec.instant);
    free(); jobDone(sec, job);
  }
}
function reveal(t) { // final state of a job's elements (also when a section ends early)
  if (t.kind === 'guide') return;
  (t.letters || [t.el]).forEach(e => { e.classList.add('cb-v'); e.style.clipPath = ''; e.cbBusy = false; });
  if (t.kind === 'line') { t.el.classList.add('cb-line'); t.el.style.removeProperty('--ul'); }
  if (t.kind === 'pop' && t.el.matches('.btn')) { t.el.classList.add('cb-paint'); t.el.style.removeProperty('--cbw'); }
  if (t.kind === 'glow' && bg) bg.show(t.el);
  if (t.ink) { t.ink.forEach(o => o.s.remove()); t.ink = null; }
}
function jobDone(sec, job) { job.tasks.forEach(reveal); if (!sec.done && --sec.left <= 0) completeSection(sec); }
function settle(sec) {
  sec.done = sec.started = true; timers.delete(sec.fail); stopWaiters(sec);
  if (sec.blob) sec.blob.rs.to(0, SNAPPY); // skipped mid-arrival: what is left of the blob shrinks away
  sec.jobs.forEach(j => j.tasks.forEach(reveal));
  sec.roots.forEach(r => { r.classList.add('cb-v'); r.querySelectorAll(':scope > .wrap').forEach(w => { w.cbBusy = false; }); });
  sec.main.cbDone = true;
}
async function completeSection(sec) { // normal end: hero finale, a sheen across the section, helpers' guides retract
  if (sec.done) return;
  settle(sec); allDone();
  try { if (sec.hero && sec.finale.length) await finale(sec); } catch (e) { console.warn('cursor-build:', e); }
  sheen(sec);
  if (sec.layer) sec.layer.querySelectorAll('.cb-gd, .cb-gl').forEach(g => { const m = mo(g); m.s.to(0, SNAPPY); m.o.to(0, SNAPPY); });
  later(1200, () => sec.layer && sec.layer.remove());
}
async function finale(sec) { // the last cursors swirl into one blob that pulses once and dissolves into the background
  const fs = sec.finale.filter(c => curs.has(c)); sec.finale = [];
  if (!fs.length) return;
  const h = sec.main.querySelector('h1') || sec.main, r = docRect(h), cx = r.x + r.w / 2, cy = Math.min(r.y + r.h / 2, scrollY + innerHeight * .5);
  const spin = Math.random() < .5 ? -1 : 1, t0 = performance.now();
  fs.forEach(c => { c.mode = 'swirl'; c.swirl = spin * Math.max(.4, LQ); c.sp = { k: 34, c: 7 }; c.ax = cx; c.ay = cy; c.drop.to(1, SOFT); });
  await until(null, () => performance.now() - t0 > 1300 || fs.every(c => hyp(c.x - cx, c.y - cy) < 18));
  const b = { x: cx, y: cy, rs: new Spring(3, BOUNCY).to(8 + 2.6 * Math.sqrt(fs.length)), q: new Spring(0, BOUNCY), rgb: rgb(ACCENT) };
  if (GOO) goo.push(b);
  fs.forEach(c => kill(c));
  await pause(300); b.rs.v += 120 * LQ; b.q.v += 3 * LQ; // one pulse
  await pause(450);
  if (bg) bg.ink(cx - scrollX, cy - scrollY, rgb(ACCENT), b.rs.x * 6);
  b.rs.to(0, SOFT);
}
function sheen(sec) { // a finished section gets one soft sheen across it
  if (!LQ || !inView(sec)) return;
  const R = docRect(sec.main), box = mk('cb-sheen', layer, { left: R.x + 'px', top: R.y + 'px', width: R.w + 'px', height: R.h + 'px' }), m = mo(mk('', box));
  m.x.snap(-R.w * .5).to(R.w * 1.1, { k: 26, c: 10 });
  until(null, () => m.x.x > R.w * 1.02).then(() => box.remove());
}
function finishSection(sec) { // off screen (or failsafe): finish unseen, at once
  if (sec.done) return;
  sec.instant = true; settle(sec);
  for (const c of curs) if (c.sec === sec) kill(c, true);
  sec.finale = [];
  if (sec.layer) sec.layer.remove();
  allDone();
}
function hurry(sec) { // skip / fast scroll: a short fast-forward, then whatever is left pours in
  if (sec.done || sec.ff) return;
  sec.ff = true;
  if (!sec.started) return pour(sec);
  sec.rate.to(7, SNAPPY);
  later(450, () => guard(() => pour(sec)));
}
function pour(sec) { // everything not built yet flows into place; the cursors melt away
  if (sec.done) return;
  const todo = new Set(), vh = innerHeight;
  (sec.jobs || []).forEach(j => j.done || j.tasks.forEach(t => t.kind !== 'guide' && (t.letters || [t.el]).forEach(e => todo.add(e))));
  settle(sec);
  for (const c of curs) if (c.sec === sec) kill(c);
  let i = 0;
  todo.forEach(e => {
    const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > vh) return;
    const m = mo(e), d = Math.min(250, i++ * 12);
    m.y.snap(16); m.o.snap(0); if (Q.blur) m.b.snap(5);
    later(d, () => { m.y.to(0, SOFT); m.o.to(1, SNAPPY); m.b.to(0, SOFT); m.q.v += .6 * LQ; });
  });
  if (sec.layer) { [...sec.layer.children].forEach(e => e.matches('.cb-cur') || mo(e).o.to(0, SNAPPY)); later(900, () => sec.layer.remove()); }
  sheen(sec);
  allDone();
}
function allDone() {
  if (!sections.every(s => s.done)) return;
  html.classList.add('cb-done'); removeEventListener('keydown', onKey); io.disconnect();
  if (bg) bg.show();
  if (skipBtn) { const b = skipBtn, m = mo(b); skipBtn = null; b.disabled = true; m.s.to(.6, SNAPPY); m.o.to(0, SNAPPY); later(450, () => b.remove()); } // disabled: Tab moves on to the page, not into a melting button
}
const inView = sec => { const r = sec.main.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
function check(sec, e) {
  if (e) sec.vis = e.isIntersecting;
  if (sec.done) return;
  const r = e ? e.boundingClientRect : sec.main.getBoundingClientRect(), vh = innerHeight;
  if (r.bottom <= 0 || (sec.started && r.top >= vh)) return finishSection(sec); // off screen: finish unseen
  if (!ready) return;
  const seen = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) / Math.max(1, Math.min(r.height, vh));
  if (!sec.started) { if ((seen >= .25 || (sec.hero && seen > 0)) && !wasFast) startWave(sec); } // fast scroll: wait until it slows down
  else if (r.top < -.35 * Math.min(r.height, vh)) sec.rate.to(Math.max(sec.rate.t, 3)); // scrolled past it: hurry up, smoothly
}
function skipAll(instant) { ready = true; sections.forEach(s => s.done || (inView(s) ? (instant ? pour(s) : hurry(s)) : finishSection(s))); }
function onKey(e) { if (e.key === 'Escape') guard(() => skipAll(false)); else if (e.key === 'Tab') guard(() => skipAll(true)); } // keyboard: everything focusable at once
function guard(fn) { try { fn(); } catch (e) { console.error('cursor-build:', e); bail(); } }
function bail() {
  html.classList.add('cb-done'); loop.delete(swarmFrame); curs.clear();
  document.querySelectorAll('.cb-layer, #cb-skip, .cb-fx').forEach(e => e.remove());
  $$('.cb-t').forEach(e => { e.style.clipPath = ''; e.cbBusy = false; }); // nothing stays half-revealed
}

function boot() {
  clearTimeout(window.cbFail); // setup worked: the swarm takes over from the head failsafe
  if (getComputedStyle(document.body).visibility !== 'hidden') return bail(); // stylesheet missing: show the page
  makeSections(); sections.forEach(plan);
  layer = mk('cb-layer', document.body); layer.setAttribute('aria-hidden', 'true');
  fx = document.createElement('canvas'); fx.className = 'cb-fx'; fx.setAttribute('aria-hidden', 'true'); document.body.append(fx);
  fg = fx.getContext('2d'); fxSize(); addEventListener('resize', fxSize);
  skipBtn = document.createElement('button');
  skipBtn.type = 'button'; skipBtn.id = 'cb-skip'; skipBtn.innerHTML = 'Skip intro <kbd>Esc</kbd>';
  skipBtn.onclick = () => guard(() => skipAll(false));
  document.body.prepend(skipBtn); // first in reading order, so screen readers meet it before the hidden content
  const sm = mo(skipBtn); sm.y.from(40).to(0, BOUNCY); sm.s.from(.7).to(1, BOUNCY);
  addEventListener('keydown', onKey);
  io = new IntersectionObserver(es => es.forEach(e => guard(() => check(e.target.cbSec, e))), { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  sections.forEach(s => { s.main.cbSec = s; io.observe(s.main); });
  every(swarmFrame).vital = true;
  const t0 = performance.now(), show = () => { // the tier is final: start after what is left of its start delay
    watchFrom = performance.now() + 1000; loadLenis();
    const fonts = document.fonts ? Promise.race([document.fonts.ready, pause(2500)]) : Promise.resolve(); // ink letters are placed on the final font's layout
    fonts.then(() => later(Math.max(0, Q.startDelay * K - (performance.now() - t0)), () => guard(() => { ready = true; sections.forEach(s => check(s)); })));
  };
  if (forced || tier === 'low') return show(); // nothing to measure
  bench().then(fps => guard(() => { if (window.cbDebug) window.cbDebug.bench = fps; setTier(lower(pickTier({ ...FACTS, fps }), tier), false); show(); }));
}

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
function look(c, icon, label) {
  if (c.icon !== icon) {
    const [svg, hx, hy] = ICONS[c.icon = icon];
    c.ico.innerHTML = `<svg viewBox="0 0 24 24">${svg}</svg>`;
    Object.assign(c.ico.style, { left: -hx + 'px', top: -hy + 'px', transformOrigin: `${hx}px ${hy}px` });
  }
  if (label != null) c.tag.textContent = label;
}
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
function side(el) { // off-screen point at the side, where a dragged item is picked up
  const r = el.getBoundingClientRect(), left = r.left + r.width / 2 < innerWidth / 2;
  return { x: (left ? -r.width / 2 - 40 : innerWidth + r.width / 2 + 40) + scrollX, y: r.top + r.height / 2 + rnd(-70, 70) + scrollY };
}

// ---------- the jobs ----------
const TASK = {
  // headings: I-beam clicks, letters pour from the caret on springs
  async type(c, t) {
    const { sec } = c, el = t.el;
    look(c, 'ibeam', `<${el.tagName.toLowerCase()}>`);
    let L, items, clip = null;
    if (t.letters) { // the hero headline is already split into letters
      const rs = t.letters.map(l => l.getBoundingClientRect());
      L = { l: rs[0].left, r: rs[rs.length - 1].right, t: Math.min(...rs.map(r => r.top)), b: Math.max(...rs.map(r => r.bottom)) };
      items = t.letters.map((s, i) => ({ s, x: rs[i].left + scrollX, h: rs[i].height }));
      if (Q.text !== 'letters') items = [{ s: t.letters, x: items[0].x, h: items[0].h }]; // the whole word at once
    } else {
      const lines = lineBoxes(el);
      if (lines.length !== 1) return TASK.lines(c, t);
      L = lines[0];
      if (Q.text === 'wipe') { const E = el.getBoundingClientRect(); clip = { t: L.t - E.top - 3, b: L.b - E.top + 3, dx: L.l - E.left }; items = []; }
      else items = t.ink = inkify(el, sec, Q.text === 'words');
    }
    const chars = t.letters ? t.letters.length : el.textContent.trim().length; // same typing speed on every tier
    const sx = scrollX, sy = scrollY, y = (L.t + L.b) / 2 + sy, x0 = L.l + sx, x1 = L.r + sx;
    await goTo(c, { x: x0, y });
    await click(c);
    const caret = mk('cb-caret', sec.layer, { left: x0 + 'px', top: L.t + sy + 'px', height: L.b - L.t + 'px' });
    caret.style.setProperty('--c', c.color);
    let next = 0; c.sp = FOLLOW;
    if (clip) el.classList.add('cb-v');
    await drive(c, clamp(chars * 55, 260, 950), u => {
      const x = x0 + (x1 - x0) * u; c.ax = x + 2; c.ay = y;
      caret.style.transform = `translateX(${(x - x0).toFixed(1)}px)`;
      if (clip) el.style.clipPath = wipe(clip, (x - x0 + clip.dx).toFixed(1), true);
      while (next < items.length && items[next].x <= x) pour1(items[next++], true);
    });
    if (clip) el.style.clipPath = '';
    while (next < items.length) pour1(items[next++], true);
    caret.classList.add('blink');
    await wait(sec, c.d(300));
    caret.remove();
    await inked(c, t);
  },

  // paragraphs: line by line, the ink flows in behind the I-beam
  async lines(c, t) {
    const { sec } = c, el = t.el;
    look(c, 'ibeam', `<${el.tagName.toLowerCase()}>`);
    const wiping = Q.text === 'wipe', ink = wiping ? [] : (t.ink = inkify(el, sec, Q.text === 'words'));
    let rows = [];
    if (wiping) { // LOW: the real text's line boxes, in page px (for the cursor) and element px (for the clip)
      const E = el.getBoundingClientRect();
      rows = lineBoxes(el).map(b => ({ y: b.t + scrollY, h: b.b - b.t, l: b.l + scrollX, r: b.r + scrollX, t: b.t - E.top - 2, b: b.b - E.top + 2, ox: E.left + scrollX }));
    } else ink.forEach(o => { // group letters into lines
      const r = rows[rows.length - 1];
      if (r && Math.abs(r.y - o.y) < o.h * .5) r.r = Math.max(r.r, o.x + o.w);
      else rows.push({ y: o.y, h: o.h, l: o.x, r: o.x + o.w });
      o.row = rows.length - 1;
    });
    if (!rows.length) return;
    const total = rows.reduce((s, r) => s + r.r - r.l, 0) || 1, big = !wiping && parseFloat(ink[0].cs.fontSize) >= 20;
    await goTo(c, { x: rows[0].l, y: rows[0].y + rows[0].h / 2 });
    await click(c);
    let next = 0; c.sp = FOLLOW;
    if (wiping) el.classList.add('cb-v');
    await drive(c, clamp(rows.length * 260, 320, 1300), u => {
      let d = clamp(u, 0, 1) * total, k = 0;
      while (k < rows.length - 1 && d > rows[k].r - rows[k].l) { d -= rows[k].r - rows[k].l; k++; }
      const R = rows[k], x = R.l + Math.min(d, R.r - R.l);
      c.ax = x; c.ay = R.y + R.h / 2;
      if (wiping) el.style.clipPath = wipe(R, (x - R.ox).toFixed(1), false);
      while (next < ink.length && (ink[next].row < k || (ink[next].row === k && ink[next].x <= x))) pour1(ink[next++], big);
    });
    if (wiping) el.style.clipPath = '';
    while (next < ink.length) pour1(ink[next++], big);
    await inked(c, t);
  },

  // cards + images: drag a selection box corner to corner; it fills behind a liquid edge
  async box(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), w = R.w, h = R.h;
    look(c, 'cross', codeName(el));
    await goTo(c, { x: R.x, y: R.y });
    await wait(sec, c.d(rnd(60, 140))); await press(c);
    const sel = mk('cb-sel', sec.layer, { left: R.x + 'px', top: R.y + 'px', width: w + 'px', height: h + 'px' });
    sel.style.setProperty('--c', c.color);
    const [f, x1, x2, y1, y2, , k2, k3, k4] = ['f', 'x', 'x', 'y', 'y', 'k', 'k', 'k', 'k'].map(k => mk(k, sel)), lbl = mk('l', sel);
    el.classList.add('cb-v'); el.cbBusy = true;
    if (el.matches('img, video, picture, canvas, iframe')) { const m = mo(el); m.s.from(1.08).to(1, SETTLE); if (Q.blur) m.b.from(10).to(0, SETTLE); } // zoomed + blurred → sharp
    c.sp = FOLLOW;
    await drive(c, 720, u => {
      c.ax = R.x + w * u; c.ay = R.y + h * u;
      const ex = clamp(c.x - R.x, 0, w * 1.06), ey = clamp(c.y - R.y, 0, h * 1.06); // the box follows the real (springy) cursor
      const kx = (ex / w).toFixed(4), ky = (ey / h).toFixed(4); // the frame lines scale: transforms only, no layout
      x1.style.transform = `scaleX(${kx})`; x2.style.transform = `translateY(${ey}px) scaleX(${kx})`;
      y1.style.transform = `scaleY(${ky})`; y2.style.transform = `translateX(${ex}px) scaleY(${ky})`;
      k2.style.transform = `translateX(${ex}px)`; k3.style.transform = `translateY(${ey}px)`; k4.style.transform = lbl.style.transform = `translate(${ex}px,${ey}px)`;
      lbl.textContent = `${Math.round(ex)} × ${Math.round(ey)}`;
      el.style.clipPath = f.style.clipPath = blob(0, 0, hyp(ex, ey) * 1.08 + 4, sec.clock * .008, .07 * LQ * (1 - clamp(u, 0, 1) * .7));
    });
    el.style.clipPath = ''; el.cbBusy = false;
    await release(c);
    land(el);
    mo(sel).o.to(0, SOFT); later(600, () => sel.remove());
  },

  // logos + icons: a glowing pen traces the outline, then the logo morphs out of a blob
  async trace(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), cx = R.x + R.w / 2, cy = R.y + R.h / 2, rx = R.w / 2 + 3, ry = R.h / 2 + 3;
    look(c, 'cross', codeName(el));
    await goTo(c, { x: cx, y: cy - ry });
    await wait(sec, c.d(rnd(60, 120))); await press(c);
    const ring = mk('cb-ring', sec.layer, { left: cx - rx + 'px', top: cy - ry + 'px', width: rx * 2 + 'px', height: ry * 2 + 'px',
      borderRadius: Math.abs(R.w - R.h) < 4 ? '50%' : getComputedStyle(el).borderRadius, clipPath: pie(0) });
    ring.style.setProperty('--c', c.color);
    c.sp = FOLLOW; c.pen = true;
    await drive(c, 820, u => {
      const th = 6.2832 * clamp(u, 0, 1.04);
      c.ax = cx + rx * Math.cos(th - Math.PI / 2); c.ay = cy + ry * Math.sin(th - Math.PI / 2);
      ring.style.clipPath = pie(th);
    }, .7);
    c.pen = false; ring.style.clipPath = '';
    await release(c);
    el.classList.add('cb-v');
    const m = mo(el); m.s.from(.8).to(1, BOUNCY); m.q.v += 1.5 * LQ;
    await drive(c, 420, u => { el.style.clipPath = blob(R.w / 2, R.h / 2, Math.max(R.w, R.h) * .75 * Math.max(0, u), sec.clock * .01, .08 * LQ); }, .45);
    el.style.clipPath = '';
    const rm = mo(ring); rm.s.to(1.12, SOFT); rm.o.to(0, SOFT); later(600, () => ring.remove());
  },

  // buttons + links: click, jelly pop, then the colour pours across behind a liquid front
  async pop(c, t) {
    const { sec } = c, el = t.el, R = docRect(el);
    look(c, 'hand', codeName(el));
    await goTo(c, { x: R.x + R.w * rnd(.3, .7), y: R.y + R.h * rnd(.35, .7) });
    await click(c);
    el.classList.add('cb-v'); el.cbBusy = true;
    const m = mo(el); m.s.from(.3).to(1, BOUNCY); m.o.from(0).to(1, SNAPPY); m.q.v += 2 * LQ;
    await until(sec, () => m.s.x > .92);
    if (el.matches('.btn')) {
      const y = R.y + R.h / 2;
      await goTo(c, { x: R.x + 8, y });
      await press(c);
      c.sp = FOLLOW;
      await drive(c, 450, u => { c.ax = R.x + 8 + (R.w - 16) * u; c.ay = y; el.style.setProperty('--cbw', front(c.x - R.x, R.w, R.h, sec.clock * .012)); });
      el.classList.add('cb-paint'); el.style.removeProperty('--cbw');
      await release(c);
      mo(el).q.v += 1.6 * LQ;
    } else if (el.matches('nav a')) { el.classList.add('cb-flash'); await wait(sec, c.d(380)); el.classList.remove('cb-flash'); }
    el.cbBusy = false;
  },

  // list items: grab from the side, carry in on a spring (it lags and tilts), drop into the slot
  async drag(c, t) {
    const { sec } = c, el = t.el, r = el.getBoundingClientRect(), G = { x: r.left + r.width / 2 + scrollX, y: r.top + r.height / 2 + scrollY };
    look(c, 'grab', codeName(el));
    await goTo(c, side(el));
    look(c, 'grabbing'); await press(c);
    el.classList.add('cb-v', 'cb-drag'); el.cbBusy = true;
    const m = mo(el); m.x.snap(c.x - G.x); m.y.snap(c.y - G.y);
    c.carry = { m, G };
    await goTo(c, G);
    c.carry = null; el.classList.remove('cb-drag');
    look(c, 'grab'); await release(c);
    m.x.to(0, BOUNCY); m.y.to(0, BOUNCY); m.r.to(0, BOUNCY); el.cbBusy = false;
    land(el);
    await wait(sec, c.d(140));
  },

  // background glows: the brush pours ink into the living background, which spreads and drifts home
  async glow(c, t) {
    const el = t.el, r = el.getBoundingClientRect(), vw = innerWidth, vh = innerHeight, sx = scrollX, sy = scrollY;
    look(c, 'arrow', codeName(el));
    const x0 = clamp(r.left + r.width * .2, 30, vw - 30) + sx, x1 = clamp(r.right - r.width * .2, 30, vw - 30) + sx;
    const y0 = clamp(r.top + r.height * .3, 40, vh - 40) + sy, y1 = clamp(r.bottom - r.height * .3, 40, vh - 40) + sy;
    await goTo(c, { x: x0, y: y0 });
    await press(c);
    el.classList.add('cb-v');
    const b = bg && bg.blob(el);
    if (b) { b.amt.to(1); b.grow.to(1); b.grab = c; }
    c.sp = FOLLOW;
    try { await drive(c, 820, u => { c.ax = x0 + (x1 - x0) * u; c.ay = y0 + (y1 - y0) * u + Math.sin(u * Math.PI * 3) * 28; }); }
    finally { if (b) b.grab = null; }
    await release(c);
  },

  // glow ring behind the logo: circle round it; the halo grows out of a gooey blob
  async halo(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), cx = R.x + R.w / 2, cy = R.y + R.h / 2, rr = R.w / 2 + 34;
    look(c, 'arrow', codeName(el));
    await goTo(c, { x: cx + rr, y: cy });
    await press(c);
    el.classList.add('cb-v'); c.sp = FOLLOW; c.pen = true;
    await drive(c, 760, u => {
      const a = 6.2832 * u, k = clamp(u, 0, 1.1);
      c.ax = cx + rr * Math.cos(a); c.ay = cy + rr * Math.sin(a);
      el.style.clipPath = blob(R.w / 2, R.h / 2, R.w * (.12 + .95 * k), sec.clock * .01, .14 * LQ * (1 - Math.min(1, k) * .7));
    }, .6);
    el.style.clipPath = ''; c.pen = false;
    await release(c);
  },

  // section backgrounds / borders: ink dropped where the cursor pressed spreads out like ink in water
  async paint(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), h = Math.min(R.h, innerHeight), yA = R.y + h * .3, yB = R.y + h * .7, diag = hyp(R.w, R.h);
    look(c, 'arrow', codeName(el));
    await goTo(c, { x: R.x + 12, y: yA });
    await press(c);
    el.classList.add('cb-v'); c.sp = FOLLOW;
    const ms = R.h > 200 ? 950 : 700;
    if (!GOO) { // MEDIUM / LOW: big areas fade in on the compositor instead of repainting a moving clip every frame
      const m = mo(el); el.style.willChange = 'opacity'; m.o.from(0).to(1, timed(c.d(ms)));
      later(c.d(ms) + 600, () => { el.style.willChange = ''; });
    }
    await drive(c, ms, u => {
      c.ax = R.x + 12 + (R.w - 24) * u; c.ay = yA + (yB - yA) * u + Math.sin(u * Math.PI * 2) * Math.min(40, h * .15);
      if (GOO) el.style.clipPath = blob(12, yA - R.y, 30 + (diag + 40) * clamp(u, 0, 1.05), sec.clock * .006, .1 * LQ * (1 - clamp(u, 0, 1) * .5));
    });
    el.style.clipPath = '';
    await release(c);
  },

  // dividers (h2 underline): a glowing pen draws it; it overshoots a hair and springs back
  async line(c, t) {
    const { sec } = c, el = t.el, R = docRect(el), a = getComputedStyle(el, '::after');
    const w = parseFloat(a.width) || 50, y = R.b - (parseFloat(a.height) || 3) / 2;
    look(c, 'cross', `${el.tagName.toLowerCase()}::after`);
    await goTo(c, { x: R.x, y });
    await wait(sec, c.d(rnd(50, 120))); await press(c);
    c.sp = FOLLOW; c.pen = true;
    await drive(c, 450, u => { c.ax = R.x + w * u; c.ay = y; el.style.setProperty('--ul', Math.max(0, (c.x - R.x) / w).toFixed(3)); }, .5);
    c.pen = false; el.classList.add('cb-line'); el.style.removeProperty('--ul');
    await release(c);
  },

  // helpers: guide lines + spacing marks; they retract when the section is done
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
    const len = hyp(b.x - a.x, b.y - a.y), v = kind !== 'h';
    const g = mk('cb-gd ' + kind, sec.layer, { left: a.x + 'px', top: a.y + 'px', [v ? 'height' : 'width']: len + 'px' });
    c.sp = FOLLOW; c.pen = true;
    await drive(c, clamp(300 + len * .5, 420, 800), u => {
      c.ax = a.x + (b.x - a.x) * u; c.ay = a.y + (b.y - a.y) * u;
      g.style.transform = `${v ? 'scaleY' : 'scaleX'}(${Math.max(0, u).toFixed(3)})`;
    }, .55);
    c.pen = false; g.style.transform = '';
    await release(c);
    if (kind === 'm') {
      [a, b].forEach(p => mk('cb-gd t', sec.layer, { left: p.x + 'px', top: p.y + 'px' }));
      const lbl = mk('cb-gl', sec.layer, { left: a.x + 6 + 'px', top: (a.y + b.y) / 2 - 8 + 'px' });
      lbl.textContent = Math.round(b.y - a.y) + 'px';
      const m = mo(lbl); m.x.from(-8).to(0, BOUNCY); m.s.from(.6).to(1, BOUNCY);
    }
  },
};

html.classList.add('lq'); // set last: if setup threw above, the page keeps its own motion and the head failsafe shows it
if (BUILD) guard(boot);
})();
