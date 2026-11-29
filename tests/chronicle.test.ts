import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/data/config/index.ts';
import { championStory, movementStories, newcomerLead, newChronicleSeason, pointsRecords, weeklyStories } from '../src/engine/league/chronicle.ts';
import { divisionTables } from '../src/engine/league/news.ts';
import { newGame, playMatchday, seasonOver, startNextSeason } from '../src/engine/league/season.ts';
import type { ChronicleSeason, GameState, StandingRow } from '../src/engine/league/types.ts';

const game = (seed = 'chronicle') => newGame({ seed, teamName: 'Test', lang: 'en' });

/** A remembered season where `order` lists each division's final table. */
const past = (season: number, tables: string[][], top = tables.map(() => 30)): ChronicleSeason => ({ season, tables, top });

/** Current divisions of a game, as a remembered table. */
const divs = (g: GameState) => g.divisions.map((d) => [...d]);

describe('league chronicle', () => {
  it('remembers every finished season and tells the champions as data', () => {
    let g = game();
    while (!seasonOver(g)) g = playMatchday(g);
    expect(g.chronicle!.seasons).toHaveLength(1);
    const s1 = g.chronicle!.seasons[0]!;
    expect(s1.season).toBe(1);
    expect(s1.tables.map((t) => t.length)).toEqual(g.divisions.map((d) => d.length));
    const tables = divisionTables(g);
    expect(s1.tables.map((t) => t[0])).toEqual(tables.map((t) => t[0]!.teamId));
    expect(s1.top).toEqual(tables.map((t) => t[0]!.points));
    expect(g.news.filter((n) => n.kind === 'champion')).toHaveLength(4);
    g = startNextSeason(g);
    expect(g.season).toBe(2);
    expect(g.chronicle!.told.every((k) => k.startsWith('2:'))).toBe(true);
  });

  it('a champion in a row is a dynasty, after a long wait a drought, never before a first title', () => {
    const g = game();
    const champ = g.divisions[0]![0]!;
    const other = g.divisions[0]![1]!;
    const d0 = divs(g);
    const withTop = (id: string) => [[id, ...d0[0]!.filter((x) => x !== id)], ...d0.slice(1)];
    g.season = 6;
    g.chronicle = { seasons: [past(1, withTop(champ)), past(2, withTop(other)), past(4, withTop(champ)), past(5, withTop(champ))], told: [] };
    expect(championStory(g, 0, champ)).toEqual({ inARow: 3 });
    g.chronicle.seasons = [past(1, withTop(champ)), past(2, withTop(other)), past(3, withTop(other)), past(4, withTop(other)), past(5, withTop(other))];
    expect(championStory(g, 0, champ)).toEqual({ since: 1 });
    // Never champion, with enough memory: a first title; with too little memory: nothing said.
    const fresh = d0[0]![5]!;
    expect(championStory(g, 0, fresh)).toEqual({ first: true });
    g.chronicle.seasons = g.chronicle.seasons.slice(-2);
    expect(championStory(g, 0, fresh)).toEqual({});
  });

  it('two promotions in a row are a rise; a champion or a second relegation going down is a fall', () => {
    const g = game();
    const [d0, d1, d2, d3] = divs(g) as [string[], string[], string[], string[]];
    const climber = d1[0]!; // in D2 this season, was in D3 last season and D4 before: going up to D1
    const holder = d0[9]!; // D1 champion last season, relegated now
    const sinker = d1[9]!; // in D2 this season after a relegation from D1 last season, relegated again
    g.season = 3;
    const s1 = [d0, d1.filter((x) => x !== climber), d2, [climber, ...d3]];
    const s2 = [
      [holder, ...d0.filter((x) => x !== holder && x !== sinker)].concat(sinker),
      d1.filter((x) => x !== climber && x !== sinker),
      [climber, ...d2],
      d3,
    ];
    g.chronicle = { seasons: [past(1, s1), past(2, s2)], told: [] };
    const stories = movementStories(g, 0, [climber], [holder, sinker]);
    const name = (id: string) => g.teams.find((t) => t.id === id)!.name;
    expect(stories).toContainEqual({ kind: 'rise', team: name(climber), division: 0, inARow: 3 });
    expect(stories).toContainEqual({ kind: 'fall', team: name(holder), division: 1, reason: 'holder' });
    // Going down from D1 after a season in D1: no story.
    expect(stories.filter((s) => s.kind === 'fall')).toHaveLength(1);
    // Going down from D2 after a season in D1: a second relegation in a row.
    const lower = movementStories(g, 1, [], [sinker]);
    expect(lower).toEqual([{ kind: 'fall', team: name(sinker), division: 2, reason: 'double' }]);
  });

  it('a promoted leader is told once a season', () => {
    const g = game();
    const d = divs(g);
    const newcomer = g.divisions[0]![0]!;
    g.season = 2;
    g.chronicle = { seasons: [past(1, [d[0]!.filter((x) => x !== newcomer), [newcomer, ...d[1]!], d[2]!, d[3]!])], told: [] };
    expect(newcomerLead(g, 0, newcomer)).toBe(true);
    expect(newcomerLead(g, 0, newcomer)).toBe(false);
    expect(newcomerLead(g, 0, g.divisions[0]![1]!)).toBe(false);
    g.season = 3;
    newChronicleSeason(g);
    expect(g.chronicle.told).toEqual([]);
  });

  it('the holder in the relegation places and a close race with three matchdays left', () => {
    const g = game();
    const d = divs(g);
    const holder = d[0]![0]!;
    g.season = 2;
    g.chronicle = { seasons: [past(1, d)], told: [] };
    const row = (teamId: string, points: number): StandingRow => ({
      teamId, played: 10, koWins: 0, pointsWins: 0, pointsLosses: 0, koLosses: 0, points, scoreFor: 0, scoreAgainst: 0, kosFor: 0, kosAgainst: 0, form: [],
    });
    const tables = g.divisions.map((ids, k) => ids.map((id, i) => row(id, 40 - i * 3 - (k === 0 && id === holder ? 100 : 0))));
    tables[0]!.sort((a, b) => b.points - a.points);
    const last = DEFAULT_CONFIG.league.legs * (DEFAULT_CONFIG.league.teams - 1);
    g.matchday = last - DEFAULT_CONFIG.club.news.chronicle.raceLeft;
    const stories = weeklyStories(g, tables);
    expect(stories.filter((s) => s.kind === 'holderStruggles')).toHaveLength(1);
    expect(stories.filter((s) => s.kind === 'titleRace')).toHaveLength(4);
    // Told once a season.
    expect(weeklyStories(g, tables).filter((s) => s.kind === 'holderStruggles')).toHaveLength(0);
    g.matchday--;
    expect(weeklyStories(g, tables).filter((s) => s.kind === 'titleRace')).toHaveLength(0);
  });

  it('a points record needs a few seasons of memory', () => {
    const g = game();
    const d = divs(g);
    g.season = 5;
    const tables = divisionTables(g).map((t) => t.map((r) => ({ ...r, points: 0 })));
    tables[2]![0]!.points = 50;
    g.chronicle = { seasons: [1, 2, 3, 4].map((s) => past(s, d, [40, 40, 40, 40])), told: [] };
    expect(pointsRecords(g, tables)).toEqual([{ kind: 'pointsRecord', team: g.teams.find((t) => t.id === tables[2]![0]!.teamId)!.name, division: 2, points: 50, previous: 40 }]);
    g.chronicle.seasons = g.chronicle.seasons.slice(-2);
    expect(pointsRecords(g, tables)).toEqual([]);
  });
});
