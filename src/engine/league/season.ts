/**
 * Season flow (pure): create a world, play a week (league matchday or cup round), move to the next season.
 * Every function returns a NEW GameState; nothing reads the clock or Math.random.
 */
import { recordLineup, seasonRequests, weeklyRequests } from '../club/requests.ts';
import { fansDrift, moveFans, weeklyFans } from '../club/fans.ts';
import type { TeamCrest } from '../../data/crest.ts';
import { checkAmbitions, recordSeason } from '../club/ambitions.ts';
import { careerSeasonReview, careerVerdict, initManager, seasonOffers, weeklyCareer } from '../club/career.ts';
import type { Lang } from '../../core/i18n.ts';
import { clamp } from '../../core/math.ts';
import { Rng, deriveSeed } from '../../core/rng.ts';
import { DEFAULT_CONFIG, type GameConfig, type QualityId } from '../../data/config/index.ts';
import { simulateMatch } from '../combat/simulate.ts';
import type { MatchResult, MatchSetup, Side } from '../combat/types.ts';
import { isInjured } from '../creature/derived.ts';
import { generateTeamName } from '../creature/names.ts';
import type { Creature, Scar, Team } from '../model.ts';
import { buildReport, type MatchReport } from '../report/report.ts';
import { awardTrophy, initBestiary, recordSide, updateBestiary } from '../team/record.ts';
import { arenaFor } from './arena.ts';
import { autoTactic, generateTeam, repairTactic, validateTactic } from '../team/team.ts';
import { applyIdentity, drawIdentities, identitySkills, styleShare } from '../team/identity.ts';
import { alignPotential, levelOf, matchXp } from '../progression/levels.ts';
import { afterMatchSessions } from '../progression/sessions.ts';
import { evolveTraits } from '../progression/traitEvolution.ts';
import { maybeScar } from '../progression/scars.ts';
import { INJURIES } from '../../data/injuries.ts';
import type { DifficultyId } from '../../data/config/identity.ts';
import { boardVerdict, newSeasonObjective, teamStrength, weeklyBoard, weeklyBoardStanding } from '../club/board.ts';
import { injuryWeeksFactor, startingFacilities, weeklyFacilities } from '../club/facilities.ts';
import { seedRelations, weeklyRelations } from '../club/relations.ts';
import { matchForecast } from '../report/forecast.ts';
import { earn, seasonPrizes, ticketRevenue, trimLedgers, weeklyFinances } from '../economy/finance.ts';
import { bury, contractsTurnover, contractWarning, ensureSquads, fillFreeAgents, weeklyMarket, weeklyScouting } from '../economy/market.ts';
import { initEconomy } from '../economy/setup.ts';
import { ageing, initTraining, refreshCoachMarket, weeklyCoachMarket, releaseYouth, snapshotSeasonStart, trainingReport, weeklyTraining, youthIntake } from '../progression/training.ts';
import { divisionFixtures, divisionOf } from './divisions.ts';
import { pushMessage } from './messages.ts';
import { championStory, movementStories, newChronicleSeason, pointsRecords, rememberSeason } from './chronicle.ts';
import { addNews, divisionTables, isStar, newsFromResults } from './news.ts';
import { matchdayCount, roundRobin } from './schedule.ts';
import { computeStandings } from './standings.ts';
import type { FallenCreature, Fixture, FixtureResult, GameState, MatchComp } from './types.ts';
import { championsFrom, cupKey, finishTournamentRound, midweekKey, startTournaments, tournamentFixture, tournamentsAt } from './tournaments.ts';
import { preMatchSituation, readTalk } from '../combat/talks.ts';
import { moraleVolatility } from '../creature/traitPersonality.ts';

export interface NewGameOptions {
  seed: string;
  teamName: string;
  lang: Lang;
  /** Default: normal. */
  difficulty?: DifficultyId;
  /** The player's crest (default: drawn from the stable's id). */
  crest?: TeamCrest;
  /** Career mode: the board can sack the manager, other stables offer jobs. */
  career?: boolean;
  /** Career mode only: a single save, no going back. */
  ironman?: boolean;
  /** The manager's name. */
  managerName?: string;
  /** Strength of the starting squad (default: solid). */
  squad?: StartingSquad;
}

export type StartingSquad = 'modest' | 'solid' | 'gifted';
export const STARTING_SQUADS: StartingSquad[] = ['modest', 'solid', 'gifted'];

/** Generates the stables of every division (the player's stable is the last slot of its division). */
export function generateWorld(seed: string, teamName: string, lang: Lang, cfg: GameConfig = DEFAULT_CONFIG, difficulty: DifficultyId = 'normal', squad: StartingSquad = 'solid') {
  const lc = cfg.league;
  const diff = cfg.identity.difficulties[difficulty];
  const world = new Rng(deriveSeed(seed, 'world'));
  const aiCount = diff.divisions.reduce((n, list) => n + list.length, 0) - 1;
  const identities = drawIdentities(world.fork('identities'), aiCount);
  let nextIdentity = 0;
  const size = lc.squadSize;
  const names = new Set<string>();
  const teams: Team[] = [];
  const divisions: string[][] = [];
  const qualities: Record<string, QualityId> = {};
  let playerId = '';
  diff.divisions.forEach((list, d) => {
    const ids: string[] = [];
    list.forEach((q, i) => {
      const isPlayer = d === lc.playerDivision && i === list.length - 1;
      const quality = (isPlayer ? (diff.playerQuality ?? lc.playerQuality) : q) as QualityId;
      const rng = world.fork(isPlayer ? 'player' : `ai${d}-${i}`);
      const identity = isPlayer ? undefined : identities[nextIdentity++];
      const favoured = identity ? { species: cfg.identity.styles[identity.style].species, share: styleShare(identity, difficulty, cfg) } : undefined;
      const team = generateTeam(rng, { name: isPlayer ? teamName.trim() || undefined : undefined, quality, size, lang, favoured, ...(isPlayer ? { potentialMean: cfg.generation.startingSquad.potential[squad] } : {}) }, cfg);
      if (isPlayer) {
        const st = cfg.generation.startingSquad;
        for (const c of team.creatures) {
          const p = Math.max(c.ability, Math.min(st.max, Math.round(c.ability + (c.potential - c.ability) * st.room)));
          c.potential = alignPotential(c.ability, p, cfg, st.max);
        }
      }
      if (identity) {
        team.identity = identity;
        team.tactic = applyIdentity(team, team.tactic, difficulty, undefined, cfg);
      }
      for (let k = 0; !isPlayer && names.has(team.name) && k < 50; k++) team.name = generateTeamName(rng, lang);
      // The player keeps their name: an AI stable already called that way (higher division) is renamed.
      const twin = isPlayer ? teams.find((x) => x.name === team.name) : undefined;
      if (twin) {
        const r = world.fork('rename');
        for (let k = 0; (twin.name === team.name || names.has(twin.name)) && k < 50; k++) twin.name = generateTeamName(r, lang);
        names.add(twin.name);
      }
      names.add(team.name);
      seedRelations(team, rng, cfg);
      qualities[team.id] = quality;
      if (isPlayer) playerId = team.id;
      ids.push(team.id);
      teams.push(team);
    });
    divisions.push(ids);
  });
  return { teams, divisions, qualities, playerId };
}

/** League calendar of every division for a season. */
export function seasonFixtures(worldSeed: string, season: number, divisions: string[][], cfg: GameConfig = DEFAULT_CONFIG): Fixture[] {
  return divisions.flatMap((ids, d) => roundRobin(new Rng(deriveSeed(worldSeed, 'schedule', season, d)), ids, cfg.league.legs, season, d));
}

export function newGame(opts: NewGameOptions, cfg: GameConfig = DEFAULT_CONFIG): GameState {
  const difficulty = opts.difficulty ?? 'normal';
  const { teams, divisions, qualities, playerId } = generateWorld(opts.seed, opts.teamName, opts.lang, cfg, difficulty, opts.squad ?? 'solid');
  const state: GameState = {
    version: 6,
    worldSeed: opts.seed,
    lang: opts.lang,
    season: 1,
    matchday: 1,
    teams,
    playerTeamId: playerId,
    fixtures: seasonFixtures(opts.seed, 1, divisions, cfg),
    inbox: [],
    lastMatch: null,
    nextMessageId: 1,
    clubs: {},
    freeAgents: [],
    scouting: { knowledge: {}, missions: [] },
    offers: [],
    bids: {},
    forSale: [],
    nextId: 1,
    training: {},
    staff: {},
    coachMarket: [],
    youth: [],
    divisions,
    cup: { round: 0, rounds: 0, alive: [] },
    tournaments: [],
    board: { objective: 'midTable', confidence: cfg.club.board.start },
    facilities: Object.fromEntries(teams.map((t) => [t.id, startingFacilities(qualities[t.id] ?? 'professional', cfg)])),
    news: [],
    difficulty,
  };
  if (opts.crest) state.teams.find((t) => t.id === playerId)!.crest = { ...opts.crest, field: [...opts.crest.field] };
  // The player's club is small (money, reputation, staff) even when its squad is not.
  qualities[playerId] = cfg.identity.difficulties[difficulty].playerClub ?? 'novice';
  initEconomy(state, qualities, cfg);
  const club = state.clubs[playerId];
  if (club) club.balance = Math.round(club.balance * cfg.identity.difficulties[difficulty].startMoney);
  initTraining(state, qualities, cfg);
  pushMessage(state, { kind: 'welcome', teamName: teamById(state, playerId).name, teams: divisions[divisionOf(state, playerId)]!.length, matchdays: matchdayCount(state.fixtures) });
  newSeasonObjective(state, cfg);
  startCup(state, cfg);
  startTournaments(state, championsFrom(state), cfg);
  snapshotSeasonStart(state, cfg);
  initBestiary(state);
  initManager(state, opts, cfg);
  return state;
}

// ——— Queries ———

export const lastMatchday = (state: GameState) => matchdayCount(state.fixtures);
export const playerTeam = (state: GameState) => teamById(state, state.playerTeamId);
export const playerDivision = (state: GameState) => divisionOf(state, state.playerTeamId);

/** A midweek (cup or tournament round) is due before the next league matchday. */
export function cupDue(state: GameState, cfg: GameConfig = DEFAULT_CONFIG): boolean {
  return midweekKey(state, cfg) !== null;
}

export const seasonOver = (state: GameState, cfg: GameConfig = DEFAULT_CONFIG) => state.matchday > lastMatchday(state) && !cupDue(state, cfg);

/** A sacked manager must take a job before any week (or season) can be played. */
const waitingForJob = (state: GameState) => !!state.manager?.unemployed;

export function teamById(state: GameState, id: string): Team {
  const t = state.teams.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown team ${id}`);
  return t;
}

const involves = (f: Fixture, id: string) => f.home === id || f.away === id;

/** The player's next fixture: in a midweek, its cup or tournament tie (none if it does not play), else the league match. */
export function playerFixture(state: GameState, cfg: GameConfig = DEFAULT_CONFIG): Fixture | undefined {
  const key = midweekKey(state, cfg);
  if (key !== null) {
    if (cupKey(state, cfg) === key) {
      const f = state.fixtures.find((x) => x.competition === 'cup' && x.round === state.cup.round && !x.result && involves(x, state.playerTeamId));
      if (f) return f;
    }
    for (const t of tournamentsAt(state, key)) {
      const f = tournamentFixture(state, t);
      if (f) return f;
    }
    return undefined;
  }
  return state.fixtures.find((f) => !f.competition && f.matchday === state.matchday && involves(f, state.playerTeamId));
}

/** Table of a division (default: the player's). */
export function standings(state: GameState, division = playerDivision(state), cfg: GameConfig = DEFAULT_CONFIG) {
  return computeStandings(state.divisions[division] ?? [], divisionFixtures(state, division), cfg);
}

// ——— Match preparation ———

/**
 * AI manager: rests tired creatures when it can, picks the best available lineup, then applies the stable's
 * identity (orders, equipped skills, break behaviour) and, if its manager does, reads the opponent.
 */
export function aiPrepare(team: Team, cfg: GameConfig = DEFAULT_CONFIG, difficulty: DifficultyId = 'normal', opponent?: Team): Team {
  const needed = cfg.match.starters + cfg.match.benchSize;
  const restAbove = cfg.identity.difficulties[difficulty].restFatigue;
  const fresh = team.creatures.filter((c) => !isInjured(c) && c.condition.fatigue <= restAbove);
  const pool = fresh.length >= needed ? fresh : team.creatures;
  // Roles follow the skills taken into the match: the stable's build, or (the player's "pick for me") the manager's choice.
  const skills = team.identity ? identitySkills(team, difficulty, cfg) : team.tactic.skills;
  const tactic = autoTactic(pool, cfg, team.tactic.orders, skills);
  // Without an identity (the player's "pick for me"), keep the current orders and skills.
  return { ...team, tactic: team.identity ? applyIdentity(team, tactic, difficulty, opponent, cfg) : tactic };
}

/** The player left the team talk to the assistant: it reads the two line-ups. */
function withAssistantTalk(team: Team, opponent: Team): Team {
  if (team.tactic.orders.talk) return team;
  const talk = readTalk(preMatchSituation(team, opponent)).talk;
  return { ...team, tactic: { ...team.tactic, orders: { ...team.tactic.orders, talk } } };
}

/** Player's tactic as it will be used: the assistant repairs it if it is not valid for a league match. */
export function playerPrepare(team: Team, cfg: GameConfig = DEFAULT_CONFIG): Team {
  return validateTactic(team, cfg, true).length ? repairTactic(team, cfg) : team;
}

/** Where a fixture is played: its league division, or its cup / tournament and round (with the number of rounds). */
export function matchComp(state: GameState, f: Fixture): MatchComp {
  if (!f.competition) return { division: f.division ?? 0 };
  const rounds = f.competition === 'cup' ? state.cup.rounds : (state.tournaments ?? []).find((x) => x.id === f.tournamentId)?.rounds;
  return { competition: f.competition, ...(f.tournamentId ? { tournamentId: f.tournamentId } : {}), round: f.round ?? 0, ...(rounds ? { rounds } : {}) };
}

export function fixtureSeed(state: GameState, fixture: Fixture): number {
  return deriveSeed(state.worldSeed, 'match', fixture.id);
}

/** Match setup for a fixture. When the player is involved, their team is side 0 (`swapped` if they play away). */
export function fixtureSetup(state: GameState, fixture: Fixture, cfg: GameConfig = DEFAULT_CONFIG): { setup: MatchSetup; swapped: boolean } {
  const difficulty = state.difficulty ?? 'normal';
  // The player's tactic is fixed first, so AI managers can read it; between two AI stables, each reads the other's usual line-up.
  const base = (id: string) => (id === state.playerTeamId ? playerPrepare(teamById(state, id), cfg) : teamById(state, id));
  const prep = (id: string, oppId: string) => (id === state.playerTeamId ? withAssistantTalk(base(id), base(oppId)) : aiPrepare(teamById(state, id), cfg, difficulty, base(oppId)));
  const home = prep(fixture.home, fixture.away);
  const away = prep(fixture.away, fixture.home);
  const swapped = fixture.away === state.playerTeamId;
  const arena = arenaFor(state, fixture, cfg);
  return { setup: { seed: fixtureSeed(state, fixture), teams: swapped ? [away, home] : [home, away], ...(arena ? { arena } : {}) }, swapped };
}

function toFixtureResult(result: MatchResult, swapped: boolean): FixtureResult {
  const kos: [number, number] = [0, 0];
  for (const e of result.events) {
    if (e.type !== 'ko') continue;
    const victim = result.roster[e.target];
    if (victim) kos[victim.side === 0 ? 1 : 0]++;
  }
  const o = result.outcome;
  const flip = <T>(p: [T, T]): [T, T] => (swapped ? [p[1], p[0]] : p);
  return {
    winner: (swapped ? (o.winner === 0 ? 1 : 0) : o.winner) as Side,
    method: o.method,
    rounds: o.rounds,
    score: flip(o.score),
    kos: flip(kos),
    seed: result.seed,
  };
}

// ——— Matches ———

interface MatchEffects {
  injuries: { creatureId: string; injuryId: string; weeks: number }[];
  report: MatchReport;
}

/** Applies fatigue, injuries, morale and form from a match to one side's team (mutates `team`). */
function applyMatchEffects(team: Team, result: MatchResult, side: Side, injuryFactor: number, cfg: GameConfig): MatchEffects {
  const lc = cfg.league.afterMatch;
  const report = buildReport(result, side, cfg);
  const ratings = new Map(report.creatures.map((c) => [c.id, c]));
  const o = result.outcome;
  const won = o.winner === side;
  const moraleDelta = won ? (o.method === 'ko' ? lc.morale.koWin : lc.morale.pointsWin) : o.method === 'ko' ? lc.morale.koLoss : lc.morale.pointsLoss;
  const effects: MatchEffects = { injuries: [], report };
  for (const pm of result.postMatch) {
    if (result.roster[pm.creatureId]?.side !== side) continue;
    const c = team.creatures.find((x) => x.id === pm.creatureId);
    if (!c) continue;
    const cond = c.condition;
    cond.fatigue = clamp(Math.round(cond.fatigue + pm.fatigueGained), 0, 100);
    for (const inj of pm.injuries) {
      const weeks = Math.max(1, Math.round(inj.weeks * injuryFactor));
      cond.injuries.push({ injuryId: inj.injuryId, weeksLeft: weeks });
      effects.injuries.push({ creatureId: c.id, injuryId: inj.injuryId, weeks });
    }
    if (!pm.played) continue;
    const st = ratings.get(c.id);
    // Experience from the fight (turned into progress by this week's training).
    const g = (c.growth ??= { ability: 0, pool: 0, season: 0 });
    g.matchXp = (g.matchXp ?? 0) + matchXp({ played: true, starter: !!result.roster[c.id]?.starter, rating: st?.rating ?? 5, kos: st?.kos ?? 0, won }, cfg);
    let morale = cond.morale + moraleDelta * moraleVolatility(c);
    if (report.mvp === c.id) morale += lc.mvpMorale;
    cond.morale = clamp(Math.round(morale), 0, 100);
    if (st?.played) cond.form = clamp(Math.round(cond.form + (st.rating - 6) * lc.formPerRatingPoint), 1, 20);
  }
  return effects;
}

/**
 * Rare deaths: a creature knocked out in the match that picked up an injury may die of it (mutates).
 * Own RNG stream per creature, so it never changes match results. Returns the dead with their injury.
 */
function fatalities(state: GameState, team: Team, result: MatchResult, fx: MatchEffects, injuryFactor: number, cfg: GameConfig) {
  const d = cfg.league.death;
  const kod = new Set(result.events.flatMap((e) => (e.type === 'ko' ? [e.target] : [])));
  const dead: { id: string; name: string; speciesId: string; age: number; level: number; injuryId: string; friends: string[]; legacy: Pick<FallenCreature, 'record' | 'traits' | 'scars'> }[] = [];
  for (const inj of fx.injuries) {
    if (!kod.has(inj.creatureId) || dead.some((x) => x.id === inj.creatureId)) continue;
    const chance = (d.chance[INJURIES[inj.injuryId]?.severity ?? 'minor'] ?? 0) * injuryFactor;
    if (chance <= 0) continue;
    const rng = new Rng(deriveSeed(state.worldSeed, 'death', state.season, state.matchday, inj.creatureId, inj.injuryId));
    if (!rng.chance(chance)) continue;
    const c = team.creatures.find((x) => x.id === inj.creatureId);
    if (!c) continue;
    const legacy = { ...(c.record ? { record: structuredClone(c.record) } : {}), traits: [...c.traits], ...(c.scars?.length ? { scars: structuredClone(c.scars) } : {}) };
    dead.push({ id: c.id, name: c.name, speciesId: c.speciesId, age: c.age, level: levelOf(c, cfg), injuryId: inj.injuryId, friends: [], legacy });
  }
  for (const x of dead) {
    x.friends = bury(state, team, x.id, cfg);
    for (const c of team.creatures) c.condition.morale = clamp(c.condition.morale + d.teamMorale, 0, 100);
    addNews(state, { kind: 'death', name: x.name, team: team.name }, cfg);
  }
  return dead;
}

/**
 * One week passes for a team: injuries heal (mutates), a healed injury may leave a scar. Returns the healed creatures'
 * ids and the scars left.
 */
function weeklyRecovery(state: GameState, team: Team, cfg: GameConfig): { healed: string[]; scars: { creature: Creature; scar: Scar }[] } {
  const healed: string[] = [];
  const scars: { creature: Creature; scar: Scar }[] = [];
  for (const c of team.creatures) {
    const cond = c.condition;
    const wasInjured = cond.injuries.length > 0;
    const ticked = cond.injuries.map((i) => ({ ...i, weeksLeft: i.weeksLeft - 1 }));
    cond.injuries = ticked.filter((i) => i.weeksLeft > 0);
    for (const i of ticked) {
      if (i.weeksLeft > 0) continue;
      const scar = maybeScar(state.worldSeed, state.season, state.matchday, c, i.injuryId, cfg);
      if (scar) scars.push({ creature: c, scar });
    }
    if (wasInjured && cond.injuries.length === 0) healed.push(c.id);
  }
  return { healed, scars };
}

/** Rest between matches: fatigue recovers (`share` of a full week), morale and form drift to normal. */
function rest(team: Team, share: number, cfg: GameConfig) {
  const w = cfg.league.week;
  for (const c of team.creatures) {
    const cond = c.condition;
    cond.fatigue = clamp(Math.round(cond.fatigue - (w.fatigueRecovery + c.attributes.recovery * w.fatigueRecoveryPerAttr) * share), 0, 100);
    cond.morale = clamp(Math.round(cond.morale + (w.moraleBaseline - cond.morale) * w.moraleDrift * share), 0, 100);
    cond.form = clamp(Math.round(cond.form + (10 - cond.form) * w.formDrift * share), 1, 20);
  }
}

interface Played {
  fixture: Fixture;
  result: MatchResult;
}

/** Plays fixtures (the player's one may have been played live) and applies their effects. */
function playFixtures(next: GameState, fixtures: Fixture[], playerMatch: MatchResult | null, cfg: GameConfig): Played[] {
  const played: (Played & { swapped: boolean })[] = [];
  const forecasts = new Map<string, number>();
  for (const f of fixtures) {
    const { setup, swapped } = fixtureSetup(next, f, cfg);
    const mine = involves(f, next.playerTeamId);
    // Snapshot the teams before the match changes them (fatigue, morale…), to replay it later.
    const snapshot = mine ? structuredClone(setup) : null;
    // The assistant's forecast, from what the player could see before kick-off (the player is side 0).
    if (mine) forecasts.set(f.id, matchForecast(next, setup.teams[0], setup.teams[1], cfg).win);
    const result = mine && playerMatch ? playerMatch : simulateMatch(setup, { cfg });
    if (snapshot) {
      const history = (next.matchHistory ??= []);
      history.push({ fixtureId: f.id, season: next.season, matchday: f.matchday, setup: snapshot, decisions: result.decisions, forecast: forecasts.get(f.id) });
      if (history.length > cfg.league.replayHistory) history.splice(0, history.length - cfg.league.replayHistory);
    }
    played.push({ fixture: f, result, swapped });
  }
  const starters = new Map<string, string[]>();
  const met: string[] = [];
  for (const { fixture, result, swapped } of played) {
    fixture.result = toFixtureResult(result, swapped);
    const sideOf = (teamId: string): Side => (result.teams[0].id === teamId ? 0 : 1);
    for (const teamId of [fixture.home, fixture.away]) {
      const team = next.teams.find((t) => t.id === teamId)!;
      const side = sideOf(teamId);
      starters.set(teamId, Object.values(result.roster).filter((r) => r.side === side && r.starter).map((r) => r.id));
      const injuryFactor = injuryWeeksFactor(next, teamId, cfg);
      const fx = applyMatchEffects(team, result, side, injuryFactor, cfg);
      recordSide(next, team, result, side, fx.report.creatures, fx.report.mvp, cfg);
      afterMatchSessions(next, team, fixture.id, cfg);
      for (const inj of fx.injuries) {
        const c = team.creatures.find((x) => x.id === inj.creatureId)!;
        if (inj.weeks >= cfg.club.news.starInjuryWeeks && isStar(next, c.id)) addNews(next, { kind: 'starInjury', name: c.name, team: team.name, weeks: inj.weeks }, cfg);
      }
      const dead = fatalities(next, team, result, fx, injuryFactor, cfg);
      fx.injuries = fx.injuries.filter((i) => !dead.some((x) => x.id === i.creatureId));
      const trait = evolveTraits(next, team, result, side, fixture.id, cfg);
      if (teamId !== next.playerTeamId) {
        team.tactic = aiPrepare(team, cfg, next.difficulty ?? 'normal').tactic;
        continue;
      }
      const opp = result.teams[side === 0 ? 1 : 0];
      const o = result.outcome;
      pushMessage(next, {
        kind: 'matchResult',
        opponent: opp.name,
        won: o.winner === side,
        method: o.method,
        score: [o.score[side], o.score[side === 0 ? 1 : 0]],
        rounds: o.rounds,
        fixtureId: fixture.id,
        comp: matchComp(next, fixture),
        forecast: forecasts.get(fixture.id),
      });
      for (const x of dead) {
        pushMessage(next, { kind: 'death', creatureId: x.id, name: x.name, speciesId: x.speciesId, injuryId: x.injuryId, opponent: opp.name, friends: x.friends });
        (next.fallen ??= []).push({ id: x.id, name: x.name, speciesId: x.speciesId, age: x.age, level: x.level, season: next.season, matchday: next.matchday, opponent: opp.name, injuryId: x.injuryId, ...x.legacy });
      }
      if (trait) {
        const { creature: c, change: ch } = trait;
        pushMessage(next, { kind: 'trait', creatureId: c.id, name: c.name, traitId: ch.t, gained: ch.gained, line: ch.line, ...(ch.replaced ? { replaced: ch.replaced } : {}) });
      }
      for (const inj of fx.injuries) {
        pushMessage(next, { kind: 'injury', creatureId: inj.creatureId, name: team.creatures.find((c) => c.id === inj.creatureId)!.name, injuryId: inj.injuryId, weeks: inj.weeks });
      }
      next.lastMatch = { fixtureId: fixture.id, result };
      met.push(...Object.values(result.roster).filter((r) => r.side !== side).map((r) => r.speciesId));
    }
  }
  if (met.length) updateBestiary(next, met, cfg);
  weeklyRelations(next, starters, cfg);
  const mine = starters.get(next.playerTeamId);
  if (mine) recordLineup(next, mine, cfg);
  weeklyBoard(next, played.map((p) => p.fixture), cfg);
  weeklyFans(next, played.map((p) => p.fixture), cfg);
  return played;
}

/** Plays the week: a cup round when one is due, otherwise the league matchday. */
export function playWeek(state: GameState, playerMatch: MatchResult | null = null, cfg: GameConfig = DEFAULT_CONFIG): GameState {
  return cupDue(state, cfg) ? playCupRound(state, playerMatch, cfg) : playMatchday(state, playerMatch, cfg);
}

/**
 * Plays every league fixture of the current matchday, in every division.
 *
 * Order within the week: existing injuries tick down → match effects (fatigue, new injuries,
 * morale, form, relations, board) → a week of rest → training → money, scouts, market, facilities.
 */
export function playMatchday(state: GameState, playerMatch: MatchResult | null = null, cfg: GameConfig = DEFAULT_CONFIG): GameState {
  if (seasonOver(state, cfg) || waitingForJob(state)) return state;
  // A cup week comes first when one is due.
  if (cupDue(state, cfg)) return playCupRound(state, playerMatch, cfg);
  const next: GameState = structuredClone(state);
  // Youngsters not kept before the first match leave.
  releaseYouth(next);
  const before = divisionTables(next, cfg);
  const fixtures = next.fixtures.filter((f) => !f.competition && f.matchday === next.matchday && !f.result);

  // 1. Existing injuries heal.
  for (const team of next.teams) {
    const { healed, scars } = weeklyRecovery(next, team, cfg);
    if (team.id === next.playerTeamId) {
      for (const id of healed) pushMessage(next, { kind: 'recovered', creatureId: id, name: team.creatures.find((c) => c.id === id)!.name });
      for (const { creature: c, scar } of scars) pushMessage(next, { kind: 'scar', creatureId: c.id, name: c.name, scarId: scar.id, injuryId: scar.injuryId });
    }
  }

  // 2. Results & match effects.
  const played = playFixtures(next, fixtures, playerMatch, cfg);
  newsFromResults(next, played, before, cfg);

  // 3. A week of rest.
  for (const team of next.teams) rest(team, 1, cfg);
  const tired = playerTeam(next).creatures.filter((c) => c.condition.fatigue >= 50 && !isInjured(c));
  if (tired.length) pushMessage(next, { kind: 'tired', names: tired.map((c) => c.name) });

  // 4. Training.
  const playedIds = new Set(played.flatMap(({ result }) => result.postMatch.filter((pm) => pm.played).map((pm) => pm.creatureId)));
  weeklyTraining(next, playedIds, cfg);
  trainingReport(next, cfg);

  // 5. Money, scouts, the transfer market, facilities.
  weeklyFinances(next, played.map((p) => p.fixture), cfg);
  const seen: string[] = [];
  for (const { result, fixture } of played) {
    if (!involves(fixture, next.playerTeamId)) continue;
    const mySide = result.teams[0].id === next.playerTeamId ? 0 : 1;
    for (const pm of result.postMatch) if (pm.played && result.roster[pm.creatureId]?.side !== mySide) seen.push(pm.creatureId);
  }
  weeklyScouting(next, seen, cfg);
  weeklyMarket(next, cfg);
  weeklyCoachMarket(next, cfg);
  weeklyFacilities(next, cfg);
  contractWarning(next, cfg);
  weeklyBoardStanding(next, cfg);
  fansDrift(next, cfg);
  weeklyRequests(next, cfg);

  next.matchday++;
  // From now on the weather counts: the player is told once.
  if (next.season === 1 && next.matchday === cfg.arena.startWeek) pushMessage(next, { kind: 'arenaIntro' });
  if (next.matchday > lastMatchday(next)) endOfLeague(next, cfg);
  checkAmbitions(next, cfg);
  weeklyCareer(next, cfg);
  return next;
}

/** Last league matchday played: prizes, champions, the board's verdict. */
function endOfLeague(next: GameState, cfg: GameConfig) {
  seasonPrizes(next, cfg);
  const tables = divisionTables(next, cfg);
  tables.forEach((table, d) => {
    const champion = table[0]!.teamId;
    addNews(next, { kind: 'champion', team: teamById(next, champion).name, division: d, ...championStory(next, d, champion, cfg) }, cfg);
    awardTrophy(next, champion, { def: 'league', division: d }, cfg);
  });
  for (const body of pointsRecords(next, tables, cfg)) addNews(next, body, cfg);
  rememberSeason(next, tables, cfg);
  const div = playerDivision(next);
  const table = tables[div]!;
  const pos = table.findIndex((r) => r.teamId === next.playerTeamId) + 1;
  pushMessage(next, { kind: 'seasonEnd', position: pos, champion: teamById(next, table[0]!.teamId).name, points: table[pos - 1]!.points });
  const me = next.playerTeamId;
  const trophies = [...(next.cup.winner === me ? ['shadow'] : []), ...next.tournaments.filter((t) => t.winner === me).map((t) => t.def)];
  const row = table[pos - 1]!;
  recordSeason(next, div, pos, row.points, trophies, { won: row.koWins + row.pointsWins, lost: row.koLosses + row.pointsLosses, objective: next.board.objective });
  const confidence = next.board.confidence;
  const met = boardVerdict(next, cfg);
  const record = next.career?.find((r) => r.season === next.season);
  if (record) record.met = met;
  careerVerdict(next, met, confidence, cfg);
}

// ——— Cup ———

/** Cup draw of the season: the strongest stables enter in round 2, the others play a preliminary round. */
export function startCup(state: GameState, cfg: GameConfig = DEFAULT_CONFIG) {
  const all = state.teams.map((t) => t.id);
  const byes = Math.min(cfg.league.cup.byes, all.length);
  // Rounds after the preliminary one: log2 of (byes + winners of the preliminary).
  const prelim = all.length - byes;
  const afterPrelim = byes + prelim / 2;
  const rounds = (prelim > 0 ? 1 : 0) + Math.round(Math.log2(afterPrelim));
  state.cup = { round: 0, rounds, alive: all };
  drawCupRound(state, cfg);
}

function drawCupRound(state: GameState, cfg: GameConfig) {
  const c = state.cup;
  const rng = new Rng(deriveSeed(state.worldSeed, 'cup', state.season, c.round));
  let entrants = c.alive;
  if (c.round === 0) {
    const byes = Math.min(cfg.league.cup.byes, c.alive.length);
    const ranked = [...c.alive].sort(
      (a, b) => divisionOf(state, a) - divisionOf(state, b) || teamStrength(teamById(state, b)) - teamStrength(teamById(state, a)) || a.localeCompare(b),
    );
    entrants = ranked.slice(byes);
  }
  const drawn = rng.shuffle(entrants);
  const matchday = cfg.league.cup.after[c.round] ?? 0;
  for (let i = 0; i + 1 < drawn.length; i += 2) {
    const f: Fixture = { id: `s${state.season}-cup${c.round}-${i / 2}`, matchday, home: drawn[i]!, away: drawn[i + 1]!, competition: 'cup', round: c.round };
    state.fixtures.push(f);
    if (involves(f, state.playerTeamId)) {
      const home = f.home === state.playerTeamId;
      pushMessage(state, { kind: 'cupDraw', round: c.round, opponent: teamById(state, home ? f.away : f.home).name, home });
    }
  }
}

/** Plays the midweek that is due: the cup round and/or tournament rounds (half a week of rest, no wages or training). */
export function playCupRound(state: GameState, playerMatch: MatchResult | null = null, cfg: GameConfig = DEFAULT_CONFIG): GameState {
  const key = midweekKey(state, cfg);
  if (key === null || waitingForJob(state)) return state;
  const next: GameState = structuredClone(state);
  releaseYouth(next);
  const cupNow = cupKey(next, cfg) === key;
  const round = next.cup.round;
  const tours = tournamentsAt(next, key);
  const before = divisionTables(next, cfg);
  const fixtures = [
    ...(cupNow ? next.fixtures.filter((f) => f.competition === 'cup' && f.round === round && !f.result) : []),
    ...tours.flatMap((t) => next.fixtures.filter((f) => f.tournamentId === t.id && f.round === t.round && !f.result)),
  ];
  const played = playFixtures(next, fixtures, playerMatch, cfg);
  newsFromResults(next, played, before, cfg);
  for (const team of next.teams) rest(team, 0.5, cfg);
  // The round's match XP turns into progress straight away (not held until the league week).
  weeklyTraining(next, new Set(), cfg, `midweek-${key}`);

  if (cupNow) {
    const prize = cfg.league.cup.prize[round] ?? 0;
    for (const { fixture: f } of played) {
      if (f.competition !== 'cup') continue;
      const r = f.result!;
      const winner = r.winner === 0 ? f.home : f.away;
      const loser = r.winner === 0 ? f.away : f.home;
      earn(next, f.home, 'tickets', ticketRevenue(next, f.home, f.away, cfg));
      earn(next, winner, 'prizes', prize);
      next.cup.alive = next.cup.alive.filter((id) => id !== loser);
      if (loser === next.playerTeamId) pushMessage(next, { kind: 'cupOut', round, by: teamById(next, winner).name });
    }
    next.cup.round++;
    if (next.cup.round >= next.cup.rounds) {
      const winner = next.cup.alive[0];
      if (winner) {
        next.cup.winner = winner;
        addNews(next, { kind: 'cupWinner', team: teamById(next, winner).name }, cfg);
        awardTrophy(next, winner, { def: 'shadow' }, cfg);
        if (winner === next.playerTeamId) {
          pushMessage(next, { kind: 'cupWon', prize });
          moveFans(next, cfg.club.fans.events.trophy, cfg);
        }
      }
    } else drawCupRound(next, cfg);
  }
  for (const t of tours) finishTournamentRound(next, t, played.filter((p) => p.fixture.tournamentId === t.id).map((p) => p.fixture), cfg);
  // Injuries of the round may leave a stable unable to field a team before the league week's market: sign now.
  ensureSquads(next, new Rng(deriveSeed(next.worldSeed, 'emergency', next.season, key)), cfg);
  checkAmbitions(next, cfg);
  return next;
}

// ——— Season change ———

/** Promotion & relegation between consecutive divisions (by the final tables). Mutates. */
function promoteAndRelegate(next: GameState, cfg: GameConfig) {
  const n = cfg.league.promoted;
  const tables = divisionTables(next, cfg);
  for (let d = 0; d + 1 < next.divisions.length; d++) {
    const down = tables[d]!.slice(-n).map((r) => r.teamId);
    const up = tables[d + 1]!.slice(0, n).map((r) => r.teamId);
    next.divisions[d] = next.divisions[d]!.filter((id) => !down.includes(id)).concat(up);
    next.divisions[d + 1] = next.divisions[d + 1]!.filter((id) => !up.includes(id)).concat(down);
    addNews(next, { kind: 'promotion', teams: up.map((id) => teamById(next, id).name), division: d }, cfg);
    addNews(next, { kind: 'relegation', teams: down.map((id) => teamById(next, id).name), division: d + 1 }, cfg);
    for (const body of movementStories(next, d, up, down)) addNews(next, body, cfg);
    if (up.includes(next.playerTeamId)) {
      pushMessage(next, { kind: 'promoted', division: d });
      moveFans(next, cfg.club.fans.events.promoted, cfg);
    }
    if (down.includes(next.playerTeamId)) {
      pushMessage(next, { kind: 'relegated', division: d + 1 });
      moveFans(next, cfg.club.fans.events.relegated, cfg);
    }
  }
}

/** New season: promotions, ageing, contracts, youth, a new calendar and cup, a new board objective. */
export function startNextSeason(state: GameState, cfg: GameConfig = DEFAULT_CONFIG): GameState {
  if (waitingForJob(state)) return state;
  const next: GameState = structuredClone(state);
  // The Champions Cup takes the best four of the top division, before promotions.
  const champions = championsFrom(next, divisionTables(next, cfg)[0]);
  // The manager's season is judged on the finished season (objective, title, promotion, trophies).
  careerSeasonReview(next, cfg);
  promoteAndRelegate(next, cfg);
  next.season++;
  newChronicleSeason(next);
  next.matchday = 1;
  next.fixtures = seasonFixtures(next.worldSeed, next.season, next.divisions, cfg);
  next.lastMatch = null;
  const rng = new Rng(deriveSeed(next.worldSeed, 'offseason', next.season));
  ageing(next, cfg);
  contractsTurnover(next, rng, cfg);
  youthIntake(next, rng, cfg);
  refreshCoachMarket(next, rng, cfg);
  fillFreeAgents(next, rng, cfg);
  ensureSquads(next, rng, cfg);
  trimLedgers(next);
  next.offers = [];
  next.bids = {};
  for (const team of next.teams) {
    for (const c of team.creatures) c.condition.fatigue = 0;
    if (team.id !== next.playerTeamId) team.tactic = aiPrepare(team, cfg, next.difficulty ?? 'normal').tactic;
  }
  startCup(next, cfg);
  startTournaments(next, champions, cfg);
  seasonRequests(next, cfg);
  snapshotSeasonStart(next, cfg);
  pushMessage(next, { kind: 'newSeason' });
  newSeasonObjective(next, cfg);
  seasonOffers(next, cfg);
  checkAmbitions(next, cfg);
  return next;
}
