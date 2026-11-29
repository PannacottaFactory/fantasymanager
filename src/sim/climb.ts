/**
 * Catch-up check: can the player's own stable (no career moves) climb from D4 and close the gap on the top of D1, and
 * what do lost seasons cost? The player is passive (AI line-up, no sessions, no recruitment, offers ignored) for the
 * first `--lost` seasons, then active: sessions and free points used, the best renewed, a starter upgrade bought each
 * week when the money allows (free agent or a non-starter of an AI stable at its asking price, wages kept
 * affordable), offers for creatures outside the top 8 accepted, the weakest released when the squad is crowded.
 * Per season: division, position, strength (mean ability of the 5 best) vs the 3 strongest D1 stables, treasury.
 *   npm run sim:climb -- --worlds 8 --seasons 10 --lost 0,2,3
 */
import { boardMood, recruitmentBudget } from '../engine/club/board.ts';
import { answerOffer, bid, release, releaseCost, renew, signFreeAgent } from '../engine/economy/actions.ts';
import { clubOf, weeklyBill } from '../engine/economy/finance.ts';
import { askingPrice, canAdd, canLose, freeAgentBonus, importance } from '../engine/economy/market.ts';
import { askingWage } from '../engine/economy/value.ts';
import { divisionOf } from '../engine/league/divisions.ts';
import { aiPrepare, newGame, playerTeam, playMatchday, seasonOver, standings, startNextSeason } from '../engine/league/season.ts';
import type { GameState } from '../engine/league/types.ts';
import type { Team } from '../engine/model.ts';
import { placeHeldPoints } from '../engine/progression/training.ts';
import { runSession, sessionState } from '../engine/progression/sessions.ts';
import { parseArgs } from './args.ts';

const args = parseArgs(process.argv.slice(2));
const WORLDS = Number(args.worlds ?? 8);
const SEASONS = Number(args.seasons ?? 10);
const LOST = String(args.lost ?? '0,2').split(',').map(Number);
const DIFFICULTY = String(args.difficulty ?? 'normal');

const top5 = (t: Team) => {
  const a = t.creatures.map((c) => c.ability).sort((x, y) => y - x).slice(0, 5);
  return a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
};
const nth = (t: Team, n: number) => [...t.creatures].sort((a, b) => b.ability - a.ability)[n - 1]?.ability ?? 0;

function prepare(g: GameState, active: boolean): GameState {
  const me = playerTeam(g);
  g = structuredClone({ ...g, teams: g.teams.map((t) => (t.id === me.id ? aiPrepare(t) : t)) });
  if (!active) return g;
  placeHeldPoints(g, playerTeam(g));
  while (sessionState(g).available > 0) {
    const r = runSession(g);
    if (r.state === g) break;
    g = r.state;
  }
  return g;
}

/** Why the weekly recruitment did or did not happen (this season). */
let why = { bought: 0, board: 0, cash: 0, none: 0, frozen: 0 };
let angryWeeks = 0;

/** One upgrade a week at most, keeping ten weeks of wages in hand. */
function recruit(g: GameState): GameState {
  const me = playerTeam(g);
  const club = clubOf(g, me.id);
  const bar = nth(me, 5) + 3;
  if (boardMood(g) === 'angry') angryWeeks++;
  let seen = 0;
  let cashOk = 0;
  const affordable = (fee: number, wage: number) => {
    seen++;
    const cash = club.balance - fee >= 10 * (weeklyBill(g, me.id) + wage);
    if (cash) cashOk++;
    return fee <= recruitmentBudget(g) && cash;
  };
  type Option = { ability: number; run: (s: GameState) => GameState };
  const options: Option[] = [];
  for (const c of g.freeAgents) {
    if (c.ability <= bar) continue;
    const fee = freeAgentBonus(c, club.reputation);
    if (affordable(fee, askingWage(c, club.reputation, 2))) options.push({ ability: c.ability, run: (s) => signFreeAgent(s, c.id, 2).state });
  }
  for (const seller of g.teams) {
    if (seller.id === me.id || !canLose(seller)) continue;
    for (const c of seller.creatures) {
      if (c.ability <= bar || importance(seller, c.id) === 1) continue;
      const fee = Math.ceil(askingPrice(seller, c) * 1.05);
      if (affordable(fee, askingWage(c, club.reputation, 2))) options.push({ ability: c.ability, run: (s) => bid(s, c.id, fee, 2).state });
    }
  }
  if (!options.length) {
    if (!seen) why.none++;
    else if ((g.board.frozen ?? 0) > 0) why.frozen++;
    else if (cashOk) why.board++;
    else why.cash++;
    return g;
  }
  why.bought++;
  if (!canAdd(me)) g = releaseWeakest(g);
  if (!canAdd(playerTeam(g))) return g;
  return options.sort((a, b) => b.ability - a.ability)[0]!.run(g);
}

function releaseWeakest(g: GameState): GameState {
  const me = playerTeam(g);
  if (!canLose(me)) return g;
  const c = [...me.creatures].sort((a, b) => a.ability - b.ability)[0]!;
  if (releaseCost(g, c.id) > clubOf(g, me.id).balance * 0.2) return g;
  return release(g, c.id).state;
}

function sellSurplus(g: GameState): GameState {
  const me = playerTeam(g);
  const keep = new Set([...me.creatures].sort((a, b) => b.ability - a.ability).slice(0, 8).map((c) => c.id));
  for (const o of [...g.offers]) if (!keep.has(o.creatureId)) g = answerOffer(g, o.id, true).state;
  return g;
}

function renewBest(g: GameState): GameState {
  for (const c of [...playerTeam(g).creatures].sort((a, b) => b.ability - a.ability).slice(0, 9))
    if (c.contract && c.contract.untilSeason <= g.season) g = renew(g, c.id, 2).state;
  return g;
}

type Row = { div: number; pos: number; me: number; d1top: number; d1mid: number; gold: number; d1gold: number; champ: number; conf: number; angry: number; rep: number; bill: number; why: typeof why };

for (const lost of LOST) {
  const rows: Row[][] = Array.from({ length: SEASONS }, () => []);
  let reachedD1 = 0;
  let firstD1 = 0;
  for (let w = 0; w < WORLDS; w++) {
    let g = newGame({ seed: `climb-${w}`, teamName: 'Test', lang: 'en', difficulty: DIFFICULTY as never });
    let seenD1 = false;
    for (let s = 0; s < SEASONS; s++) {
      const active = s >= lost;
      if (s > 0) g = startNextSeason(active ? renewBest(g) : g);
      why = { bought: 0, board: 0, cash: 0, none: 0, frozen: 0 };
      angryWeeks = 0;
      while (!seasonOver(g)) {
        g = prepare(g, active);
        if (active) g = sellSurplus(recruit(g));
        g = playMatchday(g);
      }
      const d = divisionOf(g, g.playerTeamId);
      const pos = standings(g, d).findIndex((r) => r.teamId === g.playerTeamId) + 1;
      const d1 = g.divisions[0]!.map((id) => g.teams.find((t) => t.id === id)!);
      const str = d1.map(top5).sort((a, b) => b - a);
      const gold = d1.map((t) => clubOf(g, t.id).balance).sort((a, b) => b - a);
      const champ = standings(g, 0)[0]!.teamId;
      rows[s]!.push({
        div: d + 1,
        pos,
        me: top5(playerTeam(g)),
        d1top: (str[0]! + str[1]! + str[2]!) / 3,
        d1mid: (str[4]! + str[5]!) / 2,
        gold: clubOf(g, g.playerTeamId).balance,
        d1gold: (gold[0]! + gold[1]! + gold[2]!) / 3,
        champ: top5(g.teams.find((t) => t.id === champ)!),
        conf: g.board.confidence,
        angry: angryWeeks,
        rep: clubOf(g, g.playerTeamId).reputation,
        bill: weeklyBill(g, g.playerTeamId),
        why,
      });
      if (d === 0 && !seenD1) {
        seenD1 = true;
        reachedD1++;
        firstD1 += s + 1;
      }
    }
    process.stderr.write(`lost ${lost} · world ${w + 1}/${WORLDS} done\n`);
  }
  const avg = (s: number, f: (r: Row) => number) => rows[s]!.reduce((a, r) => a + f(r), 0) / rows[s]!.length;
  console.log(`\n=== ${lost} lost season(s), ${WORLDS} worlds, ${DIFFICULTY} ===`);
  console.log('season | division (D1 count) | pos | my top-5 | D1 top-3 | D1 middle | gap to top | my gold | D1 top-3 gold');
  for (let s = 0; s < SEASONS; s++) {
    const inD1 = rows[s]!.filter((r) => r.div === 1).length;
    console.log(
      `${String(s + 1).padStart(6)} | D${avg(s, (r) => r.div).toFixed(1)} (${inD1}/${WORLDS})`.padEnd(30) +
        ` | ${avg(s, (r) => r.pos).toFixed(1).padStart(4)} | ${avg(s, (r) => r.me).toFixed(0).padStart(5)} | ${avg(s, (r) => r.d1top).toFixed(0).padStart(5)}` +
        ` | ${avg(s, (r) => r.d1mid).toFixed(0).padStart(5)} | ${avg(s, (r) => r.me - r.d1top).toFixed(0).padStart(5)}` +
        ` | ${(avg(s, (r) => r.gold) / 1000).toFixed(0).padStart(5)}k | ${(avg(s, (r) => r.d1gold) / 1000).toFixed(0).padStart(5)}k`,
    );
  }
  console.log('season | board conf | angry wks | club rep | weekly bill | weeks: bought / board-limited / cash-limited / frozen / no candidate');
  for (let s = 0; s < SEASONS; s++) {
    const k = (f: keyof typeof why) => avg(s, (r) => r.why[f]).toFixed(1);
    console.log(
      `${String(s + 1).padStart(6)} | ${avg(s, (r) => r.conf).toFixed(0).padStart(10)} | ${avg(s, (r) => r.angry).toFixed(1).padStart(9)} | ${avg(s, (r) => r.rep).toFixed(0).padStart(8)}` +
        ` | ${avg(s, (r) => r.bill).toFixed(0).padStart(11)} | ${k('bought')} / ${k('board')} / ${k('cash')} / ${k('frozen')} / ${k('none')}`,
    );
  }
  console.log(`reached D1: ${reachedD1}/${WORLDS}` + (reachedD1 ? `, first in season ${(firstD1 / reachedD1).toFixed(1)}` : ''));
}
