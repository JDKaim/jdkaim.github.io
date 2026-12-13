import type { LeagueState } from '../lib';
import { pct, pts } from '../lib';
import { TeamLogo, TeamName } from '../components';

/** #/teams: every team as a card (#/teams) or as the standings table (#/teams/table). */
export function Teams({ s, view }: { s: LeagueState; view?: string }) {
  const odds = new Map(s.sim.teams.map((o) => [o.teamId, o]));
  const rec = (t: LeagueState['teams'][number]) => `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''}`;
  if (view === 'table') {
    return (
      <>
        <h1 class="page-title">Teams</h1>
        <p class="lead">Regular season, weeks 1–13. The top six made the playoffs and the top two have byes.</p>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>#</th><th>Team</th><th class="num">W-L</th><th class="num">Pts for</th><th class="num hide-sm">Pts against</th><th class="num">Odds</th></tr></thead>
            <tbody>
              {[...s.teams].sort((a, b) => a.seed - b.seed).map((t) => {
                const o = odds.get(t.id);
                return (
                  <tr key={t.id} class={t.seed === 6 ? 'cutline' : ''}>
                    <td>{t.seed}</td>
                    <td><a class="team-cell" href={`#/team/${t.id}`}><TeamLogo team={t} size={24} /><TeamName team={t} link={false} /></a></td>
                    <td class="num">{rec(t)}</td>
                    <td class="num">{pts(t.pointsFor)}</td>
                    <td class="num hide-sm muted">{pts(t.pointsAgainst)}</td>
                    <td class="num">{t.seed <= 6 ? <>{pct(o?.title ?? 0)} <span class="muted small">title</span></> : <>{pct(o?.toiletLoser ?? 0)} <span class="muted small">last</span></>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p class="muted small">Line under #6: playoff cut.</p>
      </>
    );
  }
  const card = (t: LeagueState['teams'][number], k: 'title' | 'toilet') => {
    const o = odds.get(t.id);
    const v = k === 'title' ? o?.title ?? 0 : o?.toiletLoser ?? 0;
    return (
      <a class="tcard" href={`#/team/${t.id}`} key={t.id}>
        <TeamLogo team={t} size={44} />
        <span class="tcard-m"><b>{t.name}</b><span class="muted small">#{t.seed} · {rec(t)} · {pts(t.pointsFor)} pts scored</span></span>
        <span class="tcard-v num">{pct(v)}<small>{k === 'title' ? 'title' : 'last'}</small></span>
      </a>
    );
  };
  const po = s.teams.filter((t) => t.seed <= 6).sort((a, b) => (odds.get(b.id)?.title ?? 0) - (odds.get(a.id)?.title ?? 0));
  const rest = s.teams.filter((t) => t.seed > 6).sort((a, b) => (odds.get(b.id)?.toiletLoser ?? 0) - (odds.get(a.id)?.toiletLoser ?? 0));
  return (
    <>
      <h1 class="page-title">Teams</h1>
      <h2 class="sec">Playoffs <small>by title odds</small></h2>
      <div class="tcards">{po.map((t) => card(t, 'title'))}</div>
      <h2 class="sec">Consolation and Toilet Bowl <small>by chance to finish last</small></h2>
      <div class="tcards">{rest.map((t) => card(t, 'toilet'))}</div>
    </>
  );
}
