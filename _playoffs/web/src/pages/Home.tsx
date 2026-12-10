import { Bar, MatchupCard, Section, TeamLogo, TeamName, seedColor } from '../components';
import { pct, pts, roundName, teamMap, weekLabel, type HistoryPoint, type LeagueState } from '../lib';
import { BigPlays } from './BigPlays';
import { Bracket } from './Bracket';

export function Home({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const teams = teamMap(s);
  const cur = s.matchups.filter((m) => m.matchupPeriod === s.currentMatchupPeriod && m.bracket !== 'regular');
  const winners = cur.filter((m) => m.bracket === 'winners');
  const others = cur.filter((m) => m.bracket !== 'winners');
  const odds = [...s.sim.teams].filter((o) => o.title > 0 || teams.get(o.teamId)!.seed <= 6).sort((a, b) => b.title - a.title);
  const tb = [...s.sim.teams].filter((o) => o.toiletBowl > 0).sort((a, b) => b.toiletLoser - a.toiletLoser);
  const fav = odds[0];
  // After the final: ESPN's posted results replace the odds talk.
  const champ = s.matchups.find((m) => m.bracket === 'winners' && m.label === 'Championship' && m.winnerId != null)?.winnerId;
  const tbGame = s.matchups.find((m) => m.bracket === 'toilet' && m.winnerId != null && m.awayId != null);
  const tbLoser = tbGame ? (tbGame.winnerId === tbGame.homeId ? tbGame.awayId : tbGame.homeId) : null;

  return (
    <>
      <div class="hero">
        <div class="hero-text">
          <span class="eyebrow">{champ != null ? 'Final results' : `${weekLabel(s.currentMatchupPeriod)} · ${roundName(s)}`}</span>
          <h1>{champ != null ? `${teams.get(champ)?.name} take the Lunch Lads crown` : 'Who takes the Lunch Lads crown?'}</h1>
          {champ != null ? (
            tbLoser != null && <p class="lead">At the other end, <b>{teams.get(tbLoser)?.name}</b> lost the Toilet Bowl and take the punishment.</p>
          ) : fav && (
            <p class="lead">
              <b>{teams.get(fav.teamId)?.name}</b> are the favorites at {pct(fav.title)} after {s.sim.runs.toLocaleString()} simulated playoffs.
              {tb[0] && <> At the other end, <b>{teams.get(tb[0].teamId)?.name}</b> carry a {pct(tb[0].toiletLoser)} chance of losing the Toilet Bowl.</>}
            </p>
          )}
        </div>
        <div class="hero-logos">
          {odds.slice(0, 4).map((o, i) => (
            <a href={`#/team/${o.teamId}`} class={`hero-logo h${i}`} key={o.teamId} title={teams.get(o.teamId)?.name}>
              <TeamLogo team={teams.get(o.teamId)} size={i === 0 ? 96 : 64} />
              <span>{pct(o.title)}</span>
            </a>
          ))}
        </div>
      </div>

      <Section title="This week" sub="Scores update every few minutes on game days. Tap a game for the full box score.">
        <div class="grid-2">{winners.map((m) => <MatchupCard key={m.id} m={m} teams={teams} />)}</div>
        {others.length > 0 && (
          <>
            <h3 class="subhead">Consolation ladder</h3>
            <div class="grid-3">{others.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
          </>
        )}
      </Section>

      {history.some((h) => (h.events ?? []).some((e) => s.matchups.find((m) => m.id === e.matchupId)?.matchupPeriod === s.currentMatchupPeriod)) && (
        <Section title="Biggest plays this week" sub="The moments that swung a fantasy game's win chance the most.">
          <BigPlays s={s} history={history} limit={5} period={s.currentMatchupPeriod} />
          <a class="more" href="#/plays">Every big play →</a>
        </Section>
      )}

      <Section title="Championship odds" sub="Share of simulated playoffs each team wins, using our player projections and each player's actual spread this season.">
        <div class="odds-list">
          {odds.map((o) => {
            const t = teams.get(o.teamId)!;
            return (
              <a class="odds-row" href={`#/team/${t.id}`} key={t.id}>
                <TeamLogo team={t} size={36} />
                <div class="odds-main">
                  <div class="odds-label"><span>{t.name}</span><b>{pct(o.title)}</b></div>
                  <Bar value={o.title / Math.max(odds[0].title, 0.01)} color={seedColor(t)} label={pct(o.title)} />
                </div>
              </a>
            );
          })}
        </div>
        <a class="more" href="#/odds">Betting board, paths to the title and games that matter →</a>
        <a class="more" href="#/accuracy">How our projections compare with ESPN's →</a>
      </Section>

      <Section title="Bracket">
        <Bracket s={s} />
      </Section>

      <Section title="Toilet Bowl watch" sub="The two worst records after the consolation ladder play a two-week aggregate. Loser takes the punishment.">
        <div class="odds-list">
          {tb.slice(0, 6).map((o) => {
            const t = teams.get(o.teamId)!;
            return (
              <a class="odds-row" href={`#/team/${t.id}`} key={t.id}>
                <TeamLogo team={t} size={36} />
                <div class="odds-main">
                  <div class="odds-label"><span>{t.name}</span><b>{pct(o.toiletLoser)}</b></div>
                  <Bar value={o.toiletLoser} color="var(--toilet)" />
                  <div class="muted small">{pct(o.toiletBowl)} to make the Toilet Bowl</div>
                </div>
              </a>
            );
          })}
        </div>
        <a class="more" href="#/toilet">Full Toilet Bowl breakdown →</a>
      </Section>

      <Section title="Final regular season standings">
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>#</th><th>Team</th><th class="num">W-L</th><th class="num">PF</th><th class="num">PA</th></tr></thead>
            <tbody>
              {[...s.teams].sort((a, b) => a.seed - b.seed).map((t) => (
                <tr key={t.id} class={t.seed === 6 ? 'cutline' : ''}>
                  <td>{t.seed}</td>
                  <td><span class="team-cell"><TeamLogo team={t} size={24} /><TeamName team={t} /></span></td>
                  <td class="num">{t.wins}-{t.losses}{t.ties ? `-${t.ties}` : ''}</td>
                  <td class="num">{pts(t.pointsFor)}</td>
                  <td class="num">{pts(t.pointsAgainst)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
