import { LineChart, MatchupCard, Section, ShareButton, TeamLogo, seedColor } from '../components';
import { RootingPanel } from './Rooting';
import { LineupHelper } from './Lineup';
import { american, pct, pts, teamMap, type HistoryPoint, type LeagueState } from '../lib';

export function TeamPage({ s, history, id }: { s: LeagueState; history: HistoryPoint[]; id: number }) {
  const teams = teamMap(s);
  const t = teams.get(id);
  if (!t) return <p class="muted">Team not found. <a href="#/">Back home</a></p>;
  const o = s.sim.teams.find((x) => x.teamId === id)!;
  const playoff = t.seed <= 6;
  const games = s.matchups.filter((m) => m.homeId === id || m.awayId === id).sort((a, b) => b.matchupPeriod - a.matchupPeriod);
  const reg = s.regularSeason.filter((g) => g.homeId === id || g.awayId === id).sort((a, b) => a.week - b.week);
  const series = [{
    name: playoff ? 'Title odds' : 'Toilet Bowl loss odds',
    color: playoff ? seedColor(t) : 'var(--toilet)',
    points: history.map((h) => ({ t: h.t, v: (playoff ? h.title[id] : h.toilet[id]) ?? 0 })),
  }];

  return (
    <>
      <a class="back" href="#/">← Home</a>
      <div class="team-hero" style={{ '--team': seedColor(t) } as any}>
        <TeamLogo team={t} size={120} />
        <div>
          <span class="eyebrow">#{t.seed} seed · {playoff ? 'Playoffs' : 'Consolation ladder'}</span>
          <div class="share-head"><h1>{t.name}</h1><ShareButton slug={`team-${t.id}`} /></div>
          <p class="muted">{t.wins}-{t.losses}{t.ties ? `-${t.ties}` : ''} · {pts(t.pointsFor)} points for · {pts(t.pointsAgainst)} against</p>
        </div>
      </div>

      <div class="stat-strip">
        {playoff ? (
          <>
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

      <RootingPanel s={s} teamId={id} />

      {games.length > 0 && (
        <Section title="Postseason games">
          <div class="grid-2">{games.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
        </Section>
      )}

      <Section title={series[0].name + ' over time'}>
        <LineChart series={series} yMax={1} windows={s.gameWindows} />
      </Section>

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
