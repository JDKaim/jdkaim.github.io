import { LineChart, MatchupCard, Section, ShareButton, TeamLogo, seedColor } from '../components';
import { Face, RootByGame } from '../parts';
import { LineupHelper } from './Lineup';
import { american, currentMatchupOf, kickoff, pct, playerHref, pts, setFollow, teamMap, useFollow, type HistoryPoint, type LeagueState } from '../lib';

export function TeamPage({ s, history, id }: { s: LeagueState; history: HistoryPoint[]; id: number }) {
  const teams = teamMap(s);
  const t = teams.get(id);
  if (!t) return <p class="muted">Team not found. <a href="#/">Back home</a></p>;
  const o = s.sim.teams.find((x) => x.teamId === id)!;
  const playoff = t.seed <= 6;
  const games = s.matchups.filter((m) => m.homeId === id || m.awayId === id).sort((a, b) => b.matchupPeriod - a.matchupPeriod);
  const reg = s.regularSeason.filter((g) => g.homeId === id || g.awayId === id).sort((a, b) => a.week - b.week);
  // Playoff-era games that are real (not "winner of" guesses), played or this week's.
  const post = s.matchups.filter((m) => !m.isEstimated && m.awayId != null && (m.homeId === id || m.awayId === id) && m.matchupPeriod <= s.currentMatchupPeriod)
    .sort((a, b) => a.matchupPeriod - b.matchupPeriod);
  const you = useFollow();
  const cur = currentMatchupOf(s, id);
  const box = cur?.boxes?.[id]?.at(-1);
  const wp = cur && cur.homeWinProb != null && cur.status !== 'final' ? (cur.homeId === id ? cur.homeWinProb : 1 - cur.homeWinProb) : null;
  const series = [{
    name: playoff ? 'Title odds' : 'Chance to lose the Toilet Bowl',
    color: id === you ? 'var(--you)' : playoff ? 'var(--text)' : 'var(--toilet)',
    points: history.map((h) => ({ t: h.t, v: (playoff ? h.title[id] : h.toilet[id]) ?? 0 })),
  }];

  return (
    <>
      <a class="back" href="#/teams">← Teams</a>
      <div class="team-hero" style={{ '--team': seedColor(t) } as any}>
        <TeamLogo team={t} size={120} />
        <div>
          <span class="eyebrow">#{t.seed} seed · {playoff ? 'Playoffs' : 'Consolation ladder'}</span>
          <div class="share-head"><h1>{t.name}</h1><ShareButton slug={`team-${t.id}`} /></div>
          <p class="muted">{t.wins}-{t.losses}{t.ties ? `-${t.ties}` : ''} overall · {pts(t.pointsFor)} points scored · {pts(t.pointsAgainst)} against{t.regular && t.regular.wins + t.regular.losses !== t.wins + t.losses ? ` · ${t.regular.wins}-${t.regular.losses} regular season` : ''}</p>
          <button class={`star-btn ${id === you ? 'on' : ''}`} onClick={() => setFollow(id === you ? null : id)}>{id === you ? '★ Following' : '☆ Follow this team'}</button>
        </div>
      </div>

      <div class="stat-strip">
        {playoff ? (
          <>
            {wp != null && <div><span class="stat">{pct(wp)}</span><span class="muted small">win this week</span></div>}
            <div><span class="stat">{pct(o.title)}</span><span class="muted small">win title ({american(o.title)})</span></div>
            <div><span class="stat">{pct(o.makeFinal)}</span><span class="muted small">make final</span></div>
            <div><span class="stat">{pct(o.winNext)}</span><span class="muted small">title odds if they win next</span></div>
          </>
        ) : (
          <>
            <div><span class="stat">{pct(o.toiletBowl)}</span><span class="muted small">make Toilet Bowl</span></div>
            <div><span class="stat">{pct(o.toiletLoser)}</span><span class="muted small">lose Toilet Bowl ({american(o.toiletLoser)})</span></div>
            <div><span class="stat">{pct(o.toiletIfWinNext)}</span><span class="muted small">lose it if they win next</span></div>
            <div><span class="stat">{pct(o.worstRecord)}</span><span class="muted small">finish with worst record</span></div>
          </>
        )}
      </div>

      <LineupHelper s={s} teamId={id} title="Lineup check" />

      {cur && box && (
        <Section title="This week's roster" sub="Points so far / our projection. Tap a player for his outlook.">
          <div class="flat">
            {box.starters.map((p) => <RosterRow key={p.id} p={p} />)}
            {box.bench.length > 0 && <div class="divider">Bench</div>}
            {box.bench.map((p) => <RosterRow key={p.id} p={p} bench />)}
          </div>
        </Section>
      )}

      {cur && cur.status !== 'final' && (s.sim.players ?? []).length > 0 && (
        <Section title="Who to root for" sub={`Grouped by NFL game. How much a big game from each player moves ${t.name}'s chance to win this week.`}>
          <RootByGame s={s} teamId={id} limit={10} />
        </Section>
      )}

      {games.length > 0 && (
        <Section title="Postseason games">
          <div class="grid-2">{games.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
        </Section>
      )}

      <Section title={series[0].name + ' over time'}>
        <LineChart series={series} yMax={Math.min(1, Math.ceil((Math.max(0.05, ...series[0].points.map((p) => p.v)) + 0.05) * 10) / 10)} windows={s.gameWindows} />
      </Section>

      {(post.length > 0 || t.byes) && (
        <Section title={playoff ? 'Playoff results' : 'Consolation results'}>
          <div class="results-strip">
            {Object.entries(t.byes ?? {}).map(([wk, p]) => <a class="res bye" key={`bye${wk}`} href={`#/week/${wk}`} title={`Week ${wk}: bye, scored ${pts(p)}`}><span class="res-wk">W{wk}</span><span class="res-wl">Bye</span><span class="res-score">{pts(p)}</span><span class="muted small">scored</span></a>)}
            {post.map((m) => {
              const home = m.homeId === id;
              const mine = home ? m.homePoints : m.awayPoints;
              const theirs = home ? m.awayPoints : m.homePoints;
              const opp = m.awayId == null ? undefined : teams.get(home ? m.awayId : m.homeId);
              const live = m.status !== 'final';
              const w = m.winnerId === id;
              return (
                <a class={`res ${live ? '' : w ? 'w' : 'l'}`} key={m.id} href={`#/game/${m.id}`} title={`${m.label}: ${pts(mine)}-${pts(theirs)} vs ${opp?.name ?? ''}`}>
                  <span class="res-wk">{m.label.replace('Quarterfinal', 'QF').replace('Semifinal', 'SF').replace('Championship', 'Final').replace('Consolation', 'Ladder')}</span>
                  <TeamLogo team={opp} size={28} />
                  <span class="res-wl">{live ? (m.status === 'live' ? 'Live' : `W${m.matchupPeriod}`) : w ? 'W' : 'L'}</span>
                  <span class="res-score">{m.status === 'upcoming' ? '—' : pts(mine)}</span>
                  <span class="muted small">{m.status === 'upcoming' ? '' : pts(theirs)}</span>
                </a>
              );
            })}
          </div>
        </Section>
      )}

      <Section title="Regular season results">
        <div class="results-strip">
          {reg.map((g) => {
            const home = g.homeId === id;
            const mine = home ? g.homePoints : g.awayPoints;
            const theirs = home ? g.awayPoints : g.homePoints;
            const opp = teams.get(home ? g.awayId : g.homeId);
            const w = mine > theirs;
            return (
              <a class={`res ${w ? 'w' : 'l'}`} key={g.week} href={g.id && /^m\d+$/.test(g.id) ? `#/game/${g.id}/${g.week}` : `#/week/${g.week}`} title={`Week ${g.week}: ${pts(mine)}-${pts(theirs)} vs ${opp?.name}`}>
                <span class="res-wk">W{g.week}</span>
                <TeamLogo team={opp} size={28} />
                <span class="res-wl">{w ? 'W' : 'L'}</span>
                <span class="res-score">{pts(mine)}</span>
                <span class="muted small">{pts(theirs)}</span>
              </a>
            );
          })}
        </div>
      </Section>
    </>
  );
}

function RosterRow({ p, bench }: { p: import('../../../server/src/types').PlayerLine; bench?: boolean }) {
  const st = p.game.state;
  return (
    <a class={`rowl ${bench ? 'bench' : ''}`} href={playerHref(p.id)}>
      <Face id={p.id} nfl={p.proTeam ?? ''} />
      <span class="m"><b>{p.name}</b><small>{bench ? 'Bench' : p.slot} · {p.proTeam} · {st === 'final' ? 'final' : st === 'live' ? 'playing now' : st === 'bye' ? 'bye' : p.game.kickoff ? kickoff(p.game.kickoff) : ''}</small></span>
      <span class="v num">{st === 'pre' || st === 'bye' || st === 'none' ? '–' : pts(p.points)}<small>proj {pts(p.ours ?? p.projected)}</small></span>
    </a>
  );
}
