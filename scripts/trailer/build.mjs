/* global console, process */
/**
 * Trailer editing: turns the recorded frames into one segment clip each (constant 30 fps, the segment's slow
 * zoom / pan, its captions faded in and out), joins them and lays the score under them.
 *   node scripts/trailer/build.mjs <outDir> [name=trailer]   →  <outDir>/<name>.mp4
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] ?? 'trailer-out');
const name = process.argv[3] ?? 'trailer';
const man = JSON.parse(readFileSync(`${out}/manifest.json`, 'utf8'));
const FPS = 30;
const W = man.width;
const H = man.height;
mkdirSync(`${out}/clips`, { recursive: true });
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

const list = [];
man.segments.forEach((s, i) => {
  // Frames → constant frame rate (each frame lasts until the next one).
  const lines = ['ffconcat version 1.0'];
  s.frames.forEach((f, k) => {
    const next = k + 1 < s.frames.length ? s.frames[k + 1].t : s.duration;
    lines.push(`file '${out.replace(/\\/g, '/')}/frames/${f.file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
  });
  lines.push(`file '${out.replace(/\\/g, '/')}/frames/${s.frames[s.frames.length - 1].file}'`);
  writeFileSync(`${out}/clips/seg${i}.txt`, lines.join('\n'));

  const n = Math.round(s.duration * FPS);
  const dur = n / FPS;
  const filters = [`[0:v]fps=${FPS},trim=end_frame=${n},setpts=N/${FPS}/TB,format=yuv420p`];
  if (s.zoom && (s.zoom.from.w < W || s.zoom.to.w < W || s.zoom.from.x || s.zoom.to.x)) {
    // Slow zoom / pan between two 16:9 frames (page pixels), eased, on a 2× picture to keep the motion smooth.
    const { from: a, to: b } = s.zoom;
    const e = `(st(0,on/${Math.max(1, n - 1)})*0+ld(0)*ld(0)*(3-2*ld(0)))`;
    const lerp = (p, q) => `(${p}+(${q - p})*${e})`;
    filters[0] +=
      `,scale=${W * 2}:${H * 2}:flags=lanczos` +
      `,zoompan=z='${W}/${lerp(a.w, b.w)}':x='2*${lerp(a.x, b.x)}':y='2*${lerp(a.y, b.y)}':d=1:s=${W}x${H}:fps=${FPS}`;
  }
  let v = '[v0]';
  filters[0] += v;
  const inputs = ['-f', 'concat', '-safe', '0', '-i', `${out}/clips/seg${i}.txt`];
  (s.captions ?? []).forEach((c, k) => {
    const png = `${out}/cap-${c.id}.png`;
    if (!existsSync(png)) return;
    inputs.push('-loop', '1', '-t', dur.toFixed(3), '-i', png);
    const at = Math.max(0, c.at + 0.05);
    const endFade = Math.max(at + 0.5, dur - 0.3);
    filters.push(`[${k + 1}:v]format=rgba,fade=in:st=${at.toFixed(2)}:d=0.35:alpha=1,fade=out:st=${endFade.toFixed(2)}:d=0.28:alpha=1[c${k}]`);
    filters.push(`${v}[c${k}]overlay=0:0:format=auto[v${k + 1}]`);
    v = `[v${k + 1}]`;
  });
  // The end card fades to black.
  if (s.label === 'title') {
    filters.push(`${v}fade=out:st=${(dur - 1.2).toFixed(2)}:d=1.2[vf]`);
    v = '[vf]';
  }
  const clip = `${out}/clips/seg${String(i).padStart(2, '0')}.mp4`;
  ff([...inputs, '-filter_complex', filters.join(';'), '-map', v, '-frames:v', String(n), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', clip]);
  list.push(`file '${clip.replace(/\\/g, '/')}'`);
  console.log(`${s.label.padEnd(14)} ${dur.toFixed(2)} s${s.zoom ? ' zoom' : ''}${s.captions?.length ? ' caption' : ''}`);
});
writeFileSync(`${out}/clips/list.txt`, list.join('\n'));
ff(['-f', 'concat', '-safe', '0', '-i', `${out}/clips/list.txt`, '-c', 'copy', `${out}/clips/video.mp4`]);
const music = existsSync(`${out}/music.wav`) ? ['-i', `${out}/music.wav`] : [];
ff([
  '-i', `${out}/clips/video.mp4`, ...music,
  '-map', '0:v', ...(music.length ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
  `${out}/${name}.mp4`,
]);
console.log(`→ ${out}/${name}.mp4`);
