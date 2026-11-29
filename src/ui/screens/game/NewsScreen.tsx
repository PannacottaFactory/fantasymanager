import { useState } from 'react';
import { UiIcon } from '../../icons/Icon.tsx';
import { compName, divName } from '../../competitions.ts';
import { lastMatchday, playerTeam } from '../../../engine/league/season.ts';
import type { GameState, NewsItem } from '../../../engine/league/types.ts';
import { useT, type Translator, type Vars } from '../../i18n/index.ts';
import type { StringKey } from '../../i18n/strings.ts';
import { useGame } from '../../store/gameStore.ts';
import { Gold, ScreenTitle } from '../../components/common.tsx';

/** Icon of a news item (game-icons, coloured by tone in CSS). */
export function NewsIcon({ kind }: { kind: NewsItem['kind'] }) {
  return (
    <span className={`news-icon n-${kind}`}>
      <UiIcon name={`news-${kind}`} size="1.15em" />
    </span>
  );
}

/**
 * Wording of a news item: the variant of its text (`gaz.<variant>.head|body` for the gazette) and its values.
 * One place for the brief and the gazette, so both always say the same thing.
 */
function wording(tr: Translator, n: NewsItem): { variant: string; brief: StringKey; vars: Vars } {
  const { t, money } = tr;
  switch (n.kind) {
    case 'upset':
      return { variant: n.cup ? 'upsetCup' : 'upset', brief: n.cup ? 'news.upsetCup' : 'news.upset', vars: { winner: n.winner, loser: n.loser } };
    case 'quickKo':
      return { variant: 'quickKo', brief: 'news.quickKo', vars: { winner: n.winner, loser: n.loser, rounds: n.rounds } };
    case 'streak':
      return { variant: 'streak', brief: 'news.streak', vars: { team: n.team, wins: n.wins } };
    case 'leader':
    case 'newcomerLeads':
      return { variant: n.kind, brief: `news.${n.kind}`, vars: { team: n.team, n: n.division + 1, div: divName(t, n.division) } };
    case 'bigTransfer':
      return n.from
        ? { variant: 'bigTransfer', brief: 'news.bigTransfer', vars: { name: n.name, from: n.from, to: n.to, fee: money(n.fee) } }
        : { variant: 'bigTransferFree', brief: 'news.bigTransferFree', vars: { name: n.name, to: n.to, fee: money(n.fee) } };
    case 'starInjury':
      return { variant: 'starInjury', brief: 'news.starInjury', vars: { team: n.team, name: n.name, weeks: tr.weeks(n.weeks) } };
    case 'cupWinner':
      return { variant: 'cupWinner', brief: 'news.cupWinner', vars: { team: n.team, comp: compName(t, n.tournament) } };
    case 'champion': {
      const variant = n.inARow ? 'championDynasty' : n.since ? 'championDrought' : n.first ? 'championFirst' : 'champion';
      return { variant, brief: `news.${variant}` as StringKey, vars: { team: n.team, div: divName(t, n.division), n: n.inARow, since: n.since } };
    }
    case 'promotion':
    case 'relegation':
      return { variant: n.kind, brief: `news.${n.kind}`, vars: { div: divName(t, n.division), teams: n.teams.join(', ') } };
    case 'retirement':
    case 'death':
      return { variant: n.kind, brief: `news.${n.kind}`, vars: { name: n.name, team: n.team } };
    case 'rise':
      return { variant: 'rise', brief: 'news.rise', vars: { team: n.team, div: divName(t, n.division), n: n.inARow } };
    case 'fall':
      return { variant: n.reason === 'holder' ? 'fallHolder' : 'fallDouble', brief: `news.fall.${n.reason}`, vars: { team: n.team, div: divName(t, n.division) } };
    case 'holderStruggles':
      return { variant: 'holderStruggles', brief: 'news.holderStruggles', vars: { team: n.team, div: divName(t, n.division), pos: tr.ordinal(n.position) } };
    case 'titleRace': {
      const level = n.gap === 0;
      return {
        variant: level ? 'titleRaceLevel' : 'titleRace',
        brief: level ? 'news.titleRaceLevel' : 'news.titleRace',
        vars: { a: n.teams[0], b: n.teams[1], div: divName(t, n.division), gap: n.gap, left: n.left },
      };
    }
    case 'pointsRecord':
      return { variant: 'pointsRecord', brief: 'news.pointsRecord', vars: { team: n.team, div: divName(t, n.division), points: n.points, previous: n.previous } };
  }
}

export function newsText(tr: Translator, n: NewsItem): string {
  const w = wording(tr, n);
  return tr.t(w.brief, w.vars);
}

// ——— Gazette ———

/** How much a story deserves the front page (the lead is the heaviest of the week). */
const WEIGHT: Record<NewsItem['kind'], number> = {
  champion: 100,
  pointsRecord: 92,
  titleRace: 88,
  fall: 84,
  rise: 80,
  cupWinner: 76,
  holderStruggles: 72,
  newcomerLeads: 68,
  death: 60,
  upset: 56,
  promotion: 50,
  relegation: 48,
  bigTransfer: 44,
  streak: 36,
  leader: 34,
  starInjury: 30,
  retirement: 24,
  quickKo: 20,
};

/** Stable names a news item mentions (the player's own stories weigh more). */
function teamsOf(n: NewsItem): string[] {
  switch (n.kind) {
    case 'upset':
    case 'quickKo':
      return [n.winner, n.loser];
    case 'bigTransfer':
      return [n.to, ...(n.from ? [n.from] : [])];
    case 'promotion':
    case 'relegation':
    case 'titleRace':
      return n.teams;
    default:
      return [n.team];
  }
}

function weightOf(n: NewsItem, me: string): number {
  let w = WEIGHT[n.kind];
  if (n.kind === 'champion' && (n.inARow || n.since || n.first)) w += 6;
  if (n.kind === 'streak') w += n.wins;
  if ('division' in n) w -= n.division * 2;
  if (teamsOf(n).includes(me)) w += 14;
  return w;
}

interface Issue {
  season: number;
  matchday: number;
  items: NewsItem[];
}

/** One issue per week (news carry the season and the week they were written in), oldest first. */
function issuesOf(game: GameState): Issue[] {
  const out: Issue[] = [];
  for (const n of game.news) {
    const last = out.at(-1);
    if (last && last.season === n.season && last.matchday === n.matchday) last.items.push(n);
    else out.push({ season: n.season, matchday: n.matchday, items: [n] });
  }
  // The week just played made no news: a quiet issue.
  const week = game.matchday - 1;
  if (week >= 1 && game.matchday <= lastMatchday(game)) {
    const newest = out.at(-1);
    if (!newest || newest.season < game.season || newest.matchday < week) out.push({ season: game.season, matchday: week, items: [] });
  }
  return out;
}

function Gazette({ game }: { game: GameState }) {
  const tr = useT();
  const { t } = tr;
  const issues = issuesOf(game);
  const [at, setAt] = useState<number | null>(null);
  if (issues.length === 0) return <div className="muted">{t('news.empty')}</div>;
  const i = Math.min(at ?? issues.length - 1, issues.length - 1);
  const issue = issues[i]!;
  const me = playerTeam(game).name;
  const ranked = issue.items
    .map((n, k) => ({ n, k, w: weightOf(n, me) }))
    .sort((a, b) => b.w - a.w || b.k - a.k)
    .map((x) => x.n);
  const lead = ranked[0];
  const w = lead ? wording(tr, lead) : null;
  const end = issue.matchday > lastMatchday(game);
  return (
    <article className="gazette">
      <header className="gz-mast">
        <UiIcon name="nav-news" size="1.4em" />
        <h3 className="gz-title">{t('gaz.title')}</h3>
        <span className="gz-stepper">
          <button className="btn small ghost" disabled={i <= 0} onClick={() => setAt(i - 1)} aria-label={t('gaz.prev')}>
            ‹
          </button>
          <b>{t(end ? 'gaz.issueEnd' : 'gaz.issue', { season: issue.season, d: issue.matchday })}</b>
          <button className="btn small ghost" disabled={i >= issues.length - 1} onClick={() => setAt(i + 1)} aria-label={t('gaz.next')}>
            ›
          </button>
        </span>
      </header>
      <div className="gz-lead">
        {lead && <NewsIcon kind={lead.kind} />}
        <div className="grow">
          <h4 className="gz-head">{w ? t(`gaz.${w.variant}.head` as StringKey, w.vars) : t('gaz.quiet.head')}</h4>
          <p className="gz-body">
            <Gold>{w ? t(`gaz.${w.variant}.body` as StringKey, w.vars) : t('gaz.quiet.body')}</Gold>
          </p>
        </div>
      </div>
      {ranked.length > 1 && (
        <>
          <h4 className="gz-also">{t('gaz.also')}</h4>
          <ul className="news">
            {ranked.slice(1).map((n) => (
              <li key={n.id}>
                <NewsIcon kind={n.kind} />
                <span className="grow">
                  <Gold>{newsText(tr, n)}</Gold>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  );
}

function Feed({ game }: { game: GameState }) {
  const tr = useT();
  const { t } = tr;
  const items = [...game.news].reverse();
  if (items.length === 0) return <div className="muted">{t('news.empty')}</div>;
  return (
    <ul className="news">
      {items.map((n) => (
        <li key={n.id}>
          <NewsIcon kind={n.kind} />
          <span className="grow">
            <Gold>{newsText(tr, n)}</Gold>
          </span>
          <span className="faint mono news-when">{t('inbox.matchday', { season: n.season, d: n.matchday })}</span>
        </li>
      ))}
    </ul>
  );
}

export function NewsScreen() {
  const { t } = useT();
  const game = useGame((s) => s.game)!;
  const [tab, setTab] = useState<'issue' | 'feed'>('issue');
  return (
    <div className="stack narrow">
      <section className="panel page-head">
        <ScreenTitle icon="nav-news">{t('news.title')}</ScreenTitle>
        <nav className="page-tabs" role="tablist">
          {(
            [
              ['issue', 'nav-news', t('news.tab.issue')],
              ['feed', 'board', t('news.tab.feed')],
            ] as const
          ).map(([id, icon, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`page-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>
              <UiIcon name={icon} /> {label}
            </button>
          ))}
        </nav>
      </section>
      <section className="panel">{tab === 'issue' ? <Gazette game={game} /> : <Feed game={game} />}</section>
    </div>
  );
}
