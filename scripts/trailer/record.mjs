/* global console, process, window, document, localStorage, performance, requestAnimationFrame, getComputedStyle, Buffer */
/**
 * Trailer recorder: drives the game in a 1920×1080 Chromium, films it through the DevTools screencast (frames + their
 * timestamps), adds title cards, captions and a visible cursor inside the page, and writes the kept frames and a
 * manifest of the segments (`build.mjs` turns them into a video, `music.mjs` scores it on the cuts).
 * The dev server must be running:  npx vite --port 5179   then
 *   node scripts/trailer/record.mjs <outDir> [url] [lang=fr]
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = process.argv[2] ?? 'trailer-out';
const url = process.argv[3] ?? 'http://localhost:5179/';
const lang = process.argv[4] ?? 'fr';
const FR = lang === 'fr';
const L = (fr, en) => (FR ? fr : en);
rmSync(`${out}/frames`, { recursive: true, force: true });
mkdirSync(`${out}/frames`, { recursive: true });
mkdirSync(`${out}/shots`, { recursive: true });

const W = 1920;
const H = 1080;
const browser = await chromium.launch({ args: ['--force-device-scale-factor=1'] });
const context = await browser.newContext({ viewport: { width: W, height: H } });
await context.addInitScript((lg) => {
  localStorage.setItem('ui.theme', 'night');
  localStorage.setItem('ui.lang', lg);
  localStorage.setItem('fm.effects', 'full');
  localStorage.setItem('tutorial.enabled', 'false');
  localStorage.setItem('arena.speed', 'brisk');
}, lang);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
const wait = (ms) => page.waitForTimeout(ms);

// ---------------------------------------------------------------- screencast
const cdp = await context.newCDPSession(page);
let last = null; // { data, ts }
let rec = false;
let frameNo = 0;
let segStart = 0;
let segFrames = [];
const segments = [];
cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  last = { data, ts: metadata.timestamp };
  if (rec) keep(data, metadata.timestamp);
});
function keep(data, ts) {
  const file = `f${String(frameNo++).padStart(6, '0')}.jpg`;
  writeFileSync(`${out}/frames/${file}`, Buffer.from(data, 'base64'));
  segFrames.push({ file, t: Math.max(0, ts - segStart) });
}
const now = () => Date.now() / 1000;
/** Starts a segment (the current picture is its first frame). */
function start(kind, label) {
  segStart = now();
  segFrames = [];
  rec = true;
  if (last) keep(last.data, segStart);
  segments.push({ kind, label, frames: segFrames, captions: [], zoom: null });
}
function stop() {
  rec = false;
  if (last) writeFileSync(`${out}/shots/${segments[segments.length - 1].label}.jpg`, Buffer.from(last.data, 'base64'));
  const s = segments[segments.length - 1];
  s.duration = now() - segStart;
  console.log(`${s.label.padEnd(22)} ${s.duration.toFixed(2)} s  ${s.frames.length} frames`);
}
/** Films `ms` of whatever happens (an action may run meanwhile). */
async function film(kind, label, ms, action, zoom) {
  start(kind, label);
  if (zoom) segments[segments.length - 1].zoom = zoom;
  const t0 = Date.now();
  if (action) await action();
  const left = ms - (Date.now() - t0);
  if (left > 0) await wait(left);
  stop();
}
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

// ---------------------------------------------------------------- in-page dressing
const DRESS = `
.dev-tools, .toasts { display: none !important; }
* { cursor: none !important; caret-color: transparent !important; }
#tr-cursor { position: fixed; left: 0; top: 0; z-index: 2147483646; pointer-events: none; width: 26px; height: 26px;
  transition: transform 0.7s cubic-bezier(.45,.05,.25,1); filter: drop-shadow(0 2px 3px rgba(0,0,0,.7)); }
#tr-cursor.hide { opacity: 0; }
#tr-cursor .ring { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
  border: 2px solid #f3cf6a; opacity: 0; }
#tr-cursor.click .ring { animation: trRing .5s ease-out; }
@keyframes trRing { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.8); opacity: 0; } }
#tr-card { position: fixed; inset: 0; z-index: 2147483640; background: radial-gradient(ellipse at center, #17110a 0%, #050403 70%);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 22px; opacity: 0;
  transition: opacity .55s ease; pointer-events: none; }
#tr-card.on { opacity: 1; }
#tr-card .l { font-family: 'Spectral SC', Georgia, serif; color: #e9cf8c; font-size: 64px; letter-spacing: .04em;
  text-align: center; max-width: 1500px; line-height: 1.2; text-shadow: 0 0 28px rgba(240,180,70,.35);
  opacity: 0; transform: translateY(14px) scale(.98); transition: opacity 1s ease, transform 2.6s cubic-bezier(.2,.7,.2,1), letter-spacing 4s ease; }
#tr-card .l.small { font-size: 40px; color: #c9b58a; font-family: 'Spectral', Georgia, serif; font-style: italic; letter-spacing: .01em; }
#tr-card .l.big { font-size: 128px; color: #f1d27c; letter-spacing: .06em; }
#tr-card.on .l { opacity: 1; transform: none; }
#tr-card.on .l.big { letter-spacing: .1em; }
#tr-card .orn { width: 0; height: 2px; background: linear-gradient(90deg, transparent, #d9a640, transparent); transition: width 1.6s ease .3s; }
#tr-card.on .orn { width: 640px; }
#tr-card .logo { width: 150px; height: 150px; color: #e2b44e; opacity: 0; transition: opacity 1.4s ease; filter: drop-shadow(0 0 30px rgba(240,170,60,.5)); }
#tr-card.on .logo { opacity: 1; }
#tr-cap { position: fixed; left: 0; right: 0; bottom: 0; height: 230px; z-index: 2147483630; pointer-events: none;
  background: linear-gradient(0deg, rgba(4,3,2,.92) 0%, rgba(4,3,2,.7) 45%, transparent 100%); opacity: 0; transition: opacity .45s ease;
  display: flex; flex-direction: column; justify-content: flex-end; padding: 0 110px 56px; }
#tr-cap.on { opacity: 1; }
#tr-cap b { font-family: 'Spectral SC', Georgia, serif; font-size: 54px; color: #f0d282; letter-spacing: .04em; font-weight: 600;
  text-shadow: 0 2px 14px rgba(0,0,0,.9); transform: translateX(-24px); transition: transform 1.2s cubic-bezier(.2,.7,.2,1); }
#tr-cap span { font-size: 27px; color: #e6dccb; margin-top: 6px; text-shadow: 0 2px 10px rgba(0,0,0,.9); }
#tr-cap.on b { transform: none; }
`;
const dress = () =>
  page.evaluate((css) => {
    if (document.getElementById('tr-style')) return;
    const st = document.createElement('style');
    st.id = 'tr-style';
    st.textContent = css;
    document.head.appendChild(st);
    const cur = document.createElement('div');
    cur.id = 'tr-cursor';
    cur.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.5 16 L12.5 24.5 L16 23 L12 14.8 L19.5 14.8 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg><div class="ring"></div>';
    cur.style.transform = 'translate(1500px, 700px)';
    document.body.appendChild(cur);
    const card = document.createElement('div');
    card.id = 'tr-card';
    document.body.appendChild(card);
    const cap = document.createElement('div');
    cap.id = 'tr-cap';
    document.body.appendChild(cap);
  }, DRESS);

/** Full-screen title card: lines appear, hold, fade. */
async function card(label, lines, ms, opts = {}) {
  await page.evaluate(
    ({ lines, logo }) => {
      const c = document.getElementById('tr-card');
      const brand = document.querySelector('.brand-icon, .start-logo');
      c.innerHTML =
        (logo && brand ? `<svg class="logo" viewBox="${brand.getAttribute('viewBox')}">${brand.innerHTML}</svg>` : '') +
        lines.map((l) => (l === '---' ? '<div class="orn"></div>' : `<div class="l ${l.cls ?? ''}">${l.t ?? l}</div>`)).join('');
      document.getElementById('tr-cursor').classList.add('hide');
      c.style.transition = 'none';
      c.classList.remove('on');
      c.style.opacity = '1';
      void c.offsetWidth;
      c.style.transition = '';
    },
    { lines, logo: !!opts.logo },
  );
  await wait(60);
  await film('card', label, ms, async () => {
    await page.evaluate(() => document.getElementById('tr-card').classList.add('on'));
  });
}
/** Removes the title card in a fade, while the next segment films. */
const uncard = () =>
  page.evaluate(() => {
    document.getElementById('tr-cursor').classList.remove('hide');
    const c = document.getElementById('tr-card');
    c.classList.remove('on');
    c.style.opacity = '';
  });
const cardOff = () =>
  page.evaluate(() => {
    document.getElementById('tr-cursor').classList.remove('hide');
    const c = document.getElementById('tr-card');
    c.style.transition = 'none';
    c.classList.remove('on');
    c.style.opacity = '0';
  });
const captions = [];
async function caption(title, sub = '') {
  const seg = segments[segments.length - 1];
  const id = captions.length;
  captions.push({ title, sub });
  seg.captions.push({ id, at: rec ? now() - segStart : 0 });
}
/** A 16:9 frame around an element (page pixels), padded, kept inside the screen. */
async function frameOf(target, { pad = 40, minW = 900, maxW = W } = {}) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  if (!(await loc.count())) return { x: 0, y: 0, w: W };
  const b = await loc.boundingBox({ timeout: 2000 }).catch(() => null);
  if (!b) return { x: 0, y: 0, w: W };
  let w = Math.max(b.width + 2 * pad, ((b.height + 2 * pad) * 16) / 9, minW);
  w = Math.min(w, maxW, W);
  const h = (w * 9) / 16;
  const x = Math.max(0, Math.min(W - w, b.x + b.width / 2 - w / 2));
  const y = Math.max(0, Math.min(H - h, b.y + b.height / 2 - h / 2));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w) };
}
const FULL = { x: 0, y: 0, w: W };
const toward = (r, k) => ({ x: Math.round(r.x * k), y: Math.round(r.y * k), w: Math.round(W + (r.w - W) * k) });

// ---------------------------------------------------------------- cursor
let cx = 1500;
let cy = 700;
async function moveTo(target, { dx = 0, dy = 0, ms = 750 } = {}) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  if (!(await loc.count())) {
    console.log(`  (cursor: nothing at ${typeof target === 'string' ? target : 'locator'})`);
    return false;
  }
  const b = await loc.boundingBox({ timeout: 2000 }).catch(() => null);
  if (!b) return false;
  cx = b.x + Math.min(b.width / 2, 80) + dx;
  cy = b.y + b.height / 2 + dy;
  await page.evaluate(
    ({ x, y, ms }) => {
      const c = document.getElementById('tr-cursor');
      c.style.transitionDuration = `${ms}ms`;
      c.style.transform = `translate(${x}px, ${y}px)`;
    },
    { x: cx, y: cy, ms },
  );
  await page.mouse.move(cx, cy, { steps: 8 });
  await wait(ms - 80);
  return true;
}
async function click(target, opts = {}) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  if (!(await moveTo(loc, opts))) return false;
  await page.evaluate(() => {
    const c = document.getElementById('tr-cursor');
    c.classList.remove('click');
    void c.offsetWidth;
    c.classList.add('click');
  });
  await wait(120);
  await loc.click({ force: true }).catch(() => {});
  return true;
}
const smoothScroll = (sel, top, ms = 1800) =>
  page.evaluate(
    ({ sel, top, ms }) =>
      new Promise((done) => {
        const el = document.querySelector(sel);
        if (!el) return done();
        const from = el.scrollTop;
        const to = top === 'end' ? el.scrollHeight - el.clientHeight : top;
        const t0 = performance.now();
        const step = (t) => {
          const k = Math.min(1, (t - t0) / ms);
          const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          el.scrollTop = from + (to - from) * e;
          if (k < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    { sel, top, ms },
  );

// ---------------------------------------------------------------- game helpers
const fm = (f, arg) => page.evaluate(f, arg);
const calm = () =>
  fm(() => window.__fm.setState({ intro: false, boardNotes: [], recap: null, drill: false, reveals: [], sheet: null, boardRules: false, progress: null, signings: [] }));
const screen = async (s) => {
  await fm((x) => window.__fm.getState().setScreen(x), s);
  await calm();
  await fm(() => document.querySelector('.main')?.scrollTo(0, 0));
  await wait(450);
};
/** Plays `n` weeks headless (every match simulated). */
async function simWeeks(n) {
  for (let i = 0; i < n; i++) {
    await calm();
    await fm(() => window.__fm.getState().continueGame());
    await wait(120);
    await fm(() => {
      const s = window.__fm.getState();
      if (s.match) {
        if (s.match.phase === 'pre') s.simulate();
        window.__fm.getState().closeMatch();
      }
    });
    await wait(120);
  }
  await calm();
}

// ================================================================ THE TRAILER
await page.goto(url);
await wait(1200);
await dress();
await page.addStyleTag({ content: '.start-lore { opacity: 0; }' }); // the lore is told by the cards instead

// 1 — cold open
await card('open-1', [{ t: L('Depuis la nuit des temps, les créatures se disputent le monde.', 'Since the dawn of time, creatures have fought over the world.'), cls: 'small' }], 3000);
await card('open-2', [{ t: L('Puis un roi a proclamé la paix des peuples.', 'Then a king proclaimed peace among the peoples.'), cls: 'small' }], 2700);
await card('open-3', [L('Les batailles ont quitté les champs…', 'The battles left the fields…'), '---', L('…pour l’arène.', '…for the arena.')], 3300);

// 2 — the start screen: name your stable
await page.addStyleTag({ content: '.start-lore { opacity: 1; }' });
const name = L('Les Crocs de Brume', 'The Mistfangs');
const mgr = 'Aldric Vane';
const startCard = await frameOf('.start-card, .start .panel', { pad: 20 });
await film('game', 'start', 6600, async () => {
  await uncard();
  await wait(400);
  await click('.name-row input', { ms: 700 });
  await page.locator('.name-row input').first().fill('');
  await page.locator('.name-row input').first().pressSequentially(name, { delay: 45 });
  await click(page.locator('.name-row input').nth(1), { ms: 450 });
  await page.locator('.name-row input').nth(1).pressSequentially(mgr, { delay: 40 });
  await click(page.locator('.crest-editor button').nth(14), { ms: 450 });
  await click(page.locator('.mode-cards:not(.squad-cards) .mode-card').nth(1), { ms: 550 });
  await wait(300);
  await moveTo('.start .btn.primary >> nth=-1', { ms: 600 });
}, { from: FULL, to: toward(startCard, 0.8) });
await fm(
  ({ name, mgr }) => window.__fm.getState().newGame(name, 'trailer-7', 'normal', undefined, 'auto', { career: true, managerName: mgr, squad: 'modest' }),
  { name, mgr },
);
await wait(1200);
await dress();

// 3 — from the very bottom: the welcome window and its pyramid
await card('bottom', [L('Vous partez de tout en bas.', 'You start at the very bottom.')], 2300);
await cardOff();
const pyr = await frameOf('.intro-dialog', { pad: 30 });
await film('game', 'intro', 3800, async () => {
  await moveTo('.intro-pyramid li:last-child', { ms: 1400 });
}, { from: pyr, to: await frameOf('.intro-pyramid', { pad: 60, minW: 760 }) });
await calm();
await wait(300);
await screen('league');
await fm(() => window.__fm.getState().openLeague('table'));
await wait(700);
const mine = await frameOf('.main tr.mine', { pad: 30, minW: 1150 });
await film('game', 'league', 3600, async () => {
  await caption(L('4 divisions. 40 écuries.', '4 divisions. 40 stables.'), L('La vôtre végète dans la Ligue des Fosses.', 'Yours languishes in the Pit League.'));
  await moveTo('.main tr.mine', { ms: 1400 });
}, { from: await frameOf('.main table', { pad: 30 }), to: mine });

// 4 — 97 species
await card('species', [L('97 espèces à découvrir.', '97 species to discover.'), { t: L('Des milliers de créatures, toutes uniques.', 'Thousands of creatures, every one unique.'), cls: 'small' }], 2600);
await cardOff();
await screen('recruit');
await film('game', 'recruit', 3600, async () => {
  await caption(L('Recrutez', 'Recruit'), L('Envoyez vos éclaireurs : ce que vous ignorez peut vous coûter cher.', 'Send your scouts: what you don’t know can cost you dearly.'));
  await moveTo(page.locator('.main .btn').nth(8), { ms: 1300 });
}, { from: { x: 200, y: 120, w: 1700 }, to: { x: 260, y: 200, w: 1300 } });
await fm(() => window.__fm.getState().openBestiary());
await wait(700);
await film('game', 'bestiary', 2800, async () => {
  await smoothScroll('.main', 'end', 2600);
}, { from: { x: 220, y: 60, w: 1700 }, to: { x: 260, y: 120, w: 1500 } });

// 5 — every creature has a story
await card('bond', [L('Chacune a son caractère.', 'Each has its own temper.'), { t: L('Ses forces, ses blessures, ses ambitions.', 'Its strengths, its wounds, its ambitions.'), cls: 'small' }], 2600);
await cardOff();
await screen('squad');
await fm(() => {
  const g = window.__fm.getState().game;
  const t = g.teams.find((x) => x.id === g.playerTeamId);
  const best = [...t.creatures].sort((a, b) => (b.level ?? 0) - (a.level ?? 0))[0];
  window.__fm.getState().openSheet(best.id);
});
await wait(900);
await film('game', 'sheet', 5200, async () => {
  await moveTo('.overlay svg >> nth=3', { ms: 1200 });
  await wait(400);
  const sc = await fm(() => {
    const els = [...document.querySelectorAll('.overlay *')].filter((e) => e.scrollHeight > e.clientHeight + 40 && getComputedStyle(e).overflowY !== 'visible');
    if (!els[0]) return null;
    els[0].id = 'tr-scroll';
    return true;
  });
  if (sc) await smoothScroll('#tr-scroll', 'end', 3200);
}, { from: { x: 0, y: 0, w: 1500 }, to: { x: 120, y: 60, w: 1250 } });
await calm();

// 6 — every parameter counts: management montage
await card('params', [L('Chaque décision compte.', 'Every decision counts.')], 2100);
await cardOff();
const montage = [
  ['tactics', L('Tactique', 'Tactics'), L('Lignes, rôles, consignes, cibles prioritaires.', 'Lines, roles, orders, priority targets.'), '.main select', { x: 220, y: 130, w: 1250 }, { x: 330, y: 200, w: 1050 }],
  ['training', L('Entraînement', 'Training'), L('Programmes, intensité, fatigue, potentiel.', 'Programs, intensity, fatigue, potential.'), '.main .btn', { x: 220, y: 120, w: 1500 }, { x: 240, y: 150, w: 1150 }],
  ['staff', L('Personnel', 'Staff'), L('Entraîneurs, médecins, éclaireurs.', 'Coaches, physicians, scouts.'), '.main .btn', { x: 260, y: 130, w: 1600 }, { x: 330, y: 140, w: 1250 }],
  ['finances', L('Finances', 'Finances'), L('Billetterie, salaires, primes, sponsors.', 'Gate, wages, bonuses, sponsors.'), '.main tr', { x: 220, y: 120, w: 1650 }, { x: 260, y: 260, w: 1250 }],
  ['facilities', L('Installations', 'Facilities'), L('De l’enclos de fortune à la forteresse.', 'From a makeshift pen to a fortress.'), '.main .btn', { x: 220, y: 160, w: 1650 }, { x: 330, y: 260, w: 1250 }],
];
for (const [s, title, sub, target, from, to] of montage) {
  await screen(s);
  await film('game', s, 2300, async () => {
    await caption(title, sub);
    await moveTo(page.locator(target).nth(3), { ms: 1100 });
  }, { from, to });
}

// 7 — the match
await card('match', [L('Vous ne combattez pas.', 'You never fight.'), '---', L('Vous décidez.', 'You decide.')], 3000);
await cardOff();
for (let i = 0; i < 5 && !(await page.locator('button.cta-live').count()); i++) {
  await calm();
  await fm(() => window.__fm.getState().continueGame());
  await wait(900);
}
const fix = page.locator('.remark.bad .btn.small');
if (await fix.count()) await fix.first().click();
await fm(() => window.__fm.getState().setPlayerControls(true));
await fm(() => document.querySelector('.main')?.scrollTo(0, 0));
await wait(500);
await film('game', 'prematch', 3600, async () => {
  await caption(L('Avant-match', 'Pre-match'), L('Pronostic, discours, plan de match.', 'Forecast, team talk, game plan.'));
  await click('[data-tip="talk"] .talk-opt:nth-child(3)', { ms: 1000 });
  await wait(300);
  await moveTo('button.cta-live', { ms: 900 });
}, { from: { x: 220, y: 60, w: 1700 }, to: { x: 260, y: 90, w: 1300 } });
await page.locator('button.cta-live').click({ force: true });
await wait(400);
const mid = await frameOf('.chronicle', { pad: 0, minW: 1300 });
await film('game', 'live-1', 7500, async () => {
  await moveTo('.chronicle', { ms: 1500 });
}, { from: { x: 220, y: 60, w: 1700 }, to: mid });
const breakBtn = page.locator('.overlay [data-tip="break"]');
await breakBtn.waitFor({ timeout: 60000 }).catch(() => {});
await wait(300);
const breakBox = await frameOf('.overlay .dialog, .overlay > *', { pad: 10 });
await film('game', 'break', 6000, async () => {
  await caption(L('À la pause', 'At the break'), L('Remplacements, consignes, discours. À vous de lire le combat.', 'Substitutions, orders, talks. Read the fight.'));
  const peek = page.locator('.break-peek .btn.primary');
  if (await peek.count()) await click(peek, { ms: 700 });
  await wait(250);
  await click('.break-talk .talk-opt:nth-child(2)', { ms: 800 });
  await wait(250);
  const sel = page.locator('.overlay select.compact').first();
  if (await sel.count()) {
    await moveTo(sel, { ms: 700 });
    const opts = await sel.locator('option').count();
    if (opts > 1) await sel.selectOption({ index: 1 }).catch(() => {});
  }
  await wait(400);
  await moveTo(breakBtn, { ms: 700 });
}, { from: breakBox, to: toward({ x: breakBox.x + 40, y: breakBox.y + 20, w: breakBox.w - 120 }, 1) });
await breakBtn.click({ force: true }).catch(() => {});
await film('game', 'live-2', 6000, async () => {
  await moveTo('.feed', { ms: 1500, dy: 200 });
}, { from: mid, to: { x: mid.x + 60, y: mid.y + 40, w: mid.w - 160 } });
for (let i = 0; i < 6; i++) {
  const r = await Promise.race([
    breakBtn.waitFor({ timeout: 40000 }).then(() => 'break'),
    page.locator('.result-badge').first().waitFor({ timeout: 40000 }).then(() => 'end'),
  ]).catch(() => 'end');
  if (r === 'end') break;
  const peek = page.locator('.break-peek .btn.primary');
  if (await peek.count()) await peek.click({ force: true });
  await breakBtn.click({ force: true }).catch(() => {});
}
await wait(1800);
await film('game', 'result', 3000, async () => {
  await moveTo('.round-banner, .result-badge', { ms: 1200 });
}, { from: { x: 220, y: 60, w: 1700 }, to: await frameOf('.round-banner, .chronicle', { pad: 0, minW: 1100 }) });

// 8 — they grow: the XP window after a match (another week off camera if this one gave none)
await card('grow', [L('Ils progressent.', 'They grow.'), { t: L('Ils se souviennent.', 'They remember.'), cls: 'small' }], 2300);
await cardOff();
await fm(() => window.__fm.getState().closeMatch());
await wait(800);
for (let i = 0; i < 4 && !(await fm(() => !!window.__fm.getState().progress)); i++) {
  await fm(() => window.__fm.setState({ intro: false, boardNotes: [], recap: null, drill: false, reveals: [], sheet: null, signings: [] }));
  await fm(() => window.__fm.getState().continueGame());
  await wait(200);
  await fm(() => {
    const s = window.__fm.getState();
    if (s.match) {
      if (s.match.phase === 'pre') s.simulate();
      window.__fm.getState().closeMatch();
    }
  });
  await wait(300);
}
if (await fm(() => !!window.__fm.getState().progress)) {
  // Re-open it on camera so the bars fill.
  await fm(() => {
    const s = window.__fm.getState();
    window.__trP = s.progress;
    window.__fm.setState({ progress: null, drill: false, recap: null, boardNotes: [], reveals: [] });
  });
  await wait(300);
  await film('game', 'progress', 4200, async () => {
    await fm(() => window.__fm.setState({ progress: window.__trP }));
    await wait(300);
    await moveTo('.overlay .btn.primary', { ms: 2200, dx: -300, dy: 160 });
  }, { from: { x: 300, y: 170, w: 1320 }, to: { x: 380, y: 210, w: 1150 } });
} else console.log('  (no progress window)');
await calm();

// A few weeks pass (off camera): the board, the fans, the gazette have something to say.
await simWeeks(4);
await screen('dashboard');
await film('game', 'dashboard', 3200, async () => {
  await caption(L('Le conseil vous juge.', 'The board judges you.'), L('Les supporters vous suivent… ou vous lâchent.', 'The fans follow you… or desert you.'));
  await moveTo('.main .panel >> nth=2', { ms: 1400 });
}, { from: { x: 220, y: 120, w: 1700 }, to: { x: 260, y: 160, w: 1250 } });
await screen('news');
await film('game', 'news', 3000, async () => {
  await caption(L('La gazette', 'The gazette'), L('Chaque semaine, le monde des arènes raconte ses histoires.', 'Every week the arena world tells its stories.'));
  await moveTo('.main h3', { ms: 1400 });
}, { from: { x: 220, y: 60, w: 1700 }, to: { x: 250, y: 90, w: 1150 } });

// 9 — from the pits to the Grand Arena
await card('climb', [{ t: L('De la boue des Fosses…', 'From the mud of the Pits…'), cls: 'small' }, L('…jusqu’à la Grande Arène.', '…to the Grand Arena.')], 3200);
await cardOff();
await screen('league');
await fm(() => window.__fm.getState().openLeague('table'));
await wait(700);
const strip = await frameOf('.lg-div >> nth=0', { pad: 20, minW: 700, maxW: 760 });
const summit = await frameOf('.lg-div >> nth=-1', { pad: 20, minW: 700, maxW: 760 });
await film('game', 'pyramid', 3200, async () => {
  await click('.lg-div >> nth=-1', { ms: 1600 });
}, { from: strip, to: summit });
// The climax: two legendary stables in the test arena.
await fm(async () => {
  const { useArena } = await import('/src/ui/store/arenaStore.ts');
  const a = useArena.getState();
  a.setQuality(0, 'legendary');
  a.setQuality(1, 'legendary');
  a.regenerate(0);
  a.regenerate(1);
  a.setSeed('grand-final-3');
  a.setPlayerControls(false);
});
await screen('arena');
await fm(async () => {
  const { useArena } = await import('/src/ui/store/arenaStore.ts');
  useArena.getState().start();
});
await wait(1200);
const amid = await frameOf('.chronicle', { pad: 0, minW: 1250 });
await film('climax', 'arena', 9000, async () => {
  await moveTo('.chronicle', { ms: 2000, dy: -120 });
}, { from: { x: 200, y: 40, w: 1720 }, to: amid });

// 10 — end card
await card('title', [{ t: 'Fantasy Manager', cls: 'big' }, '---', { t: L('Recrutez. Formez. Régnez.', 'Recruit. Train. Reign.'), cls: 'small' }], 6000, { logo: true });
await cdp.send('Page.stopScreencast');

// ---------------------------------------------------------------- caption overlays (transparent PNGs)
await page.evaluate(() => {
  document.getElementById('root').style.display = 'none';
  document.getElementById('tr-card').style.display = 'none';
  document.getElementById('tr-cursor').style.display = 'none';
  for (const e of [document.documentElement, document.body]) e.style.background = 'transparent';
  const s = document.createElement('style');
  s.textContent = '.embers, .fx-canvas { display: none !important; } html, body { background: transparent !important; background-image: none !important; } #tr-cap b { transform: none !important; }';
  document.head.appendChild(s);
});
for (let i = 0; i < captions.length; i++) {
  await page.evaluate(
    ({ title, sub }) => {
      const c = document.getElementById('tr-cap');
      c.style.transition = 'none';
      c.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
      c.classList.add('on');
    },
    captions[i],
  );
  await wait(150);
  await page.screenshot({ path: `${out}/cap-${i}.png`, omitBackground: true });
}

writeFileSync(
  `${out}/manifest.json`,
  JSON.stringify({ width: W, height: H, lang, captions, segments: segments.map((s) => ({ kind: s.kind, label: s.label, duration: s.duration, zoom: s.zoom, captions: s.captions, frames: s.frames })) }, null, 1),
);
const total = segments.reduce((a, s) => a + s.duration, 0);
console.log(`total ${total.toFixed(1)} s, ${frameNo} frames`);
console.log(errors.length ? errors.join('\n') : 'no errors');
await browser.close();
