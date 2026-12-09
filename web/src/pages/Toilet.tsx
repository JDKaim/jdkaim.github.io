import { Bar, LineChart, MatchupCard, Section, TeamLogo, SERIES } from '../components';
import { pct, pts, teamMap, type HistoryPoint, type LeagueState } from '../lib';
import { PairRow } from './Odds';

export function Toilet({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const teams = teamMap(s);
  const T = (id: number) => teams.get(id)!;
  const ladder = [...s.teams].filter((t) => t.seed > 6).sort((a, b) => a.seed - b.seed);
  const odds = new Map(s.sim.teams.map((o) => [o.teamId, o]));
  const ranked = [...ladder].sort((a, b) => (odds.get(b.id)!.toiletLoser - odds.get(a.id)!.toiletLoser));
  const ladderGames = s.matchups.filter((m) => m.bracket === 'consolation' || m.bracket === 'toilet').sort((a, b) => b.matchupPeriod - a.matchupPeriod);
  const tbPairs = s.sim.pairings.filter((p) => p.round === 'toilet');
  const lev = s.sim.pairings
    .filter((p) => (p.round === 'ladder1' || p.round === 'ladder2') && p.leverage != null && p.chance > 0.05)
    .sort((a, b) => (b.leverage ?? 0) - (a.leverage ?? 0))
    .slice(0, 8);

  // Records including consolation ladder results so far.
  const rec = new Map(ladder.map((t) => [t.id, { w: 0, l: 0, pf: 0 }]));
  for (const g of s.regularSeason) {
    const h = rec.get(g.homeId), a = rec.get(g.awayId);
    if (h) { h.pf += g.homePoints; if (g.homePoints > g.awayPoints) h.w++; else if (g.homePoints < g.awayPoints) h.l++; }
    if (a) { a.pf += g.awayPoints; if (g.awayPoints > g.homePoints) a.w++; else if (g.awayPoints < g.homePoints) a.l++; }
  }
  for (const m of s.matchups) {
    if (m.bracket !== 'consolation' || m.status !== 'final' || m.awayId == null) continue;
    const h = rec.get(m.homeId), a = rec.get(m.awayId);
    if (!h || !a) continue;
    h.pf += m.homePoints; a.pf += m.awayPoints;
    if (m.winnerId === m.homeId) { h.w++; a.l++; } else if (m.winnerId === m.awayId) { a.w++; h.l++; }
  }

  const series = ranked.slice(0, 5).map((t, i) => ({
    name: t.name,
    color: SERIES[(i + 1) % SERIES.length],
    points: history.map((h) => ({ t: h.t, v: h.toilet[t.id] ?? 0 })),
  }));

  return (
    <>
      <div class="page-head toilet-head">
        <span class="eyebrow">🚽 The Toilet Bowl</span>
        <h1>Race to the bottom</h1>
        <p class="lead">Weeks 14–15 are a consolation ladder. After that, the two worst records (points for breaks ties) meet in a two-week aggregate. Lowest combined score loses.</p>
      </div>

      <Section title="Chance of losing the Toilet Bowl">
        <div class="odds-list">
          {ranked.map((t) => {
            const o = odds.get(t.id)!;
            const r = rec.get(t.id)!;
            return (
              <a class="odds-row" href={`#/team/${t.id}`} key={t.id}>
                <TeamLogo team={t} size={40} />
                <div class="odds-main">
                  <div class="odds-label"><span>{t.name} <span class="muted small">{r.w}-{r.l} · {pts(r.pf)} PF</span></span><b>{pct(o.toiletLoser)}</b></div>
                  <Bar value={o.toiletLoser} color="var(--toilet)" />
                  <div class="muted small">{pct(o.toiletBowl)} to land in the Toilet Bowl</div>
                </div>
              </a>
            );
          })}
        </div>
      </Section>

      <Section title="Ladder and Toilet Bowl games">
        <div class="grid-3">{ladderGames.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
      </Section>

      <Section title="Possible Toilet Bowl matchups" sub="Who wins (escapes) if each pairing happens">
        {tbPairs.slice(0, 8).map((p) => <PairRow key={`${p.aId}-${p.bId}`} p={p} teams={teams} />)}
      </Section>

      <Section title="Ladder games that matter most" sub="How much each result moves the odds of who loses the Toilet Bowl (100 = decides it)">
        {lev.map((p) => (
          <div class="lev-row" key={`${p.round}-${p.aId}-${p.bId}`}>
            <div class="odds-label"><span>{T(p.aId).name} v {T(p.bId).name} <span class="muted small">{p.round === 'ladder1' ? 'Week 14' : 'Week 15'}</span></span><b>{p.leverage}</b></div>
            <Bar value={(p.leverage ?? 0) / 100} color="var(--toilet)" />
            {p.chance < 0.999 && <div class="muted small">{pct(p.chance)} chance this game happens</div>}
          </div>
        ))}
      </Section>

      <Section title="Toilet Bowl loss odds over time">
        <LineChart series={series} yMax={1} />
      </Section>

      {s.notes.filter((n) => n.includes('consolation')).map((n) => <p class="muted small" key={n}>{n}</p>)}
    </>
  );
}
