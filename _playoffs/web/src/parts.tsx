// Pieces shared by the redesigned pages: title-odds tiles, "who swings this game" rows, root-for grouped by NFL game.
import { TeamLogo } from './components';
import { kickoff, playerHref, shortName, teamMap, useFollow, type HistoryPoint, type LeagueState } from './lib';
import type { NflGame, PlayerImpact } from '../../server/src/types';

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export const playerImg = (id: number, nfl: string) =>
  id < 0 ? `https://a.espncdn.com/i/teamlogos/nfl/500/${nfl.toLowerCase()}.png` : `https://a.espncdn.com/i/headshots/nfl/players/full/${id}.png`;
export function Face({ id, nfl, size = 40 }: { id: number; nfl: string; size?: number }) {
  return <img class={`face ${id < 0 ? 'dst' : ''}`} src={playerImg(id, nfl)} width={size} height={size} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).src = BLANK; }} />;
}

/** One rounding for every win-chance swing on the site, so the same swing never reads 25.5% in one place and 26% in another. */
export const swingPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.round(Math.abs(v) * 100)}%`;

/** The history point the "change since" figures compare against: the first one at or after this week's first kickoff. */
export function weekBaseline(s: LeagueState, history: HistoryPoint[]) {
  const start = s.gameWindows?.[0]?.[0] ?? 0;
  const p = history.find((h) => h.t >= start - 3600_000) ?? history[0];
  if (!p) return null;
  const day = new Date(p.t).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long' });
  return { p, day };
}

/** Six tiles: logo, short name, title odds, change since the week's first kickoff. */
export function TitleTiles({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const you = useFollow();
  const teams = teamMap(s);
  const base = weekBaseline(s, history);
  const odds = s.sim.teams.filter((o) => teams.get(o.teamId)!.seed <= 6 || o.title > 0).sort((a, b) => b.title - a.title).slice(0, 6);
  return (
    <div class="tiles">
      {odds.map((o) => {
        const d = base ? Math.round((o.title - (base.p.title[o.teamId] ?? o.title)) * 100) : 0;
        const t = teams.get(o.teamId);
        return (
          <a key={o.teamId} class={`tile ${o.teamId === you ? 'mine' : ''}`} href={`#/team/${o.teamId}`}>
            <TeamLogo team={t} size={36} />
            <span class="tile-n">{shortName(t)}</span>
            <b class="num">{o.title > 0 && o.title < 0.005 ? '<1%' : `${Math.round(o.title * 100)}%`}</b>
            <i class={d < 0 ? 'dn' : ''}>{d === 0 ? '–' : `${d > 0 ? '▲' : '▼'}${Math.abs(d)}`}</i>
          </a>
        );
      })}
    </div>
  );
}

/** Players whose result moves `teamId`'s chance to win this week, biggest first. */
export function winSwings(s: LeagueState, teamId: number) {
  return (s.sim.players ?? [])
    .map((p) => ({ p, w: p.effects.find((e) => e.teamId === teamId)?.win ?? null }))
    .filter((x): x is { p: PlayerImpact; w: number } => x.w != null && Math.abs(x.w) >= 0.01)
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
}

export function SwingRows({ s, teamId, limit = 3 }: { s: LeagueState; teamId: number; limit?: number }) {
  const teams = teamMap(s);
  const rows = winSwings(s, teamId).slice(0, limit);
  if (!rows.length) return null;
  const me = shortName(teams.get(teamId));
  return (
    <div class="flat">
      {rows.map(({ p, w }) => (
        <a class="rowl" href={playerHref(p.playerId)} key={p.playerId}>
          <Face id={p.playerId} nfl={p.nfl} />
          <span class="m"><b>{p.name}</b><small>{p.pos} · {p.nfl} · {shortName(teams.get(p.fantasyTeamId))}</small></span>
          <span class={`v num ${w < 0 ? 'dn' : ''}`}>{w > 0 ? '▲' : '▼'} {swingPct(w).slice(1)}<small>{w > 0 ? 'helps' : 'hurts'} {me}</small></span>
        </a>
      ))}
    </div>
  );
}

/** "Who to root for" for one team, grouped by NFL game in kickoff order. */
export function RootByGame({ s, teamId, limit }: { s: LeagueState; teamId: number; limit?: number }) {
  const teams = teamMap(s);
  const me = shortName(teams.get(teamId));
  let rows = winSwings(s, teamId);
  if (limit) rows = rows.slice(0, limit);
  const games = new Map<number, { g: NflGame; xs: typeof rows }>();
  const nfl = s.nflGames ?? [];
  for (const r of rows) {
    const g = nfl.find((x) => x.home === r.p.nfl || x.away === r.p.nfl);
    if (!g || g.state === 'final') continue;
    if (!games.has(g.id)) games.set(g.id, { g, xs: [] });
    games.get(g.id)!.xs.push(r);
  }
  const groups = [...games.values()].sort((a, b) => a.g.kickoff - b.g.kickoff);
  if (!groups.length) return <p class="muted small">Every game that matters to {me} is over.</p>;
  return (
    <div class="flat">
      {groups.map(({ g, xs }) => (
        <div class="rg" key={g.id}>
          <a class="rg-h" href={`#/nfl/${g.id}`}>
            <span>{g.away} @ {g.home}</span>
            <span>{g.state === 'live' ? <><span class="live-dot">●</span> {g.detail}</> : kickoff(g.kickoff)}</span>
          </a>
          {xs.map(({ p, w }) => (
            <a class="rowl" href={playerHref(p.playerId)} key={p.playerId}>
              <Face id={p.playerId} nfl={p.nfl} />
              <span class="m"><b>{w > 0 ? 'Root for' : 'Root against'} {p.name}</b><small>{p.pos} · {shortName(teams.get(p.fantasyTeamId))} starter</small></span>
              <span class={`v num ${w < 0 ? 'dn' : ''}`}>{w > 0 ? '▲' : '▼'} {swingPct(w).slice(1)}<small>{me} win chance</small></span>
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}
