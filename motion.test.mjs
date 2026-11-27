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

console.log('motion core: ok');
