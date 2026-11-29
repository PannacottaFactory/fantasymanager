/**
 * Support tools for testers: a ring buffer of the latest errors (uncaught errors, rejected promises, console errors and
 * warnings), save files the player can export / import, and a bug report bundling the game, the build, the settings
 * and the errors in one JSON file. A reported bug replays exactly: seed + decisions are in the save.
 */
import type { GameState } from '../../engine/league/types.ts';
import { useGame } from '../store/gameStore.ts';
import { BUILD, BUILD_LABEL } from './buildInfo.ts';

export interface LoggedError {
  at: number;
  kind: 'error' | 'rejection' | 'console.error' | 'console.warn';
  message: string;
  stack?: string;
}

const MAX = 60;
const log: LoggedError[] = [];

function text(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function logError(kind: LoggedError['kind'], message: string, stack?: string) {
  log.push({ at: Date.now(), kind, message: message.slice(0, 2000), stack: stack?.slice(0, 4000) });
  if (log.length > MAX) log.splice(0, log.length - MAX);
}

export function recentErrors(): readonly LoggedError[] {
  return log;
}

let installed = false;
/** Starts recording errors (once, at start-up). */
export function installErrorLog() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => logError('error', e.message || text(e.error), (e.error as Error | undefined)?.stack));
  window.addEventListener('unhandledrejection', (e) => logError('rejection', text(e.reason), (e.reason as Error | undefined)?.stack));
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      logError(`console.${level}`, args.map(text).join(' '), args.find((a): a is Error => a instanceof Error)?.stack);
      original(...args);
    };
  }
}

/** Offers a JSON file to the player (browser download; the desktop build will route it to a save dialog). */
export function downloadJson(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File name safe on every system: « fantasy-manager_iron-wolves_s2w5_2026-11-24.json ». */
export function fileName(kind: string, team?: string, state?: GameState | null): string {
  const slug = (team ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
  const day = new Date().toISOString().slice(0, 10);
  const when = state ? `s${state.season}` : '';
  return ['fantasy-manager', kind, slug, when, day].filter(Boolean).join('_') + '.json';
}

export const SAVE_FILE_KIND = 'fantasy-manager-save';
export const REPORT_FILE_KIND = 'fantasy-manager-report';

/** What an exported save file holds. */
export function saveFile(game: GameState) {
  return { kind: SAVE_FILE_KIND, build: BUILD, exportedAt: new Date().toISOString(), game };
}

/** The game inside an imported file: an exported save, a bug report, or a bare GameState. */
export function gameFromFile(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { kind?: unknown; game?: unknown };
  if ((o.kind === SAVE_FILE_KIND || o.kind === REPORT_FILE_KIND) && o.game) return o.game;
  return 'teams' in o && 'worldSeed' in o ? raw : null;
}

/** Everything that helps to reproduce a problem. `settings` = the viewer's preferences (localStorage `fm.*`). */
export function bugReport(game: GameState | null, slot: string, screen: string) {
  const settings: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('fm.')) settings[k] = localStorage.getItem(k) ?? '';
    }
  } catch {
    /* storage unavailable */
  }
  return {
    kind: REPORT_FILE_KIND,
    build: BUILD,
    reportedAt: new Date().toISOString(),
    screen,
    slot,
    viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
    userAgent: navigator.userAgent,
    settings,
    errors: recentErrors(),
    game,
  };
}

/** Downloads a bug report of the game in play (or of no game, from the start screen). */
export function downloadBugReport() {
  const { game, slot, screen } = useGame.getState();
  const team = game?.teams.find((x) => x.id === game.playerTeamId)?.name;
  downloadJson(fileName('report', team, game), bugReport(game, slot, screen));
}

/** Where testers send their reports. */
export const BUG_REPORT_EMAIL = 'thepannacottafactory@gmail.com';

/**
 * Downloads the bug report, then opens the player's mail app on a prefilled message (always in English: it is read by
 * the developers). A `mailto:` link cannot attach a file: the body asks the player to attach the report just downloaded.
 */
export function reportBugByMail() {
  downloadBugReport();
  const subject = `Fantasy Manager bug report (${BUILD_LABEL})`;
  const body = [
    'What happened:',
    '',
    '',
    'What were you doing just before:',
    '',
    '',
    'Please attach the report file that has just been downloaded (fantasy-manager_report_...json).',
  ].join('\n');
  const href = `mailto:${BUG_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  setTimeout(() => (window.location.href = href), 400);
}
