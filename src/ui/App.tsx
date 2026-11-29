import { weekText } from './season.ts';
import { AfterMatchTraining, sessionsReady } from './screens/game/TrainingSession.tsx';
import { MatchProgress } from './screens/game/GrowthReel.tsx';
import { StableCrest } from './components/TeamCrest.tsx';
import { useEffect, useRef, useState } from 'react';
import { ICON_VIEWBOX, SPECIES_ICONS } from './icons/gameIcons.ts';
import { cupDue, playerDivision, playerFixture, playerTeam, seasonOver, standings } from '../engine/league/season.ts';
import { divName } from './competitions.ts';
import { defaultCrest } from '../engine/team/crest.ts';
import type { GameState } from '../engine/league/types.ts';
import type { Screen } from './store/gameStore.ts';
import type { StringKey } from './i18n/strings.ts';
import { NewsTicker } from './components/NewsTicker.tsx';
import { compName, roundKey } from './competitions.ts';
import { TEXT_SCALE, useSettings, useT } from './i18n/index.ts';
import { ArenaScreen } from './screens/arena/ArenaScreen.tsx';
import { ReportView } from './screens/arena/ReportView.tsx';
import { InboxScreen } from './screens/game/InboxScreen.tsx';
import { LeagueScreen } from './screens/game/LeagueScreen.tsx';
import { MatchScreen } from './screens/game/MatchScreen.tsx';
import { SquadScreen } from './screens/game/SquadScreen.tsx';
import { StartScreen } from './screens/game/StartScreen.tsx';
import { TacticsScreen } from './screens/game/TacticsScreen.tsx';
import { GameSheet } from './screens/game/CreatureSheet.tsx';
import { IntroModal } from './screens/game/IntroModal.tsx';
import { WeekRecap } from './screens/game/WeekRecap.tsx';
import { ScoutReveal } from './screens/game/ScoutReveal.tsx';
import { SigningReveal } from './screens/game/SigningReveal.tsx';
import { ContractTalks } from './screens/game/ContractTalks.tsx';
import { BoardMeeting } from './screens/game/Board.tsx';
import { JobCentre } from './screens/game/Career.tsx';
import { SeasonRibbon } from './components/SeasonRibbon.tsx';
import { ReputationChip } from './components/Reputation.tsx';
import { DashboardScreen } from './screens/game/DashboardScreen.tsx';
import { useFirstStepsTracker } from './tutorial/FirstSteps.tsx';
import { FxLayer } from './fx/FxLayer.tsx';
import { Embers } from './fx/Embers.tsx';
import { RecruitScreen } from './screens/game/RecruitScreen.tsx';
import { FinancesScreen } from './screens/game/FinancesScreen.tsx';
import { FacilitiesScreen } from './screens/game/FacilitiesScreen.tsx';
import { CareerScreen } from './screens/game/CareerScreen.tsx';
import { PantheonScreen } from './screens/game/PantheonScreen.tsx';
import { NewsScreen } from './screens/game/NewsScreen.tsx';
import { StaffScreen } from './screens/game/StaffScreen.tsx';
import { TrainingScreen } from './screens/game/TrainingScreen.tsx';
import { useGame } from './store/gameStore.ts';
import { NavBar, SideNav } from './components/NavBar.tsx';
import { SettingsMenu } from './components/SettingsMenu.tsx';
import { UiIcon } from './icons/Icon.tsx';
import { reportBugByMail } from './support/diagnostics.ts';
import { DevTools } from './dev/DevTools.tsx';
import { HelpScreen } from './screens/HelpScreen.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LiveMatch } from './screens/arena/LiveMatch.tsx';
import { EncyclopediaScreen } from './screens/EncyclopediaScreen.tsx';
import { TutorialOverlay } from './tutorial/TutorialOverlay.tsx';
import { RollingMoney } from './components/common.tsx';
import { centreOf, fxLayer } from './fx/FxLayer.tsx';
import { Celebrations } from './fx/Celebrations.tsx';
import { play, unlockAudio } from './sound/sfx.ts';

/** The treasury in the top bar: rolls to its new value; coins fly in when money comes, a red tick when it goes. */
/** Top-bar status in a midweek: the player's competition and round, or just "midweek". */
function midweekLabel(t: ReturnType<typeof useT>['t'], game: GameState): string {
  const f = playerFixture(game);
  if (!f?.competition) return t('status.midweek');
  const rounds = f.tournamentId ? (game.tournaments.find((x) => x.id === f.tournamentId)?.rounds ?? 1) : game.cup.rounds;
  return `${compName(t, f.tournamentId)} · ${t(roundKey(f.round ?? 0, rounds))}`;
}

function BalanceChip({ balance, worldSeed }: { balance: number; worldSeed: string }) {
  const { t, money } = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const prev = useRef<{ seed: string; v: number } | null>(null);
  const [delta, setDelta] = useState<{ v: number; n: number } | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = { seed: worldSeed, v: balance };
    if (!p || p.seed !== worldSeed || p.v === balance) return;
    const d = balance - p.v;
    setDelta({ v: d, n: Date.now() });
    const to = centreOf(ref.current);
    if (d > 0) play('coin');
    if (d > 0 && to) fxLayer()?.coins({ x: window.innerWidth / 2, y: window.innerHeight * 0.45 }, to, Math.min(14, 4 + Math.round(Math.log10(d + 1) * 2.5)));
  }, [balance, worldSeed]);
  return (
    <button ref={ref} className={`balance ${balance < 0 ? 'neg' : ''}`} title={t('topbar.balance')} onClick={() => useGame.getState().setScreen('finances')}>
      <RollingMoney v={balance} compact />
      {delta && (
        <span key={delta.n} className={`balance-delta ${delta.v > 0 ? 'up' : 'down'}`} aria-hidden="true">
          {delta.v > 0 ? '+' : '−'}
          {money(Math.abs(delta.v), true)}
        </span>
      )}
    </button>
  );
}

/** Test-build notice and bug-report button (top bar): downloads the report and opens a prefilled e-mail. */
function TestBuildNotice() {
  const { t } = useT();
  return (
    <div className="test-notice">
      <span className="chip mixed" title={t('test.notice.hint')}>
        {t('test.notice')}
      </span>
      <button
        className="btn small"
        title={t('test.bug.hint')}
        onClick={reportBugByMail}
      >
        <UiIcon name="bug-report" size="1.1em" /> {t('test.bug')}
      </button>
    </div>
  );
}

/** What the top-bar button will do, in words (label and tooltip). */
function continueLabel(t: (k: StringKey) => string, game: GameState, match: { phase: string } | null): { label: string; title: string } {
  if (seasonOver(game)) return { label: t('continue.nextSeason'), title: t('continue.title') };
  if (match && match.phase !== 'report') return { label: t('continue.back'), title: t('continue.nextTitle') };
  if (playerFixture(game)) return { label: t('continue.next'), title: t('continue.nextTitle') };
  // No match of ours left this week (out of that cup, say): the other ties are played and the week ends, no match opens.
  if (cupDue(game)) return { label: t('continue.finishWeek'), title: t('continue.finishWeekTitle') };
  return { label: t('continue.week'), title: t('continue.weekTitle') };
}

function ContinueButton() {
  const { t } = useT();
  const game = useGame((s) => s.game);
  const match = useGame((s) => s.match);
  if (!game) return null;
  const over = seasonOver(game);
  const action = continueLabel(t, game, match);
  const onClick = () => {
    const st = useGame.getState();
    if (match && match.phase !== 'report') return st.setScreen('match');
    if (match) st.closeMatch();
    st.continueGame();
  };
  const club = game.clubs[game.playerTeamId];
  return (
    <div className="continue" data-tip="continue">
      {club && (
        <BalanceChip balance={club.balance} worldSeed={game.worldSeed} />
      )}
      <ReputationChip game={game} />
      <span className="muted status">
        {over
          ? t('status.seasonOver', { season: game.season })
          : cupDue(game)
            ? t('status.cup', { season: game.season, round: midweekLabel(t, game) })
            : t('status.season', { season: game.season, w: weekText(t, game) })}
      </span>
      <button className="btn primary" onClick={onClick} title={action.title}>
        {action.label} ▶
      </button>
    </div>
  );
}

/** The stable's identity in the top bar beside the title (side layout): crest, name, league and position. */
function ClubIdentity({ game }: { game: GameState }) {
  const tr = useT();
  const team = playerTeam(game);
  const d = playerDivision(game);
  const pos = standings(game, d).findIndex((r) => r.teamId === team.id) + 1;
  return (
    <button className="club-id" onClick={() => useGame.getState().setScreen('dashboard')} title={team.name}>
      <StableCrest team={team} size={30} />
      <span className="club-id-text side-label">
        <b>{team.name}</b>
        <small>
          {divName(tr.t, d)}
          {pos > 0 && ` · ${tr.ordinal(pos)}`}
        </small>
      </span>
    </button>
  );
}

export function App() {
  const { t } = useT();
  const { lang, theme, textSize, effects, layout, retro, retroFont, colorblind, readFont } = useSettings();
  const { ready, game, screen, viewing, saveError, replaying, intro, launch } = useGame();
  useFirstStepsTracker();
  const { init, setScreen, viewReport } = useGame.getState();
  const [newGameOpen, setNewGameOpen] = useState(false);
  const unread = game?.inbox.filter((m) => !m.read).length ?? 0;
  // Every screen follows the chosen layout, the start screen too (without a game, only the tools can be opened).
  const side = layout === 'side';
  const inGame = !!game && !launch && !newGameOpen;
  const navProps = {
    // Without a game in front of us, only the tools can be the current screen.
    screen: newGameOpen || launch || !game ? (screen === 'encyclopedia' || screen === 'arena' ? screen : null) : screen,
    hasGame: !!game,
    badges: { inbox: unread, squad: game ? playerTeam(game).creatures.reduce((s, c) => s + (c.growth?.freePoints ?? 0), 0) : 0, training: game ? sessionsReady(game) : 0 },
    onSelect: (id: Screen) => {
      setNewGameOpen(false);
      setScreen(id);
    },
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  // Sound: the audio starts with the first gesture; every button answers with a soft click.
  useEffect(() => {
    const down = () => unlockAudio();
    const click = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest('button, [role=menuitem], select, a');
      if (!el || (el as HTMLButtonElement).disabled) return;
      play(el.matches('.nav-tab[aria-haspopup], .settings-btn') ? 'open' : 'click');
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('click', click, true);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.effects = effects;
  }, [effects]);
  useEffect(() => {
    document.documentElement.dataset.retro = retro;
  }, [retro]);
  useEffect(() => {
    document.documentElement.dataset.retroFont = retroFont;
  }, [retroFont]);
  useEffect(() => {
    document.documentElement.dataset.cvd = colorblind;
  }, [colorblind]);
  useEffect(() => {
    document.documentElement.dataset.readFont = readFont;
  }, [readFont]);
  useEffect(() => {
    document.documentElement.style.setProperty('--text-scale', String(TEXT_SCALE[textSize]));
  }, [textSize]);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t('app.title');
  }, [lang, t]);
  useEffect(() => {
    void init();
  }, [init]);

  let content;
  if (!ready) content = <div className="muted">{t('start.loading')}</div>;
  else if (replaying)
    content = (
      <div className="stack">
        <section className="panel row wrap" style={{ gap: 10 }}>
          <b>{t('replay.title', { home: replaying.setup.teams[0].name, away: replaying.setup.teams[1].name })}</b>
          <span className="muted">{t('replay.when', { s: replaying.season, d: replaying.matchday })}</span>
          <span className="spacer" />
          <button className="btn" onClick={() => useGame.getState().stopReplay()}>
            {t('match.back')}
          </button>
        </section>
        <LiveMatch key={replaying.fixtureId} setup={replaying.setup} playerControls={false} replay={replaying.decisions} onFinish={(r) => useGame.setState({ replaying: null, viewing: r })} />
      </div>
    );
  else if (viewing)
    content = (
      <ReportView
        result={viewing}
        actions={
          <button className="btn primary" onClick={() => viewReport(null)}>
            {t('match.back')}
          </button>
        }
      />
    );
  else if (screen === 'help') content = <HelpScreen />;
  else if (screen === 'encyclopedia') content = <EncyclopediaScreen />;
  else if (screen === 'arena') content = <ArenaScreen />;
  else if (!game || newGameOpen || launch) content = <StartScreen onCancel={game && newGameOpen ? () => setNewGameOpen(false) : undefined} onCreated={() => setNewGameOpen(false)} />;
  else if (screen === 'squad') content = <SquadScreen />;
  else if (screen === 'tactics') content = <TacticsScreen />;
  else if (screen === 'league') content = <LeagueScreen />;
  else if (screen === 'recruit') content = <RecruitScreen />;
  else if (screen === 'finances') content = <FinancesScreen />;
  else if (screen === 'training') content = <TrainingScreen />;
  else if (screen === 'staff') content = <StaffScreen />;
  else if (screen === 'facilities') content = <FacilitiesScreen />;
  else if (screen === 'career') content = <CareerScreen />;
  else if (screen === 'pantheon') content = <PantheonScreen />;
  else if (screen === 'news') content = <NewsScreen />;
  else if (screen === 'match') content = <MatchScreen />;
  else if (screen === 'inbox') content = <InboxScreen />;
  else content = <DashboardScreen />;

  return (
    <div
      className={`app ${side ? 'layout-side' : ''}`}
      style={side && inGame && game ? { ['--club' as string]: (playerTeam(game).crest ?? defaultCrest(game.playerTeamId)).field[0] } : undefined}
    >
      <header className="topbar">
        <button className="brand" onClick={() => (game ? useGame.getState().openLaunch() : setScreen('dashboard'))} title={t('start.slots')}>
          <svg className="brand-icon" width="30" height="30" viewBox={ICON_VIEWBOX} aria-hidden="true" dangerouslySetInnerHTML={{ __html: SPECIES_ICONS.dragon! }} />
          <div>
            <h1>{t('app.title')}</h1>
            <small className="brand-team">
              {game && <StableCrest team={playerTeam(game)} size={14} />} {game ? playerTeam(game).name : t('app.subtitle')}
            </small>
          </div>
        </button>
        {side && inGame && game && <ClubIdentity game={game} />}
        {!side && <NavBar {...navProps} />}
        {side && <span className="spacer" />}
        {!launch && <ContinueButton />}
        {import.meta.env.DEV && <DevTools />}
        <TestBuildNotice />
        <SettingsMenu />
        <button className={`btn small ghost help-btn ${screen === 'help' ? 'active' : ''}`} data-tip="help-btn" title={t('help.btn')} aria-label={t('help.btn')} onClick={() => setScreen('help')}>
          ?
        </button>
      </header>
      <div className="under-bar">
        {game && !launch && !newGameOpen && screen !== 'arena' && screen !== 'encyclopedia' && screen !== 'help' && <SeasonRibbon game={game} />}
        {saveError && <div className="save-error">{t('save.failed')}</div>}
      </div>
      {side && <SideNav {...navProps} />}
      <main className="main">
        <ErrorBoundary key={`${screen}-${viewing ? 'report' : ''}-${replaying ? 'replay' : ''}`}>
          <div className="screen-enter">{content}</div>
        </ErrorBoundary>
      </main>
      {game && !newGameOpen && screen !== 'arena' && screen !== 'encyclopedia' && (
        <ErrorBoundary onReset={() => useGame.getState().openSheet(null)}>
          <GameSheet />
        </ErrorBoundary>
      )}
      {game && !newGameOpen && <IntroModal />}
      {game && !newGameOpen && !launch && <MatchProgress />}
      {game && !newGameOpen && !launch && <AfterMatchTraining />}
      {game && !newGameOpen && !launch && <WeekRecap />}
      {game && !newGameOpen && !launch && <ScoutReveal />}
      {game && !newGameOpen && !launch && <BoardMeeting />}
      {game && !newGameOpen && !launch && <SigningReveal />}
      {game && !newGameOpen && !launch && <ContractTalks />}
      {game && !newGameOpen && !launch && <JobCentre />}
      {game && !launch && !newGameOpen && <NewsTicker />}
      <Embers />
      <FxLayer />
      <Celebrations />
      <TutorialOverlay active={!!game && !newGameOpen && !launch && ready && !viewing && !intro} />
    </div>
  );
}
