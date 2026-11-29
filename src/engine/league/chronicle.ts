/**
 * League chronicle: a memory of the finished seasons (final tables) and the storylines read from it: dynasties,
 * long-awaited titles, rises, falls, the holder in trouble, a newcomer on top, a close title race, a points record.
 * Pure and RNG-free: it only reads results, so matches never change because of it. Storylines are news items
 * (stored as data, worded by the UI); the gazette tells them.
 */
import { DEFAULT_CONFIG, type GameConfig } from '../../data/config/index.ts';
import type { NewsBody } from './news.ts';
import { matchdayCount } from './schedule.ts';
import type { Chronicle, ChronicleSeason, GameState, StandingRow } from './types.ts';

export function chronicleOf(state: GameState): Chronicle {
  return (state.chronicle ??= { seasons: [], told: [] });
}

const nameOf = (state: GameState, id: string) => state.teams.find((t) => t.id === id)?.name ?? '?';
const entryOf = (state: GameState, season: number): ChronicleSeason | undefined => state.chronicle?.seasons.find((s) => s.season === season);
/** Division of a stable in a remembered season (−1: unknown). */
const divisionIn = (entry: ChronicleSeason | undefined, id: string) => (entry ? entry.tables.findIndex((t) => t.includes(id)) : -1);

/** True the first time a storyline is told this season. */
function tellOnce(state: GameState, key: string): boolean {
  const c = chronicleOf(state);
  const k = `${state.season}:${key}`;
  if (c.told.includes(k)) return false;
  c.told.push(k);
  return true;
}

/** A new season: storylines of the previous one are forgotten. */
export function newChronicleSeason(state: GameState) {
  if (state.chronicle) state.chronicle.told = state.chronicle.told.filter((k) => k.startsWith(`${state.season}:`));
}

/** What the memory says about this season's champion of a division (read before the season is remembered). */
export function championStory(state: GameState, division: number, teamId: string, cfg: GameConfig = DEFAULT_CONFIG): { inARow?: number; since?: number; first?: boolean } {
  const ch = cfg.club.news.chronicle;
  const seasons = state.chronicle?.seasons ?? [];
  let inARow = 1;
  while (entryOf(state, state.season - inARow)?.tables[division]?.[0] === teamId) inARow++;
  if (inARow >= 2) return { inARow };
  const last = seasons.filter((s) => s.season < state.season && s.tables[division]?.[0] === teamId).at(-1);
  if (last) return state.season - last.season >= ch.droughtSeasons ? { since: last.season } : {};
  return seasons.length >= ch.historyFor ? { first: true } : {};
}

/** Champions with more points than any champion of their division before them. */
export function pointsRecords(state: GameState, tables: StandingRow[][], cfg: GameConfig = DEFAULT_CONFIG): NewsBody[] {
  const seasons = (state.chronicle?.seasons ?? []).filter((s) => s.season < state.season);
  if (seasons.length < cfg.club.news.chronicle.historyFor) return [];
  const out: NewsBody[] = [];
  tables.forEach((table, d) => {
    const top = table[0];
    if (!top) return;
    const previous = Math.max(0, ...seasons.map((s) => s.top[d] ?? 0));
    if (previous > 0 && top.points > previous) out.push({ kind: 'pointsRecord', team: nameOf(state, top.teamId), division: d, points: top.points, previous });
  });
  return out;
}

/** Remembers the finished season's final tables. */
export function rememberSeason(state: GameState, tables: StandingRow[][], cfg: GameConfig = DEFAULT_CONFIG) {
  const c = chronicleOf(state);
  c.seasons = c.seasons.filter((s) => s.season !== state.season);
  c.seasons.push({ season: state.season, tables: tables.map((t) => t.map((r) => r.teamId)), top: tables.map((t) => t[0]?.points ?? 0) });
  const keep = cfg.club.news.chronicle.keepSeasons;
  if (c.seasons.length > keep) c.seasons = c.seasons.slice(-keep);
}

/**
 * Rises and falls between division `upper` and the one below: `up` go to `upper`, `down` go below it.
 * Read at the season change, before the new season starts.
 */
export function movementStories(state: GameState, upper: number, up: string[], down: string[]): NewsBody[] {
  const out: NewsBody[] = [];
  for (const id of up) {
    // This season it played in upper + 1; promoted last season too if it was in upper + 2, and so on.
    let inARow = 1;
    while (divisionIn(entryOf(state, state.season - inARow), id) === upper + 1 + inARow) inARow++;
    if (inARow >= 2) out.push({ kind: 'rise', team: nameOf(state, id), division: upper, inARow });
  }
  const last = entryOf(state, state.season - 1);
  for (const id of down) {
    const was = divisionIn(last, id);
    if (was < 0) continue;
    if (last!.tables[was]![0] === id) out.push({ kind: 'fall', team: nameOf(state, id), division: upper + 1, reason: 'holder' });
    else if (was === upper - 1) out.push({ kind: 'fall', team: nameOf(state, id), division: upper + 1, reason: 'double' });
  }
  return out;
}

/** A leader promoted this season (told once a season); the caller words a plain new leader otherwise. */
export function newcomerLead(state: GameState, division: number, teamId: string): boolean {
  return divisionIn(entryOf(state, state.season - 1), teamId) === division + 1 && tellOnce(state, `newcomer-${teamId}`);
}

/** Weekly storylines after a league matchday (`tables`: every division after it). */
export function weeklyStories(state: GameState, tables: StandingRow[][], cfg: GameConfig = DEFAULT_CONFIG): NewsBody[] {
  const ch = cfg.club.news.chronicle;
  const out: NewsBody[] = [];
  // The holder of the top division in its relegation places.
  const holder = entryOf(state, state.season - 1)?.tables[0]?.[0];
  const top = tables[0];
  if (holder && top && state.matchday >= ch.holderFrom) {
    const i = top.findIndex((r) => r.teamId === holder);
    if (i >= 0 && i >= top.length - cfg.league.promoted && tellOnce(state, 'holder')) {
      out.push({ kind: 'holderStruggles', team: nameOf(state, holder), division: 0, position: i + 1 });
    }
  }
  // A close title race with a few matchdays to go.
  const left = matchdayCount(state.fixtures) - state.matchday;
  if (left === ch.raceLeft) {
    tables.forEach((table, d) => {
      const [a, b] = table;
      if (a && b && a.played > 0 && a.points - b.points <= ch.raceGap) {
        out.push({ kind: 'titleRace', teams: [nameOf(state, a.teamId), nameOf(state, b.teamId)], division: d, gap: a.points - b.points, left });
      }
    });
  }
  return out;
}
