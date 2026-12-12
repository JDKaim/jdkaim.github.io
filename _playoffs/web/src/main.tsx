import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { ago, roundName, useLeague, useRoute, type LeagueState } from './lib';
import { Home } from './pages/Home';
import { Odds } from './pages/Odds';
import { Toilet } from './pages/Toilet';
import { Game } from './pages/Game';
import { TeamPage } from './pages/TeamPage';
import { WhatIf } from './pages/WhatIf';
import { Recap } from './pages/Recap';
import { NflGamePage, NflGames } from './pages/Nfl';
import { PlayerPage } from './pages/Player';
import { BigPlaysPage } from './pages/BigPlays';
import { Accuracy } from './pages/Accuracy';
import { Season } from './pages/Season';
import { WeekPage } from './pages/Week';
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
  else if (tab === 'plays') body = <BigPlaysPage s={s} history={history} />;
  else if (tab === 'accuracy') body = <Accuracy s={s} />;
  else if (tab === 'season') body = <Season s={s} tab={route[1]} rest={route.slice(2)} />;
  else if (tab === 'recap') body = <Recap s={s} week={route[1] ? Number(route[1]) : undefined} />;
  else if (tab === 'nfl' && route[1]) body = <NflGamePage s={s} id={Number(route[1])} />;
  else if (tab === 'nfl') body = <NflGames s={s} />;
  else if (tab === 'game' && route[1]) body = <Game s={s} history={history} id={route[1]} week={route[2] ? Number(route[2]) : undefined} />;
  else if (tab === 'week') body = <WeekPage s={s} week={route[1] ? Number(route[1]) : undefined} />;
  else if (tab === 'player' && route[1]) body = <PlayerPage s={s} id={Number(route[1])} sp={route[2] ? Number(route[2]) : undefined} />;
  else if (tab === 'team' && route[1]) body = <TeamPage s={s} history={history} id={Number(route[1])} />;
  else body = <Home s={s} history={history} />;

  return (
    <>
      <nav class="nav">
        <a class="brand" href="#/"><img src="favicon.svg" width={28} height={28} alt="" /> <span>Lunch Lads <b>Playoffs</b></span></a>
        <div class="nav-links">
          <a href="#/" class={tab === '' ? 'active' : ''}>Home</a>
          <a href="#/odds" class={tab === 'odds' ? 'active' : ''}>Odds</a>
          <a href="#/toilet" class={tab === 'toilet' ? 'active' : ''}>Toilet Bowl</a>
          <a href="#/nfl" class={tab === 'nfl' ? 'active' : ''}>NFL</a>
          <a href="#/plays" class={tab === 'plays' ? 'active' : ''}>Plays</a>
          <a href="#/week" class={tab === 'week' || ((tab === 'game' || tab === 'player') && route[2] && Number(route[2]) < s?.currentScoringPeriod!) ? 'active' : ''}>Weeks</a>
          <a href="#/recap" class={tab === 'recap' ? 'active' : ''}>Recap</a>
          <a href="#/season" class={tab === 'season' ? 'active' : ''}>Season</a>
          <a href="#/whatif" class={tab === 'whatif' ? 'active' : ''}>What if</a>
        </div>
        {s && (
          <div class="nav-status">
            {s.liveNow && <span class="pill live sm"><span class="dot" />Live</span>}
            <span class="muted small" title={new Date(s.updatedAt).toLocaleString()}>{roundName(s)} · updated {ago(s.updatedAt)}</span>
          </div>
        )}
      </nav>
      <main class="main">
        {s && stale(s) && (
          <div class="stale-banner">Live updates are paused: the last successful refresh was {ago(s.updatedAt)}. Odds and scores may be out of date.</div>
        )}
        {body}
      </main>
      <footer class="footer muted small">
        Data from ESPN Fantasy, refreshed every few minutes during NFL games and hourly otherwise. Odds are simulations for fun, not financial advice. <a href="#/accuracy">How accurate are we?</a>
      </footer>
    </>
  );
}

render(<App />, document.getElementById('app')!);
