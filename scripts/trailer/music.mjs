/* global console, process, Buffer */
/**
 * Trailer score, synthesized from the recording's manifest so it lands on the cuts: a drone and bells over the cold
 * open, strings and a pulse once the game starts, drums from the match on, a riser into the climax and a final braam
 * on the title.   node scripts/trailer/music.mjs <outDir>   →  <outDir>/music.wav
 */
import { readFileSync, writeFileSync } from 'node:fs';

const out = process.argv[2] ?? 'trailer-out';
const man = JSON.parse(readFileSync(`${out}/manifest.json`, 'utf8'));
const SR = 44100;
let t = 0;
const starts = {};
const cuts = [];
for (const s of man.segments) {
  starts[s.label] = t;
  cuts.push({ t, kind: s.kind, label: s.label });
  t += s.duration;
}
const TOTAL = t + 1.5;
const N = Math.ceil(TOTAL * SR);
const L = new Float32Array(N);
const R = new Float32Array(N);
const send = new Float32Array(N); // reverb send (mono)

// ---------------------------------------------------------------- helpers
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const lpA = (fc) => 1 - Math.exp((-2 * Math.PI * fc) / SR);
function add(i, v, pan = 0, rev = 0.25) {
  if (i < 0 || i >= N) return;
  L[i] += v * (1 - Math.max(0, pan));
  R[i] += v * (1 + Math.min(0, pan));
  send[i] += v * rev;
}
const sec = (x) => Math.floor(x * SR);
const T = {
  start: starts.start,
  match: starts.match,
  climb: starts.climb,
  arena: starts.arena,
  title: starts.title,
};
/** Global intensity 0..1 over time. */
function intensity(x) {
  if (x < T.start) return 0.15;
  if (x < T.match) return 0.45;
  if (x < T.climb) return 0.7;
  if (x < T.title) return 1;
  return 0.6;
}

// ---------------------------------------------------------------- voices
/** Detuned saw pad note with slow attack/release and a lowpass. */
function pad(midi, t0, dur, vol, cutoff = 900) {
  const f = hz(midi);
  const det = [-0.006, 0, 0.0065];
  const ph = [(rnd() + 1) / 2, (rnd() + 1) / 2, (rnd() + 1) / 2];
  let y = 0;
  let y2 = 0;
  const a = lpA(cutoff);
  const att = 0.9;
  const rel = 1.4;
  const n = sec(dur + rel);
  const i0 = sec(t0);
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const env = Math.min(1, tt / att) * (tt > dur ? Math.max(0, 1 - (tt - dur) / rel) : 1);
    let s = 0;
    for (let v = 0; v < 3; v++) {
      ph[v] += (f * (1 + det[v])) / SR;
      ph[v] -= Math.floor(ph[v]);
      s += ph[v] * 2 - 1;
    }
    y += a * (s / 3 - y);
    y2 += a * (y - y2);
    const pan = Math.sin(tt * 0.7 + midi) * 0.35;
    add(i0 + k, y2 * env * vol, pan, 0.55);
  }
}
/** Plucked staccato note (string ostinato). */
function pluck(midi, t0, vol, decay = 0.16, cutoff = 1500) {
  const f = hz(midi);
  let ph = 0;
  let y = 0;
  const a = lpA(cutoff);
  const n = sec(decay * 5);
  const i0 = sec(t0);
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    ph += f / SR;
    ph -= Math.floor(ph);
    const s = (ph * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * ph) * 0.3;
    y += a * (s - y);
    add(i0 + k, y * Math.exp(-tt / decay) * Math.min(1, tt * 400) * vol, 0.15, 0.3);
  }
}
/** Taiko-like drum: pitch-swept sine + a short noise skin. */
function drum(t0, vol, f0 = 130, f1 = 48, decay = 0.45, pan = 0) {
  let ph = 0;
  const n = sec(decay * 6);
  const i0 = sec(t0);
  let yn = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const f = f1 + (f0 - f1) * Math.exp(-tt / 0.045);
    ph += f / SR;
    const body = Math.sin(2 * Math.PI * ph) * Math.exp(-tt / decay);
    yn += 0.25 * (rnd() - yn);
    const skin = yn * Math.exp(-tt / 0.02) * 0.6;
    add(i0 + k, Math.tanh((body + skin) * 1.6) * vol, pan, 0.35);
  }
}
/** Bright metallic hit (noise burst, highpassed). */
function crash(t0, vol, decay = 1.2) {
  const n = sec(decay * 4);
  const i0 = sec(t0);
  let lp = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    const x = rnd();
    lp += 0.35 * (x - lp);
    add(i0 + k, (x - lp) * Math.exp(-tt / decay) * vol, (k % 2 ? 0.2 : -0.2), 0.6);
  }
}
/** Soft bell (sines with inharmonic partials). */
function bell(midi, t0, vol) {
  const f = hz(midi);
  const parts = [
    [1, 1, 2.2],
    [2.76, 0.4, 1.2],
    [5.4, 0.18, 0.6],
  ];
  const n = sec(5);
  const i0 = sec(t0);
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    let s = 0;
    for (const [m, g, d] of parts) s += Math.sin(2 * Math.PI * f * m * tt) * g * Math.exp(-tt / d);
    add(i0 + k, s * vol * Math.min(1, tt * 200), -0.2, 0.8);
  }
}
/** Noise riser into a cut. */
function riser(t1, dur, vol) {
  const i0 = sec(t1 - dur);
  const n = sec(dur);
  let y = 0;
  let y2 = 0;
  for (let k = 0; k < n; k++) {
    const p = k / n;
    const a = lpA(300 + 9000 * p * p);
    const x = rnd();
    y += a * (x - y);
    y2 += 0.02 * (y - y2);
    add(i0 + k, (y - y2) * p * p * vol, Math.sin(p * 20) * 0.3, 0.5);
  }
}
/** Low brass « braam »: stacked saws with an opening filter, long tail. */
function braam(t0, vol) {
  const notes = [26, 38, 45, 50, 53];
  const n = sec(6);
  const i0 = sec(t0);
  const ph = notes.map(() => 0);
  let y = 0;
  let y2 = 0;
  for (let k = 0; k < n; k++) {
    const tt = k / SR;
    let s = 0;
    notes.forEach((m, j) => {
      ph[j] += (hz(m) * (1 + 0.003 * Math.sin(tt * 5 + j))) / SR;
      ph[j] -= Math.floor(ph[j]);
      s += ph[j] * 2 - 1;
    });
    const a = lpA(180 + 1800 * Math.min(1, tt / 0.6) * Math.exp(-tt / 2.5));
    y += a * (s / notes.length - y);
    y2 += a * (y - y2);
    const env = Math.min(1, tt / 0.08) * Math.exp(-tt / 2.4);
    add(i0 + k, Math.tanh(y2 * 2.2) * env * vol, 0, 0.5);
  }
}

// ---------------------------------------------------------------- score
// Drone in D under everything (rises with the intensity).
{
  const ph = [0, 0, 0];
  const fs = [hz(26), hz(26) * 1.004, hz(33)];
  let y = 0;
  const a = lpA(160);
  for (let i = 0; i < N; i++) {
    const x = i / SR;
    let s = 0;
    fs.forEach((f, j) => {
      ph[j] += f / SR;
      ph[j] -= Math.floor(ph[j]);
      s += ph[j] * 2 - 1;
    });
    y += a * (s / 3 - y);
    const fadeIn = Math.min(1, x / 2.5);
    const fadeOut = x > T.title ? Math.max(0, 1 - (x - T.title) / 1.2) : 1;
    add(i, y * (0.16 + 0.12 * intensity(x)) * fadeIn * fadeOut, 0, 0.2);
  }
}
// Cold open: a bell on each card.
for (const c of cuts) if (c.t < T.start) bell(c.label === 'open-3' ? 62 : 69, c.t + 0.15, 0.12);
bell(57, starts['open-3'] + 1.4, 0.1);

// Harmony: i – VI – III – VII in D minor, 2 bars per chord at 100 bpm.
const BPM = 100;
const BEAT = 60 / BPM;
const CHORDS = [
  [38, 50, 53, 57], // Dm
  [34, 50, 53, 58], // Bb
  [41, 48, 53, 57], // F
  [36, 48, 52, 55], // C
];
const BAR = BEAT * 4;
const t0 = T.start;
for (let k = 0, x = t0; x < T.title; k++, x += BAR * 2) {
  const ch = CHORDS[k % 4];
  const dur = Math.min(BAR * 2, T.title - x) + 0.05;
  const v = 0.06 + 0.06 * intensity(x);
  const cut = 700 + 1400 * intensity(x);
  for (const m of ch) pad(m, x, dur, v, cut);
  if (intensity(x) >= 0.7) pad(ch[3] + 12, x, dur, v * 0.5, cut);
}
// Ostinato (eighths) on the chord root from the start screen, louder after « you decide ».
for (let k = 0, x = t0; x < T.title - 0.05; k++, x += BEAT / 2) {
  const ch = CHORDS[Math.floor((x - t0) / (BAR * 2)) % 4];
  const it = intensity(x);
  const pat = [0, 12, 7, 12];
  const m = ch[0] + 12 + pat[k % 4];
  pluck(m, x, (0.05 + 0.1 * it) * (k % 2 ? 0.75 : 1), 0.14, 900 + 1800 * it);
}
// Drums: bar downbeats after the start, beats 1 & 3 from the match, every beat + fills in the climax.
for (let k = 0, x = t0; x < T.title - 0.05; k++, x += BEAT) {
  const beatInBar = k % 4;
  const it = intensity(x);
  if (it < 0.5) {
    if (beatInBar === 0) drum(x, 0.35, 110, 45, 0.5);
  } else if (it < 1) {
    if (beatInBar === 0 || beatInBar === 2) drum(x, 0.5, 120, 46, 0.45);
    if (beatInBar === 3) drum(x + BEAT / 2, 0.22, 200, 90, 0.15, 0.3);
  } else {
    drum(x, 0.6, 125, 46, 0.42);
    drum(x + BEAT / 2, 0.25, 210, 95, 0.14, beatInBar % 2 ? 0.35 : -0.35);
    if (beatInBar === 3) for (let j = 1; j < 4; j++) drum(x + (j * BEAT) / 4, 0.2 + 0.08 * j, 240, 110, 0.12, j % 2 ? 0.4 : -0.4);
  }
}
// Hits on the cuts: a big boom on every title card, a soft one on gameplay cuts.
for (const c of cuts) {
  if (c.t < T.start || c.label === 'title') continue;
  if (c.kind === 'card') {
    drum(c.t, 0.85, 95, 34, 1.1);
    crash(c.t, 0.09, 1.0);
  } else drum(c.t, 0.3, 160, 60, 0.3);
}
// Risers into the climax and the title; the final braam.
riser(T.climb, 2.2, 0.25);
riser(T.arena, 3.0, 0.35);
riser(T.title, 2.6, 0.45);
drum(T.arena, 1, 90, 32, 1.4);
crash(T.arena, 0.16, 1.6);
braam(T.title, 0.55);
drum(T.title, 1.1, 85, 30, 1.8);
crash(T.title, 0.2, 2.2);

// ---------------------------------------------------------------- reverb (Schroeder) + master
function reverb(input, combs, aps, fb = 0.78, damp = 0.3) {
  const outp = new Float32Array(N);
  for (const d of combs) {
    const buf = new Float32Array(d);
    let p = 0;
    let lp = 0;
    for (let i = 0; i < N; i++) {
      const y = buf[p];
      lp = y * (1 - damp) + lp * damp;
      buf[p] = input[i] + lp * fb;
      p = (p + 1) % d;
      outp[i] += y / combs.length;
    }
  }
  for (const d of aps) {
    const buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < N; i++) {
      const b = buf[p];
      const y = -outp[i] + b;
      buf[p] = outp[i] + b * 0.5;
      p = (p + 1) % d;
      outp[i] = y;
    }
  }
  return outp;
}
const rvL = reverb(send, [1557, 1617, 1491, 1422], [225, 556]);
const rvR = reverb(send, [1577, 1601, 1469, 1356], [241, 579]);
let peak = 0;
for (let i = 0; i < N; i++) {
  L[i] += rvL[i] * 0.9;
  R[i] += rvR[i] * 0.9;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const gain = 0.9 / peak;
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + N * 4, 4);
buf.write('WAVEfmt ', 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const fo = i > N - SR * 1.2 ? (N - i) / (SR * 1.2) : 1;
  buf.writeInt16LE(Math.round(Math.tanh(L[i] * gain * 1.1) * fo * 32000), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.tanh(R[i] * gain * 1.1) * fo * 32000), 46 + i * 4);
}
writeFileSync(`${out}/music.wav`, buf);
console.log(`music.wav ${TOTAL.toFixed(1)} s`);
