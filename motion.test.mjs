// Self-check for the spring core in cursor-build.js (runs the real code, sliced out of the file): node motion.test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('./cursor-build.js', import.meta.url), 'utf8');
const core = src.slice(src.indexOf('const SOFT ='), src.indexOf('const loop ='));
const { Spring, sub, timed, SOFT, SNAPPY, BOUNCY } = new Function(`${core}; return { Spring, sub, timed, SOFT, SNAPPY, BOUNCY };`)();

const run = (p, hz, secs, s = new Spring(0, p).to(100)) => { for (let t = 0; t < secs * hz - 1e-9; t++) sub(1 / hz, h => s.step(h)); return s; };

// same motion at 60 / 120 / 144 Hz (and on a janky 20 fps frame); 0.25 s is a whole number of frames at each rate
for (const p of [SOFT, SNAPPY, BOUNCY]) {
  const ref = run(p, 240, .25).x;
  for (const hz of [20, 60, 120, 144]) assert.ok(Math.abs(run(p, hz, .25).x - ref) < .5, `${JSON.stringify(p)} @${hz}Hz drifts`);
}
// bouncy overshoots, then settles at the target
let peak = 0; const b = new Spring(0, BOUNCY).to(100);
for (let i = 0; i < 120; i++) { sub(1 / 60, h => b.step(h)); peak = Math.max(peak, b.x); }
assert.ok(peak > 101, 'BOUNCY should overshoot'); assert.ok(b.rest, 'BOUNCY should settle within 2 s');
// timed(ms) lands close to its target after about ms
for (const ms of [300, 700, 1200]) assert.ok(Math.abs(run(timed(ms), 120, ms / 1000).x - 100) < 3, `timed(${ms}) is late`);
// retargeting mid-flight keeps the velocity (interruptible, no dead stop)
const s = run(SOFT, 60, .1); const v = s.v; s.to(-50); assert.equal(s.v, v);

// quality core: tier rules + live-fps watchdog (sliced out the same way, with the real FPS thresholds)
const FPS = Function(`return ${src.match(/const FPS = (\{[^}]*\})/)[1]}`)();
const qc = src.slice(src.indexOf('// ---- quality core'), src.indexOf('// ---- end quality core'));
const { pickTier, slow } = new Function('FPS', `${qc}; return { pickTier, slow };`)(FPS);
assert.equal(pickTier({}), 'high', 'values a browser hides (Safari, Firefox) must not count against the device');
assert.equal(pickTier({ fps: 30 }), 'low'); assert.equal(pickTier({ fps: 50 }), 'medium'); assert.equal(pickTier({ fps: 60 }), 'high');
for (const d of [{ mem: 2 }, { cores: 2 }, { saveData: true }, { net: '2g' }, { net: 'slow-2g' }]) assert.equal(pickTier(d), 'low', JSON.stringify(d));
for (const d of [{ mem: 4 }, { cores: 4 }, { phone: true }, { gl: false }]) assert.equal(pickTier(d), 'medium', JSON.stringify(d));
assert.equal(pickTier({ mem: 8, cores: 8, net: '4g', gl: true, phone: false, fps: 60 }), 'high');
const win = () => ({ t: 0, n: 0, bad: 0, fps: 0 });
const feed = (fps, secs, w = win()) => { const hits = []; for (let t = 0; t < secs * 1000; t += 1000 / fps) if (slow(w, 1000 / fps)) hits.push(Math.round(t)); return hits; };
assert.deepEqual(feed(60, 20), [], 'smooth 60 fps never steps down');
const h40 = feed(40, 10);
assert.ok(h40.length >= 2 && h40[0] >= 2900 && h40[0] <= 3100, `40 fps: first step after ~3 s, got ${h40}`);
assert.ok(h40.every((t, i) => !i || t - h40[i - 1] >= 2900), `40 fps: steps at least ~3 s apart, got ${h40}`);
const w = win(); feed(60, 1, w);
assert.equal(slow(w, 500), false, 'a single 500 ms hitch'); assert.deepEqual(feed(60, 5, w), [], 'one hitch alone never steps down');

// job planning (sliced out too): a Services-like section, six cards (frame, heading, text) + tag + title, jobs in plan() order
const fitSrc = src.slice(src.indexOf('function fit(sec)'), src.indexOf('// ---------- sections:'));
const one = (kind, el, box) => ({ phase: kind === 'box' ? 0 : 1, tasks: [{ kind, el, box }] }), cards = [1, 2, 3, 4, 5, 6].map(i => ({ id: 'card' + i }));
for (const cap of [8, 10]) {
  const fit = new Function('Q', 'K', `${fitSrc}; return fit;`)({ sectionCursors: cap, sectionTime: 1 }, 1);
  const sec = { jobs: [...cards.map(c => one('box', c)), one('type', 'tag'), one('type', 'h2'), ...cards.flatMap(c => [one('type', c.id + ' h3', c), one('lines', c.id + ' p', c)])] };
  fit(sec);
  const share = Math.ceil(20 / cap);
  assert.ok(sec.jobs.length <= cap && sec.jobs.every(j => j.tasks.length <= share), `${cap} cursors: ${sec.jobs.map(j => j.tasks.length)}`);
  for (const c of cards) assert.deepEqual(sec.jobs.find(j => j.tasks[0].el === c).tasks.map(t => t.el), [c, c.id + ' h3', c.id + ' p'].slice(0, share), `${cap} cursors: a card's cursor draws its frame, then its own text`);
}

console.log('motion + quality core: ok');
