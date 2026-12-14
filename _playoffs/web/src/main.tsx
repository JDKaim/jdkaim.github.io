import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { ago, currentMatchupOf, pct, pts, roundName, setFollow, useFollow, useLeague, useRoute, type LeagueState } from './lib';
import { ShareButton, TeamLogo } from './components';
import { useState } from 'preact/hooks';
import { Odds } from './pages/Odds';
import { Toilet } from './pages/Toilet';
import { Game } from './pages/Game';
import { TeamPage } from './pages/TeamPage';
import { WhatIf } from './pages/WhatIf';
import { NflGamePage, NflGames } from './pages/Nfl';
import { PlayerPage } from './pages/Player';
import { BigPlaysPage } from './pages/BigPlays';
import { Accuracy } from './pages/Accuracy';
import { Season } from './pages/Season';
import { WeekPage } from './pages/Week';
import { NextGame, Spreads } from './pages/Spreads';
import { Teams } from './pages/Teams';
import { Live } from './pages/Live';
import { Race } from './pages/Race';
import './styles.css';

const MIN = 60_000;
/**
 * Data goes stale after 20 minutes during NFL games (it's republished every 5) and two and a half hours otherwise
 * (republished hourly then);
 * once the season is decided it's republished daily.
 */
function stale(s: LeagueState) {
  const now = Date.now();
  if (s.seasonOver) return now - s.updatedAt > 26 * 60 * MIN;
  const inGame = (s.gameWindows ?? []).some(([a, b]) => now >= a - 30 * MIN && now <= b + 90 * MIN);
  return now - s.updatedAt > (inGame ? 20 : 150) * MIN;
}

function App() {
  const { state: s, history, error } = useLeague();
  const route = useRoute();
  const tab = route[0] ?? '';
  // Shared links to one item in a list (#/plays/<slug>, #/season/trades/<slug>): scroll to it and flash it.
  const focus = (tab === 'plays' && route[1]) || (tab === 'season' && route[1] !== 'calc' && route[2]) || '';
  useEffect(() => {
    if (!/^[a-z0-9-]{1,80}$/.test(focus)) return;
    let tries = 0;
    const id = setInterval(() => {
      const btn = document.querySelector(`[data-share="${focus}"]`);
      if (!btn && ++tries < 40) return;
      clearInterval(id);
      const el = btn?.closest('tr, li, .card, .bp-item, [class*="-row"], [class*="-item"], [class*="-call"]') ?? btn;
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      (btn as HTMLElement | null)?.focus({ preventScroll: true });
      el.classList.add('share-focus');
      setTimeout(() => el.classList.remove('share-focus'), 3000);
    }, 150);
    return () => clearInterval(id);
  }, [focus, !!s]);

  let body;
  if (!s) {
    body = error ? <div class="loading">Couldn't load the league right now ({error}). Retrying…</div> : <div class="loading"><div class="spinner" />Loading the league…</div>;
  } else if (tab === 'odds') body = <Odds s={s} history={history} />;
  else if (tab === 'toilet') body = <Toilet s={s} history={history} />;
  else if (tab === 'whatif') body = <WhatIf s={s} />;
  else if (tab === 'spreads') body = <Spreads s={s} />;
  else if (tab === 'next' && route[1]) body = <NextGame s={s} slotKey={route[1]} />;
  else if (tab === 'plays') body = <BigPlaysPage s={s} history={history} />;
  else if (tab === 'accuracy') body = <Accuracy s={s} />;
  else if (tab === 'season') body = <Season s={s} tab={route[1]} rest={route.slice(2)} />;
  else if (tab === 'recap') body = <WeekPage s={s} week={route[1] ? Number(route[1]) : undefined} />;
  else if (tab === 'nfl' && route[1]) body = <NflGamePage s={s} id={Number(route[1])} />;
  else if (tab === 'nfl') body = <NflGames s={s} />;
  else if (tab === 'game' && route[1]) body = <Game s={s} history={history} id={route[1]} week={route[2] ? Number(route[2]) : undefined} />;
  else if (tab === 'week') body = <WeekPage s={s} week={route[1] ? Number(route[1]) : undefined} />;
  else if (tab === 'player' && route[1]) body = <PlayerPage s={s} id={Number(route[1])} sp={route[2] ? Number(route[2]) : undefined} />;
  else if (tab === 'team' && route[1]) body = <TeamPage s={s} history={history} id={Number(route[1])} />;
  else if (tab === 'race') body = <Race s={s} history={history} />;
  else if (tab === 'teams') body = <Teams s={s} view={route[1]} />;
  else body = <Live s={s} history={history} />;

  const section = sectionOf(route, s);
  const you = useFollow();
  const [picking, setPicking] = useState(false);
  const yourTeam = s?.teams.find((t) => t.id === you);
  const chips = CHIPS[section];
  const chipOn = chips.find((c) => c.match(route))?.href;

  return (
    <>
      <header class="top">
        <div class="top-in">
          <a class="brand" href="#/">LUNCH LADS <span>PLAYOFFS</span></a>
          <nav class="topnav" aria-label="Sections">
            {SECTIONS.map((x) => <a key={x.key} href={x.href} class={section === x.key ? 'on' : ''}>{x.label}</a>)}
          </nav>
          {s && (
            <div class="top-status" title={new Date(s.updatedAt).toLocaleString()}>
              {s.liveNow && <span class="live-dot">● Live</span>}
              <span class="muted st-long">{roundName(s)} · updated {ago(s.updatedAt)}</span><span class="muted st-short">updated {ago(s.updatedAt)}</span>
            </div>
          )}
          {s && (
            <button class={`follow ${yourTeam ? 'on' : ''}`} onClick={() => setPicking(true)} aria-label={yourTeam ? `Following ${yourTeam.name}. Change team` : 'Follow a team'}>
              {yourTeam ? <><TeamLogo team={yourTeam} size={28} /><span class="lbl">Following <b>{yourTeam.name}</b></span></> : <span class="lbl-none">★ Follow a team</span>}
            </button>
          )}
        </div>
      </header>
      {s && <PinnedBar s={s} you={you} route={route} where="top" />}
      <main class="main">
        {s && stale(s) && (
          <div class="stale-banner">Live updates are paused: the last successful refresh was {ago(s.updatedAt)}. Odds and scores may be out of date.</div>
        )}
        {chipOn && (
          <div class="chips" role="tablist">
            {chips.map((c) => <a key={c.href} href={c.href} class={c.href === chipOn ? 'on' : ''} ref={(el) => { if (el && c.href === chipOn) { const box = el.parentElement!; box.scrollLeft = Math.max(0, el.offsetLeft - box.offsetLeft - 16); } }}>{c.label}</a>)}
          </div>
        )}
        {body}
      </main>
      <footer class="footer muted small">
        Data from ESPN Fantasy and NFL play-by-play, refreshed every 5 minutes during games and hourly otherwise. Odds are simulations for fun, not financial advice. <a href="#/accuracy">How accurate are we?</a>
      </footer>
      {s && (DETAIL.has(route[0]) ? <DetailBar s={s} you={you} route={route} /> : <PinnedBar s={s} you={you} route={route} where="bottom" />)}
      {s && picking && <FollowPicker s={s} you={you} close={() => setPicking(false)} />}
      <nav class="tabbar" aria-label="Sections">
        {SECTIONS.map((x) => (
          <a key={x.key} href={x.href} class={section === x.key ? 'on' : ''}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{ICON[x.key]}</svg>{x.label}
          </a>
        ))}
      </nav>
    </>
  );
}

/** The followed team's game, pinned above the tab bar on phones and under the header on desktop. Hidden on that
 * game's own page and the team's page (they're already showing it), and on desktop Live (the game card is right there). */
function PinnedBar({ s, you, route, where }: { s: LeagueState; you: number | null; route: string[]; where: 'top' | 'bottom' }) {
  const m = currentMatchupOf(s, you);
  if (!m || you == null || m.awayId == null) return null;
  if ((route[0] === 'game' && route[1] === m.id && !route[2]) || (route[0] === 'team' && Number(route[1]) === you)) return null;
  const home = m.homeId === you, opp = s.teams.find((t) => t.id === (home ? m.awayId : m.homeId)), me = s.teams.find((t) => t.id === you);
  const my = home ? m.homePoints : m.awayPoints, th = home ? m.awayPoints : m.homePoints;
  const wp = m.homeWinProb == null ? null : home ? m.homeWinProb : 1 - m.homeWinProb;
  const state = m.status === 'final' ? (my > th ? 'Won' : my < th ? 'Lost' : 'Tied') : m.status === 'live' ? 'Live' : 'Up next';
  return (
    <a class={`pinned ${where} ${!route[0] ? 'on-live' : ''}`} href={`#/game/${m.id}`}>
      <TeamLogo team={me} size={30} />
      <span class="pn-t"><b>{me?.name}</b><span>{m.status === 'live' ? <span class="live-dot">●</span> : null} {state} · {m.label}</span></span>
      <span class="pn-s num">{m.status === 'upcoming' ? `vs ${opp?.abbrev ?? ''}` : `${pts(my)}–${pts(th)}`}{wp != null && m.status !== 'final' && <small>{pct(wp)} to win</small>}</span>
      <TeamLogo team={opp} size={26} />
    </a>
  );
}

const DETAIL = new Set(['game', 'team', 'player']);

/** Phones, on game/team/player pages: one bar with Back, your game's score (when it isn't this page) and Share. */
function DetailBar({ s, you, route }: { s: LeagueState; you: number | null; route: string[] }) {
  const [kind, id, wk] = route;
  const week = wk ? Number(wk) : null;
  const past = week != null && week < s.currentScoringPeriod;
  const slug = kind === 'game' ? (past ? `result-${id.toLowerCase()}` : `game-${id}`) : kind === 'team' ? `team-${id}` : `player-${Math.abs(Number(id))}`;
  const fallback = kind === 'team' ? '#/teams' : past ? `#/week/${week}` : '#/';
  const back = (e: Event) => { if (history.length > 1) { e.preventDefault(); history.back(); } };
  const m = currentMatchupOf(s, you);
  const showMine = m && you != null && m.awayId != null && !(kind === 'game' && id === m.id && !wk) && !(kind === 'team' && Number(id) === you);
  let mine = null;
  if (showMine) {
    const home = m!.homeId === you, my = home ? m!.homePoints : m!.awayPoints, th = home ? m!.awayPoints : m!.homePoints;
    const me = s.teams.find((t) => t.id === you);
    mine = <a class="db-mine" href={`#/game/${m!.id}`}><TeamLogo team={me} size={22} /><span class="num">{m!.status === 'upcoming' ? 'Up next' : `${pts(my)}–${pts(th)}`}</span></a>;
  }
  return (
    <div class="detailbar">
      <a class="db-back" href={fallback} onClick={back}>‹ Back</a>
      {mine ?? <span />}
      <ShareButton slug={slug} />
    </div>
  );
}

function FollowPicker({ s, you, close }: { s: LeagueState; you: number | null; close: () => void }) {
  const pick = (id: number | null) => { setFollow(id); close(); };
  return (
    <div class="picker-bg" onClick={close}>
      <div class="picker" role="dialog" aria-label="Follow a team" onClick={(e) => e.stopPropagation()}>
        <div class="picker-h"><b>Follow a team</b><button onClick={close} aria-label="Close">✕</button></div>
        <p class="muted small">Your team's game stays pinned and it's highlighted in green everywhere. Saved on this device only.</p>
        <div class="picker-list">
          {[...s.teams].sort((a, b) => a.seed - b.seed).map((t) => (
            <button key={t.id} class={t.id === you ? 'on' : ''} onClick={() => pick(t.id)}>
              <TeamLogo team={t} size={30} /><span>{t.name}</span><small class="muted">#{t.seed}</small>
            </button>
          ))}
        </div>
        {you != null && <button class="picker-none" onClick={() => pick(null)}>Stop following</button>}
      </div>
    </div>
  );
}

type Section = 'live' | 'race' | 'teams' | 'history';
const SECTIONS: { key: Section; label: string; href: string }[] = [
  { key: 'live', label: 'Live', href: '#/' },
  { key: 'race', label: 'Race', href: '#/race' },
  { key: 'teams', label: 'Teams', href: '#/teams' },
  { key: 'history', label: 'History', href: '#/week' },
];
const ICON: Record<Section, preact.JSX.Element> = {
  live: <><circle cx="12" cy="12" r="3" fill="currentColor" /><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></>,
  race: <path d="M7 4h10v4a5 5 0 0 1-10 0V4zM4 5h3v2a3 3 0 0 1-3-2zM20 5h-3v2a3 3 0 0 0 3-2zM12 13v4M8 20h8M10 17h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />,
  teams: <><circle cx="9" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8" /><circle cx="17" cy="9" r="2.6" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M15 14.2c3.4-.6 6 1.4 6 4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></>,
  history: <><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6M4 4v4.6h4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /><path d="M12 8v4.5l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></>,
};
type Chip = { label: string; href: string; match: (r: string[]) => boolean };
const CHIPS: Record<Section, Chip[]> = {
  live: [
    { label: 'Games', href: '#/', match: (r) => !r[0] },
    { label: 'Big plays', href: '#/plays', match: (r) => r[0] === 'plays' },
    { label: 'NFL slate', href: '#/nfl', match: (r) => r[0] === 'nfl' && !r[1] },
  ],
  race: [
    { label: 'Title race', href: '#/race', match: (r) => r[0] === 'race' },
    { label: 'Odds', href: '#/odds', match: (r) => r[0] === 'odds' },
    { label: 'Toilet Bowl', href: '#/toilet', match: (r) => r[0] === 'toilet' },
    { label: 'Spreads', href: '#/spreads', match: (r) => r[0] === 'spreads' || r[0] === 'next' },
    { label: 'What if', href: '#/whatif', match: (r) => r[0] === 'whatif' },
  ],
  teams: [
    { label: 'Cards', href: '#/teams', match: (r) => r[0] === 'teams' && !r[1] },
    { label: 'Table', href: '#/teams/table', match: (r) => r[0] === 'teams' && r[1] === 'table' },
  ],
  history: [
    { label: 'Weeks', href: '#/week', match: (r) => r[0] === 'week' || r[0] === 'recap' },
    { label: 'Season review', href: '#/season', match: (r) => r[0] === 'season' },
    { label: 'Accuracy', href: '#/accuracy', match: (r) => r[0] === 'accuracy' },
  ],
};
/** Which of the four sections a route belongs to; old URLs all keep working and just light up their section. */
function sectionOf(r: string[], s: LeagueState | null): Section {
  const t = r[0] ?? '';
  if (['race', 'odds', 'toilet', 'whatif', 'spreads', 'next'].includes(t)) return 'race';
  if (t === 'teams' || t === 'team') return 'teams';
  if (['week', 'recap', 'season', 'accuracy'].includes(t)) return 'history';
  if ((t === 'game' || t === 'player') && r[2] && s && Number(r[2]) < s.currentScoringPeriod) return 'history';
  return 'live';
}

render(<App />, document.getElementById('app')!);
