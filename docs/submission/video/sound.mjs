// Music bed + sound effects, synthesised from the film's cue list: node sound.mjs <caps.json from snap.mjs DUMP> <outdir>
// Writes music.wav (warm pad, a soft 100 BPM pulse during the real run) and sfx.wav (one sound per cue), 48 kHz stereo.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [,, cueFile, out] = process.argv;
const { duration, sfx, music } = JSON.parse(readFileSync(cueFile, "utf8"));
const SR = 48000, N = Math.ceil((duration + 1) * SR);
const TAU = Math.PI * 2;
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const hz = m => 440 * Math.pow(2, (m - 69) / 12);

function writeWav(file, L, R){
  const buf = Buffer.alloc(44 + N * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(file, buf);
}

/* ---- music: Am9 → Fmaj7 → C → G(add6) pad, 9.6 s per chord, crossfaded; pulse in the real run ---- */
const ML = new Float32Array(N), MR = new Float32Array(N);
const CH = [[45, 52, 57, 60, 64, 71], [41, 48, 53, 57, 64, 69], [48, 55, 60, 64, 67, 72], [43, 50, 55, 59, 64, 67]].map(c => c.map(hz));
const BAR = 9.6;
let lpL = 0, lpR = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, pos = t / BAR, k = Math.floor(pos) % 4, f = pos - Math.floor(pos);
  const w = f < .8 ? 1 : .5 + .5 * Math.cos((f - .8) / .2 * Math.PI);
  let l = 0, r = 0;
  for (const [ci, gain] of [[k, w], [(k + 1) % 4, 1 - w]]) {
    if (gain < 1e-3) continue;
    CH[ci].forEach((fr, j) => {
      const a = gain * (j < 2 ? .5 : .32) / CH[ci].length;
      l += a * Math.sin(TAU * fr * t * 1.0015 + j) ; r += a * Math.sin(TAU * fr * t * .9985 + j * 1.7);
    });
  }
  const lfo = .75 + .25 * Math.sin(TAU * .07 * t);
  lpL += .045 * (l * lfo - lpL); lpR += .045 * (r * lfo - lpR);
  const env = Math.min(1, t / 3) * Math.min(1, Math.max(0, (duration - t) / 3));
  ML[i] = lpL * .55 * env; MR[i] = lpR * .55 * env;
}
/* pulse: soft kick on the beat + shaker on the off-beat, only during the real run */
const BEAT = .6, [p0, p1] = music?.pulse || [0, 0];
for (let bt = p0; bt < p1; bt += BEAT) {
  const fade = Math.min(1, (bt - p0) / 4, (p1 - bt) / 2);
  for (let j = 0; j < SR * .35; j++) {
    const i = Math.floor(bt * SR) + j; if (i >= N) break; const t = j / SR;
    const s = Math.sin(TAU * (48 * t + 90 * (1 - Math.exp(-t * 30)) / 30)) * Math.exp(-t * 11) * .22 * fade;
    ML[i] += s; MR[i] += s;
  }
  for (let j = 0; j < SR * .06; j++) {
    const i = Math.floor((bt + BEAT / 2) * SR) + j; if (i >= N) break; const t = j / SR;
    const s = rnd() * Math.exp(-t * 70) * .035 * fade; ML[i] += s; MR[i] += s * .8;
  }
}
writeWav(join(out, "music.wav"), ML, MR);

/* ---- sound effects ---- */
const SL = new Float32Array(N), SRR = new Float32Array(N);
const add = (t0, len, fn, pan = 0) => { const i0 = Math.floor(t0 * SR); for (let j = 0; j < len * SR; j++) { const i = i0 + j; if (i < 0 || i >= N) continue; const v = fn(j / SR); SL[i] += v * (1 - pan) ; SRR[i] += v * (1 + pan); } };
function noiseFilt(len, cutFn, ampFn){ let lp = 0, prev = 0; return t => { const c = cutFn(t); lp += c * (rnd() - lp); const hp = lp - prev * .0; prev = lp; return hp * ampFn(t); }; }
const FX = {
  pop: t0 => add(t0, .12, t => Math.sin(TAU * (520 * t + 2600 * t * t)) * Math.exp(-t * 38) * .32),
  blip: t0 => add(t0, .07, t => Math.sin(TAU * 1250 * t) * Math.exp(-t * 60) * .14, (rnd()) * .4),
  tick: t0 => add(t0, .06, t => (Math.sin(TAU * 2600 * t) * .6 + rnd() * .4) * Math.exp(-t * 90) * .22),
  key: t0 => add(t0, .1, t => (rnd() * .7 + Math.sin(TAU * 180 * t) * .5) * Math.exp(-t * 55) * .4),
  thock: t0 => add(t0, .25, t => Math.sin(TAU * (140 * t - 60 * t * t)) * Math.exp(-t * 22) * .45 + rnd() * Math.exp(-t * 120) * .08),
  keys: (t0, d) => { let t = 0; while (t < d) { const tt = t; add(t0 + tt, .03, x => rnd() * Math.exp(-x * 160) * .16, rnd() * .3); t += .045 + (rnd() + 1) * .02; } },
  flap: (t0, d) => { for (let t = 0; t < d; t += .055) add(t0 + t, .03, x => (rnd() * .5 + Math.sin(TAU * 900 * x) * .5) * Math.exp(-x * 140) * .16); },
  whoosh: t0 => add(t0, .9, noiseFilt(.9, t => .02 + .25 * Math.sin(Math.PI * t / .9), t => Math.sin(Math.PI * Math.min(1, t / .9)) ** 2 * .5)),
  swipe: t0 => add(t0, .4, noiseFilt(.4, t => .08 + .5 * t / .4, t => Math.sin(Math.PI * t / .4) ** 2 * .3)),
  shatter: t0 => { add(t0, 1.2, t => rnd() * Math.exp(-t * 5) * .22 * (1 + Math.sin(TAU * 37 * t) * .5)); for (let k = 0; k < 18; k++) add(t0 + Math.abs(rnd()) * .6, .05, x => Math.sin(TAU * (2000 + rnd() * 3000) * x) * Math.exp(-x * 80) * .08, rnd() * .6); },
  glitch: t0 => add(t0, .28, t => (Math.sin(TAU * 220 * t) > 0 ? 1 : -1) * (Math.floor(t * 40) % 2 ? .12 : .03) + rnd() * .06 * (Math.floor(t * 60) % 3 === 0)),
  thud: t0 => add(t0, .8, t => Math.sin(TAU * (70 * t - 18 * t * t)) * Math.exp(-t * 7) * .6 + rnd() * Math.exp(-t * 40) * .12),
  impact: t0 => { add(t0, 1.6, t => Math.sin(TAU * (80 * t - 20 * t * t)) * Math.exp(-t * 3.2) * .7); add(t0, 1.2, noiseFilt(1.2, t => .15 * Math.exp(-t * 2), t => Math.exp(-t * 3) * .5)); },
  cut: t0 => add(t0, .5, t => Math.sin(TAU * 45 * t) * Math.exp(-t * 9) * .5),
  shimmer: t0 => [76, 83, 88].forEach((m, j) => add(t0 + j * .07, 1.4, t => Math.sin(TAU * hz(m) * t) * Math.exp(-t * 3) * Math.min(1, t / .02) * .06)),
  chord: t0 => [60, 64, 67, 72, 76].forEach((m, j) => add(t0 + j * .03, 3.2, t => (Math.sin(TAU * hz(m) * t) + .3 * Math.sin(TAU * hz(m) * 2 * t)) * Math.exp(-t * 1.2) * Math.min(1, t / .04) * .1)),
  final: t0 => [45, 57, 64, 69, 72, 76].forEach((m, j) => add(t0 + j * .04, 4, t => (Math.sin(TAU * hz(m) * t) + .25 * Math.sin(TAU * hz(m) * 2 * t)) * Math.exp(-t * .9) * Math.min(1, t / .05) * .09)),
};
for (const [t, k, d] of sfx) (FX[k] || (() => console.warn("no sfx", k)))(t, d);
writeWav(join(out, "sfx.wav"), SL, SRR);
console.log("done", sfx.length, "cues");
