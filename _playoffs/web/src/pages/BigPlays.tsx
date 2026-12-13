import { NICK } from './Season';
import { useEffect, useState } from 'preact/hooks';
import { Section, ShareButton, TeamLogo } from '../components';
import { dataUrl, kickoff, shortName, pct, playerHref, pts, teamMap, weekLabel, type HistoryPoint, type LeagueState } from '../lib';
import type { GamePlay, SwingEvent } from '../../../server/src/types';

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const MIN = 60_000;

/** This week's plays by player id (the game view's file), loaded once per refresh. */
function usePlays(sp: number, updatedAt: number) {
  const [plays, setPlays] = useState<Record<number, GamePlay[]>>({});
  useEffect(() => {
    let alive = true;
    if (!sp) return;
    fetch(dataUrl(`plays-${sp}.json`, updatedAt)).then((r) => (r.ok ? r.json() : {})).then((x) => alive && setPlays(x ?? {})).catch(() => {});
    return () => { alive = false; };
  }, [sp, updatedAt]);
  return plays;
}

interface Item { e: SwingEvent; prev: number }

/** Every odds swing in the history, with the refresh before it (the window the play happened in). */
function swingItems(history: HistoryPoint[]): Item[] {
  const out: Item[] = [];
  for (let k = 0; k < history.length; k++) for (const e of history[k].events ?? []) out.push({ e, prev: k > 0 ? history[k - 1].t : e.t - 10 * MIN });
  return out;
}

/** The play most likely behind a swing: the player's biggest play (in the swing's direction) since the refresh before. */
function playFor(it: Item, plays: Record<number, GamePlay[]>): GamePlay | null {
  const list = plays[it.e.playerId] ?? [];
  // ESPN's fantasy stats trail the play by a few minutes, so look a little further back than the last refresh.
  const from = it.prev - 8 * MIN, to = it.e.t;
  let best: GamePlay | null = null;
  for (const p of list) {
    if (p.wc == null || p.wc <= from || p.wc > to) continue;
    if (Math.sign(p.pts) !== Math.sign(it.e.points) || p.pts === 0) continue;
    if (!best || Math.abs(p.pts) > Math.abs(best.pts)) best = p;
  }
  return best;
}

function PlayRow({ it, s, play }: { it: Item; s: LeagueState; play: GamePlay | null }) {
  const teams = teamMap(s);
  const { e } = it;
  const m = s.matchups.find((x) => x.id === e.matchupId);
  if (!m) return null;
  const home = m?.homeId === e.teamId;
  const after = home ? e.wp : 1 - e.wp;
  const before = home ? e.wp - e.delta : 1 - (e.wp - e.delta);
  const team = teams.get(e.teamId);
  const oppId = m ? (home ? m.awayId : m.homeId) : null;
  return (
    <a class="bp-row" href={m ? `#/game/${m.id}` : '#/'}>
      <img class={`root-shot bp-shot ${/ D\/ST$/.test(e.name) ? 'dst' : ''}`} src={e.playerId < 0 || / D\/ST$/.test(e.name) ? `https://a.espncdn.com/i/teamlogos/nfl/500/${NICK[e.name.replace(/ D\/ST$/, '')] ?? 'nfl'}.png` : `https://a.espncdn.com/i/headshots/nfl/players/full/${e.playerId}.png`} width={44} height={44} alt="" loading="lazy" onError={(ev) => { (ev.currentTarget as HTMLImageElement).src = BLANK; }} />
      <div class="bp-main">
        <div class="bp-head">
          <span class="bp-name" onClick={(ev) => { ev.preventDefault(); location.hash = playerHref(e.playerId); }}>{e.name}</span>
          <span class={`bp-pts ${e.points >= 0 ? 'up' : 'down'}`}>{e.points >= 0 ? '+' : '−'}{pts(Math.abs(e.points))} fantasy pts</span>
          <ShareButton slug={`play-${Math.floor(e.t / 1000)}-${Math.abs(e.playerId)}`} />
          <span class="muted small bp-time">{kickoff(e.t)}</span>
        </div>
        {play && <div class="bp-play muted small">Q{play.q} {play.clk} · {play.text}</div>}
        <div class="bp-odds">
          <TeamLogo team={team} size={20} />
          <span><b>{team?.name}</b> {oppId != null && <span class="muted">vs {teams.get(oppId)?.name}</span>}</span>
          <span class="bp-move">{after >= before ? 'helps' : 'hurts'} {shortName(team)}: {pct(before)} → <b>{pct(after)}</b> to win</span>
        </div>
      </div>
    </a>
  );
}

/**
 * The plays that moved a fantasy matchup the most: every refresh that swung a game's win chance by 5 points or more,
 * credited to the player whose points moved it (and, when the play-by-play has it, the play itself).
 */
export function BigPlays({ s, history, limit, period, plays: given }: { s: LeagueState; history: HistoryPoint[]; limit?: number; period?: number; plays?: Record<number, GamePlay[]> }) {
  const own = usePlays(given ? 0 : s.currentScoringPeriod, s.updatedAt);
  const plays = given ?? own;
  const mpOf = new Map(s.matchups.map((m) => [m.id, m.matchupPeriod]));
  const items = swingItems(history).filter((it) => period == null || mpOf.get(it.e.matchupId) === period);
  if (!items.length) return null;
  const top = limit ? [...items].sort((a, b) => Math.abs(b.e.delta) - Math.abs(a.e.delta)).slice(0, limit) : [...items].sort((a, b) => b.e.t - a.e.t);
  return (
    <div class="card big-plays">
      {top.map((it, k) => <PlayRow key={k} it={it} s={s} play={playFor(it, plays)} />)}
    </div>
  );
}

export function BigPlaysPage({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const periods = [...new Set(s.matchups.map((m) => m.matchupPeriod))].sort((a, b) => b - a).filter((p) => p <= s.currentMatchupPeriod);
  const [sort, setSort] = useState<'time' | 'size'>('time');
  const plays = usePlays(s.currentScoringPeriod, s.updatedAt);
  const mpOf = new Map(s.matchups.map((m) => [m.id, m.matchupPeriod]));
  const withEvents = new Set(history.flatMap((h) => (h.events ?? []).map((e) => mpOf.get(e.matchupId))));
  return (
    <>
      <div class="page-head">
        <h1>Big plays</h1>
        <p class="lead muted">Every moment a fantasy game's win chance moved 5 percentage points or more between refreshes, and the player (and play) behind it.</p>
      </div>
      <div class="tabs">
        <button class={sort === 'time' ? 'active' : ''} onClick={() => setSort('time')}>Latest first</button>
        <button class={sort === 'size' ? 'active' : ''} onClick={() => setSort('size')}>Biggest first</button>
      </div>
      {periods.map((p) => {
        const has = withEvents.has(p);
        return (
          <Section key={p} title={weekLabel(p)}>
            {has ? <BigPlays s={s} history={history} period={p} plays={plays} limit={sort === 'size' ? 1000 : undefined} />
              : <p class="muted">{p === s.currentMatchupPeriod ? 'Nothing yet. Big swings show up here as the games are played.' : 'No big swings recorded.'}</p>}
          </Section>
        );
      })}
    </>
  );
}
