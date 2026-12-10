import { Section, TeamLogo } from '../components';
import { playerHref, teamMap, type LeagueState } from '../lib';
import type { RootingEntry } from '../../../server/src/types';

// Shown in place of a missing headshot, so the round placeholder background stays.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** Who a team's fans should root for and against this week, from the simulation. */
export function RootingPanel({ s, teamId, compact }: { s: LeagueState; teamId: number; compact?: boolean }) {
  const teams = teamMap(s);
  const team = teams.get(teamId);
  const r = s.sim.rooting?.[teamId];
  if (!team || !r || (!r.rootFor.length && !r.rootAgainst.length)) return null;
  const what = r.kind === 'title' ? 'title odds' : 'chance of escaping the Toilet Bowl';
  const Row = ({ e }: { e: RootingEntry }) => {
    const own = e.fantasyTeamId === teamId;
    return (
      <div class="root-row">
        <img class="root-shot" src={e.playerId < 0 ? `https://a.espncdn.com/i/teamlogos/nfl/500/${e.nfl.toLowerCase()}.png` : `https://a.espncdn.com/i/headshots/nfl/players/full/${e.playerId}.png`} width={32} height={32} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).src = BLANK; }} />
        <div class="root-info">
          <div class="root-name"><a class="pl-link" href={playerHref(e.playerId)}>{e.name}</a></div>
          <div class="muted small">{e.pos} · {e.nfl} · {own ? 'on this team' : teams.get(e.fantasyTeamId)?.name ?? ''}</div>
        </div>
        <span class={`root-val ${e.impact > 0 ? 'up' : 'down'}`}>{e.impact > 0 ? '+' : '−'}{(Math.abs(e.impact) * 100).toFixed(1)}%</span>
      </div>
    );
  };
  return (
    <Section title={`Who ${team.name} fans root for`} sub={compact ? undefined : `How much a big week (beating his projection) vs a miss moves ${team.name}'s ${what} this week.`}>
      <div class="card rooting">
        <div class="card-head"><TeamLogo team={team} size={28} /><b class="card-head-text">{team.name}</b></div>
        {r.rootFor.length > 0 && <div class="root-label">📣 Root for</div>}
        {r.rootFor.slice(0, compact ? 4 : 6).map((e) => <Row key={e.playerId} e={e} />)}
        {r.rootAgainst.length > 0 && <div class="root-label">👎 Root against</div>}
        {r.rootAgainst.slice(0, compact ? 4 : 6).map((e) => <Row key={e.playerId} e={e} />)}
      </div>
    </Section>
  );
}
